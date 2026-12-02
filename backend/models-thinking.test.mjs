import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {isRetryableAssistantError,retryAssistantCall} from '@earendil-works/pi-ai/utils/retry';
import {resolveModels} from './models.mjs';

test('managed DeepSeek explicitly disables thinking only for an off Responses request',async t=>{
 const payloads=[];
 const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;payloads.push(JSON.parse(body));res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'local capture'}}));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const original=process.env.DECKWISE_LLM_BASE_URL;
 process.env.DECKWISE_LLM_BASE_URL=`http://127.0.0.1:${server.address().port}/v1`;
 t.after(()=>{if(original===undefined)delete process.env.DECKWISE_LLM_BASE_URL;else process.env.DECKWISE_LLM_BASE_URL=original;});
 const core={call:async()=>({})},auth={getState:()=>({status:'authenticated'}),resolveAccessToken:async()=> 'local-test-key'};
 for(const [modelId,thinkingLevel,reasoning] of [['deepseek-v4-1-flash','off',undefined],['deepseek-v4-1-flash','off','high'],['deepseek-v4-1-flash','omit','high'],['doubao-seed-2-1-turbo','off',undefined]]){
  const resolved=await resolveModels(core,auth,{modelId,thinkingLevel});
  await resolved.models.completeSimple(resolved.model,{messages:[{role:'user',content:'test',timestamp:Date.now()}],tools:[{name:'ppt_get_text',description:'Read PPT',parameters:{type:'object',properties:{}}}]},{reasoning});
 }
 assert.equal(payloads.length,4);
 assert.deepEqual(payloads[0].thinking,{type:'disabled'});
 assert.equal(payloads[1].reasoning.effort,'high');
 for(const payload of payloads.slice(1))assert.equal('thinking' in payload,false);
 assert.equal('reasoning' in payloads[2],false);
 for(const payload of payloads)assert.equal(payload.tools.length,1);
});

test('managed account quota stops retrying, while temporary 429s can still retry',async t=>{
 let code='AccountQuotaExceeded',requests=0;
 const server=createServer((_req,res)=>{
  requests++;
  res.writeHead(429,{'content-type':'application/json'});
  res.end(JSON.stringify({error:{code,type:'TooManyRequests',message:'You have exceeded the monthly usage quota.'}}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const original=process.env.DECKWISE_LLM_BASE_URL;
 process.env.DECKWISE_LLM_BASE_URL=`http://127.0.0.1:${server.address().port}/v1`;
 t.after(()=>{if(original===undefined)delete process.env.DECKWISE_LLM_BASE_URL;else process.env.DECKWISE_LLM_BASE_URL=original;});
 const {models,model}=await resolveModels({call:async()=>({})},{
  getState:()=>({status:'authenticated'}),resolveAccessToken:async()=> 'local-test-key',
 },{});
 const context={messages:[{role:'user',content:'test',timestamp:Date.now()}]};
 const quota=await retryAssistantCall(()=>models.completeSimple(model,context),{enabled:true,maxRetries:2,baseDelayMs:1});
 assert.equal(requests,1);
 assert.equal(isRetryableAssistantError(quota),false);
 assert.match(quota.errorMessage,/AccountQuotaExceeded/);
 code='RateLimitExceeded';
 const stream=models.streamSimple(model,context);
 for await(const event of stream)if(event.type==='error')assert.equal(isRetryableAssistantError(event.error),true);
 assert.equal(isRetryableAssistantError(await stream.result()),true);
});

test('response-stream upstream errors receive the configured ten retries',async()=>{
 let attempts=0;
 const result=await retryAssistantCall(async()=>{
  attempts++;
  return {role:'assistant',content:[],api:'openai-responses',provider:'deckwise-managed',model:'deepseek-v4-1-flash',stopReason:'error',errorMessage:'upstream_error: Upstream request failed',timestamp:Date.now()};
 },{enabled:true,maxRetries:10,baseDelayMs:1});
 assert.equal(attempts,11);
 assert.equal(result.stopReason,'error');
});
