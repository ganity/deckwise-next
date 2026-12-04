import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {DatabaseSync,backup} from 'node:sqlite';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {Harness,createRegistry} from '@earendil-works/pi-durable';
import {openNodeSqliteStorage} from '@earendil-works/pi-durable/storage/sqlite/node';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider} from '@earendil-works/pi-ai/providers/faux';
import {root} from './core.mjs';
import {startServer} from './server.mjs';
import {pasteComposerFiles,attachmentInput} from './composer.mjs';

test('a SQLite backup can fork at a historical entry without changing its live source',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/fork-storage-'));
 const sourcePath=join(directory,'source.sqlite'),childPath=join(directory,'child.sqlite');
 const models=createModels();models.setProvider(fauxProvider({models:[{id:'test'}]}).provider);
 const options={models,registry:createRegistry()};
 const source=await Harness.open(await openNodeSqliteStorage(sourcePath),options,context);
 t.after(()=>source.close(context));
 const conversation=await source.root(context,{agent:{model:{provider:'faux',modelId:'test'}}});
 const write=async text=>{const submission=await conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text,attachments:[]},model:[{role:'user',content:text,timestamp:Date.now()}]}},context);await submission.wait(context);};
 await write('first');await write('later');
 const entries=await conversation.entries({},100,undefined,context);
 const first=entries.items.find(entry=>entry.data?.text==='first');assert.ok(first);
 const database=new DatabaseSync(sourcePath,{readOnly:true});
 try{await backup(database,childPath);}finally{database.close();}
 const child=await Harness.open(await openNodeSqliteStorage(childPath),options,context);
 t.after(()=>child.close(context));
 const copied=await child.conversation(conversation.id,context);
 const fork=await copied.fork(first.id,{ownership:{kind:'ownerless'}},context);
 const texts=async target=>(await target.entries({},100,undefined,context)).items.map(entry=>entry.data?.text).filter(Boolean).reverse();
 assert.deepEqual(await texts(fork),['first']);
 const childWrite=await fork.submit({type:'write',entry:{kind:'deckwise.user',data:{text:'child only',attachments:[]},model:[{role:'user',content:'child only',timestamp:Date.now()}]}},context);await childWrite.wait(context);
 await write('source after snapshot');
 assert.deepEqual(await texts(conversation),['first','later','source after snapshot']);
 assert.deepEqual(await texts(fork),['first','child only']);
 const id=fork.id;await child.close(context);
 const reopened=await Harness.open(await openNodeSqliteStorage(childPath),options,context);
 try{assert.deepEqual(await texts(await reopened.conversation(id,context)),['first','child only']);}finally{await reopened.close(context);}
});

test('host creates a persistent branch at an assistant response',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/fork-host-'));let app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;};
 const project=(await post('/api/project/create',{name:'分支测试'})).project;
 const session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 const empty=(await post('/api/chat/fork',{sessionId:session.id})).session;
 assert.deepEqual((await app.agents.state(empty.id)).entries,[]);
 const invalid=await fetch(app.url+'/api/chat/fork',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session.id,entryId:'999:0'})});assert.equal(invalid.status,400);
 const parent=await app.agents.get(session.id);
 let releaseCreate,enteredCreate;const createGate=new Promise(resolve=>{releaseCreate=resolve;}),createEntered=new Promise(resolve=>{enteredCreate=resolve;});
 const originalCall=app.core.call.bind(app.core);
 app.core.call=async(method,params)=>{if(method==='session.create'){enteredCreate();await createGate;}return originalCall(method,params);};
 try{
  const firstFork=app.agents.fork(session.id,{});await createEntered;
  await assert.rejects(app.agents.fork(session.id,{}),/正在切换消息修订/);
  await assert.rejects(app.agents.submit(session.id,{text:'并发发送',requestId:'fork-concurrent'}),/正在切换消息修订/);
  releaseCreate();await firstFork;
 }finally{releaseCreate();app.core.call=originalCall;}
 const uploaded=await pasteComposerFiles(directory,session.id,[{name:'材料.txt',data:Buffer.from('独立的分支附件').toString('base64')},{name:'大文件.bin',data:Buffer.alloc(270000,1).toString('base64')}]);
 const prepared=await attachmentInput(directory,session,{text:'提问',attachments:uploaded.files},false,{});
 const first=await parent.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text:'附件提问',attachments:prepared.attachments},model:[{role:'user',content:prepared.content,timestamp:Date.now()}]}},context);await first.wait(context);
 const write=async(role,text)=>{const task=await parent.conversation.submit({type:'write',entry:{kind:role==='user'?'deckwise.user':'pi.assistant',data:role==='user'?{text,attachments:[]}:undefined,model:[{role,content:role==='assistant'?[{type:'text',text}]:text,timestamp:Date.now()}]}},context);await task.wait(context);};
 await write('user','提问');await write('assistant','第一条回复');const answer=(await app.agents.state(session.id)).entries.find(item=>item.text==='第一条回复');await write('user','后续问题');
 const full=(await post('/api/chat/fork',{sessionId:session.id})).session;
 assert.deepEqual((await app.agents.state(full.id)).entries.map(entry=>entry.text),['附件提问','提问','第一条回复','后续问题']);
 const countBefore=(await app.core.call('session.list')).sessions.length;
 await rename(uploaded.files[0].path,uploaded.files[0].path+'.missing');
 const failed=await fetch(app.url+'/api/chat/fork',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session.id,entryId:answer.id})});assert.equal(failed.status,400);
 assert.equal((await app.core.call('session.list')).sessions.length,countBefore);
 await rename(uploaded.files[0].path+'.missing',uploaded.files[0].path);
 const child=(await post('/api/chat/fork',{sessionId:session.id,entryId:answer.id})).session;
 let result=await app.agents.state(child.id);assert.deepEqual(result.entries.map(entry=>entry.text),['附件提问','提问','第一条回复']);
 const childRef=result.entries[0].attachments[0].ref;assert.notEqual(childRef,prepared.attachments[0].ref);
 const binaryRef=result.entries[0].attachments[1].ref;const childState=await app.agents.get(child.id);
 const modelText=async state=>{
  const {messages}=await state.conversation.context(context);
  return messages.filter(message=>message.role==='user').flatMap(({content})=>
   typeof content==='string'?[content]:content.filter(part=>part.type==='text').map(part=>part.text),
  ).join('\n');
 };
 const modelContext=await modelText(childState);
 assert.ok(modelContext.includes(binaryRef));assert.equal(modelContext.includes(prepared.attachments[1].ref),false);
 const grandchild=(await post('/api/chat/fork',{sessionId:child.id,entryId:answer.id})).session;
 const grandchildState=await app.agents.get(grandchild.id),grandchildView=await app.agents.state(grandchild.id);
 const grandchildRef=grandchildView.entries[0].attachments[0].ref,grandchildBinary=grandchildView.entries[0].attachments[1].ref;
 assert.notEqual(grandchildRef,childRef);assert.notEqual(grandchildBinary,binaryRef);
 const grandchildContext=await modelText(grandchildState);
 assert.ok(grandchildContext.includes(grandchildBinary));assert.equal(grandchildContext.includes(binaryRef),false);assert.equal(grandchildContext.includes(prepared.attachments[1].ref),false);
 await post('/api/rpc',{method:'session.delete',params:{id:session.id}});await rm(join(directory,'scratch',session.id),{recursive:true,force:true});
 const preview=await post('/api/attachments/preview',{sessionId:child.id,path:childRef,name:'材料.txt',action:'file'});assert.equal(preview.content,'独立的分支附件');
 await post('/api/rpc',{method:'session.delete',params:{id:child.id}});await rm(join(directory,'scratch',child.id),{recursive:true,force:true});
 assert.equal((await post('/api/attachments/preview',{sessionId:grandchild.id,path:grandchildRef,name:'材料.txt',action:'file'})).content,'独立的分支附件');
 await app.close();app=await startServer({port:0,directory});result=await app.agents.state(grandchild.id);assert.deepEqual(result.entries.map(entry=>entry.text),['附件提问','提问','第一条回复']);
 assert.equal((await post('/api/attachments/preview',{sessionId:grandchild.id,path:grandchildRef,name:'材料.txt',action:'file'})).content,'独立的分支附件');
 await post('/api/chat/revise',{sessionId:grandchild.id,entryId:result.entries[0].id,text:'修订分支附件要求',requestId:'fork-attachment-edit'});
 for(let i=0;i<200;i++){result=await app.agents.state(grandchild.id);if(!result.busy)break;await delay(20);}
 assert.equal(result.busy,false);assert.ok(result.entries.some(entry=>entry.text==='修订分支附件要求'));
 const revised=await app.agents.get(grandchild.id),revisedContext=await modelText(revised);
 assert.ok(revisedContext.includes(grandchildBinary));assert.equal(revisedContext.includes(prepared.attachments[1].ref),false);
});
