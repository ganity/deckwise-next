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
