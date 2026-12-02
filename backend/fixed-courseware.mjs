import {randomUUID} from 'node:crypto';

export function fixedCourseware({domain,core,auth,outputDirectory,sessionOf,getState,assertIdle}) {
  let selection;
  let publishing=false;
  const requireSelection=(input,phase)=>{
    if(!selection||selection.sessionId!==input.sessionId||selection.id!==input.id||selection.phase!==phase)
      throw Error('固定课堂版本已切换，请重新构建');
    return selection;
  };
  const warningCodes=diagnostics=>[...new Set(diagnostics.filter(item=>(item.severity??'warning')==='warning').map(item=>item.code))];
  const build=async(input,current,codes)=>{
    const assertOwner=async()=>{
      current.abort.signal.throwIfAborted();
      if(selection!==current)throw Error('固定课堂版本已切换');
      await assertIdle(await sessionOf(input.sessionId));
    };
    try{
      const session=await sessionOf(input.sessionId),state=await getState(session.id);
      const result=await state.narration.withSaved(session.id,undefined,async saved=>{
        if(saved.project.teachingRevision!==current.teachingRevision||saved.project.source.sha256!==current.sourceSha256)
          throw Error('教学内容已变化，请重新读取');
        return domain.buildNativePlayback({sessionId:session.id,workspace:session.projectPath,saved,reviewedWarningCodes:codes,assertOwner,
          outputDirectory,signal:current.abort.signal,snapshot:current.snapshot,rememberSnapshot:snapshot=>{current.snapshot=snapshot;}});
      });
      await assertOwner();
      Object.assign(current,{phase:'ready',snapshot:result.snapshot,build:result.build});
      return {id:current.id,status:'ready',snapshotId:result.snapshot.snapshotId,buildId:result.build.buildId};
    }catch(error){
      const diagnostics=error?.diagnostics;
      if(current.snapshot&&error?.code==='CONTENT_REVIEW_REQUIRED'&&Array.isArray(diagnostics)&&warningCodes(diagnostics).length&&!diagnostics.some(item=>item.severity==='error')){
        await assertOwner();
        Object.assign(current,{phase:'review',diagnostics});
        return {id:current.id,status:'review',diagnostics};
      }
      throw error;
    }finally{
      if(selection===current&&current.phase==='busy')selection=undefined;
    }
  };
  const recover=async(input,principal)=>{
    const {sessionId,intentId}=input, key={sessionId,principalKey:principal.key};
    const {intent}=await core.call('courseware.fixedShare.get',key);
    principal.assertCurrent();
    if(!intent||intent.intentId!==intentId)throw Error('团队共享状态已变化，请刷新');
    await auth.coursewareMedia.queryFixedBuildPublication(intent.selection,undefined,intent.receiptAware?intentId:undefined);
    principal.assertCurrent();
    return core.call('courseware.fixedShare.complete',{...key,intentId});
  };
  return async input=>{
    const {sessionId,action}=input;
    if(action==='build'){
      if(selection?.phase==='busy')throw Error('已有固定课堂正在构建');
      selection?.abort.abort();
      selection={sessionId,id:randomUUID(),phase:'busy',abort:new AbortController(),teachingRevision:input.teachingRevision,sourceSha256:input.sourceSha256};
      return build(input,selection,[]);
    }
    if(action==='approve'){
      const current=requireSelection(input,'review'),codes=warningCodes(current.diagnostics);
      if(!Array.isArray(input.codes)||input.codes.length!==codes.length||new Set(input.codes).size!==codes.length||codes.some(code=>!input.codes.includes(code)))
        throw Error('请确认全部转换警告');
      current.phase='busy';
      return build(input,current,codes);
    }
    if(action==='cancel'){
      if(selection?.sessionId===sessionId&&(!input.id||selection.id===input.id)){
        selection.abort.abort();selection=undefined;
      }
      return {canceled:true};
    }
    if(action==='play'){
      const current=requireSelection(input,'ready');
      const files=await domain.openCoursewareBuildFiles(current.build.directory,current.build.buildId);
      requireSelection(input,'ready');
      return {fixedBuildId:current.build.buildId,readPackage:files.packageBytes,readAsset:files.assetBytes,
        assertCurrent:()=>{if(current.abort.signal.aborted)throw Error('固定课堂预览已关闭');}};
    }
    if(!['share','share-status','share-recover'].includes(action))throw Error('无效固定课堂操作');
    const principal=auth.getCoursewarePrincipal(),key={sessionId,principalKey:principal.key};
    if(action==='share-status'){
      const result=await core.call('courseware.fixedShare.get',key);
      principal.assertCurrent();
      return result;
    }
    if(publishing)throw Error('正在处理团队共享，请稍后重试');
    publishing=true;
    let intent;
    try{
      if(action==='share-recover')return await recover(input,principal);
      const {teamProjectId,channel}=input;
      if(typeof teamProjectId!=='string'||!(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(teamProjectId))||!['shared','formal'].includes(channel))throw Error('团队项目或发布频道无效');
      const current=requireSelection(input,'ready'),{snapshot,build}=current;
      const check=async()=>{
        principal.assertCurrent();
        requireSelection(input,'ready');
        await assertIdle(await sessionOf(sessionId));
        principal.assertCurrent();
        requireSelection(input,'ready');
      };
      await check();
      const {task}=await core.call('courseware.task.get',{sessionId});
      if(!task||task.teamProjectId&&task.teamProjectId!==teamProjectId)throw Error('当前课件已绑定其他团队项目');
      const upload=await domain.openCoursewareBuildUpload(build.directory,build.buildId);
      await check();
      ({intent}=await core.call('courseware.fixedShare.prepare',{...key,receiptAware:true,selection:{projectId:snapshot.projectId,
        snapshotId:snapshot.snapshotId,buildId:build.buildId,manifestSha256:upload.manifestHash,teamProjectId,channel}}));
      await check();
      await auth.coursewareMedia.uploadAndPublishFixedBuild(teamProjectId,snapshot.snapshotId,build.buildId,upload,channel,current.abort.signal,intent.intentId);
      principal.assertCurrent();
      return await core.call('courseware.fixedShare.complete',{...key,intentId:intent.intentId});
    }catch(error){
      if(intent)throw Error('团队共享结果待确认，请先查询原记录',{cause:error});
      throw error;
    }finally{publishing=false;}
  };
}
