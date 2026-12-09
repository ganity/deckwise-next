import {teachingSnapshotAdapter} from './teaching-snapshot.mjs';

// Build the same coordinators as the desktop host, bound to exactly one Office instance.
export function createTeachingHandler({domain,core,auth,agents,sessionId,workspace,sourcePath,editor,isCurrent,decodePortable,editorImages,renderSourcePage}) {
  const owned = id => { if (id !== sessionId || !isCurrent()) throw Error('教学会话已改变'); };
  const readGenerationEducation=async()=>{
    const {task}=await core.call('courseware.task.get',{sessionId});
    return task?.taskType==='import'&&task.importPath===sourcePath&&task.importAudienceUpdated?task.educationContext:undefined;
  };
  const snapshot = teachingSnapshotAdapter({workspace,sourcePath,domain,editor});
  const images = new domain.CoursewareImageReview({
    teachingSnapshot:()=>snapshot.teachingSnapshot(workspace),
    verifyTeachingSource:()=>snapshot.verifyTeachingSource(workspace),
    getContext:()=>editor.getContext(),
    reviewImageTarget:(asset,target)=>editor.reviewImageTarget(asset,target),
  },auth,async()=>workspace,owned,()=>core,async(id,saved)=>{
    owned(id);
    const result=await core.call('courseware.project.hasNarration',{
      sessionId:id,sourcePath,sourceSha256:saved.sha256,projectId:`office-${saved.documentId}`,
    });
    owned(id);
    if(typeof result?.hasNarration!=='boolean')throw Error('无法读取已保存的讲稿状态');
    return result.hasNarration;
  });
  const teaching = new domain.CoursewareTeachingCoordinator(snapshot,()=>core,async()=>workspace,()=>isCurrent()?sessionId:null,owned,owned);
  const render=renderSourcePage&& (input=>renderSourcePage(editor,input));
  const visuals=render&&new domain.CoursewareVisualReview(teaching,{sourceAdoptionSnapshot:()=>snapshot.teachingSnapshot(workspace)},async()=>workspace,owned,render);
  const style=render&&new domain.CoursewareStyleReviewCoordinator(teaching,async()=>workspace,owned,render);
  const locks=render&&new domain.CoursewareAssetLockCoordinator(teaching);
  const candidateTools=async()=>{
    owned(sessionId);await snapshot.prepare();owned(sessionId);
    const state=await agents.get(sessionId);owned(sessionId);
    return new domain.CoursewareCandidateCoordinator(teaching,input=>state.complete(input),render&&{visuals,style,render,completeScene:input=>state.complete(input)},()=>state.resolveModel());
  };
  const fade=new domain.CoursewareNativeFadeCoordinator(teaching,{
    getContext:()=>editor.getContext(),reviewFade:(authorization)=>editor.reviewFade(authorization),
    executeFade:(...args)=>editor.executeFade(...args),invalidateFade:()=>{},
  },async()=>workspace);
  let adoptionPage;
  const adoption=new domain.CoursewareSourceAdoption({
    sourceAdoptionSnapshot:()=>snapshot.teachingSnapshot(workspace),
    freezeForSourceAdoption:async(_workspace,saved,context)=>{adoptionPage=context.page;await editor.freezeForSourceAdoption(saved,context);},
  },teaching,()=>core,async()=>workspace,()=>isCurrent()?sessionId:null,()=>{});
  const portable = new domain.CoursewarePortableMedia(teaching,decodePortable);
  const tts = new domain.CoursewareTtsCoordinator(teaching,auth,bytes=>agents.decodeAudio(bytes),portable);
  const nativeRoute=(operation,args,page)=>editor.nativeTeachingRoute(operation,args,page,isCurrent);
  const embeddedAudio = new domain.CoursewareNativeAudio(auth,()=>core,()=>isCurrent()?sessionId:null,nativeRoute,bytes=>agents.decodeAudio(bytes));
  let embeddedVideo, embeddedMusic;
  const slotService=kind=>kind==='video'
    ? embeddedVideo??=new domain.CoursewareNativeVideo(auth,()=>core,()=>isCurrent()?sessionId:null,bytes=>decodePortable(bytes,'video/mp4'))
    : embeddedMusic??=new domain.CoursewareNativeMusic(auth,()=>core,()=>isCurrent()?sessionId:null,bytes=>agents.decodeAudio(bytes));
  const assertEmbeddedSource=(binding,valid)=>{
    if(!valid())throw Error('教学会话已改变');
    const status=editor.status();
    if(!editor.usesEmbeddedTeaching()||!status.nativeTeaching||status.dirty||status.saving)
      throw Error('请先保存当前原生课件');
    if(binding.projectId!==`office-${domain.jobIdFor(workspace,sourcePath)}`||editor.sourceHash()!==binding.sourceSha256)
      throw Error('原生课件已变化，请重新读取教学状态');
  };
  const persistEmbeddedAudio=async(page,pageId,valid)=>{
    if(!valid())throw Error('教学会话已改变');
    const receipt=await editor.save();
    const saved=(await editor.nativeTeachingRoute('open',{},page,valid))?.value;
    if(saved?.project.source.sha256!==receipt.sha256||saved.pageId!==pageId||editor.status().dirty)
      throw Error('配音已写入，请刷新当前教学页以核对保存版本');
    return saved;
  };
  const music = new domain.CoursewareCanvasMusic(()=>core,()=>isCurrent()?sessionId:null,()=>Boolean(agents.sessions.get(sessionId)?.busy),auth,{teaching,decodeAudio:bytes=>agents.decodeAudio(bytes)});
  const media = new domain.CoursewareNativeMedia(teaching,auth,music,portable);
  const nativeWriter=domain.createClassroomNativeWriter({teaching,getWorkspace:async()=>workspace,assertOwned:owned,
    editor:{ensureSaved:()=>editor.ensureSaved(),getContext:()=>editor.getContext(),
      applyClassroomPage:(_workspace,expected,payload,saveInput)=>editor.applyClassroomPage(expected,payload,saveInput),
      freezeForSourceAdoption:(_workspace,expected,context)=>editor.freezeForSourceAdoption(expected,context),
      configureUi:({page})=>{void editor.configurePage(page).catch(()=>{});}},
    reopen:async(path,id,page,savedDraft)=>{owned(id);await editor.reopenAfterAdoption(path,page,savedDraft);owned(id);return true;}});
  const writeClassroom=async args=>{
    owned(args.sessionId);
    args.assertCurrent?.();
    await snapshot.prepare();
    owned(args.sessionId);
    args.assertCurrent?.();
    const result=await nativeWriter(args);
    if(result.sourceRevision===args.expectedSourceRevision)return result;
    // A native edit changes the source and teaching revisions in the same save.
    const state=await agents.get(args.sessionId);owned(args.sessionId);
    const current=await state.classroom.input.refreshNative(args.sessionId,args.projectId);
    owned(args.sessionId);
    return current;
  };
  let classroomPromise;
  const classroom=()=>classroomPromise??=(async()=>{
    const state=await agents.get(sessionId);owned(sessionId);
    const savedClassroom=state.classroom.input;
    // Reading oral questions must keep the native teaching view valid for narration playback.
    const readClassroom=async(id,read)=>{
      owned(id);
      const saved=await snapshot.prepare();
      const result=await read();
      owned(id);
      await snapshot.verifyTeachingSource(workspace);
      const current=snapshot.teachingSnapshot(workspace);
      if(current.sessionId!==saved.sessionId||current.revision!==saved.revision||current.sha256!==saved.sha256)
        throw Error('课件已变化，请重新打开教学流程');
      return result;
    };
    return new domain.CoursewareClassroomCoordinator({...savedClassroom,
      getSessionId:()=>isCurrent()?sessionId:null,assertOwned:owned,writeNative:writeClassroom,
      openProject:id=>readClassroom(id,()=>savedClassroom.openProject(id)),
      refreshNative:(id,projectId)=>readClassroom(id,()=>savedClassroom.refreshNative(id,projectId)),
    });
  })();
  const handler = domain.createNativeTeachingHandler({
    teaching,tts,media,editorImages,
    embeddedMedia:(operation,args,context)=>editor.usesEmbeddedTeaching()?(async()=>{
      const view=(await nativeRoute('open',{},context.page))?.value;
      if(!view||args.viewId!==view.viewId||args.expectedTeachingRevision!==view.project.teachingRevision)throw Error('原生教学页已变化');
      if(operation==='media:list'){
        const embedded=(await nativeRoute(operation,args,context.page))?.value?.embedded??[];
        try{auth.getCoursewarePrincipal();}
        catch(error){if(error.message==='COURSEWARE_MEDIA_AUTH_REQUIRED')return embedded;throw error;}
        const pending=await Promise.all(['music','video'].map(kind=>slotService(kind).context(view,false)));
        const latest=(await nativeRoute('open',{},context.page))?.value;
        if(JSON.stringify(latest)!==JSON.stringify(view))throw Error('原生教学页已变化');
        return [...embedded,...pending.flatMap(({jobs})=>jobs.filter(job=>job.pageNumber===context.page)
          .map(job=>({...job,title:job.kind==='music'?'待采纳音乐':'待采纳视频',model:'generated',inPage:false})))];
      }
      if(operation==='media:adopt'){
        if(!['music','video'].includes(args.kind)||typeof args.intentId!=='string'||!/^[\w.-]{1,128}$/.test(args.intentId))
          throw Error('素材任务无效');
        const result=await dispatch.nativeChatSlot(args.kind,'courseware_media_refresh',{pageNumber:context.page,intentId:args.intentId,adoptOnly:true},
          {projectId:`office-${domain.jobIdFor(workspace,sourcePath)}`,sourceSha256:view.project.source.sha256},isCurrent);
        if(!result.saved)throw Error('素材任务尚未完成，请稍后刷新再采纳');
        return (await nativeRoute('open',{},context.page))?.value;
      }
      const result=await embeddedAudio.execute(operation,args,context.page,view);
      if(operation==='tts:adopt')return persistEmbeddedAudio(context.page,view.pageId,isCurrent);
      return result;
    })():undefined,
    sessionId:()=>isCurrent()?sessionId:null,
    context:async()=>{owned(sessionId);return editor.getContext();},
    ensureSaved:async()=>{owned(sessionId);await snapshot.prepare();owned(sessionId);},
    classroom:{
      open:async input=>(await classroom()).open(input),
      write:async input=>(await classroom()).write(input),
      image:async input=>(await classroom()).image(input),
      reference:async input=>(await classroom()).reference(input),
      previewAudio:async input=>(await classroom()).previewAudio(input),
      openNative:async (...args)=>(await classroom()).openNative(...args),
    },
    assessmentContext:async view=>{
      owned(sessionId);const context=await core.call('courseware.project.context',{sessionId,projectId:view.project.projectId});owned(sessionId);
      const ids=domain.assessmentPageIds(context,view.project);
      const current=ids.has(view.pageId)||view.teaching?.pageType==='quiz';
      const isOralQuestion=action=>action.type==='interaction_checkpoint'&&action.checkpointKind==='chapter_summary';
      const embedded=!current&&view.project.pages.find(page=>page.pageId===view.pageId)?.actions.some(isOralQuestion);
      if(current||embedded||view.teaching?.pageType!=='interactive')return {current,embedded};
      // Scene questions can be saved in the classroom even when the teaching page has no actions.
      const {projectId,source,teachingRevision}=view.project;
      const saved=await core.call('courseware.classroom.get',{sessionId,projectId});owned(sessionId);
      const scene=saved.classroom?.scenes[view.pageNumber-1];
      return {current,embedded:saved.projectId===projectId&&saved.sourceRevision===source.revision&&
        scene?.metadata?.nativePageId===view.pageId&&scene.metadata.nativeTeachingRevision===teachingRevision&&
        Boolean(scene.actions?.some(isOralQuestion))};
    },
  });
  const dispatch=async payload=>{
    owned(sessionId);
    if(payload?.operation==='lesson:prepare'){
      if(!editor.usesEmbeddedTeaching())return {continuous:false};
      const {sourceSha256}=payload.args??{};
      if(typeof sourceSha256!=='string'||sourceSha256!==editor.sourceHash())return {continuous:false};
      const view=await handler({...payload,operation:'open',args:{}});
      const project=view?.project;
      if(!domain.isCoursewareProject(project)||project.source.sha256!==sourceSha256||view.assessment||view.embeddedAssessment||
        view.nativeDraft?.draft||project.pages.some(page=>page.actions.some(action=>action.type==='interaction_checkpoint')))
        return {continuous:false};
      const identity={sessionId,projectId:project.projectId};
      const context=await core.call('courseware.project.context',identity);
      if(domain.assessmentPageIds(context,project).size||context.teachingRequirements?.some(page=>['quiz','interactive','pbl'].includes(page.teaching?.pageType)))
        return {continuous:false};
      for(let index=0;index<project.pages.length;index+=8){
        const drafts=await Promise.all(project.pages.slice(index,index+8).map(({pageId})=>
          core.call('courseware.teachingDraft.get',{...identity,pageId})));
        owned(sessionId);
        if(drafts.some(result=>result?.draft!==null))return {continuous:false};
      }
      owned(sessionId);
      const status=editor.status();
      return {continuous:status.nativeTeaching&&!status.dirty&&!status.saving&&editor.sourceHash()===sourceSha256};
    }
    const result=await handler(payload);
    if(!result?.project||!domain.isCoursewareProject(result.project)||result.assessment||result.embeddedAssessment)return result;
    const savedClassroom=await core.call('courseware.classroom.get',{sessionId,projectId:result.project.projectId}).catch(()=>undefined);
    owned(sessionId);
    return {...result,savedClassroom};
  };
  dispatch.writeClassroom=writeClassroom;
  const online = new domain.CoursewareOnlinePreparation({
    editor: {sourceAdoptionSnapshot: snapshot.teachingSnapshot, verifyTeachingSource: snapshot.verifyTeachingSource},
    auth, getHost: () => core, getWorkspace: async () => workspace,
    getSessionId: () => isCurrent() ? sessionId : null, assertOwned: owned,
  });
  dispatch.prepareTeamSource=async projectId=>{
    owned(sessionId);
    await snapshot.prepare();
    owned(sessionId);
    const review=await online.review(sessionId,projectId,true,true);
    try { return await online.confirm(review.reviewId); }
    finally { online.cancel(review.reviewId); }
  };

  dispatch.imagePrepare=async input=>{owned(sessionId);await snapshot.prepare();owned(sessionId);return images.prepare({...input,sessionId});};
  dispatch.imageApprove=async reviewId=>{owned(sessionId);return images.approve(reviewId);};
  dispatch.imageClear=()=>images.clear();
  dispatch.imageMetadata=()=>images.metadata(workspace);
  dispatch.imageLoad=(assetId,command)=>images.load(assetId,workspace,command);
  dispatch.fadeContext=async(context,canDispatch)=>{owned(sessionId);try{await snapshot.prepare();owned(sessionId);}catch(error){if(!isCurrent()||!canDispatch())throw error;return {...context,capabilities:context.capabilities.filter(item=>item.name!=='set_slide_fade')};}return fade.context(sessionId,context,canDispatch);};
  dispatch.fadeExecute=(command,canDispatch)=>fade.execute(sessionId,command,canDispatch);
  dispatch.clearFade=()=>fade.clear();
  dispatch.invalidateFade=()=>fade.invalidate();
  dispatch.stagePageFade=async(canDispatch=()=>true)=>{
    const check=()=>{owned(sessionId);if(!canDispatch())throw Error('候选生成已取消');};
    const controller=new AbortController();
    const timer=setInterval(()=>{try{check();}catch(error){controller.abort(error);}},100);
    const deadline=setTimeout(()=>controller.abort(Error('候选生成超时')),180000);
    try{check();await snapshot.prepare();check();
    return await teaching.withSaved(sessionId,async(host,jobId,saved,editorContext,_id,parseOutput)=>{
      const {project}=await host.call('courseware.project.openSaved',{sessionId,jobId});
      if(!domain.isCoursewareProject(project)||project.source.sha256!==saved.sha256)throw Error('课件版本已改变');
      const page=project.pages[(editorContext.page??0)-1];if(!page||page.locked)throw Error('当前页面不存在或已锁定');
      const {text}=await host.call('courseware.pageText',{sessionId,jobId,pageNumber:editorContext.page});
      if(typeof text!=='string'||text.length>32000)throw Error('当前页面文字无效');
      const baseline={projectId:editorContext.projectId,documentId:editorContext.documentId,sessionId:editorContext.sessionId,editGeneration:editorContext.editGeneration,
        coursewareProjectId:project.projectId,pageId:page.pageId,sourceRevision:project.source.revision,sourceSha256:saved.sha256,
        teachingRevision:project.teachingRevision,contentSha256:domain.candidateHash(text).slice(7)};
      const current=async()=>{
        check();await teaching.assertCurrent(saved,editorContext,sessionId,host);
        const latest=await host.call('courseware.project.get',{sessionId,projectId:project.projectId});
        await teaching.assertCurrent(saved,editorContext,sessionId,host);check();
        if(JSON.stringify(latest.project)!==JSON.stringify(project))throw Error('教学或页面状态已改变');
        return {projectId:project.projectId,documentId:editorContext.documentId,pageId:page.pageId,sourceRevision:project.source.revision,
          sourceHash:`sha256:${saved.sha256}`,teachingRevision:project.teachingRevision,contentHash:domain.candidateHash(text),clean:true,readOnly:false,manualLocked:false};
      };
      const generationBaseline=await current();
      return domain.stagePageFadeCandidate({host,sessionId,jobId,sourcePath:saved.path,baseline,generationBaseline,pageText:text,current,parseOutput,signal:controller.signal});
    },controller.signal);
    }finally{clearInterval(timer);clearTimeout(deadline);}
  };
  dispatch.writePageNarration=async(instruction,canDispatch=()=>true)=>{
    if(typeof instruction!=='string'||!instruction.trim()||instruction.length>8000)throw Error('讲解词要求无效');
    const coordinator=await candidateTools();
    const valid=()=>isCurrent()&&canDispatch();
    const context=await coordinator.execute(sessionId,'ppt_get_narration_context',{},valid);
    if(!context.capabilities.includes('page-narration'))throw Error('当前页面没有可用于生成讲解词的文字');
    const result=await coordinator.execute(sessionId,'ppt_propose_page_narration',{kind:'page-narration',baseline:context.baseline,instruction},valid);
    return {...result,sidebarHint:'教学侧栏如仍显示旧内容，请检查未保存的草稿后点击“刷新”。'};
  };
  dispatch.readText=async()=>{owned(sessionId);const result=await editor.readText();owned(sessionId);return result;};
  dispatch.runCandidateTool=async(name,args,canDispatch)=>(await candidateTools()).execute(sessionId,name,args,()=>isCurrent()&&canDispatch());
  dispatch.visualReview=async(action,input)=>{
    owned(sessionId);
    if(!visuals||!style||!locks)throw Error('只读课件渲染不可用');
    if(action==='clear'){visuals.clear();style.clearReview();return {ok:true};}
    if(action==='visual-approve')return visuals.approve({reviewId:input.reviewId});
    if(action==='style-approve')return style.approve({reviewId:input.reviewId,pageIds:input.pageIds});
    await snapshot.prepare();owned(sessionId);
    if(action==='visual-prepare')return visuals.prepare({sessionId});
    if(action==='style-prepare')return style.prepare({sessionId,candidateId:input.candidateId});
    if(action==='locks-read'||action==='locks-set'){
      const view=await teaching.open(sessionId);
      const baseline={viewId:view.viewId,expectedTeachingRevision:view.project.teachingRevision};
      if(action==='locks-read')return locks.read(baseline);
      if(input.pageId!==view.pageId||input.sourceSha256!==view.project.source.sha256)throw Error('图片锁定页面已变化');
      return locks.set({...baseline,expectedLockRevision:input.revision,objectId:input.objectId,locked:input.locked});
    }
    throw Error('无效课件审阅操作');
  };
  dispatch.syncAnimations=async(sourceSha256,selected,valid,onFindings)=>{
    if (!valid() || editor.sourceHash()!==sourceSha256 || editor.status().dirty || editor.status().saving) throw Error('请保存并读取当前课件版本');
    const state=await agents.get(sessionId);
      let frozenPage, syncedSha256;
      try{
        return await state.workflow.media.repairEmbeddedSpeechAnimations(sessionId,sourceSha256,selected,valid,async (projectId,outputSha256)=>{
          const binding={projectId,sourceSha256};
          const context='courseware_media_context';
          const audio=await dispatch.nativeChatAudio(context,{},binding,valid);
          const music=await dispatch.nativeChatSlot('music',context,{},binding,valid);
          const video=await dispatch.nativeChatSlot('video',context,{},binding,valid);
          if([audio,music,video].some(media=>media.jobs?.length||media.unresolvedOriginals?.length))
            throw Error('请先处理进行中的媒体任务，再同步原生动画');
          const current=await editor.getContext();
          assertEmbeddedSource(binding,valid);
          await editor.freezeForSourceAdoption({...editor.binding(),sha256:sourceSha256},current);
          frozenPage=current.page;
          syncedSha256=outputSha256;
        },onFindings);
      }finally{
        if(frozenPage!==undefined&&isCurrent()){
          const actual=domain.sourceHash(await domain.readLiveSource(workspace,sourcePath));
          if(actual!==sourceSha256&&actual!==syncedSha256)throw Error('课件文件已变化，请重新打开');
          await editor.reopenAfterAdoption(sourcePath,frozenPage,undefined,actual);
        }
      }
  };
  dispatch.generateNativeNarration=async(input,canDispatch,readTurnId)=>{
    const {pageNumbers,sourceSha256,instruction,repairRequiredTeaching,repairObjectsOnly,speechCount,replaceExistingSpeech}=input;
    if(Object.keys(input).some(key=>!['pageNumbers','sourceSha256','instruction','repairRequiredTeaching','repairObjectsOnly','speechCount','replaceExistingSpeech'].includes(key))||
      typeof sourceSha256!=='string'||!/^[a-f0-9]{64}$/u.test(sourceSha256)||
      repairRequiredTeaching!==undefined&&typeof repairRequiredTeaching!=='boolean'||
      repairObjectsOnly!==undefined&&typeof repairObjectsOnly!=='boolean'||
      repairObjectsOnly===true&&repairRequiredTeaching!==true||
      replaceExistingSpeech!==undefined&&(typeof replaceExistingSpeech!=='boolean'||repairRequiredTeaching)||
      speechCount!==undefined&&(!Number.isSafeInteger(speechCount)||speechCount<1||speechCount>100||repairRequiredTeaching)||
      typeof instruction!=='string'||!instruction.trim()||instruction.length>8000||
      !Array.isArray(pageNumbers)||!pageNumbers.length||pageNumbers.length>5||new Set(pageNumbers).size!==pageNumbers.length||
      pageNumbers.some(page=>!Number.isSafeInteger(page)||page<1||page>100))throw Error('请提供已确认的教学页码和课件版本');
    const valid=()=>isCurrent()&&canDispatch();
    const check=()=>{owned(sessionId);if(!valid())throw Error('教学会话已改变');};
    check();
    const initial=editor.status();
    if(!initial.nativeTeaching||initial.dirty||initial.saving||editor.sourceHash()!==sourceSha256)throw Error('请先保存原生课件，再读取最新教学状态');
    const before=await domain.readLiveSource(workspace,sourcePath);
    check();
    if(domain.sourceHash(before)!==sourceSha256)throw Error('课件文件已变化');
    const state=await agents.get(sessionId);
    // Background editor switches must not discard verified evidence for this session.
    const narrationCache=state.narrationCache??=new Map();
    const selected=[...pageNumbers].sort((a,b)=>a-b);
    let repairFindings=[],source=sourceSha256;
    if(repairRequiredTeaching===true&&!repairObjectsOnly&&editor.usesEmbeddedTeaching()){
      const synced=await dispatch.syncAnimations(sourceSha256,selected,valid,issues=>{repairFindings=issues.filter(issue=>selected.includes(issue.pageNumber));});
      if(synced?.saved && repairFindings.every(issue=>issue.code==='NATIVE_SPEECH_ANIMATION_MISSING')) return synced;
      source=editor.sourceHash();
    }
    const model=await state.resolveModel(),turnId=await readTurnId();
    if(!turnId)throw Error('请从当前课件对话发起修复');
    const generationEducation=await readGenerationEducation();
    const {task}=await core.call('courseware.task.get',{sessionId});
    const assertModel=async()=>{
      check();
      if(JSON.stringify(await state.resolveModel())!==JSON.stringify(model)||await readTurnId()!==turnId)throw Error('教学模型或当前对话已改变');
      if(JSON.stringify(await readGenerationEducation())!==JSON.stringify(generationEducation))throw Error('教学对象已改变，请重新生成讲解');
      check();
    };
    const retryStore=domain.nativeRepairStore(core,sourcePath,assertModel);
    let vectorSource;
    const canonicalRepair=repairRequiredTeaching===true&&!repairObjectsOnly
      ? (await core.call('courseware.project.get',{sessionId,projectId:`office-${domain.jobIdFor(workspace,sourcePath)}`})).project
      : undefined;
    const priorRepair=canonicalRepair?.source.sha256===source
      ? await retryStore.read(sessionId,canonicalRepair.projectId):undefined;
    const result=await domain.generateNativeNarration({
      teaching:{native:async(operation,args,page)=>{
        const captured=await editor.nativeTeachingRoute(operation,args,page,valid);
        if(!captured?.value)throw Error('此 PPTX 缺少原生教学对象数据');
        if(operation==='narration-context'){
          const project=captured.value.view?.project;
          if(project?.source?.sha256!==source){
            // An idle save may commit our previous page while the next page is generating.
            if(project?.source?.sha256!==editor.sourceHash())throw Error('原生教学课件版本已变化');
            source=project.source.sha256;
          }
          if(selected.at(-1)>project.pages.length)throw Error('所选页码超出已保存的课件');
          if(['plain','scene','import'].includes(task?.taskType)){
            const context=await core.call('courseware.project.context',{sessionId,projectId:`office-${domain.jobIdFor(workspace,sourcePath)}`});
            check();
            if(context.project?.source.sha256!==source||context.project.pages.length!==project.pages.length)
              throw Error('活动页绑定版本已变化，请重新读取教学状态');
            if(task.taskType==='plain' && selected.includes(page) && captured.value.evidence?.objects?.some(o=>o.kind==='shape'||o.kind==='group') &&
                 !editor.status().dirty && sourceSha256===source){
              vectorSource ??= Promise.all([domain.authoredVectorPages(before,selected).catch(()=>new Map()),domain.readNativeTeachingPackage(before)]);
              const [vectors,native]=await vectorSource;
              const identity=native?.identity.pages[page-1];
              if(identity?.pageId===captured.value.view.pageId){
                const byId=new Map(identity.objects.map(o=>[o.logicalId,o]));
                for(const object of captured.value.evidence.objects){
                  const bound=byId.get(object.objectId),vector=vectors.get(page)?.get(bound?.sourceShapeId);
                  if(vector && vector.name===bound.sourceObjectName)object.authoredVector=vector;
                }
              }
            }
            const assessments=domain.assessmentPageIds(context,context.project);
            // Embedded Office IDs differ from the verified saved page IDs; bind by this checked page order.
            captured.value.view.assessment ||= assessments.has(context.project.pages[page-1].pageId);
          }
        }
        return captured;
      }},
      sessionId,selected,animationRepairs:repairFindings.flatMap(issue=>issue.animationRepair ? [{pageNumber:issue.pageNumber,...issue.animationRepair}] : []),instruction:repairFindings.length
        ? instruction+"\nSaved playback check findings (page data; correct these before speculative changes): "+JSON.stringify(repairFindings).slice(0,10000)
        : instruction,generationEducation,
      model,complete:state.complete,completeVision:state.complete,cache:narrationCache,
      canDispatch:valid,assertModel,repairRequiredTeaching,repairObjectsOnly,speechCount,
      preserveExistingSpeech:editor.usesEmbeddedTeaching()&&replaceExistingSpeech!==true,retryStore,turnId,progress:core.progress,document:sourcePath,
      persist:async()=>{
        await assertModel();
        const receipt=await editor.save();
        source=receipt.sha256;
        await assertModel();
      },
    });
    if(priorRepair&&result.applied){
      const completed=new Set(result.savedPages.filter(page=>!page.retained)
        .map(page=>canonicalRepair.pages[page.pageNumber-1]?.pageId));
      const failures=Object.fromEntries(Object.entries(priorRepair.failures).filter(([id])=>!completed.has(id)));
      if(Object.keys(failures).length<Object.keys(priorRepair.failures).length)
        await retryStore.write(sessionId,canonicalRepair.projectId,priorRepair,failures);
    }
    return {...result,sourceSha256:source};
  };
  dispatch.importNativeMaterials=async(value,canDispatch,verifyInline,plan)=>{
    const valid=()=>isCurrent()&&canDispatch();
    const check=()=>{owned(sessionId);if(!valid())throw Error('教学会话已改变');};
    check();
    const status=editor.status();
    if(!editor.usesEmbeddedTeaching()||!status.nativeTeaching||status.dirty||status.saving||
        editor.sourceHash()!==value.sourceSha256)throw Error('请保存已导入的课件，再读取最新教学状态');
    return domain.importNativeMaterials({
      value,check,verifyInline,plan,generationEducation:plan?await readGenerationEducation():undefined,
      native:(operation,args,page)=>editor.nativeTeachingRoute(operation,args,page,valid),
      read:sourceId=>core.call('courseware.material.read',{sessionId,sourceId}),
      persist:async()=>{check();const receipt=await editor.save();check();return receipt;},
    });
  };
  dispatch.nativeChatAudio=async(name,input,binding,canDispatch)=>{
    const valid=()=>isCurrent()&&canDispatch();
    const check=()=>{if(!valid())throw Error('教学会话已改变');};
    const assertSaved=()=>{
      check();
      const status=editor.status();
      if(!editor.usesEmbeddedTeaching()||!status.nativeTeaching||status.dirty||status.saving)
        throw Error('请先保存当前原生课件，再继续处理配音');
    };
    assertEmbeddedSource(binding,valid);
    const pageIds=new Map();
    return domain.nativeChatAudio(name,input,binding,{
      check,
      open:async page=>{
        assertSaved();
        const view=(await editor.nativeTeachingRoute('open',{},page,valid))?.value;
        if(!view)throw Error('此 PPTX 缺少原生教学数据');
        pageIds.set(page,view.pageId);
        return view;
      },
      execute:async(operation,args,page,view)=>{
        assertSaved();
        if (['write','tts:submit','tts:adopt'].includes(operation)) {
          const bytes=await domain.readLiveSource(workspace,sourcePath);
          assertSaved();
          if (domain.sourceHash(bytes)!==view.project.source.sha256) throw Error('原生课件文件已变化，请重新打开课件');
        }
        return operation==='write'?editor.nativeTeachingRoute(operation,args,page,valid):
          embeddedAudio.execute(operation,args,page,view,()=>valid()&&!editor.status().dirty&&!editor.status().saving);
      },
      persist:page=>persistEmbeddedAudio(page,pageIds.get(page),valid),
    });
  };
  dispatch.nativeChatSlot=async(kind,name,input,binding,canDispatch)=>{
    const valid=()=>isCurrent()&&canDispatch();
    const statusOnly=name==='courseware_media_context';
    const video=kind==='video', label=video?'视频':'音乐';
    const page=statusOnly?1:Number(input.pageNumber);
    const route=async(operation,args,pageNumber)=>{
      assertEmbeddedSource(binding,valid);
      if(operation==='adopt-audio'||operation==='write'){
        const bytes=await domain.readLiveSource(workspace,sourcePath);
        assertEmbeddedSource(binding,valid);
        if(domain.sourceHash(bytes)!==binding.sourceSha256)throw Error('原生课件文件已变化，请重新打开课件');
      }
      const response=await editor.nativeTeachingRoute(operation,args,pageNumber,valid);
      if(operation!=='write')return response;
      if(!response?.value?.pageId)throw Error('编辑器未确认换词后的音乐位置');
      const updated=await persistEmbeddedAudio(pageNumber,response.value.pageId,valid);
      binding={...binding,sourceSha256:updated.project.source.sha256};
      return {value:updated};
    };
    const view=(await route('open',{},page))?.value;
    if(!view||view.project.source.sha256!==binding.sourceSha256||view.pageNumber!==page)
      throw Error(`原生${label}所在的课件页已变化，请重新读取教学状态`);
    const service=slotService(kind);
    if(statusOnly){
      const result=await service.context(view,input.kind===kind);
      assertEmbeddedSource(binding,valid);
      return result;
    }
    const result=await service.execute(input,name==='courseware_media_prepare',view,route,valid);
    if(!result.applied)return result;
    if(!valid())throw Error('教学会话已改变');
    const receipt=await editor.save();
    const bytes=await domain.readLiveSource(workspace,sourcePath);
    const saved=await domain.readNativeTeachingPackage(bytes);
    const clipType=video?'video_clip':'audio_clip', assetField=video?'videoAssetId':'audioAssetId';
    if(!valid()||domain.sourceHash(bytes)!==receipt.sha256||editor.sourceHash()!==receipt.sha256||
        saved?.documentId!==view.project.projectId||saved.pages[page-1]?.pageId!==view.pageId||
        !saved.media.some(asset=>asset.id===result.assetId&&asset.mimeType===(video?'video/mp4':'audio/mpeg'))||
        !saved.pages[page-1].actions.some(action=>action.id===result.job.actionId&&action.type===clipType&&action[assetField]===result.assetId))
      throw Error(`${label}写入后未能在保存的课件中核对，请重新打开课件`);
    return {...result,saved:true,...(video?{videoReady:!saved.pages.some(row=>row.actions.some(action=>action.type==='video_slot'))}:{}),
      state:'adopted',sourceSha256:receipt.sha256,teachingRevision:saved.revision};
  };
  dispatch.insertNativeActivity=async(args,binding,afterPage,canDispatch,review)=>{
    const valid=()=>isCurrent()&&canDispatch();
    const check=()=>{if(!valid())throw Error('教学会话已改变');};
    assertEmbeddedSource(binding,valid);
    const native=(operation,args,page)=>editor.nativeTeachingRoute(operation,args,page,valid);
    const view=(await native('open',{},afterPage))?.value;
    if(view?.pageId!==args.afterPageId||view.project.source.sha256!==binding.sourceSha256)
      throw Error('活动插入位置已变化，请刷新课件');
    const result=await domain.insertNativeActivity({
      teaching:{native:async(operation,args,page)=>{
        assertEmbeddedSource(binding,valid);
        return native(operation,args,page);
      }},
      view,args,check,review,
    });
    if(!result.applied||result.reused)return result;
    check();
    const receipt=await editor.save();
    const bytes=await domain.readLiveSource(workspace,sourcePath);
    check();
    const saved=await domain.readNativeTeachingPackage(bytes);
    const page=saved?.pages[afterPage], unit=saved?.enrichment?.plan?.units.find(unit=>unit.id===args.unitId);
    if(domain.sourceHash(bytes)!==receipt.sha256||page?.pageId!==result.pageId||
        !page.actions.some(action=>action.id===result.activityId)||unit?.activityId!==result.activityId||
        unit.kind==='quiz'&&!saved.assessments?.[result.pageId])
      throw Error('活动保存结果无法验证，请重新读取课件');
    return {...result,saved:true,sourceSha256:receipt.sha256};
  };
  let reviewedCandidate;
  dispatch.copyProject=async(exportId)=>{owned(sessionId);await snapshot.prepare();owned(sessionId);return teaching.copyProject(sessionId,exportId);};
  dispatch.openTeaching=async()=>{owned(sessionId);await snapshot.prepare();owned(sessionId);return teaching.open(sessionId);};
  dispatch.previewNotes=async()=>{owned(sessionId);await snapshot.prepare();return teaching.importCurrentPageNotes(sessionId);};
  dispatch.saveImportedNarration=async args=>{
    owned(sessionId);
    if((await teaching.draft({viewId:args.viewId},false)).draft)throw Error('请先处理当前页的教学草稿');
    return teaching.update(args,false);
  };
  dispatch.reviewPptxCandidate=async candidateId=>{owned(sessionId);await snapshot.prepare();owned(sessionId);reviewedCandidate=await teaching.reviewPptxCandidate({sessionId,candidateId});return reviewedCandidate;};
  dispatch.previewPptxCandidate=async reviewId=>{owned(sessionId);return teaching.previewPptxCandidate(reviewId);};
  dispatch.rejectPptxCandidate=async reviewId=>{owned(sessionId);return teaching.rejectPptxCandidate(reviewId);};
  dispatch.adoptPptxCandidate=async(reviewId,effectBindings)=>{owned(sessionId);if(reviewedCandidate?.reviewId!==reviewId||reviewedCandidate.projectId.startsWith('portable-'))throw Error('当前候选无法安全采用');await snapshot.prepare();owned(sessionId);await adoption.adopt(reviewId,async()=>{owned(sessionId);await editor.reopenAfterAdoption(sourcePath,adoptionPage);owned(sessionId);},effectBindings);reviewedCandidate=undefined;};
  return dispatch;
}
