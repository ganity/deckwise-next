import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {nativeTeachingBridge} from './native-teaching-bridge.mjs';
import {hasEmbeddedTeaching,savedTeachingProgress} from './domain.mjs';

test('legacy automatic note copies cannot hide saved teaching or real embedded media', () => {
 const notes = {pages:[{actions:[{type:'speech',source:'notes',text:'Original notes'}]}],media:[]};
 const saved = {pages:[{actions:[{type:'speech',audioAssetId:'saved-speech'}]}]};
 assert.equal(hasEmbeddedTeaching(notes), true);
 assert.equal(hasEmbeddedTeaching(notes, saved), false);
 assert.equal(hasEmbeddedTeaching({...notes, media:[{id:'embedded-speech'}]}, saved), true);
 assert.equal(hasEmbeddedTeaching({...notes, assessments:{quiz:{}}}, saved), true);
});

test('editor progress tracks saved quiz audio separately from required images and ignores obsolete bindings',()=>{
 const project={projectId:'course',source:{revision:'ppt'},teachingRevision:'current',
  pages:[{pageId:'body',actions:[{type:'speech',text:'Teaching',audioAssetId:'body-audio'}]},{pageId:'quiz',actions:[]}]};
 const quiz={id:'scene-quiz',metadata:{nativePageId:'quiz',nativeTeachingRevision:'current',assessmentSpeechIds:{'scene-quiz':'quiz-speech'}},
  actions:[{id:'quiz-speech',type:'speech',text:'Which?',audioId:'quiz-audio'}],
  content:{type:'quiz',questions:[{type:'single',question:'Which?',options:[{value:'A',label:'One'},{value:'B',label:'Two'}]}]}};
 const view={projectId:'course',sourceRevision:'ppt',classroom:{
  scenes:[{id:'scene-body',metadata:{nativePageId:'body',nativeTeachingRevision:'current'},content:{type:'slide'}},quiz],
  audioManifest:[{sceneId:'scene-quiz',actionId:'quiz-speech',audioId:'quiz-audio'}]}};
 assert.deepEqual(savedTeachingProgress(project,view),{total:2,audio:2,ready:2});
 quiz.content.optionImagePolicy={required:false};
 assert.deepEqual(savedTeachingProgress(project,view),{total:2,audio:2,ready:2});
 view.classroom.scenes[0].metadata.nativeTeachingSyncPending=true;
 assert.deepEqual(savedTeachingProgress(project,view),{total:2,audio:2,ready:1});
 delete view.classroom.scenes[0].metadata.nativeTeachingSyncPending;
 quiz.actions[0].text='Which?\nA. One\nB. Two';
 assert.deepEqual(savedTeachingProgress(project,view),{total:2,audio:1,ready:1});
 quiz.actions[0].text='Which?';
 quiz.content.questions[0].question='New question?';
 assert.deepEqual(savedTeachingProgress(project,view),{total:2,audio:1,ready:1});
 quiz.content.questions[0].question='Which?';
 quiz.metadata.nativeTeachingRevision='obsolete';
 assert.deepEqual(savedTeachingProgress(project,view),{total:2,audio:1,ready:1});
});

test('media previews cross the HTTP bridge as Uint8Array',async()=>{
 const owner={},commands=[];
 const bridge=nativeTeachingBridge(async()=>({bytes:new Uint8Array([0,128,255]),mimeType:'audio/mpeg'}),(id,payload)=>commands.push({type:'document:teaching-response',id,payload}),()=>owner);
 bridge.ready();await bridge.receive('preview',{},owner);
 const catalogCommand={type:'document:teaching-response',id:'media:list',payload:{result:[]}};
 const wire=JSON.stringify({command:commands[0],catalogCommand}), delivered=[];
 const window={addEventListener(){},sessionStorage:{getItem(){return null;},removeItem(){}}};
 const fetch=async url=>{
  if(url.includes('/connect'))return {ok:true,status:200,json:async()=>({token:'test'})};
  assert.equal(new URL(url,'http://localhost').searchParams.get('catalog'),'1');
  return {ok:true,status:200,json:async()=>JSON.parse(wire)};
 };
 runInNewContext(await readFile(new URL('../office-host.js',import.meta.url),'utf8'),{window,fetch,crossOriginIsolated:true,SharedArrayBuffer,Uint8Array,atob,console,setTimeout(){}});
 window.deckwiseEditorHost.onCommand(value=>delivered.push(value));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(delivered[0].id,'preview');
 assert.ok(delivered[0].payload.result.bytes instanceof Uint8Array);
 assert.deepEqual([...delivered[0].payload.result.bytes],[0,128,255]);
 assert.deepEqual(delivered[1],catalogCommand);
});

test('reopen clears only the exact committed classroom draft',async()=>{
 const source=await readFile(new URL('../office-host.js',import.meta.url),'utf8');
 const saved={projectId:'office-test',revision:'r1',sourceRevision:'s1',classroom:{question:'saved'}};
 for(const [draft,removed,receipt] of [[saved,true,saved],[{...saved,classroom:{question:'newer'}},false,saved],[{...saved,revision:'r2'},false,saved],[saved,false,undefined]]){
  const data=new Map([['maic-classroom-draft:office-test',JSON.stringify(draft)]]);let reloaded=false;
  const window={addEventListener(){},sessionStorage:{getItem(){return null;},removeItem(){},setItem(){}},localStorage:{getItem:key=>data.get(key),removeItem:key=>data.delete(key)},location:{reload(){reloaded=true;}}};
  const fetch=async url=>({ok:true,status:200,json:async()=>url.includes('/connect')?{token:'test'}:{command:{type:'deckwise:reload',token:'reopen',savedDraft:receipt}}});
  runInNewContext(source,{window,fetch,crossOriginIsolated:true,SharedArrayBuffer,Uint8Array,atob,console,setTimeout(){}});
  window.deckwiseEditorHost.onCommand(()=>{});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reloaded,true);assert.equal(!data.has('maic-classroom-draft:office-test'),removed);
 }
});

test('each open selects the teaching source before notifying the editor', async () => {
 const source = await readFile(new URL('../office-host.js', import.meta.url), 'utf8');
 const commands = [
  {type:'document:open-buffer', payload:{useEmbeddedTeaching:true}},
  {type:'document:open-buffer', payload:{}},
 ];
 const window = {addEventListener(){}, sessionStorage:{getItem(){return null;}, removeItem(){}}};
 const fetch = async url => ({ok:true, status:200, json:async () =>
  url.includes('/connect') ? {token:'test'} : {command:commands.shift()}});
 let nextPoll;
 runInNewContext(source, {window, fetch, crossOriginIsolated:true, SharedArrayBuffer, Uint8Array, atob, console,
  setTimeout(callback){nextPoll=callback;}});
 const teachingSources = [];
 window.deckwiseEditorHost.onCommand(command => {
  teachingSources.push(window.deckwiseEditorHost.usesHostTeaching);
  assert.equal(Object.hasOwn(command.payload, 'useEmbeddedTeaching'), false);
 });
 await new Promise(resolve => setImmediate(resolve));
 nextPoll();
 await new Promise(resolve => setImmediate(resolve));
 assert.deepEqual(teachingSources, [false, true]);
});

test('expired editor tokens freeze the old document without replaying commands',async()=>{
 let frozen=false,connects=0,timers=0;
 const document={createElement:()=>({style:{},remove(){}}),documentElement:{appendChild(){frozen=true;}},addEventListener(){},querySelectorAll:()=>[]};
 const window={document,addEventListener(){},sessionStorage:{getItem(){return null;},removeItem(){}}};
 const fetch=async url=>url.includes('/connect')?(connects++,{ok:true,json:async()=>({token:'old'})}):{ok:false,status:403};
 runInNewContext(await readFile(new URL('../office-host.js',import.meta.url),'utf8'),{window,document,fetch,crossOriginIsolated:true,SharedArrayBuffer,console:{error(){}},setTimeout(){timers++;}});
 window.deckwiseEditorHost.onCommand(()=>assert.fail('stale command replayed'));
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(frozen,true);assert.equal(connects,1);assert.equal(timers,0);
});
