import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BackgroundCourseware} from './background-courseware.mjs';

test('opening an editor does not wait behind active background teaching',async()=>{
 const background=new BackgroundCourseware({});
 const gate=Promise.withResolvers();
 let changed=false;
 const teaching=background.serial(()=>gate.promise);
 try {
  const opening=background.transition(async()=>{changed=true;});
  const result=await Promise.race([
   opening.then(()=> 'opened',error=>error.message),
   new Promise(resolve=>setImmediate(()=>resolve('still waiting'))),
  ]);
  assert.match(result,/后台课件正在处理/);
  assert.equal(changed,false);
 } finally {gate.resolve();await teaching;}
 await background.transition(async()=>{changed=true;});
 assert.equal(changed,true);
});

test('a failed background task releases the editor transition guard',async()=>{
 const background=new BackgroundCourseware({});
 await assert.rejects(background.serial(async()=>{throw Error('failed');}),/failed/);
 assert.equal(await background.transition(async()=> 'opened'),'opened');
});

test('a background WebView startup failure can be reported without losing the saved courseware',async t=>{
 const cause=Error('native WebView could not mount');
 const directory=await mkdtemp(join(tmpdir(),'deckwise-office-startup-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const background=new BackgroundCourseware({
  core:{},directory,readonlyOrigin:()=>undefined,createHandler:()=>({}),
  domain:{
   CoursewareNativeSave:class{async recover(){}},
   CoursewareSourceAdoption:class{async beforeOpen(){}},
   readLiveSource:async()=>Buffer.from('saved courseware'),
   sourceHash:()=> 'original',
   jobIdFor:()=> 'saved',
  },
  mount:async()=>{throw cause;},
 });
 await assert.rejects(background.open({sessionId:'test',workspace:'/lesson',source:'/lesson/saved.pptx'},'original',()=>{}),
  error=>error.message.startsWith('COURSEWARE_EDITOR_UNAVAILABLE:')&&error.cause===cause);
 assert.equal(background.worker,undefined);
});

test('an unrelated editor can open without interrupting background work',async()=>{
 const background=new BackgroundCourseware({});
 const gate=Promise.withResolvers();
 let released=false,opened=false;
 background.worker={sessionId:'generating',close:async()=>{released=true;}};
 const teaching=background.serial(()=>gate.promise,'generating');
 try {
  await background.transition(async()=>{opened=true;},['viewing']);
  assert.equal(opened,true);
  assert.equal(released,false);
  await assert.rejects(background.transition(async()=>{},['generating']),/后台课件正在处理/);
 } finally {gate.resolve();await teaching;}
});

test('new background work waits for an unrelated editor transition',async()=>{
 const background=new BackgroundCourseware({});
 const workGate=Promise.withResolvers(),openGate=Promise.withResolvers();
 const first=background.serial(()=>workGate.promise,'generating');
 const opening=background.transition(()=>openGate.promise,['viewing']);
 let nextStarted=false;
 const next=background.serial(async()=>{nextStarted=true;},'viewing');
 try {
  workGate.resolve();await first;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nextStarted,false);
 } finally {openGate.resolve();await opening;await next;}
 assert.equal(nextStarted,true);
});


test('a queued session can leave its idle visible editor without cancelling its background task',async()=>{
 const background=new BackgroundCourseware({});
 const firstGate=Promise.withResolvers(),closeGate=Promise.withResolvers();
 background.worker={sessionId:'first',close:async()=>assert.fail('active worker must stay open')};
 const first=background.serial(()=>firstGate.promise,'first');
 let nextStarted=false,closed=false;
 const next=background.serial(async()=>{nextStarted=true;},'queued');
 try {
  await new Promise(resolve=>setImmediate(resolve));
  const closing=background.transition(async()=>{closed=true;await closeGate.promise;},['queued']);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closed,true);
  firstGate.resolve();await first;
  assert.equal(nextStarted,false);
  closeGate.resolve();await closing;await next;
  assert.equal(nextStarted,true);
 } finally {firstGate.resolve();closeGate.resolve();await Promise.allSettled([first,next]);}
});
