import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {createServer} from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { startServer } from './server.mjs';
import { root } from './core.mjs';
import { buildChatTranscript } from '../native/chat-transcript.mjs';
import { contextInspector } from '../native/context-inspector.mjs';

async function fixture(t) {
  const directory=await mkdtemp(join(root,'.tools/results/native-business-'));
  const app=await startServer({port:0,directory});t.after(()=>app.close());
  const post=async(path,input,expected=200)=>{
    const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));return result;
  };
  const rpc=(method,params={})=>post('/api/rpc',{method,params});
  return {app,post,rpc,directory};
}
test('managed catalog supplies the same choices to settings, new tasks and existing chats',async t=>{
  let calls=0,unavailable=false;
  const gateway=createServer((request,response)=>{
    calls++;
    assert.equal(request.url,'/v1/models');
    assert.equal(request.headers.authorization,'Bearer catalog-test-token');
    response.setHeader('content-type','application/json');
    if(unavailable){response.writeHead(503);response.end('{}');return;}
    response.end(JSON.stringify({data:[{id:'teaching-fast'},{id:'teaching-pro'},{id:'doubao-seedream-5-0-pro'},{id:'teaching-pro'}]}));
  });
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  t.after(()=>gateway.close());
  const endpoint=`http://127.0.0.1:${gateway.address().port}`;
  const originalEndpoint=process.env.DECKWISE_LLM_BASE_URL;
  process.env.DECKWISE_LLM_BASE_URL=endpoint;
  t.after(()=>{if(originalEndpoint===undefined)delete process.env.DECKWISE_LLM_BASE_URL;else process.env.DECKWISE_LLM_BASE_URL=originalEndpoint;});
  const {app,post,rpc}=await fixture(t);
  app.agents.auth.getState=()=>({status:'authenticated'});
  app.agents.auth.resolveAccessToken=async()=> 'catalog-test-token';
  const boot=await (await fetch(app.url+'/api/bootstrap')).json();
  const provider=boot.providers.find(item=>item.id==='deckwise-managed');
  assert.deepEqual(provider.models.map(model=>model.id),['teaching-fast','teaching-pro']);
  assert.equal(boot.settings.defaultModelId,'teaching-fast');
  const catalog=await rpc('providers.listModels',{providerId:provider.id});
  assert.deepEqual(catalog.models.map(model=>model.modelId),['teaching-fast','teaching-pro']);
  assert.equal(calls,1);
  await rpc('settings.set',{defaultProviderId:provider.id,defaultModelId:'teaching-pro',managedContextWindow:256000});
  const project=(await post('/api/project/create',{name:'模型切换验证'})).project;
  const {session}=await post('/api/session/create',{projectPath:project.path,taskType:'plain'});
  const state=await app.agents.get(session.id);
  assert.equal(session.modelId,'teaching-pro');
  assert.equal(state.model.model.contextWindow,256000);
  assert.deepEqual(state.model.model.input,['text','image']);
  const custom=(await rpc('providers.create',{name:'Custom',type:'custom',protocol:'openai',baseUrl:endpoint,authKind:'none',apiStyle:'responses',defaultModelId:'custom-model'})).provider;
  await rpc('session.configure',{id:session.id,mode:'agent',providerId:custom.id,modelId:'custom-model'});
  const switched=await rpc('session.configure',{id:session.id,mode:'agent',providerId:provider.id,modelId:'teaching-fast',thinkingLevel:'high'});
  assert.equal(switched.session.modelId,'teaching-fast');
  const reopened=await (await fetch(app.url+'/api/chat/state?id='+session.id)).json();
  assert.equal(reopened.model.modelId,'teaching-fast');
  assert.equal(reopened.model.providerId,provider.id);
  assert.equal((await rpc('settings.get')).defaultModelId,'teaching-pro');
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+61000);
  assert.equal((await rpc('providers.listModels',{providerId:provider.id,source:'cache'})).models.length,2);
  assert.equal(calls,1);
  unavailable=true;
  assert.equal((await rpc('providers.listModels',{providerId:provider.id})).models.length,2);
  assert.equal(calls,2);
});
test('the bundled catalog describes configured models at runtime and preserves user overrides',async t=>{
  const {app,post,rpc}=await fixture(t);
  const {status}=await rpc('providers.modelCatalogStatus');
  assert.equal(status.source,'bundled');assert.ok(status.modelCount>0);
  const {provider}=await rpc('providers.create',{
    name:'OpenAI fixture',type:'custom',protocol:'openai',vendorKey:'openai',baseUrl:'https://api.openai.com/v1',
    authKind:'none',apiStyle:'responses',defaultModelId:'gpt-4o',
    modelIds:['gpt-4o'],models:[{id:'gpt-4o',contextWindow:64000,contextWindowSource:'user',maxTokens:8192,maxTokensSource:'catalog'}],
  });
  const {models}=await rpc('providers.listModels',{providerId:provider.id,source:'cache'});
  assert.equal(models.length,1);
  assert.equal(models[0].catalogSource,'models.dev');
  assert.equal(models[0].modelId,'gpt-4o');
  assert.ok(models[0].modalities.input.includes('image'));
  const project=(await post('/api/project/create',{name:'目录验证'})).project;
  const {session}=await post('/api/session/create',{projectPath:project.path,providerId:provider.id,modelId:'gpt-4o'});
  const {model:{model}}=await app.agents.get(session.id);
  assert.equal(model.contextWindow,64000);
  assert.equal(model.maxTokens,models[0].maxTokens);
  assert.deepEqual(model.input,['text','image']);
});
test('native backend persists real domain records, keeps secrets private and confines all workspaces',async t=>{
  const {app,post,rpc,directory}=await fixture(t);
  const response=await fetch(app.url+'/api/bootstrap');assert.equal(response.status,200);
  for(const managedContextWindow of [0,-1,1.5,'128000',Number.MAX_SAFE_INTEGER+1])await post('/api/rpc',{method:'settings.set',params:{managedContextWindow}},400);
  await rpc('settings.set',{managedContextWindow:256000});assert.equal((await rpc('settings.get')).managedContextWindow,256000);
  const project=(await post('/api/project/create',{name:'隔离项目'})).project;
  const created=await post('/api/session/create',{projectPath:project.path,title:'八页正文',taskType:'scene',educationContext:{bodyPageLimit:8,subject:'数学'}});
  const id=created.session.id;
  assert.equal((await rpc('courseware.task.get',{sessionId:id})).task.educationContext.bodyPageLimit,8);
  await rpc('courseware.task.updateEducation',{sessionId:id,expectedEducationContext:{bodyPageLimit:8,subject:'数学'},educationContext:{bodyPageLimit:8,subject:'数学',grade:'三年级'}});
  assert.equal((await rpc('courseware.task.get',{sessionId:id})).task.educationContext.bodyPageLimit,8);
  const skill=(await rpc('skills.create',{skill:{name:'page-quota',body:'正文不占用互动页额度',description:'验证',level:'global',enabled:true}})).skill;
  assert.ok(skill.path.startsWith(directory));
  assert.match((await readFile(skill.path,'utf8')),/正文不占用互动页额度/);
  await rpc('skills.setEnabled',{id:skill.id,enabled:false});assert.equal((await rpc('skills.list')).skills[0].enabled,false);
  const provider=(await rpc('providers.create',{name:'测试',type:'custom',protocol:'openai',baseUrl:'https://example.com/v1',authKind:'api-key',apiStyle:'responses',defaultModelId:'test-model',secretValue:'a-local-test-secret'})).provider;
  assert.equal(provider.hasSecret,true);assert.ok(!JSON.stringify(await rpc('providers.list')).includes('a-local-test-secret'));
  await rpc('settings.set',{defaultProviderId:provider.id,defaultModelId:'test-model'});
  const defaults=(await post('/api/session/create',{projectPath:project.path,providerId:'default',taskType:'scene',storyFirst:true})).session;
  assert.equal(defaults.providerId,provider.id);assert.equal(defaults.modelId,'test-model');
  assert.equal((await rpc('courseware.task.get',{sessionId:defaults.id})).task.storyFirst,true);
  const plainStory=(await post('/api/session/create',{projectPath:project.path,taskType:'plain',storyFirst:true})).session;
  assert.equal((await rpc('courseware.task.get',{sessionId:plainStory.id})).task.storyFirst,true);
  const managed=(await post('/api/session/create',{projectPath:project.path,providerId:''})).session;
  assert.equal(managed.providerId,null);assert.equal(managed.modelId,null);
  const other=(await rpc('providers.create',{name:'其他服务商',type:'custom',protocol:'openai',baseUrl:'https://example.org/v1',authKind:'api-key',defaultModelId:'other-model'})).provider;
  const explicit=(await post('/api/session/create',{projectPath:project.path,providerId:other.id})).session;
  assert.equal(explicit.providerId,other.id);assert.notEqual(explicit.modelId,'test-model');
  await post('/api/rpc',{method:'providers.getSecret',params:{id:provider.id}},400);
  await post('/api/session/create',{projectPath:'/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A'},400);
  await symlink('/home/jhz/code/train',join(project.path,'escape'));
  await post('/api/fs/read',{sessionId:id,path:'escape/AGENTS.md'},400);
  await post('/api/fs/write',{sessionId:id,path:'../outside.md',content:'blocked'},400);
  await post('/api/fs/write',{sessionId:id,path:'notes.md',content:'独立原生编辑'});
  assert.equal((await post('/api/fs/read',{sessionId:id,path:'notes.md'})).content,'独立原生编辑');
  const denied=await fetch(app.url+'/api/rpc',{method:'POST',headers:{'content-type':'application/json',origin:'https://example.com'},body:JSON.stringify({method:'settings.set',params:{theme:'light'}})});assert.equal(denied.status,403);
});

test('long user input reaches durable history without truncation',async t=>{
  process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>{delete process.env.DECKWISE_NEXT_MODEL_MODE;});
  const {app,post}=await fixture(t);const project=(await post('/api/project/create',{name:'长消息'})).project;
  const session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
  const text='课程资料'.repeat(10000);await post('/api/chat/input',{sessionId:session.id,text,requestId:'long-user-input'});
  let state;for(let n=0;n<100;n++){state=await app.agents.state(session.id);if(state.entries.some(entry=>entry.role==='user'))break;await delay(50);}
  assert.equal(state.entries.find(entry=>entry.role==='user').text,text);
});

test('Pi Durable conversations use actual Host workflow state and survive reopen independently',async t=>{
  process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>{delete process.env.DECKWISE_NEXT_MODEL_MODE;});
  const {app,post,directory}=await fixture(t);
  const project=(await post('/api/project/create',{name:'Pi Durable'})).project;
  const one=(await post('/api/session/create',{projectPath:project.path,title:'one',taskType:'scene',educationContext:{bodyPageLimit:8}})).session;
  const two=(await post('/api/session/create',{projectPath:project.path,title:'two',taskType:'scene',educationContext:{bodyPageLimit:12}})).session;
  const input={sessionId:one.id,text:'读取当前工作流',requestId:'durable-real-workflow-1'};
  const receipt=await post('/api/chat/input',input);
  let state;
  for(let n=0;n<200;n++){state=await app.agents.state(one.id);if(!state.busy&&state.entries.some(e=>e.role==='assistant'))break;await delay(50);}
  const tool=state.entries.find(entry=>entry.toolName==='courseware_workflow_get');assert.ok(tool,JSON.stringify(state));
  assert.equal(JSON.parse(tool.text).task.educationContext.bodyPageLimit,8);assert.notEqual(JSON.parse(tool.text).source,'fixture');
  const inspector=contextInspector(state.usage,buildChatTranscript(state.entries));assert.ok(inspector);assert.equal(inspector.toolCalls,1);assert.ok(inspector.toolTokens>0);
  assert.equal((await app.agents.state(two.id)).entries.length,0);
  await app.close();
  const reopened=await startServer({port:0,directory});t.after(()=>reopened.close());
  const response=await fetch(reopened.url+'/api/chat/input',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
  assert.deepEqual(await response.json(),receipt);
  const restored=await reopened.agents.state(one.id);assert.equal(restored.entries.filter(entry=>entry.role==='user').length,1);
  const restoredInspector=contextInspector(restored.usage,buildChatTranscript(restored.entries));assert.equal(restoredInspector.toolCalls,1);assert.equal(restoredInspector.toolTokens,inspector.toolTokens);
});
