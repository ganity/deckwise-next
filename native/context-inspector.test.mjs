import test from 'node:test';
import assert from 'node:assert/strict';
import {contextInspector,formatContextTokens,contextColor} from './context-inspector.mjs';

test('tool counts group names after trimming like the desktop inspector',()=>{
 const result=contextInspector({latest:{input:1,output:1}},[{kind:'assistant-turn',usage:{outputTokens:1},process:[{kind:'tool',call:{name:'Read'},entry:{}},{kind:'tool',call:{name:' Read '},entry:{}},{kind:'tool',entry:{toolName:' '}}]}]);
 assert.equal(result.toolCalls,3);assert.equal(result.toolKinds,2);
});

test('uses the latest turn with usage and ignores a later streaming turn',()=>{
 const tool={kind:'tool',call:{name:'Read',arguments:{path:'a'}},entry:{},result:'done'};
 const history=[{kind:'assistant-turn',usage:{outputTokens:50},durationMs:2000,process:[tool,tool]},{kind:'assistant-turn',process:[],active:true}];
 assert.equal(contextInspector({input:1},history),undefined);
 const result=contextInspector({latest:{input:100,output:50}},history);
 assert.equal(result.throughput,25);assert.equal(result.toolCalls,2);assert.equal(result.toolKinds,1);assert.ok(result.toolTokens>0);
 assert.equal(contextInspector({latest:{input:100,cacheRead:300}},history).cacheRate,75);
 assert.equal(contextInspector({latest:{input:0,cacheRead:0}},history).cacheRate,undefined);
 assert.equal(contextInspector({latest:{}},[{kind:'assistant-turn',usage:{outputTokens:0},process:[]}]).throughput,undefined);
});

test('compact token counts follow the original unit boundaries',()=>{
 assert.equal(formatContextTokens(950), '950');assert.equal(formatContextTokens(1500),'1.5K');assert.equal(formatContextTokens(999999),'1M');assert.equal(formatContextTokens(1050000),'1.05M');
});

test('capacity colors use the rounded remaining percentage in either theme',()=>{
 assert.equal(contextColor(744,1000,true),'#ffffff');assert.equal(contextColor(746,1000,true),'#ff8549');
 assert.equal(contextColor(896,1000,false),'#e02e2a');assert.equal(contextColor(750,1000,false),'#e25507');
});

test('uses the projected prior turn during a new streaming response',async()=>{
 const {buildChatTranscript}=await import('./chat-transcript.mjs');
 const entries=[{id:'1:0',role:'user',text:'first'},
  {id:'2:0',role:'assistant',text:'',calls:[{id:'c',name:'Read',arguments:{path:'a'}}],usage:{input:10,output:20},durationMs:1000},
  {id:'3:0',role:'toolResult',callId:'c',toolName:'Read',text:'done'},
  {id:'4:0',role:'assistant',text:'answer',usage:{input:30,output:40},durationMs:1000},
  {id:'5:0',role:'user',text:'next'}, {id:'live-answer',role:'assistant',text:'working'}];
 const result=contextInspector({latest:{input:30,output:40}},buildChatTranscript(entries,{busy:true}));
 assert.equal(result.toolCalls,1);assert.equal(result.toolKinds,1);assert.equal(result.throughput,30);
});

test('includes estimated output from an interrupted request in turn speed',async()=>{
 const {projectChat}=await import('../backend/chat-projection.mjs');
 const {buildChatTranscript}=await import('./chat-transcript.mjs');
 const view={entries:[{id:'1',model:[{role:'user',content:'test'},
  {role:'assistant',content:'first',usage:{input:10,output:20},durationMs:1000},
  {role:'assistant',content:'中'.repeat(160),stopReason:'aborted',usage:{input:0,output:0,totalTokens:0},durationMs:1000}]}]};
 const entries=projectChat(view).entries;
 const result=contextInspector({latest:{input:10,output:20}},buildChatTranscript(entries));
 assert.equal(result.throughput,30);assert.equal(result.throughputEstimated,true);
});

test('uses the older turn supplied when it is outside the visible history',()=>{
 const previousEntries=[{id:'1:0',role:'user',text:'读取资料'},{id:'2:0',role:'assistant',text:'',calls:[{id:'c',name:'Read',arguments:{}}],usage:{input:1,output:20},durationMs:1000},{id:'3:0',role:'toolResult',callId:'c',toolName:'Read',text:'done'},{id:'4:0',role:'assistant',text:'完成',usage:{input:2,output:40},durationMs:1000}];
 const result=contextInspector({latest:{input:2,output:40},previousEntries},[{kind:'message',entry:{id:'60:0',role:'user',text:'后续'}}]);
 assert.equal(result.toolCalls,1);assert.equal(result.toolKinds,1);assert.equal(result.throughput,30);
});

test('joins an older tool request with its result in the visible history',()=>{
 const previousEntries=[{id:'1:0',role:'user',text:'读取资料'},{id:'2:0',role:'assistant',text:'',calls:[{id:'c',name:'Read',arguments:{}}],usage:{input:1,output:20},durationMs:1000}];
 const entries=[{id:'3:0',role:'toolResult',callId:'c',toolName:'Read',text:'查询结果'},{id:'4:0',role:'user',text:'后续问题'}];
 const result=contextInspector({latest:{input:1,output:20},previousEntries},[],entries);
 assert.equal(result.toolCalls,1);assert.equal(result.toolKinds,1);assert.ok(result.toolTokens>0);
});

test('includes older tools when the latest usage is in the visible part of the same turn',()=>{
 const previousEntries=[{id:'1:0',role:'user',text:'读取资料'},{id:'2:0',role:'assistant',text:'',calls:[{id:'c',name:'Read',arguments:{}}]},{id:'3:0',role:'toolResult',callId:'c',toolName:'Read',text:'结果'}];
 const entries=[{id:'4:0',role:'assistant',text:'完成',usage:{input:10,output:20},durationMs:1000}];
 const result=contextInspector({latest:{input:10,output:20},previousEntries},[{kind:'assistant-turn',usage:{outputTokens:20},process:[]}],entries);
 assert.equal(result.toolCalls,1);assert.equal(result.toolKinds,1);
});

test('loading still earlier history does not replace the latest usage turn',()=>{
 const previousEntries=[{id:'3:0',role:'user',text:'新问题'},{id:'4:0',role:'assistant',text:'',calls:[{id:'new',name:'Read',arguments:{}}]},{id:'5:0',role:'toolResult',callId:'new',toolName:'Read',text:'新结果'}];
 const entries=[{id:'1:0',role:'user',text:'旧问题'},{id:'2:0',role:'assistant',text:'旧回答',usage:{input:1,output:1}},...previousEntries,{id:'6:0',role:'assistant',text:'新回答',usage:{input:10,output:20},durationMs:1000}];
 const result=contextInspector({latest:{input:10,output:20},previousEntries},[],entries);
 assert.equal(result.toolCalls,1);assert.equal(result.throughput,20);
});

test('uses recorded tool usage when available and estimates older tool results',async()=>{
 const {projectChat}=await import('../backend/chat-projection.mjs');
 const {buildChatTranscript}=await import('./chat-transcript.mjs');
 const view={entries:[{id:'1',model:[{role:'user',content:'test'},{role:'assistant',content:[{type:'toolCall',id:'a',name:'Read',arguments:{path:'a'}},{type:'toolCall',id:'b',name:'Read',arguments:{path:'b'}}],usage:{input:1,output:1}},{role:'toolResult',toolCallId:'a',toolName:'Read',content:'done',toolUsage:{argumentTokens:40,resultTokens:60,totalTokens:100}},{role:'toolResult',toolCallId:'b',toolName:'Read',content:'done'}]}]};
 const entries=projectChat(view).entries, result=contextInspector({latest:{input:1,output:1}},buildChatTranscript(entries));
 assert.equal(entries.find(entry=>entry.callId==='a').toolUsage.totalTokens,100);
 assert.equal(result.toolCalls,2);assert.equal(result.toolTokens,100+Math.ceil(JSON.stringify({tool:'Read',arguments:{path:'b'}}).length/4)+1);
});

test('tool completion timestamps and durations produce the correct turn timing',async()=>{
 const {projectChat}=await import('../backend/chat-projection.mjs');
 const {buildChatTranscript}=await import('./chat-transcript.mjs');
 const view={entries:[{id:'1',model:[{role:'user',content:'test'},{role:'assistant',timestamp:10000,durationMs:1000,content:[{type:'toolCall',id:'a',name:'Read',arguments:{}}],usage:{input:1,output:1}},{role:'toolResult',toolCallId:'a',toolName:'Read',timestamp:15000,durationMs:4000,content:'done'}]}]};
 const entries=projectChat(view).entries,turn=buildChatTranscript(entries).find(row=>row.kind==='assistant-turn');
 assert.equal(entries.find(entry=>entry.role==='toolResult').durationMs,4000);
 assert.equal(turn.startedAt,11000);assert.equal(turn.endedAt,15000);
});
