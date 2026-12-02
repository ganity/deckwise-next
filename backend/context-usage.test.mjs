import test from 'node:test';
import assert from 'node:assert/strict';
import {contextOccupancy,contextWindow,usageContextWindow,previousUsageMessage} from './context-usage.mjs';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {startServer} from './server.mjs';
import {root} from './core.mjs';
import {resolveModels} from './models.mjs';
import {buildChatTranscript} from '../native/chat-transcript.mjs';
import {contextInspector} from '../native/context-inspector.mjs';

test('context occupancy uses the latest request including cache and falls back to reported total',()=>{
 assert.equal(contextOccupancy({input:19009,output:3835,cacheRead:5000,cacheWrite:100,reasoningTokens:50,totalTokens:99999}),27994);
 assert.equal(contextOccupancy({input:0,output:0,totalTokens:32000}),32000);
 assert.equal(contextOccupancy({input:-1,output:NaN,cacheRead:Infinity,totalTokens:42.4}),42);
 assert.equal(contextWindow(undefined),128000);assert.equal(contextWindow(0),128000);assert.equal(contextWindow(0.1),128000);assert.equal(contextWindow(200000),200000);
});

test('context window follows the model that produced the latest usage',async()=>{
 const provider={contextWindow:64000,models:[{id:'first',contextWindow:32000,contextWindowSource:'user'},{id:'second',contextWindow:128000,contextWindowSource:'catalog'}]};
 const core={call:async method=>method==='providers.get'?{provider}:{models:[{modelId:'first',contextWindow:200000},{modelId:'second',contextWindow:256000}]}};
 assert.equal(await usageContextWindow(core,{provider:'p',model:'first'}),32000);
 assert.equal(await usageContextWindow(core,{provider:'p',model:'second'}),256000);
 assert.equal(await usageContextWindow(core,{provider:'p',model:'missing'}),64000);
 assert.equal(await usageContextWindow(core,{provider:'p'}),64000);
 const invalidCatalog={call:async method=>method==='providers.get'?{provider:{contextWindow:64000,models:[{id:'first',contextWindow:32000,contextWindowSource:'catalog'},{id:'second',contextWindow:0.1,contextWindowSource:'user'}]}}:{models:[{modelId:'first',contextWindow:0.1},{modelId:'second',contextWindow:256000}]}};
 assert.equal(await usageContextWindow(invalidCatalog,{provider:'p',model:'first'}),32000);
 assert.equal(await usageContextWindow(invalidCatalog,{provider:'p',model:'second'}),256000);
 assert.equal(await usageContextWindow(core,{}),128000);
 assert.equal(await usageContextWindow({call:async()=>{throw Error('missing');}},{provider:'deleted',model:'first'}),128000);
 assert.equal(await usageContextWindow({call:async()=>({managedContextWindow:256000})},{provider:'deckwise-managed',model:'managed-model'}),256000);
 assert.equal(await usageContextWindow({call:async()=>({managedContextWindow:256000})},{provider:'deckwise-managed'}),256000);
});

test('managed model uses the configured runtime context window',async()=>{
 const core={call:async method=>method==='settings.get'?{managedContextWindow:256000}:{}};
 const model=await resolveModels(core,{},{});assert.equal(model.model.contextWindow,256000);
});

test('loads a split turn back to its user message even if usage is on the current page',async()=>{
 const conversation={id:1,entries:async()=>({items:[{id:2,model:[{role:'assistant',content:'工具调用'}]},{id:1,model:[{role:'user',content:'问题'}]}]})};
 const result=await previousUsageMessage({conversation},3,true);assert.deepEqual(result.entries.map(entry=>entry.id),[1,2]);assert.equal(result.message,undefined);
});

test('a real turn split across the current page keeps its tool in the inspector',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/context-split-'));const app=await startServer({port:0,directory});t.after(()=>app.close());
 const project=(await app.core.call('projects.create',{path:directory})).project,{session}=await app.core.call('session.create',{projectPath:project.path,mode:'agent'}),state=await app.agents.get(session.id);
 const write=async model=>{const item=await state.conversation.submit({type:'write',entry:{kind:'test',model}},context);await item.wait(context);};
 await write([{role:'user',content:'读取资料'}]);await write([{role:'assistant',content:[{type:'toolCall',id:'read-1',name:'Read',arguments:{}}]}]);await write([{role:'toolResult',toolCallId:'read-1',toolName:'Read',content:'结果'}]);
 for(let i=0;i<52;i++)await write([]);
 await write([{role:'assistant',content:'完成',usage:{input:100,output:20},durationMs:1000}]);
 const result=await app.agents.state(session.id);assert.ok(result.usage.previousEntries.some(entry=>entry.calls?.length));
 assert.equal(contextInspector(result.usage,buildChatTranscript(result.entries),result.entries).toolCalls,1);
});

test('host exposes latest request occupancy instead of cumulative usage',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/context-usage-'));const app=await startServer({port:0,directory});t.after(()=>app.close());
 const project=(await app.core.call('projects.create',{path:directory})).project;
 const {session}=await app.core.call('session.create',{projectPath:project.path,mode:'agent'});
 const state=await app.agents.get(session.id);
 for(const usage of [{input:100,output:10,totalTokens:110},{input:0,output:0,totalTokens:32000}]){
  const write=await state.conversation.submit({type:'write',entry:{kind:'test',model:[{role:'assistant',content:[{type:'text',text:'答复'}],timestamp:Date.now(),usage}]}},context);await write.wait(context);
 }
 const result=await app.agents.state(session.id);assert.equal(result.usage.contextTokens,32000);assert.ok(result.usage.contextWindow>0);assert.equal(result.usage.latest.input,0);
 const stopped=await state.conversation.submit({type:'write',entry:{kind:'test',model:[{role:'assistant',stopReason:'aborted',content:'中断的回复',usage:{input:0,output:0,totalTokens:0}}]}},context);await stopped.wait(context);
 const afterStop=await app.agents.state(session.id);assert.equal(afterStop.usage.contextTokens,32000);assert.equal(afterStop.entries.at(-1).usage,undefined);
 await app.core.call('settings.set',{managedContextWindow:256000});
 const write=await state.conversation.submit({type:'write',entry:{kind:'test',model:[{role:'assistant',provider:'deckwise-managed',model:'managed-model',content:[{type:'text',text:'托管模型答复'}],timestamp:Date.now(),usage:{input:32000,output:0}}]}},context);await write.wait(context);
 assert.equal((await app.agents.state(session.id)).usage.contextWindow,256000);
 for(let i=0;i<55;i++){const write=await state.conversation.submit({type:'write',entry:{kind:'test',model:[{role:'user',content:`后续消息 ${i}`}]}},context);await write.wait(context);}
 const olderUsage=await app.agents.state(session.id);assert.equal(olderUsage.entries.some(entry=>entry.text==='托管模型答复'),false);assert.equal(olderUsage.usage.contextTokens,32000);assert.equal(olderUsage.usage.contextWindow,256000);assert.ok(olderUsage.usage.previousEntries.some(entry=>entry.text==='托管模型答复'));
});
