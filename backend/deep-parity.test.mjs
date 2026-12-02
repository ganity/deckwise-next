import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {BusinessCore,root} from './core.mjs';
import {listProviderModels,testProviderConnection} from './provider-models.mjs';
import {scanModelConfigs} from './domain.mjs';
import {startServer} from './server.mjs';
import {Permissions,PERMISSION_TIMEOUT_MS} from './permissions.mjs';
import {providerPayload} from '../native/provider-config.ts';

test('editing preserves binding overrides and provider identity; invalid limits and endpoints fail',()=>{
 const binding={id:'custom',contextWindow:200000,maxTokens:4000,thinkingLevels:['high','off'],defaultThinkingLevel:'high',thinkingProtocol:'vendor',supportsImages:false,alias:'Private'};
 const provider={id:'p',type:'named',authKind:'api_key_and_base_url',models:[binding]};
 const draft={name:'Example',baseUrl:'https://example.com/v1/responses/',apiStyle:'responses',secret:'',headers:'{}',models:[binding]};
 const payload=providerPayload(provider,draft);assert.equal(payload.baseUrl,'https://example.com/v1');assert.equal(payload.models[0].defaultThinkingLevel,'high');assert.equal(payload.models[0].thinkingProtocol,'vendor');assert.equal(payload.models[0].supportsImages,false);assert.equal(payload.models[0].alias,'Private');assert.equal('type' in payload,false);assert.equal('authKind' in payload,false);assert.equal('secretValue' in payload,false);
 assert.throws(()=>providerPayload(provider,{...draft,baseUrl:'https://user:pass@example.com'}));assert.throws(()=>providerPayload(provider,{...draft,models:[{...binding,maxTokens:'NaN'}]}));assert.throws(()=>providerPayload(provider,{...draft,models:[binding,{...binding,id:'CUSTOM'}]}));assert.throws(()=>providerPayload(provider,{...draft,headers:'[]'}));
 const oauth=providerPayload({...provider,authKind:'oauth'}, {...draft,baseUrl:'',secret:'ignored',headers:'[]'});
 assert.deepEqual(Object.keys(oauth),['id','name','models','defaultModelId']);assert.equal(oauth.models[0].alias,'Private');
});

test('real core discovers, caches and preserves models without leaking saved credentials to edited endpoints',async t=>{
 const received=[];let fail=false;
 const server=createServer((req,res)=>{received.push({url:req.url,authorization:req.headers.authorization});res.writeHead(fail?503:200,{'content-type':'application/json'});res.end(JSON.stringify({data:[{id:'remote-model'}]}));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const directory=await mkdtemp(join(root,'.tools/provider-parity-'));const core=new BusinessCore(directory);t.after(async()=>{await core.close();await rm(directory,{recursive:true,force:true});});await core.start();
 const baseUrl=`http://127.0.0.1:${server.address().port}/v1`;
 const {provider}=await core.call('providers.create',{name:'Local service',type:'openai_compatible',protocol:'openai_compatible',authKind:'api_key_and_base_url',baseUrl,apiStyle:'responses',defaultModelId:'saved-model',models:[{id:'saved-model',contextWindow:128000,maxTokens:8192,thinkingLevels:[],defaultThinkingLevel:null}],secretValue:'local-test-secret'});
 const result=await listProviderModels(core,{providerId:provider.id});assert.equal(result.source,'remote');assert.deepEqual(result.models.map(model=>model.modelId),['remote-model','saved-model']);assert.equal(received[0].authorization,'Bearer local-test-secret');
 const cached=await listProviderModels(core,{providerId:provider.id,source:'cache'});assert.ok(cached.models.some(model=>model.modelId==='remote-model'));assert.equal(received.length,1);
 await listProviderModels(core,{providerId:provider.id,baseUrl:baseUrl+'/other'});assert.equal(received[1].authorization,undefined);
 assert.deepEqual(await testProviderConnection(core,provider.id),{ok:true,network:'ok'});assert.equal(received[2].authorization,'Bearer local-test-secret');
 fail=true;const offline=await listProviderModels(core,{providerId:provider.id});assert.equal(offline.source,'cache');assert.ok(offline.error);assert.ok(offline.models.some(model=>model.modelId==='saved-model'));
 const catalogFallback=await listProviderModels(core,{baseUrl,vendorKey:'openai'});
 assert.equal(catalogFallback.source,'catalog');assert.ok(catalogFallback.models.some(model=>model.modelId==='gpt-4o'));
 assert.equal(received.at(-1).authorization,undefined);
 assert.equal((await testProviderConnection(core,provider.id)).network,'failed');
 const changed=await core.call('providers.update',{id:provider.id,name:'Renamed',models:provider.models});assert.equal(changed.provider.type,provider.type);assert.equal(changed.provider.authKind,provider.authKind);assert.equal(changed.provider.hasSecret,true);
});

test('model config import scans local candidates, isolates credentials and deduplicates by key',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/model-config-import-')),home=join(directory,'fixture-user');
 await mkdir(join(home,'.config','opencode'),{recursive:true});
 const build=apiKey=>({name:apiKey.endsWith('A')?'Profile A':'Profile B',options:{baseURL:'https://example.test/v1',apiKey},models:{'test-model':{name:'Test Model'}}});
 const keys=['fixture-key-A','fixture-key-B'];
 await writeFile(join(home,'.config','opencode','opencode.json'),JSON.stringify({provider:{a:build(keys[0]),b:build(keys[1])}}));
 const app=await startServer({port:0,directory,scanModelConfigs:()=>scanModelConfigs({homeDir:home,env:{}})});t.after(()=>app.close());
 const post=async body=>{const r=await fetch(app.url+'/api/providers/import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
 const scan=(await post({action:'scan'})).body;assert.equal(scan.providers.length,2);assert.ok(scan.providers.every(provider=>provider.hasSecret));
 assert.ok(keys.every(value=>!JSON.stringify(scan).includes(value)));
 const fresh=(await post({action:'scan'})).body;
 assert.equal((await post({action:'import',id:scan.id,selected:['opencode:a']})).status,400);
 const selection={action:'import',id:fresh.id,selected:['opencode:a','opencode:b']};
 assert.deepEqual((await post(selection)).body,{imported:2,skipped:0,failed:0});
 assert.deepEqual((await post(selection)).body,{imported:0,skipped:2,failed:0});
 const {providers}=await app.core.call('providers.list');
 for(const [index,name] of ['Profile A','Profile B'].entries()){
  const provider=providers.find(provider=>provider.name===name);assert.ok(provider);
  assert.equal((await app.core.call('providers.getSecret',{id:provider.id})).value,keys[index]);
 }
});

test('permission timeout rejects tools without an open UI; late approvals cannot grant permission',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:1000});
 const permissions=new Permissions({call:async method=>method==='permissions.evaluate'?{decision:'ask',risk:'high'}:{session:{mode:'agent'}}});
 const first=permissions.authorize('one','Write',{path:'lesson.md'});const rejected=assert.rejects(first,/超时/);await Promise.resolve();
 const [item]=permissions.list('one');assert.equal(item.risk,'high');assert.equal(item.expiresAt,121000);assert.equal(permissions.list('two').length,0);
 assert.throws(()=>permissions.resolve('two',item.requestId,'allow-session'),/失效/);
 t.mock.timers.tick(PERMISSION_TIMEOUT_MS);await rejected;assert.equal(permissions.list('one').length,0);assert.throws(()=>permissions.resolve('one',item.requestId,'allow-session'),/失效/);assert.equal(permissions.grants.size,0);
 const next=permissions.authorize('one','Write',{});await Promise.resolve();const id=permissions.list('one')[0].requestId;permissions.resolve('one',id,'allow-once');await next;t.mock.timers.tick(PERMISSION_TIMEOUT_MS);assert.equal(permissions.grants.size,0);
 const canceled=permissions.authorize('one','Write',{});const cancellation=assert.rejects(canceled,/取消/);await Promise.resolve();permissions.abort('one');await cancellation;assert.equal(permissions.list('one').length,0);
});

test('Google preset uses its own wire API and omit leaves thinking controls absent',async t=>{
 const {resolveModels}=await import('./models.mjs');const requests=[];
 const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;requests.push({url:req.url,headers:req.headers,body:JSON.parse(body)});res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'local capture',code:400,status:'INVALID_ARGUMENT'}}));});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const baseUrl=`http://127.0.0.1:${server.address().port}/v1beta`;
 const core={call:async method=>method==='providers.get'?{provider:{id:'google',name:'Local Google',type:'custom',apiStyle:'google_generative_ai',baseUrl,defaultModelId:'gemini-2.5-flash',models:[{id:'gemini-2.5-flash',thinkingLevels:['off','high'],supportsImages:true}]}}:{value:'local-test-key'}};
 const result=await resolveModels(core,{}, {providerId:'google',thinkingLevel:'omit'});assert.equal(result.model.api,'google-generative-ai');assert.equal(result.model.reasoning,true);assert.deepEqual(result.model.input,['text','image']);
 await result.models.complete(result.model,{messages:[{role:'user',content:'读取课件',timestamp:Date.now()}]},{thinking:{enabled:false}});
 assert.equal(requests.length,1);assert.match(requests[0].url,/\/v1beta\/models\/gemini-2.5-flash:streamGenerateContent/);assert.equal(requests[0].headers['x-goog-api-key'],'local-test-key');assert.equal('thinkingConfig' in (requests[0].body.generationConfig??{}),false);assert.equal('reasoning' in requests[0].body,false);
});
