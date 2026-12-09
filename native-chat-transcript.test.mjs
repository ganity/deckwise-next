import test from 'node:test';
import assert from 'node:assert/strict';
import {buildChatTranscript} from './native/chat-transcript.mjs';
import {projectChat} from './backend/chat-projection.mjs';
const user=(id,text)=>({id,role:'user',text});
const assistant=(id,text,extra={})=>({id,role:'assistant',text,...extra});
const call={id:'read',name:'Read',arguments:{path:'lesson.md'},status:'running',output:'partial'};
const result={id:'result',role:'toolResult',text:'file content',callId:'read',toolName:'Read'};

test('provider rounds become one turn with progress and final text outside the process',()=>{
 const input=[user('u','make a deck'),assistant('a','先检查资料。',{thinking:'页数要保持八页。',calls:[call],usage:{input:10,output:2},durationMs:1000}),result,assistant('b','已完成 **八页正文**。',{usage:{input:20,output:4},durationMs:2000})];
 const snapshot=JSON.stringify(input),rows=buildChatTranscript(input),turn=rows[1];
 assert.equal(rows.length,2);assert.equal(turn.id,'turn:u');assert.deepEqual(turn.responses.map(entry=>entry.id),['a','b']);
 assert.deepEqual(turn.process.map(step=>step.kind),['thinking','tool']);assert.equal(turn.steps,2);
 assert.equal(turn.process[1].result,'file content');assert.equal(turn.process[1].status,'complete');assert.equal(turn.process[1].call.id,'read');
 assert.deepEqual(turn.usage,{inputTokens:30,outputTokens:6,totalTokens:0});assert.equal(turn.durationMs,3000);
 assert.equal(turn.content,'先检查资料。\n\n已完成 **八页正文**。');assert.equal(turn.actionId,'b');assert.equal(JSON.stringify(input),snapshot);
});

test('call-only assistants and blank tool results are preserved once; failed tools remain visible',()=>{
 const projected=projectChat({docs:{},entries:[{id:1,model:[{role:'assistant',content:[{type:'toolCall',...call}],usage:{input:7,output:1},durationMs:200}]},{id:2,model:[{role:'toolResult',content:'',toolCallId:'read',toolName:'Read',isError:true}]}]});
 assert.equal(projected.entries.length,2);
 const turn=buildChatTranscript(projected.entries)[0];assert.equal(turn.process.length,1);assert.equal(turn.steps,1);assert.equal(turn.failed,true);assert.equal(turn.process[0].status,'error');assert.equal(turn.responses.length,0);assert.equal(turn.usage.inputTokens,7);
});

test('live text remains visible after the model commits it and starts a tool call',()=>{
 const input=[user('u','work'),assistant('live-answer','正在检查。')];
 const initial=buildChatTranscript(input,{busy:true})[1];assert.equal(initial.active,true);assert.equal(initial.responses.length,1);
 const toolRound=buildChatTranscript([input[0],assistant('committed','正在检查。',{calls:[call]}),result,assistant('live-answer','完成了。')],{busy:true})[1];
 assert.equal(toolRound.id,initial.id);assert.deepEqual(toolRound.responses.map(entry=>entry.text),['正在检查。','完成了。']);assert.equal(toolRound.process[0].kind,'tool');
 const complete=buildChatTranscript([input[0],assistant('committed','正在检查。',{calls:[call]}),result,assistant('final','完成了。')])[1];assert.equal(complete.id,initial.id);assert.equal(complete.active,false);
});

test('users, steering and system messages separate turns; older turns are never marked active',()=>{
 const rows=buildChatTranscript([user('u','one'),assistant('a','answer'),{...user('s','steer'),steering:true},assistant('b','new answer'),{id:'system',role:'system',text:'boundary'},assistant('c','last')],{busy:true});
 assert.deepEqual(rows.filter(row=>row.kind==='assistant-turn').map(turn=>[turn.id,turn.active]),[['turn:u',false],['turn:s',false],['turn:system',true]]);
});

test('errors remain outside process even if a later tool follows; compact mode counts only visible steps',()=>{
 const input=[user('u','work'),assistant('bad','失败说明',{error:'模型错误',thinking:'visible reasoning',calls:[call]}),{...result,isError:true}];
 const turn=buildChatTranscript(input,{busy:true,thinkingDisplayMode:'compact'})[1];assert.equal(turn.responses[0].error,'模型错误');assert.equal(turn.steps,1);assert.equal(turn.failed,true);
 const thinking=buildChatTranscript([user('u','work'),assistant('live-answer','',{thinking:'only reasoning'})],{busy:true,thinkingDisplayMode:'compact'})[1];assert.equal(thinking.steps,1);assert.equal(thinking.thinking,true);
 const finished=buildChatTranscript([user('u','work'),assistant('a','',{thinking:'only reasoning'})],{thinkingDisplayMode:'compact'})[1];assert.equal(finished.steps,0);
});

test('truncated histories retain orphan tool output instead of silently dropping it',()=>{
 const turn=buildChatTranscript([{...result,isError:true},assistant('b','answer')])[0];assert.equal(turn.process[0].result,'file content');assert.equal(turn.failed,true);assert.equal(turn.responses[0].text,'answer');
});

test('reused tool call ids in later rounds cannot overwrite earlier results or lifecycle state',()=>{
 const view={docs:{'pi.live':{tools:[{callId:'same',status:'running',output:'second progress'}]}},entries:[
  {id:1,model:[{role:'assistant',content:[{type:'toolCall',id:'same',name:'Read',arguments:{path:'one'}}]}]},
  {id:2,model:[{role:'toolResult',toolCallId:'same',content:'first result'}]},
  {id:3,model:[{role:'assistant',content:[{type:'toolCall',id:'same',name:'Read',arguments:{path:'two'}}]}]},
 ]};
 const projected=projectChat(view);assert.equal(projected.entries[0].calls[0].status,'done');assert.equal(projected.entries[2].calls[0].status,'running');
 const turn=buildChatTranscript(projected.entries,{busy:true})[0];assert.deepEqual(turn.process.map(step=>step.result),['first result','second progress']);
});

test('recorded timing and generation identity survive streaming settlement without inventing timestamps',()=>{
 const view={docs:{'pi.live':{run:{taskId:9},generation:{message:{role:'assistant',content:[{type:'thinking',thinking:'checking'}],timestamp:1000,durationMs:500}}}},entries:[]};
 const live=buildChatTranscript(projectChat(view).entries,{busy:true})[0];
 view.docs={};view.entries=[{id:12,byTaskId:9,model:[{role:'assistant',content:[{type:'thinking',thinking:'checking'},{type:'text',text:'answer'}],timestamp:1000,durationMs:2000}]}];
 const settled=buildChatTranscript(projectChat(view).entries)[0];assert.equal(settled.process[0].id,live.process[0].id);assert.equal(settled.startedAt,1000);assert.equal(settled.endedAt,3000);
 const noTiming=buildChatTranscript([assistant('a','answer')])[0];assert.equal(noTiming.startedAt,undefined);assert.equal(noTiming.endedAt,undefined);
});

test('save confirmation follows the original receipt and preserves unrelated errors',()=>{
 const save=(id,value)=>({id,role:'toolResult',toolName:'ppt_save',callId:id,text:JSON.stringify(value)});
 const pending=save('a',{code:'OFFICE_SAVE_PENDING',saveRequestId:'first'}),other=save('b',{saveRequestId:'other',sha256:'f'.repeat(64)});
 const entries=[pending,other,{...result,isError:true}];
 const waiting=buildChatTranscript(entries)[0];
 assert.equal(waiting.process[0].status,'awaitingConfirmation');assert.equal(waiting.awaitingConfirmation,true);
 const resumed=buildChatTranscript(entries,{confirmedSaveId:'first'})[0];
 assert.equal(resumed.process[0].status,'recovered');assert.equal(resumed.process[0].result,pending.text);
 assert.equal(resumed.failed,true);assert.equal(resumed.awaitingConfirmation,false);
 const same=buildChatTranscript([pending,save('c',{saveRequestId:'first',sha256:'e'.repeat(64)})])[0];
 assert.equal(same.process[0].status,'recovered');
});

test('failed music keeps the supplier reason visible in a collapsed turn',()=>{
 const failure='音乐生成失败。歌词版权审核拒绝。请改用原创歌词。';
 const tool={...result,toolName:'courseware_media_refresh',text:JSON.stringify({media:{
  operation:'music',task:{state:'failed',errorMessage:failure}
 }})};
 const turn=buildChatTranscript([user('u','生成歌曲'),tool,assistant('a','已查到订单。')])[1];
 assert.deepEqual(turn.musicFailures,[failure]);
});
