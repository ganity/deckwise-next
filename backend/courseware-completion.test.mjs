import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {startServer} from './server.mjs';
import {root} from './core.mjs';

test('courseware completion honors model budgets and thinking, and reports truncated output',async t=>{
 const previous=process.env.DECKWISE_NEXT_MODEL_MODE;process.env.DECKWISE_NEXT_MODEL_MODE='faux';
 const directory=await mkdtemp(join(root,'.tools/results/courseware-completion-')),app=await startServer({port:0,directory});
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});if(previous===undefined)delete process.env.DECKWISE_NEXT_MODEL_MODE;else process.env.DECKWISE_NEXT_MODEL_MODE=previous;});
 const {session}=await app.core.call('session.create',{title:'Completion regression',mode:'agent'});
 const state=await app.agents.get(session.id);
 state.model.model={id:'fixture',provider:'fixture',api:'openai-responses',reasoning:true,input:['text'],maxTokens:32768,contextWindow:128000};
 let options,stopReason='stop';
 state.model.models.complete=state.model.models.completeSimple=async(_model,_context,input)=>{options=input;return {content:[{type:'text',text:'{"goal":"ok"}'}],stopReason,usage:{}};};
 const input={system:'Return JSON',messages:[{role:'user',content:'A short lesson'}],thinkingLevel:'high'};
 await state.complete(input);assert.equal(options.maxTokens,32768);assert.equal(options.reasoning,'high');
 await state.complete({...input,maxOutputTokens:3000,thinkingLevel:'off'});assert.equal(options.maxTokens,3000);assert.equal(options.reasoning,undefined);
 await state.complete({...input,maxOutputTokens:999999});assert.equal(options.maxTokens,32768);
 stopReason='length';await assert.rejects(()=>state.complete(input),/模型输出达到.*上限.*截断/);
 stopReason='stop';assert.equal((await state.complete(input)).text,'{"goal":"ok"}');
 const deadline=new AbortController();let deadlineAttempts=0;
 state.model.models.completeSimple=async()=>{deadlineAttempts++;deadline.abort(new DOMException('Auxiliary model deadline exceeded','TimeoutError'));throw Error('OpenAI Responses stream ended before a terminal response event');};
 await assert.rejects(()=>state.complete({...input,signal:deadline.signal}),{name:'TimeoutError',message:'Auxiliary model deadline exceeded'});assert.equal(deadlineAttempts,1);

 let attempts=0;
 state.model.models.completeSimple=async()=>++attempts===1
  ?{content:[],stopReason:'error',errorMessage:'OpenAI Responses stream ended before a terminal response event'}
  :{content:[{type:'text',text:'Recovered'}],stopReason:'stop',usage:{}};
 assert.equal((await state.complete(input)).text,'Recovered');assert.equal(attempts,2);
 attempts=0;
 state.model.models.completeSimple=async()=>{
  if(++attempts===1)throw Error('OpenAI Responses stream ended before a terminal response event');
  return {content:[{type:'text',text:'Recovered thrown stream'}],stopReason:'stop',usage:{}};
 };
 assert.equal((await state.complete(input)).text,'Recovered thrown stream');assert.equal(attempts,2);
 for(const failure of [{stopReason:'error',errorMessage:'insufficient_quota'},{stopReason:'aborted',errorMessage:'Cancelled'}]){
  attempts=0;state.model.models.completeSimple=async()=>{attempts++;return {content:[],...failure};};
  await assert.rejects(()=>state.complete(input));assert.equal(attempts,1);
 }
 for(const failure of [Error('insufficient_quota'),Object.assign(Error('Cancelled'),{name:'AbortError'})]){
  attempts=0;state.model.models.completeSimple=async()=>{attempts++;throw failure;};
  await assert.rejects(()=>state.complete(input));assert.equal(attempts,1);
 }
 let streamed=0,read=0;
 state.model.models.streamSimple=()=>{
   streamed++;return {async *[Symbol.asyncIterator](){yield {type:'thinking_delta',delta:'x'};yield {type:'text_delta',delta:'OK'};},
     async result(){read++;return {content:[{type:'text',text:'OK'}],stopReason:'stop',usage:{input:10,output:2}};}};
 };
 const log=t.mock.method(console,'info',()=>{});
 assert.equal((await state.complete({...input,traceStage:'narration_semantics',tracePage:1})).text,'OK');
 assert.equal(streamed,1);assert.equal(read,1);
 const timing=JSON.parse(log.mock.calls.at(-1).arguments[1]);
 assert.equal(timing.inputTokens,10);assert.equal(timing.outputTokens,2);assert.equal(timing.attempt,1);assert.ok(Number.isFinite(timing.firstOutputMs));

});
