import test from'node:test';import assert from'node:assert/strict';import{mkdtemp,readFile,writeFile}from'node:fs/promises';import{join}from'node:path';import{setTimeout as delay}from'node:timers/promises';import{startServer}from'./server.mjs';import{root}from'./core.mjs';
import {createHash} from 'node:crypto';
import JSZip from './node_modules/jszip/lib/index.js';
import {packNativeTeachingPptx,syncSpeechAnimations} from '../.tools/business/pptx-worker/authoring.mjs';
import {CoursewareTurnContinuation,coursewareStatusSummary,readNativeTeachingPackage,refreshNativeMaicClassroom} from './domain.mjs';

test('new PPTX import keeps embedded narration and audio when reopening the classroom', async t => {
 const directory=await mkdtemp(join(root,'.tools/results/embedded-classroom-'));
 const app=await startServer({port:0,directory});
 t.after(()=>app.close());
 const post=async(path,input)=>{
  const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
  const result=await response.json();
  assert.equal(response.status,200,JSON.stringify(result));
  return result;
 };
 const sourceZip=await JSZip.loadAsync(await readFile(join(root,'fixtures/demo.pptx')));
 const slidePart='ppt/slides/slide2.xml';
 const slide=await sourceZip.file(slidePart).async('string');
 const groupId='777';
 const groupHeader=`<p:nvGrpSpPr><p:cNvPr id="${groupId}" name="Teaching group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
  <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="9144000" cy="9144000"/>
  <a:chOff x="0" y="0"/><a:chExt cx="9144000" cy="9144000"/></a:xfrm></p:grpSpPr>`;
 sourceZip.file(slidePart,slide.replace(/<p:sp>.*?<\/p:sp>/u,shape=>`<p:grpSp>${groupHeader}${shape}</p:grpSp>`));
 const source=await sourceZip.generateAsync({type:'nodebuffer'});
 const pptx=await packNativeTeachingPptx({source,title:'Embedded narration',generation:{},
  pages:[1,2,3].map(i=>({pageId:`page-${i}`,narration:i===2?'保留原稿讲解':`原稿第 ${i} 页`,actions:[]}))});
 const zip=await JSZip.loadAsync(pptx);
 const name='customXml/deckwise-native.xml';
 const xml=await zip.file(name).async('string');
 const carrier=JSON.parse(xml.slice(xml.indexOf('>')+1,xml.lastIndexOf('<')));
 const durationMs=2600, samples=durationMs*8;
 const wav=Buffer.alloc(44+samples*2);
 wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
 wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
 wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(samples*2,40);
 for(let i=0;i<samples;i++)wav.writeInt16LE(Math.round(4000*Math.sin(2*Math.PI*340*i/8000)),44+i*2);
 const sha256=createHash('sha256').update(wav).digest('hex');
 const id=`tts-${sha256}`;
 for(const page of carrier.pages)Object.assign(page.actions[0],{audioAssetId:id,durationMs});
 carrier.media.push({id,sha256,mimeType:'audio/wav',byteLength:wav.length,durationMs,data:wav.toString('base64')});
 const group=carrier.identity.pages[1].objects.find(object=>object.sourceShapeId===groupId).logicalId;
 const target=carrier.identity.pages[1].objects.find(object=>object.sourceShapeId!==groupId).logicalId;
 carrier.pages[1].actions[0].visualCues=[
  {id:'spotlight',atMs:700,endMs:1300,effect:{type:'spotlight',elementId:target}},
  {id:'highlight',atMs:1450,endMs:2350,effect:{type:'highlight',elementIds:[group]}},
 ];
 const pack=async()=>{
  zip.file(name,`<teaching xmlns="urn:deckwise:native-teaching:1">${JSON.stringify(carrier).replaceAll('&','&amp;').replaceAll('<','&lt;')}</teaching>`);
  return zip.generateAsync({type:'nodebuffer'});
 };
 const path=join(directory,'embedded.pptx');
 await writeFile(path,await pack());
 const {project}=await post('/api/project/create',{name:'导入内嵌讲解'});
 const open=async path=>{
  const {session:{id:sessionId}}=await post('/api/session/create',{projectPath:project.path,taskType:'import'});
  const {jobId}=await post('/api/import',{sessionId,path});
  let status;
  do{await delay(80);status=await post('/api/import/status',{jobId});}while(status.status==='RUNNING');
  assert.equal(status.status,'SUCCEEDED');
  await post('/api/import/open',{sessionId,jobId});
  return sessionId;
 };
 const sessionId=await open(path);
 const narration=await post('/api/teaching',{sessionId,action:'narration-context'});
 assert.equal(narration.pages[1].speeches[0].audioAssetId,id);
 assert.equal(narration.pages[1].audioReady,true);
 assert.deepEqual(narration.pages[1].effects,{highlight:[group],spotlight:[target],animation:[]});
 app.agents.auth.getCoursewarePrincipal=()=>({key:'a'.repeat(64),assertCurrent(){}});
 const media=await post('/api/teaching',{sessionId,action:'media-context'});
 assert.equal(media.playbackPreflight?.ready,true);
 assert.equal(media.playbackPreflight.sourceSha256,narration.sourceSha256);
 assert.equal(media.reviewPending,true);
 assert.equal(media.completion.ready,false,JSON.stringify(media.completion));
 assert.equal(media.completion.counts.audioReady,3);
 assert.equal(media.teachingReady,false);
 const {task:{importPath}}=await app.core.call('courseware.task.get',{sessionId});
 const owner={sessionId,sourcePath:importPath,projectId:carrier.documentId};
 const original=await readFile(importPath);
 const mark=async failures=>{
  const {revision}=await app.core.call('courseware.nativeRepairs.read',owner);
  return app.core.call('courseware.nativeRepairs.write',{...owner,expectedRevision:revision,failures});
 };
 await mark({[carrier.pages[1].pageId]:'上次原生动画修复中断'});
 const interrupted=await post('/api/teaching',{sessionId,action:'media-context'});
 assert.equal(interrupted.audioReady,true);
 assert.equal(interrupted.teachingReady,false);
 assert.deepEqual(interrupted.pages.map(page=>page.teachingReady),[true,false,true]);
 assert.equal(interrupted.completion.ready,false);
 assert.deepEqual(interrupted.completion.issues.filter(issue=>issue.code==='NARRATION_REPAIR_UNRESOLVED'),[{
  code:'NARRATION_REPAIR_UNRESOLVED',pageId:narration.pages[1].pageId,pageNumber:2,
  message:'上次原生动画修复中断',repair:'narration',repairable:true,
 }]);
 assert.deepEqual(await readFile(importPath),original);
 await mark({});
 assert.equal((await post('/api/teaching',{sessionId,action:'media-context'})).reviewPending,true);
 for(const action of ['initialize','open']){
  const {classroom}=await post('/api/classroom',{sessionId,action});
  const speech=classroom.scenes[1].actions.find(action=>action.type==='speech');
  assert.equal(speech?.text,'保留原稿讲解');
  assert.equal(speech.audioId,id);
  assert.equal(classroom.audioManifest.length,3);
  assert.deepEqual(await readFile(join(project.path,classroom.audioManifest[0].url)),wav);
 }
 const savedState=await app.agents.get(sessionId);
 await savedState.narration.withSaved(sessionId,undefined,async saved=>{
  const projectId=saved.project.projectId,jobId=saved.jobId;
  const seed=await app.core.call('courseware.classroom.source',{sessionId,projectId,jobId});
  const old=seed.classroom.scenes[0].actions.find(action=>action.type==='speech');
  const inserted={id:'inserted-speech',type:'speech',text:'先看这一张图。'};
  seed.project.pages[0].actions=[inserted,{id:old.id,type:'speech',text:old.text}];
  const {classroom}=await refreshNativeMaicClassroom({host:{call:async (method,args)=>{
   if(method==='courseware.classroom.source')return seed;
   assert.equal(method,'courseware.classroom.refresh');
   return args;
  }},sessionId,projectId,jobId,workspace:project.path,sourceBytes:saved.bytes});
  assert.deepEqual(classroom.scenes[0].actions.filter(action=>action.type==='speech').map(action=>action.id),[inserted.id,old.id]);
 });
 carrier.pages[1].actions[0].visualCues[0].effect.elementId=carrier.identity.pages[0].objects[0].logicalId;
 const stale=join(directory,'stale-target.pptx');
 const bytes=await pack();
 await writeFile(stale,bytes);
 const staleSession=await open(stale);
 const before=await post('/api/teaching',{sessionId:staleSession,action:'narration-context'});
 const issue=before.completion.issues.find(issue=>issue.code==='EFFECT_TARGET_MISSING');
 assert.equal(issue?.pageNumber,2);
 assert.equal(issue?.actionId,before.pages[1].speeches[0].actionId);
 assert.equal(before.audioReady,true);
 const blocked=await post('/api/teaching',{sessionId:staleSession,action:'media-context'});
 assert.equal(blocked.teachingReady,false);
 assert.equal(blocked.completion.ready,false);
 assert.equal(blocked.completion.issues.find(issue=>issue.code==='EFFECT_TARGET_MISSING')?.repairable,true);
 assert.equal(blocked.embeddedEditorRequired,undefined);
 assert.deepEqual(await readFile(stale),bytes);

 carrier.pages[1].actions[0].visualCues[0].effect.elementId=target;
 const unanimatedSlide=await zip.file(slidePart).async('string');
 const delayed=await syncSpeechAnimations({source:await pack(),pages:carrier.pages.map((_page,index)=>({
  objects:[{id:group,sourceShapeId:groupId}],
  actions:index===1?[{type:'speech',visualCues:[
   {atMs:500,endMs:1100,effect:{type:'element_animation',elementId:group,effect:'fadeIn'}},
  ]}]:[],
 }))});
 const delayedZip=await JSZip.loadAsync(delayed.pptx);
 zip.file(slidePart,(await delayedZip.file(slidePart).async('string')).replace(/<!--deckwise-speech-motion-v1:[^>]+-->/gu,''));
 carrier.pages[1].actions[0].visualCues.push(
  {id:'entrance',atMs:0,endMs:600,effect:{type:'element_animation',elementId:group,effect:'fadeIn'}},
 );
 const oralPage=carrier.pages[2];
 oralPage.actions.push({
  id:'oral-checkpoint',type:'interaction_checkpoint',checkpointId:'oral-checkpoint',checkpointKind:'chapter_summary',
  chapterId:oralPage.pageId,chapterTitle:'口头互动',question:oralPage.actions[0].text,
  referenceAnswer:{summary:'指一指图形的边。',keyPoints:['边']},
  context:{chapterSummary:'口头回顾',sourceSceneIds:[oralPage.pageId]},
 });
 const missing=join(directory,'missing-animation.pptx');
 const missingBytes=await pack();
 await writeFile(missing,missingBytes);
 const missingSession=await open(missing);
 const unavailable=await post('/api/teaching',{sessionId:missingSession,action:'media-context'});
 assert.equal(unavailable.playbackPreflight?.ready,false);
 const motionIssue=unavailable.playbackPreflight.issues.find(issue=>issue.code==='NATIVE_SPEECH_ANIMATION_MISSING');
 assert.ok(motionIssue,JSON.stringify(unavailable.playbackPreflight.issues));
 assert.match(motionIssue.message,/500 ms/);
 assert.equal(unavailable.teachingReady,false);
 assert.equal(unavailable.embeddedEditorRequired,undefined);
 assert.deepEqual(unavailable.completion.issues.filter(issue=>issue.code==='NATIVE_SPEECH_ANIMATION_MISSING')
  .map(({pageId,repair,repairable})=>({pageId,repair,repairable})),
  [{pageId:unavailable.pages[1].pageId,repair:'narration',repairable:true}]);
 assert.deepEqual(await readFile(missing),missingBytes);

 const playableSession=missingSession;
 const state=await app.agents.get(playableSession);
 // Keep this real Host/playback repair test offline; the independent semantic suite exercises the reviewer.
 state.workflow.contentReview=async (args,canDispatch)=>state.narration.withSaved(playableSession,canDispatch,async ({project})=>({
  phase:args.phase,sourceSha256:project.source.sha256,teachingRevision:project.teachingRevision,ready:true,applied:false,issues:[],
 }));
 const continuation=new CoursewareTurnContinuation();
 const tool='courseware_teaching_resume',call='resume';
 const details=unavailable;
 continuation.observe({
  message:{role:'assistant',content:[{type:'toolCall',name:tool,id:call,arguments:{}}]},
  toolResults:[{toolName:tool,toolCallId:call,details,content:[]}],
 });
 let repaired;
 const repairArgs={pageNumbers:[2],sourceSha256:unavailable.sourceSha256,
  instruction:'Restore saved native animation timing without changing speech.',repairRequiredTeaching:true};
 const response=await continuation.finish({message:{role:'assistant',content:[],stopReason:'stop'},toolResults:[]},{
  canWait:()=>true,execute:async(name,args)=>{
   const result=await state.workflow.execute(playableSession,name,args,()=>true);
   assert.ok(['courseware_media_context','courseware_content_review'].includes(name));
   return {details:result,content:[]};
  },
 });
 if (!response.includes('checks are complete')) {
   assert.match(response,/courseware_page_teaching_edit|NATIVE_SPEECH_ANIMATION_MISSING/);
   // The Pi tool call explicitly requests the native timing repair.
   repaired=await state.workflow.execute(playableSession,'courseware_playback_sync',{pageNumbers:[2],sourceSha256:unavailable.sourceSha256},()=>true);
   assert.equal(repaired.saved,true);
 }
 const recovered=await post('/api/teaching',{sessionId:playableSession,action:'media-context'});
 assert.equal(recovered.playbackPreflight?.ready,true,JSON.stringify(recovered));
 assert.notEqual(recovered.sourceSha256,unavailable.sourceSha256);
 const {task:{importPath:playablePath}}=await app.core.call('courseware.task.get',{sessionId:playableSession});
 const playableBytes=await readFile(playablePath);
 assert.deepEqual(await readNativeTeachingPackage(playableBytes),await readNativeTeachingPackage(missingBytes));
 assert.deepEqual(await readFile(missing),missingBytes);
 const previousZip=await JSZip.loadAsync(missingBytes), repairedZip=await JSZip.loadAsync(playableBytes);
 const previousParts=Object.values(previousZip.files).filter(part=>!part.dir);
 assert.deepEqual(Object.values(repairedZip.files).filter(part=>!part.dir).map(part=>part.name).sort(),previousParts.map(part=>part.name).sort());
 for (const part of previousParts) if (part.name!==slidePart)
  assert.deepEqual(await repairedZip.file(part.name).async('nodebuffer'),await part.async('nodebuffer'),part.name);
 const animations=await repairedZip.file(slidePart).async('string');
 assert.match(animations,/delay="500"/u);
 assert.match(animations,/deckwise-speech-motion-v1:/u);
 await assert.rejects(state.workflow.execute(playableSession,'courseware_narration_propose',repairArgs,()=>true),/课件文件已变化/);
 assert.deepEqual(await readFile(playablePath),playableBytes);
 const playable=await post('/api/teaching',{sessionId:playableSession,action:'media-context'});
 assert.equal(playable.playbackPreflight.ready,true,JSON.stringify(playable.completion));
 const reviewed=await post('/api/teaching',{sessionId:playableSession,action:'content-review',args:{phase:'submit'}});
 assert.equal(reviewed.phase,'submit');
 assert.equal(reviewed.ready,true);
 assert.equal(playable.completion.ready,false); // This test injects a read-only mock reviewer, so it has no persisted review receipt.
 assert.equal(playable.playbackPreflight.sourceSha256,recovered.sourceSha256);
 assert.deepEqual(playable.pages[1].effects,{highlight:[group],spotlight:[target],animation:[group]});
 const {classroom:refreshed}=await post('/api/classroom',{sessionId:playableSession,action:'open'});
 assert.deepEqual(refreshed.scenes[2].actions.map(action=>action.type),['speech','interaction_checkpoint']);
 assert.equal(refreshed.scenes[2].actions[0].audioId,id);

 if(process.env.DECKWISE_TEST_CLASSROOM_EFFECTS_BROWSER==='1'){
  const {chromium}=await import('../node_modules/playwright-core/index.mjs');
  const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
   const page=await browser.newPage({viewport:{width:1440,height:960}});
   const played=[];
   await page.exposeFunction('recordLessonAudio',audio=>played.push(audio));
   await page.addInitScript(()=>{
    const capture=event=>{
     const audio=event.currentTarget;
     if(audio.tagName==='AUDIO')void window.recordLessonAudio({time:audio.currentTime,duration:audio.duration});
    };
    const play=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(){
     this.addEventListener('ended',capture,true);
     return play.call(this);
    };
   });
   const {url}=await post('/api/editor/open',{sessionId:playableSession});
   await page.goto(url,{waitUntil:'domcontentloaded'});
   const office=app.agents.editor(playableSession);
   for(let deadline=Date.now()+60000;!office.status().nativeTeaching;){
    assert.ok(Date.now()<deadline&&!office.status().failure,JSON.stringify(office.status()));
    await delay(125);
   }
   await office.configurePage(2);
   const frame=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'));
   const panel=frame.locator('.deckwise-teaching-sidebar');
   try{
    await panel.getByRole('button',{name:'幻灯片放映',exact:true}).click({timeout:10000});
    await frame.waitForFunction(()=>window.Asc.editor.WordControl.m_oLogicDocument.Slides[1].timing.getAllAnimEffects()
     .some(effect=>!effect.isIdle()&&!effect.isAtEnd()),{},{timeout:10000});
    await frame.locator('[data-attention-kind="spotlight"]').waitFor({timeout:10000});
    await frame.locator('[data-attention-kind="highlight"]').waitFor({timeout:10000});
    assert.equal(await frame.locator('[data-attention-kind="spotlight"]').count(),0);
    assert.equal(await frame.locator('[data-attention-kind="highlight"]').getAttribute('data-object-id'),group);
    await panel.getByText('本页教学播放完成',{exact:true}).waitFor({timeout:10000});
    assert.ok(played.some(({time,duration})=>duration>=2.5&&Math.abs(time-duration)<0.1),JSON.stringify(played));
   }catch(error){
    throw Error((await panel.innerText())+'\n'+error.message,{cause:error});
   }
  }finally{await browser.close();}
  assert.deepEqual(await readFile(playablePath),playableBytes);
 }

 carrier.pages[1].actions[0].visualCues.pop();
 const originalOralActions=oralPage.actions;
 const checkpoint=originalOralActions.at(-1);
 oralPage.actions=[checkpoint];
 carrier.enrichment={schemaVersion:'deckwise-teaching-enrichment/1',
  originalPages:carrier.pages.map(({pageId},index)=>({pageId,pageNumber:index+1}))};
 const partial=join(directory,'partial-narration.pptx'),partialBytes=await pack();
 await writeFile(partial,partialBytes);
 const partialSession=await open(partial);
 const partialState=await app.agents.get(partialSession);
 const missingSpeech=await post('/api/teaching',{sessionId:partialSession,action:'media-context'});
 assert.ok(missingSpeech.completion.issues.some(issue=>issue.code==='NARRATION_MISSING'&&issue.pageNumber===3&&issue.repairable));
 const speech='看第三页的英文，preserved 表示这页被保留下来了。';
 const draft='看第三页的英文。';
 let draftAttempts=0, semanticReviews=0;
 partialState.complete=async({system,messages,data})=>{
  const input=JSON.parse(data??messages[0].content);
  let response;
  if(system.startsWith('Identify teaching objects'))response={summary:'The slide says Preserved third page.',issues:[],objects:input.objects.map(object=>({
   objectId:object.objectId,role:object.text||'decoration',aliases:object.text?[object.text]:[],text:object.text,teachingTarget:!!object.text,
  }))};
  else if(input.requestedPageNumbers){
   assert.deepEqual(input.requestedPageNumbers,[3]);
   response={goal:'Read an English phrase',pages:[{pageNumber:3,purpose:'Explain the word preserved',bridge:'Look at the third page',focus:'preserved'}]};
  }else if(input.reviewKind==='narration_semantics'){
   semanticReviews++;
   if(semanticReviews===1)response={issues:[{blockIndex:0,kind:'content',message:'Explain the word preserved'}]};
   else if(semanticReviews===2)response={issues:[{blockIndex:0,kind:'content',message:'Explain the word preserved',replacementText:speech}]};
   else{
    assert.equal(input.blocks[0].text,speech);
    response={issues:[]};
   }
  }
  else{
   assert.match(system,/Rewrite only this page/);
   draftAttempts++;
   response={blocks:[{type:'speech',text:draft},...(draftAttempts===1?[{type:'wait',durationMs:31000}]:[])]};
  }
  return {text:JSON.stringify(response)};
 };
 const proposal=await app.agents.withNativeCourseware(partialSession,missingSpeech.sourceSha256,()=>true,handler=>
  handler.generateNativeNarration({sourceSha256:missingSpeech.sourceSha256,pageNumbers:[2,3],instruction:'只为缺讲解的页生成英文短语讲解'},()=>true,async()=> 'import-missing-speech'));
 assert.equal(proposal.saved,true,JSON.stringify(proposal));
 assert.equal(draftAttempts,2,'the invalid wait needs a new draft; a one-block text correction reuses that draft');
 assert.equal(semanticReviews,3);
 assert.ok(proposal.savedPages.some(page=>page.pageNumber===2&&page.retained));
 const {task:{importPath:partialPath}}=await app.core.call('courseware.task.get',{sessionId:partialSession});
 const updatedPartial=await readNativeTeachingPackage(await readFile(partialPath));
 assert.equal(updatedPartial.pages[2].actions[0].text,speech);
 assert.deepEqual(updatedPartial.pages[2].actions.slice(1),[checkpoint]);
 assert.deepEqual(updatedPartial.pages[1].actions,carrier.pages[1].actions);
 assert.deepEqual(updatedPartial.media,carrier.media);
 assert.deepEqual(await readFile(partial),partialBytes);
 oralPage.actions=originalOralActions.slice(0,-1);
 zip.file(slidePart,unanimatedSlide);
 const originalPages=carrier.pages.map(({pageId},index)=>({pageId,pageNumber:index+1}));
 carrier.enrichment={schemaVersion:'deckwise-teaching-enrichment/1',originalPages,
  script:{sha256,policy:'generate-missing',silentPageIds:[],segments:[
   {id:'script-altered',text:'应该逐字保留的原稿',sourceLine:1,pageId:carrier.pages[1].pageId,actionId:carrier.pages[1].actions[0].id},
   {id:'script-unmapped-1',text:'待匹配的第一段',sourceLine:2},
   {id:'script-unmapped-2',text:'待匹配的第二段',sourceLine:3},
  ]},
  plan:{sha256,units:[{id:'quiz-unmade',title:'读图题',evidence:'指出图形的边',kind:'quiz',pageIds:[carrier.pages[1].pageId]}]},
 };
 const material=join(directory,'incomplete-material.pptx'),materialBytes=await pack();
 await writeFile(material,materialBytes);
 const materialSession=await open(material);
 const incomplete=await post('/api/teaching',{sessionId:materialSession,action:'media-context'});
 assert.equal(incomplete.audioReady,true);
 assert.equal(incomplete.narrationReady,false);
 assert.equal(incomplete.materialCoverage.ready,false);
 assert.equal(incomplete.teachingReady,false);
 assert.equal(incomplete.completion.ready,false);
 assert.deepEqual(incomplete.completion.issues.filter(issue=>issue.repair==='materials')
  .map(({code,sourceId,pageNumber})=>({code,sourceId,pageNumber})),[
   {code:'SCRIPT_CHANGED',sourceId:'script-altered',pageNumber:2},
   {code:'SCRIPT_UNMATCHED',sourceId:'script-unmapped-1',pageNumber:0},
   {code:'SCRIPT_UNMATCHED',sourceId:'script-unmapped-2',pageNumber:0},
   {code:'ACTIVITY_MISSING',sourceId:'quiz-unmade',pageNumber:0},
  ]);
 assert.deepEqual(coursewareStatusSummary(incomplete).completion.issues.filter(issue=>issue.code==='SCRIPT_UNMATCHED')
  .map(issue=>issue.sourceId),['script-unmapped-1','script-unmapped-2']);
 const detailed=coursewareStatusSummary({...incomplete,pages:[incomplete.pages[0]]},true);
 assert.deepEqual(detailed.completion.issues.filter(issue=>issue.repair==='materials').map(issue=>issue.sourceId),
  ['script-unmapped-1','script-unmapped-2','quiz-unmade']);
 assert.deepEqual(await readFile(material),materialBytes);
});

test('native classroom edits compile real PPTX, preserve quotas and reject stale or read-only writes',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);const directory=await mkdtemp(join(root,'.tools/results/native-classroom-'));
 const imagePath=join(directory,'quiz.png');
 await writeFile(imagePath,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP1sAAAAASUVORK5CYII=','base64'));
 const app=await startServer({port:0,directory,pickFiles:async()=>[imagePath]});t.after(()=>app.close());
 const post=async(path,input,code=200)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const result=await response.json();assert.equal(response.status,code,JSON.stringify(result));return result;};
 const{project}=await post('/api/project/create',{name:'课堂编译'});const{session}=await post('/api/session/create',{projectPath:project.path,taskType:'import',educationContext:{bodyPageLimit:8}});const id=session.id;
 const badPptx=join(project.path,'broken.pptx');
 await writeFile(badPptx,'PK [Content_Types].xml ppt/presentation.xml');
 const broken=await post('/api/import',{sessionId:id,path:badPptx});
 const terminal=async({jobId})=>{
  let parsed;
  do{await delay(80);parsed=await post('/api/import/status',{jobId});}while(parsed.status==='RUNNING');
  return parsed;
 };
 assert.equal((await terminal(broken)).status,'FAILED');
 await post('/api/import/open',{sessionId:id,jobId:broken.jobId},400);
 assert.equal((await app.core.call('courseware.task.get',{sessionId:id})).task.importPath,undefined);
 const job=await post('/api/import',{sessionId:id,path:'fixtures/demo.pptx'});
 assert.equal((await terminal(job)).status,'SUCCEEDED');
 const {session:other}=await post('/api/session/create',{projectPath:project.path,taskType:'import'});
 await post('/api/import/open',{sessionId:other.id,jobId:job.jobId},400);
 await post('/api/import/open',{sessionId:id,jobId:job.jobId});
 const [{project:teachingForPlayback},narrationContext]=await Promise.all([
  post('/api/teaching',{sessionId:id,action:'context'}),
  post('/api/teaching',{sessionId:id,action:'narration-context'}),
 ]);
 assert.equal(narrationContext.pages.length,teachingForPlayback.pages.length);
 const selection={sessionId:id,action:'build',teachingRevision:teachingForPlayback.teachingRevision,sourceSha256:teachingForPlayback.source.sha256};
 await post('/api/classroom/fixed',{...selection,sourceSha256:'stale'},400);
 let fixed=await post('/api/classroom/fixed',selection);
 if(fixed.status==='review'){
  await post('/api/classroom/fixed',{sessionId:id,action:'approve',id:fixed.id,codes:[]},400);
  fixed=await post('/api/classroom/fixed',{sessionId:id,action:'approve',id:fixed.id,codes:[...new Set(fixed.diagnostics.filter(item=>(item.severity??'warning')==='warning').map(item=>item.code))]});
 }
 assert.equal(fixed.status,'ready');
 await post('/api/classroom/fixed',{sessionId:other.id,action:'play',id:fixed.id},400);
 const fixedPlayback=new URL((await post('/api/classroom/fixed',{sessionId:id,action:'play',id:fixed.id})).url);
 const fixedEndpoint=fixedPlayback.origin+'/classroom-preview/data/'+fixedPlayback.searchParams.get('token');
 assert.equal((await (await fetch(fixedEndpoint)).json()).fixedBuildId,fixed.buildId);
 const fixedPackage=await (await fetch(fixedEndpoint+'/fixed-package')).json();
 assert.equal(fixedPackage.pages.length,3);
 const initial=await post('/api/classroom',{sessionId:id,action:'initialize'});assert.equal(initial.classroom.scenes.length,3);
 const first=initial.classroom.scenes[0];first.type='quiz';first.title='原生编译 Quiz';first.content={type:'quiz',interactionMode:'classroom_instant_feedback',questions:[{id:'test-q',type:'single',question:'NSHNativeQuestion',options:[{value:'A',label:'Correct A'},{value:'B',label:'Incorrect B'}],answer:['A'],analysis:'Verified'}]};first.actions=[];
 const args={projectId:initial.projectId,expectedRevision:initial.revision,expectedSourceRevision:initial.sourceRevision,classroom:initial.classroom};
 const saved=await post('/api/classroom',{sessionId:id,action:'write',args});assert.equal(saved.classroom.scenes[0].content.questions[0].answer[0],'A');assert.notEqual(saved.sourceRevision,initial.sourceRevision);
 const preview=await post('/api/classroom',{sessionId:id,action:'play',args:{projectId:saved.projectId,expectedRevision:saved.revision,expectedSourceRevision:saved.sourceRevision}});
 const url=new URL(preview.url),token=url.searchParams.get('token'),data=url.origin+'/classroom-preview/data/'+token;
 assert.match(await (await fetch(url)).text(),/课堂播放/);
 assert.equal((await (await fetch(data)).json()).classroom.scenes[0].content.questions[0].question,'NSHNativeQuestion');
 assert.equal((await fetch(data+'/non-manifest-asset')).status,400);
 if(process.env.DECKWISE_TEST_CLASSROOM_BROWSER==='1'){
  const {chromium}=await import('../node_modules/playwright-core/index.mjs');
  const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
   const page=await browser.newPage();
   const localizedPlayback=new URL(fixedPlayback);
   localizedPlayback.searchParams.set('lang','en');
   await page.goto(localizedPlayback.href);
   await page.getByRole('button',{name:'Play',exact:true}).waitFor({timeout:15000});
   assert.equal(await page.title(),'Courseware player');
   assert.equal(await page.locator('html').getAttribute('lang'),'en');
   assert.ok(await page.evaluate(async()=>(
    await document.fonts.load('400 24px "Noto Sans SC Variable"','课堂')
   ).some(face=>face.status==='loaded')));
   await page.setViewportSize({width:600,height:700});
   await page.waitForFunction(()=>document.querySelector('[data-player-mode]')?.style.maxWidth==='560px');
   await page.addInitScript(()=>{
    speechSynthesis.getVoices=()=>[{voiceURI:'quiz-test',lang:'en-US'}];
    speechSynthesis.speak=utterance=>setTimeout(()=>utterance.dispatchEvent(new Event('end')),10);
   });
   await page.goto(url.href);
   await page.getByRole('button',{name:'播放',exact:true}).click({timeout:15000});
   await page.getByRole('button',{name:/Incorrect B/}).click({timeout:15000});
   await page.getByText('很遗憾，你选错了，再试一次吧！',{exact:true}).waitFor({timeout:5000});
   await page.getByRole('button',{name:/Correct A/}).click({timeout:5000});
   await page.getByText('回答正确！非常棒！',{exact:true}).waitFor({timeout:5000});
  }
  finally{await browser.close();}
 }
 await post('/api/classroom/fixed',{sessionId:id,action:'cancel',id:fixed.id});
 assert.equal((await fetch(fixedEndpoint)).status,400);
 await post('/api/classroom',{sessionId:id,action:'write',args},400);
 const teaching=await post('/api/teaching',{sessionId:id,action:'context'});assert.equal(teaching.project.pages.length,3);assert.equal(teaching.project.educationContext.bodyPageLimit,8);
 const page=teaching.project.pages[1];const write={pageId:page.pageId,expectedSourceRevision:teaching.project.source.revision,expectedTeachingRevision:teaching.project.teachingRevision,actions:[{id:'native-speech',type:'speech',text:'真实教学写入'}]};
 const edited=await post('/api/teaching',{sessionId:id,action:'write',args:write});assert.equal(edited.project.pages[1].actions[0].text,'真实教学写入');await post('/api/teaching',{sessionId:id,action:'write',args:write},400);
 const history=await post('/api/teaching',{sessionId:id,action:'history'});assert.ok(Array.isArray(history.entries));const candidates=await post('/api/teaching',{sessionId:id,action:'candidates'});assert.ok(Array.isArray(candidates.candidates));
 const exported=await post('/api/classroom',{sessionId:id,action:'export',args:{projectId:saved.projectId,expectedRevision:(await post('/api/classroom',{sessionId:id,action:'open'})).revision,expectedSourceRevision:saved.sourceRevision}});assert.ok((await readFile(exported.path)).length>100);
 const beforeImage=await post('/api/classroom',{sessionId:id,action:'open'});
 const imageTarget=view=>({projectId:view.projectId,expectedRevision:view.revision,expectedSourceRevision:view.sourceRevision});
 const picked=await post('/api/composer/pick',{});
 const upload={...imageTarget(beforeImage),sceneId:first.id,questionId:'test-q',pickerToken:picked.token};
 const illustrated=await post('/api/classroom',{sessionId:id,action:'image',args:upload});
 assert.match(illustrated.classroom.scenes[0].content.questions[0].image.src,/classroom-assets\/.*\.png$/);
 await post('/api/classroom',{sessionId:id,action:'image',args:upload},400);
 const undone=await post('/api/classroom',{sessionId:id,action:'write',args:{...imageTarget(illustrated),classroom:beforeImage.classroom}});
 assert.equal(undone.classroom.scenes[0].content.questions[0].image,undefined);
 const redone=await post('/api/classroom',{sessionId:id,action:'write',args:{...imageTarget(undone),classroom:illustrated.classroom}});
 assert.equal(redone.classroom.scenes[0].content.questions[0].image.assetId,illustrated.classroom.scenes[0].content.questions[0].image.assetId);
 const {copyClassroomScene,createInteractionCanvas,initialPlayback,pruneRemovedSceneBindings,question}=await import('../native/origin/courseware-classroom.ts');
 const copying=copyClassroomScene(redone.classroom,first.id,'copied-quiz');
 const sceneId='new-interaction',stageId=String(copying.stage.id??copying.id);
 copying.scenes.push({
  id:sceneId,stageId,type:'slide',title:'课堂互动',order:0,
  content:{type:'slide',canvas:createInteractionCanvas(copying,sceneId)},
  actions:[{id:'new-action',type:'interaction_checkpoint',checkpointId:'new-checkpoint',checkpointKind:'chapter_summary',chapterId:sceneId,chapterTitle:'课堂互动',question:'请描述你的想法',constraintPrompt:'',referenceAnswer:{summary:'',keyPoints:[]},context:{chapterSummary:'',sourceSceneIds:[]}}],
 });
 copying.scenes.push({id:'new-quiz',stageId,type:'quiz',title:'课堂测验',order:0,content:{type:'quiz',questions:[question()],interactionMode:'classroom_instant_feedback',playbackConfig:initialPlayback},actions:[]});
 const store=(view,classroom)=>post('/api/classroom',{sessionId:id,action:'write',args:{...imageTarget(view),classroom:{...classroom,scenes:classroom.scenes.map((scene,index)=>({...scene,order:index+1}))}}});
 const added=await store(redone,copying);
 assert.equal(added.classroom.scenes.length,6);
 assert.equal(added.classroom.scenes[1].content.questions[0].image.assetId,illustrated.classroom.scenes[0].content.questions[0].image.assetId);
 const reordering={...added.classroom,scenes:[added.classroom.scenes.at(-1),...added.classroom.scenes.slice(0,-1).filter(scene=>scene.id!=='copied-quiz')]};
 const changed=await store(added,pruneRemovedSceneBindings(reordering,added.classroom));
 assert.equal(changed.classroom.scenes[0].id,'new-quiz');
 assert.equal(changed.classroom.scenes.length,5);
 assert.ok(changed.classroom.mediaManifest?.every(entry=>entry.sceneId!=='copied-quiz'));
 const restored=await store(changed,added.classroom);
 assert.deepEqual(restored.classroom.scenes.map(scene=>scene.id),added.classroom.scenes.map(scene=>scene.id));
 assert.equal(restored.classroom.scenes[1].content.questions[0].image.assetId,illustrated.classroom.scenes[0].content.questions[0].image.assetId);
 await post('/api/rpc',{method:'session.configure',params:{id,mode:'chat'}});await post('/api/classroom',{sessionId:id,action:'write',args},400);await post('/api/teaching/tts',{sessionId:id,action:'prepare',args:{}},400);
 const receipt=await app.core.call('courseware.nativeSave.forPath',{sessionId:id,sourcePath:job.path});assert.equal(receipt.save,null);
});
