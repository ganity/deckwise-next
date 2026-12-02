import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {Harness,createRegistry} from '@earendil-works/pi-durable';
import {openNodeSqliteStorage} from '@earendil-works/pi-durable/storage/sqlite/node';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage} from '@earendil-works/pi-ai/providers/faux';
import {latestSessionOutcome} from './session-outcome.mjs';
import {root} from './core.mjs';

test('reads a completed input from real durable storage after reopening',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/outcome-')),path=join(directory,'conversation.sqlite');
 const models=createModels(),faux=fauxProvider({models:[{id:'test'}]});models.setProvider(faux.provider);faux.setResponses([fauxAssistantMessage('完成')]);
 let storage=await openNodeSqliteStorage(path),harness=await Harness.open(storage,{models,registry:createRegistry()},context);
 let conversation=await harness.root(context,{agent:{model:{provider:'faux',modelId:'test'}}});const conversationId=conversation.id;
 try{const input=await conversation.submit({type:'input',content:'测试',requestId:'test-outcome'},context);const settled=await input.wait(context);assert.equal(settled.status,'done');assert.deepEqual(await latestSessionOutcome(storage,conversationId,context),{id:input.id,outcome:'completed'});}
 finally{await harness.close(context);}
 storage=await openNodeSqliteStorage(path);try{assert.equal((await latestSessionOutcome(storage,conversationId,context)).outcome,'completed');}finally{await storage.close(context);}
});

test('skips cancelled, edited and unplaced submissions and finds failures across pages',async()=>{
 let count=0;const storage={scanSubmissions:async(_query,_limit,cursor)=>{count++;return cursor?{items:[{id:1,type:'input',status:'unanswered',entry:4,reason:'model_error'}]}:{items:[{id:4,type:'input',status:'unanswered',reason:'edited'},{id:3,type:'input',status:'unanswered',reason:'aborted'},{id:2,type:'write',status:'done'}],next:'older'};}};
 assert.deepEqual(await latestSessionOutcome(storage,1,context),{id:1,outcome:'failed'});assert.equal(count,2);
});

test('a cancelled started run does not revive an older result',async()=>{
 const storage={scanSubmissions:async()=>({items:[{id:2,type:'input',status:'unanswered',entry:8,reason:'aborted'},{id:1,type:'input',status:'done',entry:4}]})};
 assert.equal(await latestSessionOutcome(storage,1,context),null);
});

test('read outcome is validated and survives host restart',async()=>{
 const {startServer}=await import('./server.mjs');
 const directory=await mkdtemp(join(root,'.tools/results/outcome-read-'));process.env.DECKWISE_NEXT_MODEL_MODE='faux';let app=await startServer({port:0,directory});
 const post=async(path,input)=>fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
 try{
  const project=(await (await post('/api/project/create',{name:'未读状态'})).json()).project;
  const session=(await (await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).json()).session;
  await post('/api/chat/input',{sessionId:session.id,text:'你好',requestId:'outcome-read'});
  let latest;for(let i=0;i<200;i++){latest=(await app.agents.sidebarStatus())[session.id]?.latest;if(latest)break;await new Promise(resolve=>setTimeout(resolve,25));}
  assert.equal(latest?.outcome,'completed');
  assert.equal((await post('/api/session/sidebar',{id:session.id,key:'readOutcome',value:{...latest,id:latest.id+1}})).status,400);
  let release,entered;const blocked=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{entered=resolve;});
  const original=app.agents.sidebarStatus.bind(app.agents);let calls=0;
  app.agents.sidebarStatus=async()=>{calls++;if(calls===1){entered();await blocked;return {[session.id]:{latest}};}return {[session.id]:{latest:{...latest,id:latest.id+1}}};};
  const first=post('/api/session/sidebar',{id:session.id,key:'readOutcome',value:latest});await started;
  const stale=post('/api/session/sidebar',{id:session.id,key:'readOutcome',value:latest});release();
  assert.equal((await first).status,200);assert.equal((await stale).status,400);app.agents.sidebarStatus=original;
  assert.equal((await post('/api/session/sidebar',{id:session.id,key:'readOutcome',value:latest})).status,200);
  await app.close();app=await startServer({port:0,directory});
  const boot=await (await fetch(app.url+'/api/bootstrap')).json();assert.deepEqual(boot.sessionSidebar.sessions[session.id].readOutcome,{id:latest.id,conversationId:latest.conversationId});
  assert.equal(app.agents.sessions.size,0);const restored=await (await fetch(app.url+'/api/chat/sidebar-status')).json();assert.deepEqual(restored[session.id].latest,latest);assert.equal(app.agents.sessions.size,0);
  assert.equal((await post('/api/rpc',{method:'session.delete',params:{id:session.id}})).status,200);assert.equal((await (await fetch(app.url+'/api/chat/sidebar-status')).json())[session.id],undefined);
 }finally{await app.close();delete process.env.DECKWISE_NEXT_MODEL_MODE;}
},120000);
