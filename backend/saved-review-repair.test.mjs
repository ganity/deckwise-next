import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {deliveredReviewEvidence} from './chat-history.mjs';
import {CoursewareProgress} from './courseware-progress.mjs';
import {CoursewareChatWorkflow,CoursewareSavedMedia,CoursewareSavedNarration,coursewareStatusSummary,savedContentReview} from './domain.mjs';

test('Pi receives saved visual and teaching evidence, then Host stores only its revision-bound verdict',async t=>{
 const bytes=await readFile(new URL('../fixtures/demo.pptx',import.meta.url));
 const previewImage=`data:image/png;base64,${await readFile(new URL('../assets/deckwise-mark-light.png',import.meta.url),'base64')}`;
 const sha256=createHash('sha256').update(bytes).digest('hex'),actionId='speech-1',objectId='object-1';
 let mappingRevision='mapping-1',importElementId='element-1',pageEvidenceReads=0;
 const project={schemaVersion:'deckwise-courseware/1',projectId:'lesson',taskType:'plain',title:'透明杯',
  source:{sha256,revision:'source'},teachingRevision:'teaching-1',pages:[{pageId:'page-1',locked:false,actions:[
   {id:actionId,type:'speech',text:'请观察透明杯。'},{id:'quiz-1',type:'interaction_checkpoint',question:'杯子是什么颜色？'},
  {id:'cue-1',type:'highlight',objectId,atMs:100,endMs:500}],reviewState:'review'}]};
 const directory=await mkdtemp(join(tmpdir(),'deckwise-review-')),database=join(directory,'review.sqlite');
 let progress=new CoursewareProgress(database);t.after(async()=>{progress.close();await rm(directory,{recursive:true,force:true});});
 const host={progress,call:async(method)=>{
  if(method==='session.get')return {session:{mode:'agent'}};
  if(method==='courseware.project.context')return {project,mapping:{sourceSha256:sha256,revision:mappingRevision,pages:[{pageId:'page-1',objects:[{objectId,importElementId}]}]}};
  if(method==='courseware.classroom.get')return {revision:'classroom-1'};
  if(method==='courseware.task.get')return {task:{taskType:'plain'}};
  if(method==='courseware.pageEvidence'){pageEvidenceReads++;return {width:640,height:360,text:'透明杯',notes:'',elements:[{id:'element-1',kind:'text',text:'透明杯',bbox:[0,0,120,30]}]};}
  assert.fail(method);
 }};
 const saved=new CoursewareSavedNarration(()=>host,()=> 'session',async()=>{assert.fail('Host must not call a review model');},async()=>{assert.fail('Host must not resolve a review model');});
 let reading=false;
 saved.withSaved=async(_session,_dispatch,read)=>{
  assert.equal(reading,false,'saved project reads must not nest');reading=true;
  try{return await read({host,jobId:'job',path:'/lesson.pptx',project,bytes,check:async()=>{}});}
  finally{reading=false;}
 };
 const openReview=()=>savedContentReview({saved,sessionId:'session',assertEditorSaved(){},taskRoute:async()=>'plain',progress,
  openPreview:async(source,check)=>{
   await check();
   assert.equal(source.path,'/lesson.pptx');
   return {page:async pageNumber=>{assert.ok(project.pages[pageNumber-1]);return previewImage;},close:async()=>{}};
  },
  classroom:{open:()=>saved.withSaved('session',undefined,async()=>({projectId:'lesson',sourceRevision:project.source.revision,revision:'classroom-1',classroom:{scenes:[{id:'page-1',content:{type:'slide'},actions:[]}]}}))}});

 let review=openReview();
 await assert.rejects(review.evidence(()=>true,[1],true,{sourceSha256:sha256,actionIds:[actionId,'stale-draft-id']}),/use the current speech IDs/);
 assert.equal(pageEvidenceReads,0);
 const evidence=await review.evidence(()=>true,[1]);
 assert.equal(evidence.phase,'evidence');
 assert.equal(evidence.pages[0].image,previewImage);
 assert.equal(evidence.pages[0].objects[0].objectId,objectId);
 assert.deepEqual(evidence.pages[0].teachingRequirements,undefined);
 assert.deepEqual(evidence.pages[0].actions.map(action=>action.id),[actionId,'quiz-1']);

 await assert.rejects(review.submit(()=>true,{...evidence,evidenceToken:'00000000-0000-0000-0000-000000000000',pageNumbers:[1],findings:[]}),/Read the current page evidence/);
 // Effect and binding observations cannot be recorded as content blockers.
 for(const code of ['EFFECT_MISSING','OBJECT_NOT_SEPARATELY_BOUND']){
  await assert.rejects(review.submit(()=>true,{...evidence,pageNumbers:[1],findings:[{
   pageNumber:1,actionId,code,quote:'请观察透明杯。',message:'目标没有单独聚光。',repair:'narration',repairable:true,
  }]}),/content review code/);
 }
 await assert.rejects(review.submit(()=>true,{...evidence,pageNumbers:[1],findings:[{pageNumber:1,actionId,code:'FACTUAL_CONTRADICTION',quote:'未说过的话',message:'数字有误',repair:'narration',repairable:true}]}),/quoted claim/);
 const firstSubmission={...evidence,pageNumbers:[1],findings:[{
  pageNumber:1,actionId,code:'REFERENCED_OBJECT_MISSING',quote:'请观察透明杯。',message:'页面只画了纸盒，找不到讲稿明确指示的透明杯。',repair:'narration',repairable:true,
 }]};
 const submitted=await review.submit(()=>true,firstSubmission);
 progress.close();progress=new CoursewareProgress(database);review=openReview();
 assert.deepEqual(await review.submit(()=>true,firstSubmission),submitted);
 assert.deepEqual(await review.submit(()=>true,{...firstSubmission,pageNumbers:undefined}),submitted);
 assert.equal(submitted.complete,true);
 assert.equal(submitted.contentReview.ready,false);
 assert.equal(submitted.contentReview.issues[0].actionId,actionId);
 assert.equal(progress.readReviewed('session','lesson','','course',evidence.reviewKey),JSON.stringify(submitted.contentReview.issues));
 await assert.rejects(review.submit(()=>true,{...evidence,pageNumbers:[1],findings:[]}),/different verdict/);

 const staleMappingEvidence=await review.evidence(()=>true,[1]);
 mappingRevision='mapping-2';
 importElementId='changed-object';
 assert.deepEqual((await review.submit(()=>true,{...staleMappingEvidence,pageNumbers:[1],findings:[]})).pageNumbers,[1]);
 project.teachingRevision='teaching-2';
 await assert.rejects(review.submit(()=>true,{...evidence,pageNumbers:[1],findings:[]}),/different verdict/);

 const fresh=await review.evidence(()=>true,[1]);
 project.teachingRevision='other-page-audio';
 await review.submit(()=>true,{evidenceToken:fresh.evidenceToken,findings:[]});
 project.teachingRevision='audio-only';
 assert.equal((await review.evidence(()=>true,[1])).contentReview.ready,true);
 project.pages[0].actions[0].text='看另一个杯子。';
 assert.equal((await review.evidence(()=>true,[1])).phase,'evidence');

 project.pages.push({...project.pages[0],pageId:'page-2',actions:[{type:'speech',id:'speech-2',text:'触角全部缩进壳里。'}]});
 progress.saveReviewed('session','lesson','page-2','requested-voice','speech-2',JSON.stringify({text:'触角全部缩进壳里。',tts:{model:'original'}}));
 const batch=await review.evidence(()=>true,[1,2]);
 assert.deepEqual(batch.pageNumbers,[1,2]);
 const issue={pageNumber:2,actionId:'speech-2',code:'FACTUAL_CONTRADICTION',quote:'全部缩进',message:'触角外露。',repair:'narration',repairable:true};
 const correction={pageNumber:2,actionId:'speech-2',text:'还露出一截触角。',tts:{model:'voice'}};
 await assert.rejects(review.submit(()=>true,{evidenceToken:batch.evidenceToken,pageNumbers:[2],findings:[]}),/partial review/);
 await assert.rejects(review.submit(()=>true,{evidenceToken:batch.evidenceToken,findings:[issue],correction:{...correction,pageNumber:1}}),/可修复的讲稿原句/);
 const verdict=await review.submit(()=>true,{evidenceToken:batch.evidenceToken,pageNumbers:[2],findings:[{...issue,actionId:undefined}],correction});
 assert.equal(verdict.complete,true);
 assert.equal(verdict.voiceRequests,undefined);
 assert.deepEqual(verdict.contentReview.issues.map(i=>i.pageNumber),[2]);
 assert.equal(verdict.correctionEdit.originalText,'触角全部缩进壳里。');
 assert.equal(verdict.correctionEdit.sourceSha256,sha256);
 project.pages[1].actions[0].text=correction.text;
 project.teachingRevision='after-correction';
 progress.saveReviewed('session','lesson','page-2','requested-voice','speech-2',JSON.stringify({text:correction.text,tts:correction.tts}));
 const recheck=await review.evidence(()=>true,[1,2]);
 assert.equal(recheck.contentReview.ready,true);
 assert.deepEqual(recheck.voiceRequests,[{pageNumber:2,pageId:'page-2',actionIds:['speech-2'],model:'voice'}]);
 assert.equal((await review.evidence(()=>true,[2],true)).ready,true);
 await t.test('two concurrent voice requests keep their reviewed words when the first page saves',async()=>{
  const gates=[await review.evidence(()=>true,[1],true),await review.evidence(()=>true,[2],true)];
  assert.ok(gates.every(gate=>gate.ready));
  const workflowHost={call:async()=>({session:{mode:'agent'}})};
  const workflow=new CoursewareChatWorkflow(()=>workflowHost,()=>'session');
  workflow.read=async()=>({task:{taskType:'plain'}});
  workflow.audioReview=async n=>gates[n-1];
  // Both pages were approved at one revision. The saved-project writer takes one request at a time.
  let tail=Promise.resolve();
  const media=new CoursewareSavedMedia({withSaved(_session,_active,operation){
   const next=tail.then(()=>operation({project,bytes,check:async()=>{}}));
   tail=next.catch(()=>{});
   return next;
  }});
  workflow.media=media;
  const voices=[];
  media.tts=async(saved,_session,args)=>{
   voices.push(args.actionId);
   return {archived:true,job:{pageNumber:args.pageNumber,actionId:args.actionId}};
  };
  media.adoptTts=async(saved,_session,job)=>{
   const action=saved.project.pages[job.pageNumber-1].actions.find(a=>a.id===job.actionId);
   action.audioAssetId='audio-'+action.id;
   saved.project.teachingRevision='saved-'+action.id;
   return {saved:true};
  };
  const prepare=pageNumber=>workflow.execute('session','courseware_media_prepare',{
   kind:'tts',pageNumber,actionIds:[project.pages[pageNumber-1].actions[0].id],model:'voice',sourceSha256:sha256,
  },()=>true);
  const results=await Promise.all([prepare(1),prepare(2)]);
  assert.ok(results.every(result=>result.saved));
  assert.deepEqual(voices,[actionId,'speech-2']);
  assert.equal((await prepare(2)).saved,true);
  const speech=project.pages[1].actions[0],original=speech.text;
  speech.text='新讲稿。';
  delete speech.audioAssetId;
  await assert.rejects(prepare(2),/Saved speech changed after review/);
  assert.deepEqual(voices,[actionId,'speech-2']);
  speech.text=original;
 });
 project.pages[1].actions[0].text+='另一处新说法。';
 assert.deepEqual((await review.evidence(()=>true,[1,2])).pageNumbers,[2]);
 project.pages[0].actions[0].text='新的第一页。';
 const both=await review.evidence(()=>true,[1,2]);
 assert.deepEqual(both.pageNumbers,[1,2]);
 project.pages[1].actions[0].text='读图后另有人改了第二页。';
 project.teachingRevision='concurrent-edit';
 const remaining=await review.submit(()=>true,{evidenceToken:both.evidenceToken,findings:[]});
 assert.deepEqual(remaining.pageNumbers,[2]);
 assert.equal((await review.submit(()=>true,{evidenceToken:remaining.evidenceToken,findings:[]})).contentReview.ready,true);
 await t.test('a reviewed two-page draft voices all eight segments after reopening SQLite',async()=>{
  for(const page of project.pages)page.actions=[];
  const workflowHost={get progress(){return progress},call:async()=>({session:{mode:'agent'}})};
  const workflow=new CoursewareChatWorkflow(()=>workflowHost,()=>'session');
  workflow.read=async()=>({task:{taskType:'scene'}});
  workflow.pageTeaching=async edit=>{
   const page=project.pages[edit.pageNumber-1];
   page.actions=edit.segments.map((text,i)=>({id:page.pageId+'-'+i,type:'speech',text}));
   project.teachingRevision='draft-'+page.pageId;
   return {saved:true,projectId:project.projectId,pageId:page.pageId,actionIds:page.actions.map(a=>a.id)};
  };
  workflow.classroomRevision=async()=>'classroom-1';
  workflow.audioReview=(n,active)=>review.evidence(active,[n],true);
  workflow.contentReview=(args,active)=>args.phase==='submit'?review.submit(active,args):review.evidence(active,args.pageNumbers);
  const voiced=[];
  workflow.media={execute:async(_session,name,args)=>{
   if(name==='courseware_media_context')return {projectId:project.projectId,sourceSha256:sha256,teachingRevision:project.teachingRevision,pages:[]};
   assert.equal(name,'courseware_media_prepare');
   voiced.push([args.pageNumber,args.voice,args.actionIds]);
   for(const id of args.actionIds)project.pages[args.pageNumber-1].actions.find(a=>a.id===id).audioAssetId='tts-'+id;
   project.teachingRevision='voiced-'+args.pageNumber;
   return {saved:true};
  }};
  const run=(name,args)=>workflow.execute('session',name,args,()=>true);
  for(const pageNumber of [1,2]){
   const segments=['观察','比较','想一想','总结'].map(text=>pageNumber+text);
   await run('courseware_page_teaching_edit',{kind:'draft',pageNumber,segments,tts:{model:'tts',voice:'voice-'+pageNumber}});
  }
  progress.close();progress=new CoursewareProgress(database);review=openReview();
  const batch=await run('courseware_content_review',{phase:'evidence',pageNumbers:[1,2]});
  assert.deepEqual(voiced,[]);
  await run('courseware_content_review',{phase:'submit',evidenceToken:batch.evidenceToken,findings:[]});
  assert.deepEqual(voiced,project.pages.map((page,i)=>[i+1,'voice-'+(i+1),page.actions.map(a=>a.id)]));
  assert.equal((await review.evidence(()=>true,[1,2])).voiceRequests,undefined);
 });

 await t.test('delivered batches commit independently and an invented token recovers across compaction',async()=>{
  const active=()=>true;
  project.teachingRevision='split-review';
  for(const page of project.pages)page.actions[0].text+='。';
  const entries=[];
  const conversation={entries:async()=>({items:entries})};
  async function deliver(pages){
   const details=await review.evidence(active,pages);
   assert.deepEqual(details.pageNumbers,pages);
   entries.unshift({model:[{role:'toolResult',toolName:'courseware_content_review',details}]});
  }
  async function submit(args){
   const batch=await deliveredReviewEvidence(conversation,active,args);
   return review.submit(active,{...args,evidenceToken:batch.evidenceToken});
  }
  await deliver([1]);
  await deliver([2]);
  const first=await submit({pageNumbers:[1],findings:[]});
  assert.deepEqual(first.pendingPageNumbers,[2]);
  assert.equal((await submit({pageNumbers:[2],findings:[]})).contentReview.ready,true);
  entries.length=0;
  project.teachingRevision='compact-review';
  for(const page of project.pages)page.actions[0].text+='请观察。';
  await deliver([1,2]);
  entries.unshift({kind:'pi.compaction',model:[{role:'user'}]});
  const retry={findings:[],evidenceToken:'ev-349f16f1-p1234'};
  assert.equal((await submit(retry)).contentReview.ready,true);
  assert.equal((await submit({...retry,pageNumbers:[2,1]})).contentReview.ready,true);
 });

 await t.test('unchanged pages on a resaved source tell Pi to skip submission',async()=>{
  project.source={sha256:createHash('sha256').update(bytes).update('resaved').digest('hex'),revision:'resaved'};
  const workflow=new CoursewareChatWorkflow(()=>host,()=>'session');
  workflow.read=async()=>({task:{taskType:'plain'}});
  workflow.classroomRevision=async()=>'classroom-1';
  workflow.contentReview=(args,active)=>review.evidence(active,args.pageNumbers);
  workflow.media={execute:async()=>({
   projectId:project.projectId,sourceSha256:project.source.sha256,teachingRevision:project.teachingRevision,
   pages:[],jobs:[],narrationReady:true,audioReady:true,teachingReady:true,
   playbackPreflight:{ready:true},completion:{ready:true,issues:[]},
  })};
  const read=async pageNumbers=>coursewareStatusSummary(
   await workflow.execute('session','courseware_content_review',{phase:'evidence',pageNumbers},()=>true),
  );
  const partial=await read([1]);
  assert.equal(partial.reviewReused,true);
  assert.equal(partial.complete,false);
  assert.deepEqual(partial.pendingPageNumbers,[2]);
  assert.match(partial.next,/No submission is needed/);
  const complete=await read([2]);
  assert.equal(complete.sourceSha256,project.source.sha256);
  assert.equal(complete.reviewReused,true);
  assert.equal(complete.complete,true);
  assert.equal(complete.completion.ready,true);
  assert.equal(complete.evidenceToken,undefined);
  assert.match(complete.next,/No submission is needed/);

  project.pages[1].actions[0].text+='有一处新说法。';
  project.teachingRevision='changed';
  const changed=await workflow.execute('session','courseware_content_review',{phase:'evidence',pageNumbers:[1,2]},()=>true);
  assert.equal(changed.phase,'evidence');
  assert.deepEqual(changed.pageNumbers,[2]);
  assert.ok(changed.evidenceToken);
  assert.equal(changed.reviewReused,undefined);
 });

});
