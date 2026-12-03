import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeTeachingHandler} from './domain.mjs';
import {createTeachingHandler} from './native-teaching-handler.mjs';

for(const [taskType,matchingSource,synchronize] of [['scene',true],['plain',true],['import',true],['scene',false],['scene',true,true]])
for(const objectsOnly of [false,true]) test(`native ${taskType} narration keeps its route (${matchingSource}) and saved repair markers (objects-only: ${objectsOnly}, sync: ${!!synchronize})`,async()=>{
 class Coordinator {constructor(){}}
 const source='a'.repeat(64),saved='b'.repeat(64),path='/project/lesson.pptx';
 let hash=source,cleared,generated=0;
 const canonical={projectId:'office-lesson',source:{sha256:source},pages:[{pageId:'saved-page-1'},{pageId:'saved-page-2'}]};
 const repairs={revision:3,failures:{'saved-page-1':'Unfinished','saved-page-2':'Other page'}};
 const domain={CoursewareTeachingCoordinator:Coordinator,CoursewareImageReview:Coordinator,CoursewareNativeFadeCoordinator:Coordinator,CoursewareSourceAdoption:Coordinator,CoursewarePortableMedia:Coordinator,CoursewareTtsCoordinator:Coordinator,CoursewareNativeAudio:Coordinator,CoursewareCanvasMusic:Coordinator,CoursewareNativeMedia:Coordinator,CoursewareOnlinePreparation:Coordinator,
  createClassroomNativeWriter:()=>()=>{},createNativeTeachingHandler:()=>async()=>{},jobIdFor:()=> 'lesson',
  readLiveSource:async()=>Buffer.from(hash),sourceHash:bytes=>bytes.toString(),
  nativeRepairStore:()=>({read:async()=>repairs,write:async(_session,projectId,previous,failures)=>{
   assert.equal(projectId,canonical.projectId);assert.equal(previous,repairs);assert.equal(hash,saved);cleared=failures;
  }}),
  generateNativeNarration:async input=>{
   generated++;assert.match(input.instruction,/Repair effects/);
   if (!objectsOnly) assert.match(input.instruction, /saved-group.*saved-child/);
   await input.persist();
   return {saved:true,applied:true,failures:[],savedPages:[{pageNumber:1,pageId:'embedded-page-1',saved:true}]};
  }};
 const state={resolveModel:async()=>({modelKey:'fixture'}),workflow:{media:{repairEmbeddedSpeechAnimations:async(...args)=>{
  args[5]?.([{pageNumber:1,code:'ANIMATION_TARGET_CONFLICT',message:'saved-group enters before saved-child'}]);
  if(synchronize){await args[4]('office-lesson','d'.repeat(64));hash='d'.repeat(64);canonical.source.sha256=hash;return {saved:true,applied:true,savedPages:[]};}
 }}}};
 const editor={status:()=>({nativeTeaching:true}),sourceHash:()=>hash,usesEmbeddedTeaching:()=>true,
  save:async()=>{hash=saved;return {sha256:saved};},getContext:async()=>({page:1}),binding:()=>({}),
  freezeForSourceAdoption:async()=>{},reopenAfterAdoption:async(_path,_page,_unused,sha)=>assert.equal(sha,hash)};
 const core={call:async method=>{
  if(method==='courseware.task.get')return {task:{taskType,generatedPath:matchingSource?path:'/project/other.pptx'}};
  assert.equal(method,'courseware.project.get');return {project:canonical};
 }};
 const handler=createTeachingHandler({domain,core,auth:{},agents:{sessions:new Map(),get:async()=>state},
  sessionId:'s',workspace:'/project',sourcePath:path,editor,isCurrent:()=>true});
 handler.nativeChatAudio=handler.nativeChatSlot=async()=>({jobs:[],unresolvedOriginals:[]});
 await handler.generateNativeNarration({sourceSha256:source,pageNumbers:[1],instruction:'Repair effects',
  repairRequiredTeaching:true,...(objectsOnly?{repairObjectsOnly:true}:{})},()=>true,async()=> 'turn');
 assert.deepEqual(cleared,objectsOnly?undefined:{'saved-page-2':'Other page'});
 assert.equal(generated,1);
});

test('a pending media read waits for the preceding save without blocking the next teaching page',async()=>{
 const context={projectId:'project',documentId:'ppt',sessionId:'editor',page:1,editGeneration:1};
 const save=Promise.withResolvers(),media=Promise.withResolvers();
 const events=[];
 const handle=createNativeTeachingHandler({
  sessionId:()=> 's', context:async()=>context,
  teaching:{update:()=>{events.push('save');return save.promise;},open:()=>{events.push('open');return 'next page';}},
  tts:{list:()=>{events.push('media');return media.promise;}},
 });
 const request=operation=>handle({operation,context,args:{}});
 const saving=request('write'),reading=request('tts:list'),opening=request('open');
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 try{
  await tick();assert.deepEqual(events,['save']);
  save.resolve();await tick();
  assert.deepEqual([...events],['save','media','open']);
 }finally{save.resolve();media.resolve();await Promise.all([saving,reading,opening]);}
});

test('the current slide can load media catalogs while earlier reads finish',async()=>{
 const context={projectId:'project',documentId:'ppt',sessionId:'editor',page:1,editGeneration:1};
 const held=Promise.withResolvers();
 const operations=['tts:models','tts:list','media:list'];
 let active=0,peak=0;
 const catalog=operation=>async({viewId})=>{
  peak=Math.max(peak,++active);
  try{if(viewId!=='current')await held.promise;return operation;}
  finally{active--;}
 };
 const handle=createNativeTeachingHandler({
  sessionId:()=> 's',context:async()=>({...context}),teaching:{open:()=> 'next page'},
  tts:{models:catalog(operations[0]),list:catalog(operations[1])},media:{list:catalog(operations[2])},
 });
 const request=(operation,viewId)=>handle({operation,context:{...context},args:{viewId}});
 const earlier=Promise.all([...operations,'tts:list'].map(operation=>request(operation,'previous')));
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 await tick();
 assert.equal(active,4);
 context.page=2;
 const current=Promise.allSettled(operations.map(operation=>request(operation,'current')));
 try{assert.equal(await request('open','current'),'next page');}
 finally{held.resolve();await earlier;}
 assert.deepEqual(await current,operations.map(value=>({status:'fulfilled',value})));
 assert.equal(peak,4);
});

test('original teaching handler prepares the saved source for Chat writes and rejects editor changes',async()=>{
 let active=true,options;const seen=[],writes=[];
 class Coordinator {constructor(...args){this.args=args;}}
 class Classroom {constructor(input){this.input=input;} async write(input){return input;} async open(input){return input;}}
 class OnlinePreparation {constructor(input){assert.equal(input.getSessionId(),'s');}}
 const domain={CoursewareTeachingCoordinator:Coordinator,CoursewareImageReview:Coordinator,CoursewareNativeFadeCoordinator:Coordinator,CoursewareSourceAdoption:Coordinator,CoursewarePortableMedia:Coordinator,CoursewareTtsCoordinator:Coordinator,CoursewareNativeAudio:Coordinator,CoursewareCanvasMusic:Coordinator,CoursewareNativeMedia:Coordinator,CoursewareClassroomCoordinator:Classroom,createClassroomNativeWriter:()=>args=>writes.push(args.sessionId),
  readLiveSource:async()=>Buffer.from('saved'),sourceHash:bytes=>bytes.toString(),
  assessmentPageIds:()=>new Set(),
  adoptionRevision:async()=>{writes.push('snapshot');return {documentPath:'/project/revision.pptx',revision:1};},
  CoursewareOnlinePreparation:OnlinePreparation,
  createNativeTeachingHandler:input=>{options=input;return async payload=>{seen.push(payload);return 'done';};}};
 const state={classroom:{write:async input=>input},tts:{},quizImages:{}};
 const editor={getContext:async()=>({}),status:()=>({ready:true}),sourceHash:()=> 'saved',
  binding:()=>({projectId:'project',documentId:'ppt',sessionId:'editor'})};
 const savedClassroom={projectId:'project',sourceRevision:'saved',classroom:{scenes:[{
  metadata:{nativePageId:'page',nativeTeachingRevision:'teaching'},
  actions:[{type:'interaction_checkpoint',checkpointKind:'chapter_summary'}],
 }]}};
 const core={call:async method=>method==='courseware.classroom.get'?savedClassroom:{}};
 const handler=createTeachingHandler({domain,core,auth:{},agents:{sessions:new Map(),get:async()=>state,visualHost:()=>({}),decodeAudio:()=>0},sessionId:'s',workspace:'/project',sourcePath:'/project/p.pptx',editor,isCurrent:()=>active,decodePortable:()=>{}});
 assert.equal(await handler({operation:'open'}),'done');assert.equal(options.sessionId(),'s');
 const interaction={pageNumber:1,pageId:'page',teaching:{pageType:'interactive'},project:{
  projectId:'project',taskType:'scene',source:{revision:'saved'},teachingRevision:'teaching',pages:[{pageId:'page',actions:[]}],
 }};
 assert.deepEqual(await options.assessmentContext(interaction),{current:false,embedded:true});
 savedClassroom.sourceRevision='stale';
 assert.deepEqual(await options.assessmentContext(interaction),{current:false,embedded:false});
 assert.deepEqual(await options.classroom.write({sessionId:'s'}),{sessionId:'s'});
 assert.equal(options.classroomTts,undefined);
 assert.equal(options.classroomImages,undefined);
 await handler.writeClassroom({sessionId:'s'});
 assert.deepEqual(writes,['snapshot','s']);
 active=false;await assert.rejects(handler({operation:'write'}),/教学会话已改变/);
 await assert.rejects(handler.writeClassroom({sessionId:'s'}),/教学会话已改变/);
 assert.equal(options.sessionId(),null);assert.equal(seen.length,1);
});

test('continuous lesson validates the saved package and falls back for a later assessment or draft',async()=>{
 class Coordinator {}
 const sourceSha256='a'.repeat(64);
 const project={projectId:'project',source:{sha256:sourceSha256},pages:[
  {pageId:'page-1',actions:[]},{pageId:'page-2',actions:[]},
 ]};
 let assessmentPageIds=new Set(),draft=null;
 const reads=[];
 const domain={CoursewareTeachingCoordinator:Coordinator,CoursewareImageReview:Coordinator,
  CoursewareNativeFadeCoordinator:Coordinator,CoursewareSourceAdoption:Coordinator,CoursewarePortableMedia:Coordinator,
  CoursewareTtsCoordinator:Coordinator,CoursewareNativeAudio:Coordinator,CoursewareCanvasMusic:Coordinator,
  CoursewareNativeMedia:Coordinator,CoursewareOnlinePreparation:Coordinator,
  createClassroomNativeWriter:()=>()=>{},isCoursewareProject:value=>value===project,assessmentPageIds:()=>assessmentPageIds,
  createNativeTeachingHandler:()=>async({operation})=>{
   assert.equal(operation,'open');
   return {project,nativeDraft:{draft:null}};
  }};
 const core={call:async(method,{pageId})=>{
  if(method==='courseware.project.context')return {project};
  assert.equal(method,'courseware.teachingDraft.get');
  reads.push(pageId);
  return {draft:pageId==='page-2'?draft:null};
 }};
 const editor={status:()=>({nativeTeaching:true}),sourceHash:()=>sourceSha256,usesEmbeddedTeaching:()=>true};
 const handler=createTeachingHandler({domain,core,auth:{},agents:{},sessionId:'s',editor,isCurrent:()=>true});
 const prepare=(hash=sourceSha256)=>handler({operation:'lesson:prepare',args:{sourceSha256:hash}});
 assert.deepEqual(await prepare('stale'),{continuous:false});
 assert.deepEqual(await prepare(),{continuous:true});
 assert.deepEqual(reads,['page-1','page-2']);
 assessmentPageIds.add('page-2');
 assert.deepEqual(await prepare(),{continuous:false});
 assessmentPageIds.clear();
 draft={revision:'1'};
 assert.deepEqual(await prepare(),{continuous:false});
});

for (const committed of [true,false]) test(`narration accepts a changed package only when committed by its editor (${committed})`,async()=>{
 class Coordinator {}
 const initial='a'.repeat(64),saved='b'.repeat(64),foreign='c'.repeat(64);
 let hash=initial;
 const project={source:{sha256:initial},pages:[{},{}]};
 const domain={CoursewareTeachingCoordinator:Coordinator,CoursewareImageReview:Coordinator,CoursewareNativeFadeCoordinator:Coordinator,CoursewareSourceAdoption:Coordinator,CoursewarePortableMedia:Coordinator,CoursewareTtsCoordinator:Coordinator,CoursewareNativeAudio:Coordinator,CoursewareCanvasMusic:Coordinator,CoursewareNativeMedia:Coordinator,CoursewareOnlinePreparation:Coordinator,
  createClassroomNativeWriter:()=>()=>{},createNativeTeachingHandler:()=>async()=>{},
  readLiveSource:async()=>Buffer.from(hash),sourceHash:bytes=>bytes.toString(),nativeRepairStore:()=>({}),jobIdFor:()=> 'lesson',assessmentPageIds:()=>new Set(),
  generateNativeNarration:async input=>{
   await input.teaching.native('narration-context',{},1);
   // An idle save can commit the first page while the second page's model is running.
   hash=saved;project.source.sha256=committed?saved:foreign;
   await input.teaching.native('narration-context',{},2);
   await input.persist();
   return {saved:true,applied:true,savedPages:[]};
  }};
 const editor={status:()=>({nativeTeaching:true}),sourceHash:()=>hash,usesEmbeddedTeaching:()=>true,
  nativeTeachingRoute:async()=>({value:{view:{project}}}),save:async()=>({sha256:hash})};
 const state={resolveModel:async()=>({modelKey:'fixture'})};
 const handler=createTeachingHandler({domain,core:{call:async method=>method==='courseware.project.context'?{project}:{task:{taskType:'import'}}},auth:{},
  agents:{sessions:new Map(),get:async()=>state},sessionId:'s',workspace:'/project',sourcePath:'/project/lesson.pptx',editor,isCurrent:()=>true});
 const run=()=>handler.generateNativeNarration({sourceSha256:initial,pageNumbers:[1,2],instruction:'Generate narration'},()=>true,async()=> 'turn');
 if(committed) assert.equal((await run()).sourceSha256,saved);
 else await assert.rejects(run,/原生教学课件版本已变化/);
});

for (const taskType of ['plain','scene','import']) for (const current of [true, false]) test(`native ${taskType} narration reads canonical activity identity (${current})`, async () => {
 class Coordinator {}
 const sha='a'.repeat(64),path='/project/lesson.pptx';
 const canonical={projectId:'office-lesson',source:{sha256:current?sha:'b'.repeat(64)},pages:[{pageId:'canonical-body'},{pageId:'canonical-oral'}]};
 const embedded={projectId:'embedded',source:{sha256:sha},pages:[{pageId:'native-body'},{pageId:'native-oral'}]};
 const domain={CoursewareTeachingCoordinator:Coordinator,CoursewareImageReview:Coordinator,CoursewareNativeFadeCoordinator:Coordinator,CoursewareSourceAdoption:Coordinator,CoursewarePortableMedia:Coordinator,CoursewareTtsCoordinator:Coordinator,CoursewareNativeAudio:Coordinator,CoursewareCanvasMusic:Coordinator,CoursewareNativeMedia:Coordinator,CoursewareOnlinePreparation:Coordinator,
  createClassroomNativeWriter:()=>()=>{},createNativeTeachingHandler:()=>async()=>{},jobIdFor:()=> 'lesson',
  readLiveSource:async()=>Buffer.from(sha),sourceHash:bytes=>bytes.toString(),nativeRepairStore:()=>({}),
  assessmentPageIds:(context,project)=>{assert.equal(project,canonical);return new Set(context.assessmentPageIds);},
  generateNativeNarration:async input=>{
   const body=await input.teaching.native('narration-context',{},1);
   assert.equal(body.value.view.assessment,false);
   const oral=await input.teaching.native('narration-context',{},2);
   assert.equal(oral.value.view.assessment,true);
   assert.equal(oral.value.view.pageId,'native-oral');
   return {applied:false,savedPages:[]};
  }};
 const editor={status:()=>({nativeTeaching:true}),sourceHash:()=>sha,usesEmbeddedTeaching:()=>true,
  nativeTeachingRoute:async(_operation,_args,page)=>({value:{view:{project:embedded,pageId:embedded.pages[page-1].pageId}}})};
 const state={resolveModel:async()=>({modelKey:'fixture'})};
 const core={call:async(method,args)=>{
  if(method==='courseware.task.get')return {task:{taskType}};
  assert.equal(method,'courseware.project.context');assert.equal(args.projectId,'office-lesson');
  return {project:canonical,assessmentPageIds:['canonical-oral']};
 }};
 const handler=createTeachingHandler({domain,core,auth:{},agents:{sessions:new Map(),get:async()=>state},
  sessionId:'s',workspace:'/project',sourcePath:path,editor,isCurrent:()=>true});
 const run=()=>handler.generateNativeNarration({sourceSha256:sha,pageNumbers:[1,2],instruction:'Generate narration'},()=>true,async()=> 'turn');
 if(current) await run(); else await assert.rejects(run,/活动页.*版本|Assessment.*changed/);
});


test('reopening the same native document keeps verified narration evidence for the session', async()=>{
 class Coordinator {}
 const sha='a'.repeat(64),state={resolveModel:async()=>({modelKey:'fixture'})};
 let previousCache;
 const domain={CoursewareTeachingCoordinator:Coordinator,CoursewareImageReview:Coordinator,CoursewareNativeFadeCoordinator:Coordinator,CoursewareSourceAdoption:Coordinator,CoursewarePortableMedia:Coordinator,CoursewareTtsCoordinator:Coordinator,CoursewareNativeAudio:Coordinator,CoursewareCanvasMusic:Coordinator,CoursewareNativeMedia:Coordinator,CoursewareOnlinePreparation:Coordinator,
  createClassroomNativeWriter:()=>()=>{},createNativeTeachingHandler:()=>async()=>{},
  readLiveSource:async()=>Buffer.from(sha),sourceHash:bytes=>bytes.toString(),nativeRepairStore:()=>({}),
  generateNativeNarration:async input=>{
   if(previousCache)assert.equal(input.cache,previousCache,'a new editor handler must reuse the session cache');
   else {previousCache=input.cache;input.cache.set('verified-source',{pages:[]});}
   assert.ok(input.cache.has('verified-source'));
   return {applied:false,savedPages:[]};
  }};
 const core={call:async()=>({task:{taskType:'plain'}})};
 for(let reopen=0;reopen<2;reopen++){
  const handler=createTeachingHandler({domain,core,auth:{},agents:{sessions:new Map(),get:async()=>state},
   sessionId:'s',workspace:'/project',sourcePath:'/project/lesson.pptx',
   editor:{status:()=>({nativeTeaching:true}),sourceHash:()=>sha,usesEmbeddedTeaching:()=>true},isCurrent:()=>true});
  await handler.generateNativeNarration({sourceSha256:sha,pageNumbers:[1],instruction:'Generate narration'},()=>true,async()=> 'turn');
 }
});
