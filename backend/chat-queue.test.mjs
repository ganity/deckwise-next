import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {Harness,createRegistry,InboxDoc} from '@earendil-works/pi-durable';
import {openNodeSqliteStorage} from '@earendil-works/pi-durable/storage/sqlite/node';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage} from '@earendil-works/pi-ai/providers/faux';
import {Agents} from './agents.mjs';
import {startServer} from './server.mjs';
import {root} from './core.mjs';
import {projectChat} from './chat-projection.mjs';
async function until(read,predicate){for(let n=0;n<400;n++){const result=await read();if(predicate(result))return result;await delay(25);}throw Error('Timed out waiting for durable state');}

test('canvas chat keeps its draft and messages across restart without joining the courseware chat',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/canvas-chat-'));
 const original=process.env.DECKWISE_NEXT_MODEL_MODE;
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';
 let app;
 t.after(async()=>{
  await app?.close();
  if(original===undefined)delete process.env.DECKWISE_NEXT_MODEL_MODE;
  else process.env.DECKWISE_NEXT_MODEL_MODE=original;
 });
 app=await startServer({port:0,directory});
 const post=async(path,input)=>{
  const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
  const body=await response.json();
  assert.equal(response.status,200,JSON.stringify(body));
  return body;
 };
 const {project}=await post('/api/project/create',{name:'画布对话'});
 const {session}=await post('/api/session/create',{projectPath:project.path,conversationOnly:true,mode:'agent'});
 const canvas=(action,args={})=>post('/api/canvas/chat',{sessionId:session.id,action,...args});
 const opened=await canvas('open');
 assert.notEqual(opened.id,session.id);
 await canvas('draft',{draft:'下次把影子改短'});
 await canvas('send',{text:'画布消息：画一棵树',requestId:'canvas-message'});
 await until(()=>canvas('state'),state=>!state.busy&&state.entries.some(entry=>entry.role==='user'));
 assert.equal((await app.agents.state(session.id)).entries.length,0);
 assert.equal((await app.core.call('session.list')).sessions.some(item=>item.id===opened.id),false);
 await app.close();
 app=await startServer({port:0,directory});
 assert.deepEqual(await canvas('open'),{...opened,draft:'下次把影子改短'});
 assert.equal((await canvas('state')).entries.find(entry=>entry.role==='user').text,'画布消息：画一棵树');
});

test('queue ordering/edit/remove are atomic in SQLite and survive harness reopen',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/durable-queue-')),path=join(directory,'queue.sqlite');
 const models=createModels(),faux=fauxProvider({models:[{id:'test'}]});models.setProvider(faux.provider);faux.setResponses([fauxAssistantMessage('answer one'),fauxAssistantMessage('answer two'),fauxAssistantMessage('answer three')]);
 // Transactional admission leaves scheduling paused, so every mutation meets the real inbox without a timing race.
 let harness=await Harness.open(await openNodeSqliteStorage(path),{models,registry:createRegistry()},context);t.after(()=>harness.close(context));
 let conversation=await harness.root(context,{agent:{model:{provider:'faux',modelId:'test'}}});
 const input=(text,requestId)=>({type:'input',whenBusy:'followUp',requestId,content:text,entry:{kind:'deckwise.user',data:{text,attachments:[],mode:'followUp'}}});
 const first=await conversation.commit(tx=>conversation.admit(tx,input('first','first')),context);
 const second=await conversation.commit(tx=>conversation.admit(tx,input('second','second')),context);
 const third=await conversation.commit(tx=>conversation.admit(tx,input('third','third')),context);
 const agents=new Agents();agents.sessions.set('test',{conversation,harness});
 const view=async()=>{const watch=await conversation.watch(context);try{return projectChat(watch.value);}finally{await watch.stop();}};
 assert.deepEqual((await view()).queued.map(item=>item.id),[second,third]);
 await agents.queueAction('test',{submissionId:third,action:'up'});assert.deepEqual((await view()).queued.map(item=>item.id),[third,second]);
 assert.equal((await agents.queueAction('test',{submissionId:third,action:'up'})).moved,false);
 const cid=conversation.id;await harness.close(context);
 harness=await Harness.open(await openNodeSqliteStorage(path),{models,registry:createRegistry()},context);conversation=await harness.conversation(cid,context);agents.sessions.set('test',{conversation,harness});
 assert.deepEqual((await view()).queued.map(item=>item.text),['third','second']);
 const edited=await agents.queueAction('test',{submissionId:second,action:'edit'});assert.equal(edited.draft.text,'second');
 assert.equal((await (await harness.submission(second,context)).status(context)).reason,'edited');
 await assert.rejects(agents.queueAction('test',{submissionId:first,action:'remove'}),/已经开始执行/);
 const other=await harness.createConversation({ownership:{kind:'ownerless'},agent:{model:{provider:'faux',modelId:'test'}}},context);agents.sessions.set('other',{conversation:other,harness});
 await assert.rejects(agents.queueAction('other',{submissionId:third,action:'remove'}),/已经开始执行/);
 await agents.queueAction('test',{submissionId:third,action:'remove'});assert.equal((await view()).queued.length,0);
 assert.equal((await (await harness.submission(third,context)).status(context)).reason,'removed');
 const resumed=await conversation.submit(input('third restored','restored'),context);await resumed.wait(context);
 const final=await view();assert.deepEqual(final.entries.filter(entry=>entry.role==='user').map(entry=>entry.text),['first','third restored']);
});

test('real Host queues busy sends once, steers only the observed run and stops pending inputs',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/host-queue-'));const app=await startServer({port:0,directory});
 let release;const gate=new Promise(resolve=>{release=resolve;});t.after(async()=>{release();await app.close();});
 const post=async(path,input,expected=200)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));return result;};
 await app.core.call('settings.set',{thinkingDisplayMode:'compact'});assert.equal((await app.core.call('settings.get')).thinkingDisplayMode,'compact');
 const project=(await post('/api/project/create',{name:'queue'})).project;await writeFile(join(project.path,'note.md'),'real note');
 await writeFile(join(project.path,'image.png'),await readFile(join(root,'assets/deckwise-mark-light.png')));
 const session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 const original=app.agents.permissions.authorize.bind(app.agents.permissions);let entered=false;
 app.agents.permissions.authorize=async(...args)=>{if(args[1]==='Read'){entered=true;await gate;}else await original(...args);};
 await post('/api/chat/input',{sessionId:session.id,text:'读取文件 note.md',requestId:'first'});
 await until(()=>app.agents.state(session.id),()=>entered);
 const busy=await app.agents.state(session.id);assert.ok(busy.runId);assert.ok(busy.entries.some(entry=>entry.calls?.some(call=>call.name==='Read'&&call.status==='running')));
 await post('/api/chat/fork',{sessionId:session.id},400);
 assert.ok(Number.isSafeInteger(busy.entries.find(entry=>entry.calls?.length)?.generationId));
 const follow={sessionId:session.id,text:'下一条要求',attachments:[{path:join(project.path,'note.md'),name:'note.md',kind:'file'},{path:join(project.path,'image.png'),name:'image.png',kind:'image',mimeType:'image/png'}],requestId:'follow'};
 const receipt=await post('/api/chat/input',follow);assert.deepEqual(await post('/api/chat/input',follow),receipt);
 let state=await app.agents.state(session.id);assert.equal(state.queued.length,1);assert.equal(state.entries.some(entry=>entry.text==='下一条要求'),false);
 const restored=await post('/api/chat/queue',{sessionId:session.id,submissionId:receipt.submissionId,action:'edit'});
 assert.equal(restored.draft.attachments[0].path,join(project.path,'note.md'));
 await post('/api/attachments/preview',{sessionId:session.id,path:restored.draft.attachments[0].path,action:'file'});
 assert.match(restored.draft.attachments[1].path,/^attachments\//);
 assert.equal((await post('/api/attachments/preview',{sessionId:session.id,path:restored.draft.attachments[1].path,mimeType:'image/png',action:'image'})).kind,'image');
 await post('/api/chat/input',{...restored.draft,sessionId:session.id,requestId:'follow-edited'});
 await post('/api/chat/input',{...follow,mode:'steer',expectedRunId:'stale',requestId:'bad-steer'},400);
 const steer=await post('/api/chat/input',{sessionId:session.id,text:'立即补充',requestId:'steer',mode:'steer',expectedRunId:busy.runId});
 state=await app.agents.state(session.id);assert.equal(state.queued.find(item=>item.id===steer.submissionId).mode,'steer');
 await post('/api/chat/queue',{sessionId:session.id,submissionId:steer.submissionId,action:'remove'},400);
 release();await until(()=>app.agents.state(session.id),state=>!state.busy&&state.queued.length===0);
 state=await app.agents.state(session.id);assert.deepEqual(state.entries.filter(entry=>entry.role==='user').map(entry=>entry.text),['读取文件 note.md','立即补充','下一条要求']);
 assert.deepEqual(await post('/api/chat/input',{sessionId:session.id,text:'立即补充',requestId:'steer',mode:'steer',expectedRunId:busy.runId}),steer);
 await post('/api/chat/input',{sessionId:session.id,text:'旧回复的转向',requestId:'idle-steer',mode:'steer',expectedRunId:busy.runId},400);
 const held=await app.agents.get(session.id);
 await post('/api/chat/input',{sessionId:session.id,text:'联网',requestId:'unsupported-search',webSearchEnabled:true},400);
 await assert.rejects(app.agents.queueAction(session.id,{submissionId:'bad',action:'remove'}),/无效/);const stopped=await held.conversation.commit(async tx=>{
  const first=await held.conversation.admit(tx,{type:'input',content:'new',requestId:'stop-first',whenBusy:'followUp'});return first;
 },context);
 await app.agents.submit(session.id,{text:'停止前待发',requestId:'stop-queued'});await app.agents.abort(session.id);
 state=await app.agents.state(session.id);assert.equal(state.busy,false);assert.equal(state.queued.length,0);
});

test('send now stops the current generation and preserves queue ordering',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/host-abort-task-')),app=await startServer({port:0,directory});
 let release;const gate=new Promise(resolve=>{release=resolve;});t.after(async()=>{release();await app.close();});
 const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;};
 const project=(await post('/api/project/create',{name:'abort queue'})).project;await writeFile(join(project.path,'note.md'),'note');
 const session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 let entered=false;const authorize=app.agents.permissions.authorize.bind(app.agents.permissions);
 app.agents.permissions.authorize=async(...args)=>{if(args[1]==='Read'){entered=true;await gate;}else await authorize(...args);};
 await post('/api/chat/input',{sessionId:session.id,text:'读取文件 note.md',requestId:'first'});
 await until(()=>app.agents.state(session.id),()=>entered);
 await post('/api/chat/input',{sessionId:session.id,text:'待发送消息',requestId:'second'});
 const selected=await post('/api/chat/input',{sessionId:session.id,text:'优先消息',requestId:'third'});
 const promoted=post('/api/chat/queue',{sessionId:session.id,submissionId:selected.submissionId,action:'now'});
 await until(()=>app.agents.state(session.id),state=>state.queued.some(item=>item.priority));release();await promoted;
 const state=await until(()=>app.agents.state(session.id),state=>!state.busy&&state.queued.length===0);
 assert.deepEqual(state.entries.filter(entry=>entry.role==='user').map(entry=>entry.text),['读取文件 note.md','优先消息','待发送消息']);
});

test('stop during promotion clears the queue without starting an empty generation',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/host-promote-stop-')),app=await startServer({port:0,directory});
 let releaseTool,releaseResume,enteredResume;const toolGate=new Promise(resolve=>{releaseTool=resolve;}),resumeGate=new Promise(resolve=>{releaseResume=resolve;}),resumeEntered=new Promise(resolve=>{enteredResume=resolve;});
 t.after(async()=>{releaseTool();releaseResume();await app.close();});
 const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;};
 const project=(await post('/api/project/create',{name:'stop race'})).project;await writeFile(join(project.path,'note.md'),'note');
 const session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 let entered=false;const authorize=app.agents.permissions.authorize.bind(app.agents.permissions);
 app.agents.permissions.authorize=async(...args)=>{if(args[1]==='Read'){entered=true;await toolGate;}else await authorize(...args);};
 await post('/api/chat/input',{sessionId:session.id,text:'读取文件 note.md',requestId:'first'});await until(()=>app.agents.state(session.id),()=>entered);
 const selected=await post('/api/chat/input',{sessionId:session.id,text:'待发送',requestId:'second'}),held=await app.agents.get(session.id);
 const wait=held.harness.waitForTask.bind(held.harness);held.harness.waitForTask=async(...args)=>{const result=await wait(...args);enteredResume();await resumeGate;return result;};
 const promoted=post('/api/chat/queue',{sessionId:session.id,submissionId:selected.submissionId,action:'now'});
 await until(()=>app.agents.state(session.id),state=>state.queued.some(item=>item.priority));releaseTool();await resumeEntered;
 await post('/api/chat/stop',{sessionId:session.id});releaseResume();await promoted;
 const state=await app.agents.state(session.id);assert.equal(state.busy,false);assert.equal(state.queued.length,0);
 assert.deepEqual(state.entries.filter(entry=>entry.role==='user').map(entry=>entry.text),['读取文件 note.md']);
 assert.equal((await (await held.harness.submission(selected.submissionId,context)).status(context)).reason,'aborted');
});

test('restart resumes a promoted message left after its original task stopped',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/host-promote-restart-'));let app=await startServer({port:0,directory});
 let release;const gate=new Promise(resolve=>{release=resolve;});t.after(async()=>{release();await app.close();});
 const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;};
 const project=(await post('/api/project/create',{name:'restart queue'})).project;await writeFile(join(project.path,'note.md'),'note');
 const session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 let entered=false;const authorize=app.agents.permissions.authorize.bind(app.agents.permissions);
 app.agents.permissions.authorize=async(...args)=>{if(args[1]==='Read'){entered=true;await gate;}else await authorize(...args);};
 await post('/api/chat/input',{sessionId:session.id,text:'读取文件 note.md',requestId:'first'});await until(()=>app.agents.state(session.id),()=>entered);
 await post('/api/chat/input',{sessionId:session.id,text:'普通消息',requestId:'second'});
 const selected=await post('/api/chat/input',{sessionId:session.id,text:'优先消息',requestId:'third'});
 const held=await app.agents.get(session.id),watch=await held.conversation.watch(context),taskId=watch.value.docs['pi.live'].run.taskId;await watch.stop();
 await held.conversation.commit(async tx=>{const inbox=await tx.doc(InboxDoc,held.conversation.id),index=inbox.items.findIndex(item=>item.id===selected.submissionId),[item]=inbox.items.splice(index,1);item.entry.data.priority=true;item.entry.data.stopTask=taskId;inbox.items.unshift(item);},context);
 const aborted=held.harness.abortTask(taskId,context);release();await aborted;await held.harness.waitForTask(taskId,context);await app.close();
 app=await startServer({port:0,directory});
 const state=await until(()=>app.agents.state(session.id),state=>!state.busy&&state.queued.length===0);
 assert.deepEqual(state.entries.filter(entry=>entry.role==='user').map(entry=>entry.text),['读取文件 note.md','优先消息','普通消息']);
});

test('projection preserves visible reasoning/tool lifecycle and excludes opaque thinking signatures',()=>{
 const view={docs:{'pi.live':{run:{taskId:'run-1'},generation:{message:{role:'assistant',content:[{type:'thinking',thinking:'正在检查文件',thinkingSignature:'SECRET'},{type:'thinking',thinking:'HIDDEN',redacted:true}]}},tools:[{callId:'call',status:'running',output:'partial output'}]}},entries:[{id:'request',model:[{role:'assistant',model:'test-model',content:[{type:'toolCall',id:'call',name:'Read',arguments:{path:'x'}}],usage:{input:10,output:3},durationMs:120}]}]};
 const projected=projectChat(view);assert.equal(projected.runId,'run-1');assert.equal(projected.entries.length,2);assert.equal(projected.entries[0].calls[0].status,'running');assert.equal(projected.entries[0].modelId,'test-model');assert.equal(projected.entries[1].thinking,'正在检查文件');assert.equal(JSON.stringify(projected).includes('SECRET'),false);assert.equal(JSON.stringify(projected).includes('HIDDEN'),false);
 view.entries.push({id:'result',model:[{role:'toolResult',toolCallId:'call',toolName:'Read',content:'real result'}]});assert.equal(projectChat(view).entries[0].calls[0].status,'done');
});

test('compaction is displayed as a system marker rather than a user message',()=>{
 const view={docs:{},entries:[{id:1,kind:'pi.compaction',model:[{role:'user',content:[{type:'text',text:'The conversation was compacted:\n\n<summary>\nprivate summary\n</summary>'}]}]}]};
 assert.deepEqual(projectChat(view).entries,[{id:'1:0',role:'system',text:'上下文已压缩',compaction:true,summaryTokens:4,compactionSummary:'private summary'}]);
 view.entries.push({id:2,kind:'pi.compaction',model:[{role:'user',content:'legacy'}]});
 assert.deepEqual(projectChat(view).entries[1],{id:'2:0',role:'system',text:'上下文已压缩',compaction:true,summaryTokens:2});
});

test('task-generated continuation prompts stay out of chat history',()=>{
 const view={entries:[
  {id:1,kind:'pi.user',model:[{role:'user',content:'Imported user message'}]},
  {id:2,kind:'pi.user',byTaskId:17,model:[{role:'user',content:'Internal continuation state'}]},
  {id:3,kind:'deckwise.user',byTaskId:18,data:{text:'User follow-up'},model:[{role:'user',content:'User follow-up'}]},
 ]};
 assert.deepEqual(projectChat(view).entries.map(entry=>entry.text),['Imported user message','User follow-up']);
});

test('courseware continuation projects only field names from Pi Durable argument diagnostics',()=>{
 const message={role:'toolResult',toolName:'courseware_media_prepare',isError:true,content:'validation failed'};
 const data={diagnostics:[{code:'invalid_arguments',message:'Validation failed\n  - pageId: invalid value\n  - root: invalid\n\nReceived arguments:\n  - ignoredValue: private'}]};
 const view={docs:{},entries:[{id:1,kind:'pi.tool-result',data,model:[message]}]};
 assert.deepEqual(projectChat(view).entries[0].invalidArgumentFields,['pageId']);
});

test('history projection uses branch attachment references without changing stored entries',()=>{
 const attachment={name:'资料.txt',kind:'file',ref:'/source/资料.txt'};
 const view={docs:{},attachmentRefs:{'/source/资料.txt':'/child/资料.txt'},entries:[{id:1,kind:'deckwise.user',data:{text:'资料',attachments:[attachment,{name:'shared.png',kind:'image',ref:'attachments/hash'}]},model:[{role:'user',content:'资料'}]}]};
 const projected=projectChat(view);
 assert.equal(projected.entries[0].attachments[0].ref,'/child/资料.txt');
 assert.equal(projected.entries[0].attachments[1].ref,'attachments/hash');
 assert.equal(attachment.ref,'/source/资料.txt');
});
