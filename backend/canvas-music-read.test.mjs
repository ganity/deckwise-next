import test from 'node:test';
import assert from 'node:assert/strict';
import {CoursewareCanvasMusic} from './domain.mjs';

test('music library remains readable during generation while writes and changed sessions stay blocked',async()=>{
 let current='session',running=true;
 const host={call:async method=>{
  if(method==='session.get')return {session:{projectPath:'/fixture',mode:'agent'}};
  if(method==='courseware.mediaCanvas.music.list')return {intents:[]};
  assert.fail(method);
 }};
 const service=new CoursewareCanvasMusic(()=>host,()=>current,()=>running,{
  getCoursewarePrincipal:()=>({key:'principal',assertCurrent(){}}),
  coursewareMedia:{music:{models:async()=>[]}},
 });
 assert.deepEqual(await service.list({sessionId:'session'}),[]);
 assert.deepEqual(await service.models({sessionId:'session'}),{generation:[],export:[]});
 await assert.rejects(()=>service.quote({sessionId:'session',intentId:'intent'}),/CONTEXT_CHANGED/);
 current='other';running=false;
 await assert.rejects(()=>service.list({sessionId:'session'}),/CONTEXT_CHANGED/);
});

test('retrying saved music by generation ID retries only the failed export',async()=>{
 const {CoursewareSavedMedia}=await import('./domain.mjs');
 const sha256='a'.repeat(64),sessionId='session',pageId='page';
 const original={intentId:'song',operation:'music',phase:'submitted',model:'composer',
  draft:{id:'auto-music-'+sha256+'-p1-song',prompt:'A short tune'},
  candidates:[{candidateId:'candidate',state:'completed',exportable:true}],
  task:{state:'ready',feeState:'settled',actualPoints:1}};
 const failed={intentId:'export',operation:'music-export',sourceIntentId:'song',phase:'submitted',candidateId:'candidate',
  model:'export-first',draft:original.draft,task:{state:'failed',feeState:'released',actualPoints:0}};
 const rows=[original,failed],prepared=[];
 const music={
  list:async()=>rows, status:async()=>original,
  exportStatus:async ({intentId})=>rows.find(row=>row.intentId===intentId),
  prepare:async()=>assert.fail('The generated song is retained'),
  exportPrepare:async ({exportIntentId,candidateId,model})=>{
   assert.equal(candidateId,'candidate');
   assert.equal(model,'export-backup');
   const row={...failed,intentId:exportIntentId,model,phase:'prepared',task:null};
   rows.push(row);
   prepared.push(row);
   return row;
  },
  models:async()=>({export:[{model:'export-backup'}]}),
  exportQuote:async()=>({quoteId:'quote'}),
  exportSubmitConfirmed:async ({intentId})=>{
   const row=rows.find(row=>row.intentId===intentId);
   Object.assign(row,{phase:'submitted',task:{state:'queued',feeState:'reserved'}});
   return row;
  },
 };
 const root={project:{projectId:'course',source:{sha256},pages:[{pageId,actions:[]}]},check:async()=>{}};
 const service=new CoursewareSavedMedia({withSaved:(_id,_can,run)=>run(root)},{});
 service.hasEmbeddedTeaching=async()=>false;
 service.music=()=>music;
 const execute=(intentId,model)=>service.execute(sessionId,'courseware_media_refresh',{
  kind:'music',intentId,retryFailed:true,model,pageNumber:1,sourceSha256:sha256,
 },()=>true);
 const first=await execute('song','export-backup');
 assert.equal(first.job.intentId,'song');
 assert.notEqual(first.media.intentId,'export');
 assert.equal((await execute('song','export-backup')).media.intentId,first.media.intentId);
 assert.equal((await execute('export','export-backup')).media.intentId,first.media.intentId);
 assert.equal(prepared.length,1);
});

test('native editing keeps the song and retries the verified legacy export in place',async t=>{
 const {CoursewareNativeMusic}=await import('./domain.mjs');
 const source={sha256:'a'.repeat(64),revision:'source'},prompt='A short tune';
 const view={viewId:'view',pageId:'page',pageNumber:1,project:{
  projectId:'course',source,pages:[{pageId:'page',actions:[{id:'music-slot',type:'music_slot',prompt}]}],
 }};
 const original={intentId:'legacy',operation:'music',phase:'submitted',model:'composer',draft:{id:'legacy',prompt},
  target:{version:1,projectId:'course',pageId:'page',actionId:'music-slot',prompt,source},
  candidates:[{candidateId:'candidate',state:'completed',exportable:true}],task:{state:'ready',feeState:'settled'}};
 const failed={intentId:'legacy-export',operation:'music-export',sourceIntentId:'legacy',phase:'submitted',candidateId:'candidate',
  model:'old-export',draft:original.draft,task:{state:'failed',feeState:'released',actualPoints:0}};
 const list=[original,failed], proto=CoursewareCanvasMusic.prototype;
 t.mock.method(proto,'list',async()=>[...list]);
 t.mock.method(proto,'status',async()=>original);
 t.mock.method(proto,'exportStatus',async({intentId})=>list.find(row=>row.intentId===intentId));
 const generation=t.mock.method(proto,'prepare',async()=>assert.fail('Keep the generated song'));
 const exports=t.mock.method(proto,'exportPrepare',async({exportIntentId,model,candidateId})=>{
  assert.equal(model,'new-export');
  assert.equal(candidateId,failed.candidateId);
  const replacement={...failed,intentId:exportIntentId,phase:'prepared',model,task:null};
  list.push(replacement);
  return replacement;
 });
 t.mock.method(proto,'exportQuote',async()=>({quoteId:'quote'}));
 t.mock.method(proto,'exportSubmitConfirmed',async({intentId})=>{
  const row=list.find(row=>row.intentId===intentId);
  return Object.assign(row,{phase:'submitted',task:{state:'queued',feeState:'reserved'}});
 });
 const host={call:async()=>assert.fail('an export retry does not need to edit the canvas')};
 const route=async name=>{assert.equal(name,'open');return {value:structuredClone(view)};};
 const service=new CoursewareNativeMusic({getCoursewarePrincipal:()=>({key:'owner',assertCurrent(){}})},()=>host,()=>'session',async()=>0);
 assert.deepEqual((await service.context(view,false)).jobs.map(job=>job.intentId),['legacy']);
 const first=await service.execute({intentId:'legacy',retryFailed:true,model:'new-export'},false,view,route,()=>true);
 assert.equal(first.job.actionId,'music-slot');
 assert.notEqual(first.media.intentId,failed.intentId);
 assert.equal((await service.execute({intentId:'legacy',retryFailed:true},false,view,route,()=>true)).media.intentId,first.media.intentId);
 assert.equal(exports.mock.callCount(),1);
 assert.equal(generation.mock.callCount(),0);
});

for (const embedded of [false,true]) test((embedded?'native':'saved')+' music replacement verifies the original, saves revised lyrics and submits only one successor',async t=>{
 const {CoursewareSavedMedia,CoursewareNativeMusic}=await import('./domain.mjs');
 const sessionId='chat',source={revision:'source',sha256:'a'.repeat(64)},slotId='slot',prompt='old lyrics';
 let project={projectId:'course',source,teachingRevision:'v1',pages:[{pageId:'page',actions:[
  {id:'speech',type:'speech',text:'Keep me'},{id:slotId,type:'music_slot',title:'Old song',prompt},
 ]}]};
 const readView=()=>structuredClone({viewId:'view',pageId:'page',pageNumber:1,project});
 const original={intentId:'failed-order',operation:'music',phase:'submitted',model:'composer',
  target:{version:1,projectId:'course',source,pageId:'page',actionId:slotId,prompt},
  draft:{id:'old',prompt,title:'Old song'},music:{title:'Old song'},candidates:[],task:null};
 const rows=[original], receipts=new Map();
 let canvas={revision:'0',document:null},writes=0,submits=0;
 const write=({expectedTeachingRevision,actions})=>{
  assert.equal(expectedTeachingRevision,project.teachingRevision);
  assert.deepEqual(actions[0],project.pages[0].actions[0]);
  assert.deepEqual(actions[1],{id:slotId,type:'music_slot',title:'New song',prompt:'new lyrics'});
  project={...project,teachingRevision:'v2',pages:[{pageId:'page',actions}]};writes++;
 };
 const host={call:async (method,args)=>{
  if(method==='courseware.project.get')return {project};
  if(method==='courseware.teaching.write'){write(args.write);return {project};}
  if(method.endsWith('mediaCanvas.get'))return canvas;
  if(method.endsWith('mediaCanvas.set'))return canvas={revision:'1',document:args.document};
  assert.fail(method);
 }};
 const proto=CoursewareCanvasMusic.prototype;
 t.mock.method(proto,'list',async()=>rows.map(row=>({...row,task:null})));
 t.mock.method(proto,'status',async({intentId})=>({...rows.find(row=>row.intentId===intentId),task:receipts.get(intentId)}));
 t.mock.method(proto,'prepare',async args=>{
  const draft=canvas.document.drafts.find(draft=>draft.id===args.draftId);
  const row={...original,target:args.target,draft,music:args.music,intentId:args.intentId,phase:'prepared'};
  rows.push(row);return row;
 });
 t.mock.method(proto,'quote',async()=>({quoteId:'q'}));
 t.mock.method(proto,'submitConfirmed',async({intentId})=>{
  const row=rows.find(row=>row.intentId===intentId);
  assert.equal(project.pages[0].actions[1].prompt,row.draft.prompt);
  assert.equal(row.draft.prompt,'new lyrics');submits++;row.phase='submitted';
  const task={state:'submitted',feeState:'pending',actualPoints:null};receipts.set(intentId,task);return {...row,task};
 });
 const auth={getCoursewarePrincipal:()=>({key:'owner',assertCurrent(){}})};
 const saved=new CoursewareSavedMedia({withSaved:(_session,_can,fn)=>fn({project,host,check:async()=>{}})},auth);
 saved.hasEmbeddedTeaching=async()=>false;
 const native=new CoursewareNativeMusic(auth,()=>host,()=>sessionId,async()=>0);
 const route=async(operation,args)=>{
  if(operation==='write')write(args);
  else assert.equal(operation,'open');
  return {value:readView()};
 };
 const request={kind:'music',sourceSha256:source.sha256,pageNumber:1,actionId:slotId,model:'composer',prompt:'new lyrics',music:{title:'New song'}};
 const run=(replace=false)=>{const args={...request,...(replace?{replaceFailedIntentId:original.intentId}:{})};
  return embedded?native.execute(args,true,readView(),route,()=>true):saved.execute(sessionId,'courseware_media_prepare',args,()=>true);};
 receipts.set(original.intentId,{state:'failed',feeState:'released',actualPoints:0});
 const failed=await run();assert.equal(failed.media.task.state,'failed');assert.equal(failed.waitingFor,null);
 for(const task of [{state:'submission_unknown',feeState:'pending',actualPoints:null},{state:'submitted',feeState:'pending',actualPoints:null},
  {state:'failed',feeState:'pending',actualPoints:null},{state:'ready',feeState:'settled',actualPoints:1}]){
  receipts.set(original.intentId,task);const status=await run(true);assert.deepEqual(status.media.task,task);
  assert.equal(writes,0);assert.equal(submits,0);
 }
 receipts.set(original.intentId,{state:'failed',feeState:'released',actualPoints:0});
 const revised=await run(true);assert.notEqual(revised.job.intentId,original.intentId);
 assert.equal((await run(true)).job.intentId,revised.job.intentId);
 request.prompt='conflicting words';
 await assert.rejects(run(true),/绑定其他歌词|当前失败订单/);
 assert.equal(rows.length,2);assert.equal(writes,1);assert.equal(submits,1);assert.equal(original.draft.prompt,prompt);
});
