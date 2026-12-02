import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {root} from './core.mjs';
import {startServer} from './server.mjs';
import {secretRefForProviderOauth} from './vendor-oauth.ts';

test('model OAuth pairs, isolates and removes accounts through the real Host',async t=>{
 const requested=[];
 const modelServer=createServer(async (req,res)=>{
  const parts=[];for await(const part of req)parts.push(part);
  requested.push({auth:req.headers.authorization,model:JSON.parse(Buffer.concat(parts)).model});
  const chunk=(delta,finish_reason)=>({id:'mock',object:'chat.completion.chunk',created:1,model:'mock-oauth',choices:[{index:0,delta,finish_reason}]});
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.end([chunk({role:'assistant',content:'已连接账户的回复'},null),chunk({},'stop')].map(value=>'data: '+JSON.stringify(value)+'\n\n').join('')+'data: [DONE]\n\n');
 });
 await new Promise(resolve=>modelServer.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>modelServer.close(resolve)));
 const baseUrl='http://127.0.0.1:'+modelServer.address().port+'/v1';
 const vendor={id:'openai',name:'OpenAI fixture',baseUrl,auth:{oauth:{name:'Fixture OAuth'}}};
 const model={id:'mock-oauth',name:'Fixture model',provider:vendor.id,api:'openai-completions',baseUrl,input:['text'],reasoning:false,contextWindow:128000,maxTokens:8192,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}};
 const oauthModels=credentials=>({
  getProviders:()=>[vendor],getProvider:id=>id===vendor.id?vendor:undefined,
  getModel:(id,modelId)=>id===vendor.id&&modelId===model.id?model:undefined,
  refresh:async()=>({errors:new Map()}),getAvailable:async()=>[model],
  login:async (id,_kind,interaction)=>{
   await interaction.notify({type:'auth_url',url:'https://example.test/authorize'});
   const code=await interaction.prompt({type:'manual_code',message:'Enter test code'});
   const credential={type:'oauth',access:'fixture-access-'+code,refresh:'fixture-refresh-'+code,expires:4102444800000};
   return credentials.modify(id,()=>credential);
  },
  getAuth:async id=>{const credential=await credentials.read(id);return credential&&{auth:{apiKey:credential.access,baseUrl}};},
 });
 const directory=await mkdtemp(join(root,'.tools/results/native-oauth-'));
 const opened=[];
 let app=await startServer({port:0,directory,oauthModels,openFile:async url=>{opened.push(url);}});
 t.after(()=>app.close());
 const post=async (action,fields={})=>{
  const response=await fetch(app.url+'/api/providers/oauth',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,...fields})});
  const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;
 };
 const event=async (loginId,kind)=>{
  for(let i=0;i<100;i++){
   const {events}=await post('events',{loginId});
   assert.doesNotMatch(JSON.stringify(events),/fixture-(?:access|refresh)-/);
   if(events.find(item=>item.kind===kind))return events.find(item=>item.kind===kind);
   const failure=events.find(item=>item.kind==='error');if(failure)assert.fail(failure.message);
   await delay(20);
  }
  assert.fail('Missing OAuth event '+kind);
 };
 const connect=async code=>{
  const {loginId}=await post('start',{vendorId:vendor.id});
  const {request}=await event(loginId,'prompt');
  assert.equal((await post('respond',{loginId,promptId:request.promptId,value:code})).accepted,true);
  return (await event(loginId,'done')).providerId;
 };
 const one=await connect('one'),two=await connect('two');
 assert.notEqual(one,two);assert.deepEqual(opened,['https://example.test/authorize','https://example.test/authorize']);
 const {vendors}=await post('list');
 assert.deepEqual(vendors[0].accounts.map(account=>account.connected),[true,true]);
 const {loginId}=await post('start',{vendorId:vendor.id});
 await event(loginId,'prompt');await post('cancel',{loginId});await event(loginId,'cancelled');
 assert.equal((await post('list')).vendors[0].accounts.length,2);
 await app.close();
 app=await startServer({port:0,directory,oauthModels,openFile:async()=>{}});
 const catalogResponse=await fetch(app.url+'/api/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({method:'providers.listModels',params:{providerId:two}})});
 assert.equal(catalogResponse.status,200);
 const catalog=await catalogResponse.json();assert.equal(catalog.source,'remote');assert.equal(catalog.models[0].displayName,'Fixture model');
 const sessionId=(await app.core.call('session.create',{title:'Account test',mode:'agent',providerId:two,modelId:model.id})).session.id;
 const state=await app.agents.get(sessionId);
 const submission=await app.agents.submit(sessionId,{text:'Hello',requestId:'oauth-request'});
 await (await state.harness.submission(submission.submissionId,context)).wait(context);
 assert.deepEqual(requested,[{auth:'Bearer fixture-access-two',model:model.id}]);
 assert.ok((await app.agents.state(sessionId)).entries.some(entry=>entry.text==='已连接账户的回复'));
 await post('delete',{providerId:one});
 assert.equal((await app.core.call('secrets.getForRuntime',{secretRef:secretRefForProviderOauth(one)})).value,null);
 assert.equal((await post('list')).vendors[0].accounts[0].providerId,two);
});
