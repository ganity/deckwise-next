import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,writeFile}from'node:fs/promises';import{join}from'node:path';import{setTimeout as delay}from'node:timers/promises';import{startServer}from'./server.mjs';import{root}from'./core.mjs';
test('Pi Durable delegates to configured tools and keeps a durable owned child',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/native-delegation-'));const app=await startServer({port:0,directory});t.after(()=>app.close());
 await app.core.call('projects.create',{path:directory});await writeFile(join(directory,'note.md'),'delegated-evidence-123');
 const {session}=await app.core.call('session.create',{projectPath:directory,mode:'agent'});await app.core.call('courseware.task.set',{sessionId:session.id,taskType:'plain',educationContext:{}});
 const {subagent}=await app.core.call('agents.create',{subagent:{name:'reader',description:'只读委托',body:'只读取明确指定的文件。',tools:['Read'],enabled:true}});
 await app.agents.submit(session.id,{text:`委托 ${subagent.id} 读取文件 note.md`,requestId:'delegation-first'});
 let state;for(let n=0;n<300;n++){state=await app.agents.state(session.id);if(!state.busy&&state.entries.some(entry=>entry.toolName==='Task'))break;await delay(30);}
 const result=state.entries.find(entry=>entry.toolName==='Task');assert.ok(result,JSON.stringify(state));assert.equal(result.isError,false,result.text);assert.match(result.text,/delegated-evidence-123/);
 const plugins=await fetch(app.url+'/api/plugins',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}).then(response=>response.json());assert.ok(plugins.tools.some(tool=>tool.fullName.includes('web_search')),JSON.stringify(plugins));
});

test('a delegated task calls the selected provider and model without changing the parent',async t=>{
 const {createServer}=await import('node:http');
 const {BACKGROUND_CONTEXT:context}=await import('@earendil-works/chord/context');
 const calls=[];
 let agentId;
 const api=createServer(async(req,res)=>{
  const parts=[];for await(const part of req)parts.push(part);
  const payload=JSON.parse(Buffer.concat(parts));
  calls.push({model:payload.model,key:req.headers.authorization,path:req.url});
  const delegate=payload.model==='parent'&&!payload.messages.some(message=>message.role==='tool');
  const delta=delegate?{role:'assistant',tool_calls:[{index:0,id:'call-delegated',type:'function',function:{name:'Task',arguments:JSON.stringify({agentId,task:'完成独立任务'})}}]}:{role:'assistant',content:payload.model==='child/model'?'独立模型回复':'委托完成'};
  const chunk=(delta,finish_reason)=>({id:'chatcmpl-local',object:'chat.completion.chunk',created:1,model:payload.model,choices:[{index:0,delta,finish_reason}]});
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.end([chunk(delta,null),chunk({},delegate?'tool_calls':'stop')].map(message=>'data: '+JSON.stringify(message)+'\n\n').join('')+'data: [DONE]\n\n');
 });
 await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>api.close(resolve)));
 const directory=await mkdtemp(join(root,'.tools/results/native-pinned-delegation-'));
 const app=await startServer({port:0,directory});t.after(()=>app.close());
 await app.core.call('projects.create',{path:directory});
 const makeProvider=async(name,model,allow)=>{
  const {provider}=await app.core.call('providers.create',{name,type:'custom',protocol:'openai',baseUrl:'http://127.0.0.1:'+api.address().port+'/'+name,authKind:'api-key',apiStyle:'chat_completions',models:[{id:model,availableForSubagents:allow}],defaultModelId:model,secretValue:name+'-key'});
  return provider;
 };
 const parent=await makeProvider('Main Provider','parent',false),child=await makeProvider('Child Provider','child/model',true);
 const {subagent}=await app.core.call('agents.create',{subagent:{name:'separate',description:'独立模型',body:'完成任务。',tools:[],enabled:true,model:'Child Provider/child/model'}});
 agentId=subagent.id;
 const {session}=await app.core.call('session.create',{title:'委托模型',projectPath:directory,mode:'agent',providerId:parent.id,modelId:'parent'});
 await app.core.call('courseware.task.set',{sessionId:session.id,taskType:'plain',educationContext:{}});
 const state=await app.agents.get(session.id),result=await app.agents.submit(session.id,{text:'开始任务',requestId:'delegate-pinned'});
 await (await state.harness.submission(result.submissionId,context)).wait(context);
 const entries=(await app.agents.state(session.id)).entries;
 assert.match(entries.find(entry=>entry.toolName==='Task'&&entry.role==='toolResult')?.text??'',/独立模型回复/,JSON.stringify(entries));
 assert.deepEqual(calls.map(({model,key})=>[model,key]),[['parent','Bearer Main Provider-key'],['child/model','Bearer Child Provider-key'],['parent','Bearer Main Provider-key']]);
 assert.equal(state.model.reference.provider,parent.id);
 const {delegatedModelBinding}=await import('./models.mjs');
 assert.throws(()=>delegatedModelBinding([child],child.id+'/missing',state.model.reference),/允许子 Agent 使用/);
 assert.throws(()=>delegatedModelBinding([child,{...child,id:'another'}],'Child Provider/child/model',state.model.reference),/多个服务商/);
});
