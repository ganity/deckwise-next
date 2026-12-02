import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import JSZip from './node_modules/jszip/lib/index.js';
import {packNativeTeachingPptx} from '../.tools/business/pptx-worker/authoring.mjs';
import {refreshNativeMaicClassroom,readNativeTeachingPackage} from './domain.mjs';

test('saved acceptance distinguishes an unfinished rewrite from a repair of retained speech',async()=>{
 const {CoursewareSavedNarration}=await import('./domain.mjs');
 const bytes=await packNativeTeachingPptx({source:await readFile('fixtures/demo.pptx'),title:'Rewrite',
   pages:[1,2,3].map(n=>({pageId:'native-'+n,narration:'原来的备注。',actions:[]}))});
 const project={schemaVersion:'deckwise-courseware/1',projectId:'course',taskType:'import',title:'Rewrite',
   source:{sha256:createHash('sha256').update(bytes).digest('hex'),revision:'source'},teachingRevision:'before',
   pages:[1,2,3].map(n=>({pageId:'page-'+n,actions:[],locked:false,reviewState:'review'}))};
 let message;
 const host={call:async(method,args)=>{
   if(method==='courseware.project.context')return {project,completion:{ready:true,issues:[]}};
   if(method==='courseware.nativeRepairs.read')return {revision:1,failures:{'native-1':message}};
   return args;
 }};
 const saved=new CoursewareSavedNarration(()=>host,()=> 's',async()=>({}));
 saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/test.pptx',project,bytes,check:async()=>{}});
 for(const [pending,code] of [['这页重新生成的讲解尚未验证并保存。','NARRATION_MISSING'],['这页的教学修复尚未验证并保存。','NARRATION_REPAIR_UNRESOLVED']]){
   message=pending;
   const context=await saved.execute('s','courseware_narration_context',{},()=>true);
   assert.ok(context.completion.issues.some(issue=>issue.pageNumber===1&&issue.code===code),JSON.stringify(context.completion));
   assert.equal(context.completion.ready,false);
 }
});

test('a paid embedded import remains the source of body speech after older host notes were saved',async()=>{
 const packed=await packNativeTeachingPptx({source:await readFile(new URL('../fixtures/demo.pptx',import.meta.url)),title:'Import',
  pages:[1,2,3].map(n=>({pageId:`native-${n}`,narration:`Current speech ${n}`,actions:[]}))});
 const zip=await JSZip.loadAsync(packed),part='customXml/deckwise-native.xml';
 const xml=await zip.file(part).async('string'),carrier=JSON.parse(xml.slice(xml.indexOf('>')+1,xml.lastIndexOf('<')));
 const audio=Buffer.from('audio'),hash=createHash('sha256').update(audio).digest('hex'),id=`tts-${hash}`;
 carrier.pages[1].actions[0].audioAssetId=id;carrier.pages[1].actions[0].durationMs=1000;
 carrier.media=[{id,sha256:hash,mimeType:'audio/mpeg',byteLength:audio.length,durationMs:1000,data:audio.toString('base64')}];
 zip.file(part,`<teaching xmlns="urn:deckwise:native-teaching:1">${JSON.stringify(carrier)}</teaching>`);
 const bytes=await zip.generateAsync({type:'nodebuffer'}),sha256=createHash('sha256').update(bytes).digest('hex');
 const native=await readNativeTeachingPackage(bytes);
 const snapshot={projectId:'course',revision:null,sourceRevision:sha256,currentSourceRevision:sha256,assets:[],
  project:{taskType:'import',source:{sha256},pages:[1,2,3].map(n=>({pageId:`page-${n}`,actions:[{id:`stale-${n}`,type:'speech',text:`Old speech ${n}`,source:'notes'}]}))},
  mapping:{pages:[1,2,3].map(n=>({pageId:`page-${n}`,objects:[]}))},
  ir:{kind:'slides',sourceType:'pptx',title:'Import',pages:[1,2,3].map(n=>({id:`ir-${n}`,width:1000,height:563,elements:[],notes:''}))}};
 const result=await refreshNativeMaicClassroom({workspace:await mkdtemp(join(tmpdir(),'native-source-')),sessionId:'s',projectId:'course',jobId:'j',sourceBytes:bytes,
  host:{call:async(method,args)=>method==='courseware.classroom.source'?structuredClone(snapshot):args}});
 const speech=result.classroom.scenes[1].actions.find(a=>a.type==='speech');
 assert.equal(speech.text,native.pages[1].actions[0].text);
 assert.equal(speech.audioId,id);
 assert.equal(result.classroom.audioManifest.filter(a=>a.sceneId==='page-2').length,1);
 // A motion conversion failure must not discard independently verified speech audio.
 carrier.pages[1].actions[0].visualCues=[{id:'unmapped',atMs:0,endMs:600,
  effect:{type:'element_animation',elementId:'missing-object',effect:'pulse'}}];
 zip.file(part,`<teaching xmlns="urn:deckwise:native-teaching:1">${JSON.stringify(carrier)}</teaching>`);
 const changed=await zip.generateAsync({type:'nodebuffer'}),changedHash=createHash('sha256').update(changed).digest('hex');
 const previous=structuredClone(result.classroom);
 for(const action of previous.scenes[1].actions){delete action.audioId;delete action.audioUrl;}
 previous.audioManifest=previous.audioManifest.filter(a=>a.sceneId!=='page-2');
 const retry={...snapshot,revision:'saved',sourceRevision:sha256,currentSourceRevision:changedHash,classroom:previous,
  project:{...snapshot.project,source:{sha256:changedHash}}};
 const refreshed=await refreshNativeMaicClassroom({workspace:await mkdtemp(join(tmpdir(),'native-audio-')),sessionId:'s',projectId:'course',jobId:'j',sourceBytes:changed,
  host:{call:async(method,args)=>method==='courseware.classroom.source'?structuredClone(retry):args}});
 assert.equal(refreshed.classroom.scenes[1].metadata.nativeTeachingSyncPending,true);
 assert.equal(refreshed.classroom.scenes[1].actions.find(a=>a.type==='speech').audioId,id);
 assert.equal(refreshed.classroom.audioManifest.filter(a=>a.sceneId==='page-2').length,1);

});

test('a rewritten narration with identical text uses the new action’s archived voice for its cue',async()=>{
 const workspace=await mkdtemp(join(tmpdir(),'native-rewrite-'));
 const {writeFile}=await import('node:fs/promises');
 const assets=await Promise.all(['old','new'].map(async id=>{
  const bytes=Buffer.from(id),path=join(workspace,id);
  await writeFile(path,bytes);
  return {id,path,mimeType:'audio/mpeg',durationMs:1000,sha256:createHash('sha256').update(bytes).digest('hex')};
 }));
 const speech=(id,audioAssetId)=>({id,type:'speech',text:'An unchanged sentence.',audioAssetId,
  visualCues:[{id:'spot',atMs:0,endMs:600,effect:{type:'spotlight',elementId:'object'}}]});
 const seed={projectId:'course',revision:null,sourceRevision:'old',currentSourceRevision:'old',assets,
  project:{taskType:'scene',source:{sha256:'old'},pages:[{pageId:'page',actions:[speech('prior','old')]}]},
  mapping:{pages:[{pageId:'page',objects:[{objectId:'object',importElementId:'shape'}]}]},
  ir:{kind:'slides',sourceType:'pptx',title:'Course',pages:[{id:'page_1',width:1000,height:563,notes:'',
   elements:[{id:'shape',type:'text',sourceObjectName:'shape',sourceShapeId:'42',left:10,top:10,width:100,height:40,content:'<p>Text</p>'}]}]}};
 const run=()=>refreshNativeMaicClassroom({workspace,sessionId:'s',projectId:'course',jobId:'j',initialize:true,
  host:{call:async(method,args)=>method==='courseware.classroom.source'?structuredClone(seed):args}});
 seed.classroom=(await run()).classroom;
 assert.equal(seed.classroom.scenes[0].actions.find(a=>a.type==='speech').audioId,'old');
 seed.revision='saved';
 seed.currentSourceRevision='new';
 seed.project.source.sha256='new';
 seed.project.pages[0].actions=[speech('replacement','new')];
 const {classroom}=await run();
 const scene=classroom.scenes[0];
 assert.equal(scene.metadata.nativeTeachingSyncPending,undefined,scene.metadata.nativeTeachingSyncReason);
 assert.equal(scene.actions.find(a=>a.type==='speech').audioId,'new');
 assert.ok(scene.actions.filter(a=>a.type==='element_animation').length);
 assert.ok(scene.actions.filter(a=>a.type==='element_animation').every(a=>scene.content.canvas.elements.some(e=>e.id===a.elementId)));
 // Legacy classrooms may predate the native audio binding map.
 delete seed.classroom.scenes[0].metadata.nativeAudioBindings;
 seed.project.pages[0].actions=[speech('prior','new')];
 assert.equal((await run()).classroom.scenes[0].metadata.nativeTeachingSyncPending,undefined);

 for(const invalid of [
  {id:'lost-object',atMs:600,endMs:850,effect:{type:'spotlight',elementId:'removed'}},
  {id:'outside-audio',atMs:600,endMs:1400,effect:{type:'highlight',elementId:'object'}},
  {id:'stale-link',nativeAnimation:'object',atMs:600,endMs:800,effect:{type:'element_animation',elementId:'object',effect:'pulse'}},
  {id:'lost-motion',atMs:650,endMs:800,effect:{type:'element_animation',elementId:'removed',effect:'pulse'}},
 ]){
  const next=speech('replacement','new');
  next.visualCues.push(invalid);
  seed.project.pages[0].actions=[next];
  const partial=(await run()).classroom;
  const page=partial.scenes[0], elements=page.content.canvas.elements;
  assert.equal(page.metadata.nativeTeachingSyncPending,true);
  assert.equal(page.metadata.nativeCueRepairPending,true);
  assert.ok(page.metadata.nativeTeachingSyncReason.includes(invalid.id),page.metadata.nativeTeachingSyncReason);
  assert.equal(page.actions.find(a=>a.type==='speech').audioId,'new');
  const animations=page.actions.filter(a=>a.type==='element_animation');
  assert.equal(animations.length,2,'keep the valid spotlight');
  assert.ok(animations.every(a=>elements.some(e=>e.id===a.elementId)));
  assert.ok(animations.every(a=>a.speechCue?.timingTrackId==='new'));
  seed.classroom=partial;
  seed.sourceRevision='new';
  assert.equal((await run()).classroom.scenes[0].metadata.nativeTeachingSyncPending,true);
  next.visualCues.pop();
  seed.classroom=(await run()).classroom;
  assert.equal(seed.classroom.scenes[0].metadata.nativeTeachingSyncPending,undefined);
 }

});

for(const filled of [false,true]) test(`imported page-count mismatch ${filled?'protects existing teaching':'ignores an empty obsolete carrier'}`,async()=>{
 const {CoursewareSavedNarration}=await import('./domain.mjs');
 const packed=await packNativeTeachingPptx({source:await readFile(new URL('../fixtures/demo.pptx',import.meta.url)),title:'Import',
  pages:[1,2,3].map(n=>({pageId:`native-${n}`,narration:filled?`Saved speech ${n}`:'',actions:[]}))});
 const sha256=createHash('sha256').update(packed).digest('hex');
 const project={schemaVersion:'deckwise-courseware/1',projectId:'course',taskType:'import',title:'Import',
  source:{sha256,revision:'source'},teachingRevision:'teaching',pages:[1,2,3,4,5].map(n=>({pageId:`page-${n}`,actions:[],locked:false,reviewState:'review'}))};
 const seed={projectId:'course',revision:null,sourceRevision:'source',currentSourceRevision:'source',assets:[],project,
  mapping:{pages:project.pages.map(p=>({pageId:p.pageId,objects:[]}))},
  ir:{kind:'slides',sourceType:'pptx',title:'Import',pages:project.pages.map(p=>({id:p.pageId,width:1000,height:563,elements:[],notes:''}))}};
 const host={call:async(method,args)=>{
  if(method==='courseware.classroom.source')return structuredClone(seed);
  if(method==='courseware.project.context')return {project};
  if(method==='courseware.nativeRepairs.read')return {revision:0,failures:{}};
  if(method==='courseware.material.list')return [];
  return args;
 }};
 const saved=new CoursewareSavedNarration(()=>host,()=> 's',async()=>({}));
 saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/test.pptx',project,bytes:packed,check:async()=>{}});
 const context=()=>saved.execute('s','courseware_narration_context',{},()=>true);
 const classroom=async()=>refreshNativeMaicClassroom({workspace:await mkdtemp(join(tmpdir(),'empty-carrier-')),sessionId:'s',projectId:'course',jobId:'j',sourceBytes:packed,initialize:true,host});
 if(filled){await assert.rejects(context(),/page order differs/);await assert.rejects(classroom(),/page order differs/);return;}
 assert.equal((await context()).pageCount,5);
 assert.equal((await classroom()).classroom.scenes.length,5);
});

test('a generated slide background does not take the saved image object identity',async()=>{
 const workspace=await mkdtemp(join(tmpdir(),'native-background-'));
 const images=[Buffer.from('background'),Buffer.from('picture')];
 const {writeFile}=await import('node:fs/promises');
 const assets=await Promise.all(images.map(async(bytes,index)=>{
  const path=join(workspace,`${index}.png`);await writeFile(path,bytes);
  return {id:`image_${index}`,path,mimeType:'image/png',sha256:createHash('sha256').update(bytes).digest('hex')};
 }));
 const seed={projectId:'course',revision:null,sourceRevision:'old',currentSourceRevision:'old',assets,
  project:{taskType:'plain',pages:[{pageId:'page',actions:[]}]},mapping:{pages:[{pageId:'page',objects:[]}]},
  ir:{kind:'slides',sourceType:'pptx',title:'Import',pages:[{id:'page_1',width:1000,height:563,
   background:{type:'image',src:'import-asset:local:image_0'},elements:[],notes:''}]}};
 const run=()=>refreshNativeMaicClassroom({workspace,sessionId:'s',projectId:'course',jobId:'j',initialize:true,
  host:{call:async(name,args)=>name==='courseware.classroom.source'?structuredClone(seed):args}});
 seed.classroom=(await run()).classroom;seed.revision='saved';seed.currentSourceRevision='new';
 seed.ir.pages[0].elements.push({id:'picture',type:'image',sourceObjectName:'page_1_background',sourceShapeId:'42',
  left:10,top:10,width:100,height:100,src:'import-asset:local:image_1'});
 const {classroom}=await run();
 const elements=classroom.scenes[0].content.canvas.elements;
 assert.equal(new Set(elements.map(e=>e.id)).size,2);
 assert.equal(elements.find(e=>e.sourceShapeId==='42').id,'page_1_background');
 assert.equal(classroom.mediaManifest.length,2);
 assert.notEqual(classroom.mediaManifest[0].src,classroom.mediaManifest[1].src);
});

test('distinct canvas elements from one PowerPoint shape keep distinct IDs when initialized',async()=>{
 const seed={projectId:'course',revision:null,sourceRevision:'src',currentSourceRevision:'src',assets:[],
  project:{taskType:'plain',pages:[{pageId:'p',actions:[]}]},mapping:{pages:[{pageId:'p',objects:[]}]},
  ir:{kind:'slides',sourceType:'pptx',title:'chart',pages:[{id:'page_1',width:1000,height:563,notes:'',
   elements:['plot','caption'].map((id,index)=>({id,type:'text',content:id,sourceShapeId:'12',sourceObjectName:'chart',
    left:10,top:10+index*30,width:100,height:20}))}]}};
 const result=await refreshNativeMaicClassroom({workspace:await mkdtemp(join(tmpdir(),'native-compound-')),
  sessionId:'s',projectId:'course',jobId:'j',initialize:true,
  host:{call:async(name,args)=>name==='courseware.classroom.source'?structuredClone(seed):args}});
 assert.deepEqual(result.classroom.scenes[0].content.canvas.elements.map(element=>element.id),['plot','caption']);
});
