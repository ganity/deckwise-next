import test from 'node:test';
import assert from 'node:assert/strict';
import { CoursewareTurnContinuation } from './domain.mjs';

const path='.deckwise-ppt/scenes/current/plan.json';
function turn(name,args,details,isError=false) {
 return {message:{role:'assistant',stopReason:'toolUse',content:[{type:'toolCall',id:'call',name,arguments:args}]},
 toolResults:[{toolCallId:'call',toolName:name,isError,details,content:[]}]};
}
for (const via of ['compile','reopen']) test(`generated scene cannot restart planning: ${via}`,async()=>{
 const continuation=new CoursewareTurnContinuation();
 continuation.observe(via==='compile'?turn('courseware_scene_compile',{}, {generated:true,sourceSha256:'a'.repeat(64)}):
  turn('courseware_workflow_get',{}, {task:{taskType:'scene',generated:true}}));
 assert.match(continuation.draftWriteError('Write',{path,content:'{}'})??'',/already generated/);
 assert.match(continuation.draftWriteError('courseware_scene_plan_submit',{})??'',/already generated/);
 continuation.observe(turn('Write',{path,content:'{}'},{}));
 continuation.observe(turn('courseware_scene_plan_submit',{},undefined,true));
 const calls=[];
 await continuation.finish({message:{role:'assistant',stopReason:'stop',content:[]},toolResults:[]},
  {canWait:()=>true,execute:async name=>{calls.push(name);return {details:{sourceSha256:'a'.repeat(64),jobs:[],completion:{ready:true},teachingReady:true},content:[]};}});
 assert.ok(!calls.includes('courseware_scene_plan_submit'));
 continuation.reset();
 assert.equal(continuation.draftWriteError('Write',{path,content:'{}'}),undefined);
});
