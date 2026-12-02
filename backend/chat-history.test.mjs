import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {LiveDoc} from '@earendil-works/pi-durable';
import {startServer} from './server.mjs';import {root} from './core.mjs';
import {history,deliveredReviewEvidence} from './chat-history.mjs';

test('history pages without compactions do not scan other pages for numbering',async()=>{
 const state={conversation:{entries:async(options)=>{
  assert.deepEqual(options,{maxEntryId:50});
  return {items:[{id:1,model:[{role:'assistant',content:'旧答复'}]}]};
 }}};
 const result=await history(state,{before:51});
 assert.equal(result.entries[0].text,'旧答复');assert.equal(result.before,null);
});

test('state polls return live changes without resending identical settled entries',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/history-state-poll-'));
 const app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input)=>{
  const result=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
  assert.equal(result.status,200);return result.json();
 };
 const {project}=await post('/api/project/create',{name:'状态轮询'});
 const {session}=await post('/api/session/create',{projectPath:project.path,conversationOnly:true});
 const state=await app.agents.get(session.id);
 const write=async text=>{const submission=await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text},model:[{role:'user',content:text}]}},context);await submission.wait(context);};
 const poll=async(version='')=>{
  const response=await fetch(app.url+'/api/chat/state?id='+session.id+(version?'&entriesVersion='+version:''));
  assert.equal(response.status,200);return response.json();
 };
 await write('原始要求');
 const first=await poll();assert.equal(first.entries[0].text,'原始要求');assert.match(first.entriesVersion,/^[a-f0-9]{64}$/);
 const update=async text=>state.conversation.commit(async tx=>{
  const live=await tx.doc(LiveDoc,state.conversation.id);
  if(text)live.generation={message:{role:'assistant',content:[{type:'text',text}]}};
  else delete live.generation;
 },context);
 await update('实时回复');
 const streaming=await poll(first.entriesVersion);
 assert.equal(streaming.entriesVersion,first.entriesVersion);assert.equal(streaming.entries,undefined);
 assert.equal(streaming.liveEntry.text,'实时回复');assert.equal(streaming.liveEntry.id,'live-answer');
 assert.equal((await poll()).entries.at(-1).text,'实时回复');
 await update();
 const finished=await poll(first.entriesVersion);assert.equal(finished.entries,undefined);assert.equal(finished.liveEntry,undefined);
 await write('新要求');
 const changed=await poll(first.entriesVersion);assert.notEqual(changed.entriesVersion,first.entriesVersion);
 assert.deepEqual(changed.entries.map(entry=>entry.text),['原始要求','新要求']);
});

test('search bounds matches within one multi-message entry and preserves order',async()=>{
 const state={conversation:{entries:async()=>({items:[{id:1,model:Array.from({length:205},(_,index)=>({role:'assistant',content:`匹配 ${index}`}))}]})}};
 const result=await history(state,{query:'匹配'});assert.equal(result.hits.length,200);assert.equal(result.truncated,true);assert.equal(result.hits[0].text,'匹配 5');assert.equal(result.hits.at(-1).text,'匹配 204');
 const older=await history(state,{query:'匹配',searchBefore:result.searchBefore});assert.equal(older.truncated,false);assert.equal(older.hits.length,5);assert.equal(older.hits[0].text,'匹配 0');assert.equal(older.hits.at(-1).text,'匹配 4');
});

test('search ignores surrounding whitespace on every page',async()=>{
 const state={conversation:{entries:async()=>({items:[{id:1,model:Array.from({length:205},(_,index)=>({role:'assistant',content:`匹配 ${index}`}))}]})}};
 const recent=await history(state,{query:'  匹配  '});assert.equal(recent.hits.length,200);assert.equal(recent.hits[0].text,'匹配 5');
 const older=await history(state,{query:'  匹配  ',searchBefore:recent.searchBefore});assert.equal(older.hits.length,5);assert.equal(older.hits[0].text,'匹配 0');
});

test('search pagination preserves all matches across durable entry pages',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/history-search-pages-'));const app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});assert.equal(response.status,200);return response.json();};
 const project=(await post('/api/project/create',{name:'搜索分页'})).project,session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 const state=await app.agents.get(session.id);
 for(let i=0;i<205;i++){const text=`分页匹配 ${i}`;const submission=await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text,attachments:[]},model:[{role:'user',content:text}]}},context);await submission.wait(context);}
 const recent=await app.agents.history(session.id,{query:'分页匹配'});assert.equal(recent.hits.length,200);assert.equal(recent.truncated,true);
 const older=await app.agents.history(session.id,{query:'分页匹配',searchBefore:recent.searchBefore});assert.equal(older.truncated,false);
 assert.deepEqual([...older.hits,...recent.hits].map(hit=>hit.text),Array.from({length:205},(_,i)=>`分页匹配 ${i}`));
});

test('nested revisions retain the selected identical-text ancestor across restart',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/history-lineage-'));let app=await startServer({port:0,directory});t.after(()=>app.close());
 const created=await fetch(app.url+'/api/project/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'版本血缘'})});const {project}=await created.json();
 const response=await fetch(app.url+'/api/session/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectPath:project.path,conversationOnly:true})});const {session}=await response.json();
 const state=await app.agents.get(session.id),write=async text=>{const item=await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text,attachments:[]},model:[{role:'user',content:text}]}},context);await item.wait(context);};
 await write('相同正文');const first=(await app.agents.state(session.id)).entries.find(entry=>entry.role==='user').id;
 const settle=async()=>{for(let i=0;i<300;i++){const result=await app.agents.state(session.id);if(!result.busy)return result;await delay(20);}throw Error('revision did not settle');};
 await app.agents.revise(session.id,{entryId:first,text:'相同正文',requestId:'same-text'});await settle();
 await write('另一消息');const second=(await app.agents.state(session.id)).entries.find(entry=>entry.text==='另一消息').id;
 await app.agents.revise(session.id,{entryId:second,text:'修改另一消息',requestId:'nested'});let result=await settle();assert.equal(result.revisions.activeVersions[first],1);
 await app.agents.revise(session.id,{entryId:first,text:'回到较早消息',requestId:'earlier'});result=await settle();assert.equal(result.revisions.activeVersions[second],undefined);assert.equal(result.entries.some(entry=>entry.id===second),false);assert.equal(result.revisions.families[first].at(-1).overrides[Number(second.split(':')[0])],undefined);
 await app.agents.revise(session.id,{action:'activate',entryId:second,index:1});result=await app.agents.state(session.id);assert.equal(result.revisions.activeVersions[first],1);
 await app.close();const branchFile=join(directory,'conversations',session.id,'revisions.json'),legacy=JSON.parse(await readFile(branchFile,'utf8'));for(const family of Object.values(legacy.families))for(const version of family)delete version.activeVersions;await writeFile(branchFile,JSON.stringify(legacy));
 app=await startServer({port:0,directory});result=await app.agents.state(session.id);assert.equal(result.revisions.activeVersions[first],1);assert.equal(result.revisions.activeVersions[second],1);
});

test('compaction records remain visible across pages and stop at a fork point',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/history-compactions-'));let app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;};
 const project=(await post('/api/project/create',{name:'压缩历史'})).project,session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 const state=await app.agents.get(session.id);
 const write=async entry=>{const submission=await state.conversation.submit({type:'write',entry},context);await submission.wait(context);};
 await write({kind:'pi.compaction',model:[{role:'user',content:'<summary>\n第一份摘要\n</summary>'}]});
 await write({kind:'pi.assistant',model:[{role:'assistant',content:[{type:'text',text:'分支点'}]}]});
 const answer=(await app.agents.state(session.id)).entries.find(entry=>entry.text==='分支点');
 for(let i=0;i<55;i++)await write({kind:'deckwise.user',data:{text:`消息 ${i}`,attachments:[]},model:[{role:'user',content:`消息 ${i}`}]});
 await write({kind:'pi.compaction',model:[{role:'user',content:'<summary>\n第二份摘要\n</summary>'}]});
 const page=await app.agents.state(session.id);assert.equal(page.entries.find(entry=>entry.compaction).compactionGeneration,2);
 const older=await app.agents.history(session.id,{before:page.before});assert.equal(older.entries.find(entry=>entry.compaction).compactionGeneration,1);
 const child=(await post('/api/chat/fork',{sessionId:session.id,entryId:answer.id})).session;
 assert.equal((await app.agents.state(child.id)).entries.find(entry=>entry.compaction).compactionGeneration,1);
 for(let i=0;i<55;i++)await write({kind:'deckwise.user',data:{text:`后续 ${i}`,attachments:[]},model:[{role:'user',content:`后续 ${i}`}]});
 const later=await app.agents.state(session.id);assert.equal(later.entries.some(entry=>entry.compaction),false);assert.deepEqual(later.usage.compaction,{generation:2,summaryTokens:2});
 assert.deepEqual((await app.agents.state(child.id)).usage.compaction,{generation:1,summaryTokens:2});
 await app.close();app=await startServer({port:0,directory});
 const reads=await Promise.all([app.agents.state(session.id),app.agents.state(session.id),app.agents.state(session.id)]);
 for(const read of reads)assert.deepEqual(read.usage.compaction,{generation:2,summaryTokens:2});
 assert.deepEqual((await app.agents.state(child.id)).usage.compaction,{generation:1,summaryTokens:2});
});
test('history pages past 50 entries, locates old messages and durable revisions preserve original branches across restart',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/history-revisions-'));let app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input,status=200)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const result=await response.json();assert.equal(response.status,status,JSON.stringify(result));return result;};
 const project=(await post('/api/project/create',{name:'历史修订'})).project;
 const session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 const state=await app.agents.get(session.id);let first;
 for(let i=0;i<65;i++){const write=await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text:'历史消息 '+i,attachments:[]},model:[{role:'user',content:'历史消息 '+i,timestamp:Date.now()}]}},context);await write.wait(context);}
 let current=await app.agents.state(session.id);assert.equal(current.entries.length,50);assert.ok(current.before);
 let history=await app.agents.history(session.id,{before:current.before});assert.equal(history.entries.length,15);assert.equal(history.before,null);first=history.entries[0];
 const hits=await app.agents.history(session.id,{query:'历史消息 0'});assert.equal(hits.hits[0].id,first.id);
 const request={sessionId:session.id,entryId:first.id,text:'修订后的第一条',requestId:'revise-first'};
 const revised=await post('/api/chat/revise',request);assert.ok(revised.submissionId);
 const settle=async()=>{for(let i=0;i<300;i++){const value=await app.agents.state(session.id);if(!value.busy)return value;await delay(20);}throw Error('revision did not settle');};
 current=await settle();assert.ok(current.entries.some(entry=>entry.id===first.id&&entry.text==='修订后的第一条'));assert.equal(current.entries.some(entry=>entry.text==='历史消息 64'),false);
 assert.deepEqual(await post('/api/chat/revise',request),revised,'duplicate request does not rerun tools');
 assert.ok((await state.conversation.context(context)).messages.some(message=>message.content==='修订后的第一条'));
 await post('/api/chat/revise',{sessionId:session.id,action:'activate',entryId:first.id,index:0});
 current=await app.agents.state(session.id);assert.ok(current.entries.some(entry=>entry.text==='历史消息 64'));
 await post('/api/chat/revise',{sessionId:session.id,action:'activate',entryId:first.id,index:1});
 await app.close();app=await startServer({port:0,directory});current=await app.agents.state(session.id);
 assert.ok(current.entries.some(entry=>entry.text==='修订后的第一条'));assert.equal(current.revisions.families[first.id].length,2);
 const answer=current.entries.find(entry=>entry.role==='assistant'&&entry.text);assert.ok(answer);
 const child=(await post('/api/chat/fork',{sessionId:session.id,entryId:answer.id})).session;
 const branch=await app.agents.get(child.id);
 assert.ok((await app.agents.state(child.id)).entries.some(entry=>entry.id===first.id&&entry.text==='修订后的第一条'));
 assert.ok((await branch.conversation.context(context)).messages.some(message=>message.role==='user'&&message.content==='修订后的第一条'));
 await post('/api/chat/revise',{sessionId:session.id,entryId:first.id,text:'',requestId:'invalid'},400);
});

test('long revisions persist the complete text in the durable branch',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/history-long-revision-')),app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;};
 const project=(await post('/api/project/create',{name:'长消息修订'})).project,session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 const state=await app.agents.get(session.id);const write=await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text:'原始要求',attachments:[]},model:[{role:'user',content:'原始要求',timestamp:Date.now()}]}},context);await write.wait(context);
 const original=(await app.agents.state(session.id)).entries.find(entry=>entry.role==='user'),text='修订资料'.repeat(10000);
 await post('/api/chat/revise',{sessionId:session.id,entryId:original.id,text,requestId:'long-revision'});
 let current;for(let i=0;i<200;i++){current=await app.agents.state(session.id);if(!current.busy)break;await delay(20);}
 assert.equal(current.entries.find(entry=>entry.id===original.id).text,text);
});

test('review submission finds delivered evidence across history pages up to the current request',async()=>{
 const details={phase:'evidence',evidenceToken:'delivered',pageNumbers:[1]};
 const entries=[...Array.from({length:40},()=>({model:[]})),{model:[{role:'toolResult',toolName:'courseware_content_review',details}]}];
 const conversation={entries:async(_options,limit,cursor=0)=>({items:entries.slice(cursor,cursor+limit),next:cursor+limit<entries.length?cursor+limit:undefined})};
 assert.deepEqual(await deliveredReviewEvidence(conversation,()=>true,{pageNumbers:[1]}),details);
 entries[35]={model:[{role:'user'}]};
 assert.equal(await deliveredReviewEvidence(conversation,()=>true,{pageNumbers:[1]}),undefined);
});

test('review submission selects its own delivered pages across other batches and compaction',async()=>{
 const batch=(pageNumbers,evidenceToken)=>({phase:'evidence',pageNumbers,evidenceToken});
 const first=batch([1,2],'first'),second=batch([3,4],'second');
 const delivered=details=>({model:[{role:'toolResult',toolName:'courseware_content_review',details}]});
 const entries=[delivered(second),delivered(first)];
 const conversation={entries:async()=>({items:entries})};
 assert.equal(await deliveredReviewEvidence(conversation,()=>true,{pageNumbers:[2,1]}),first);
 assert.equal(await deliveredReviewEvidence(conversation,()=>true,{pageNumbers:[3,4]}),second);
 assert.equal(await deliveredReviewEvidence(conversation,()=>true,{pageNumbers:[1,4]}),undefined);
 await assert.rejects(deliveredReviewEvidence(conversation,()=>true,{findings:[]}),/pageNumbers/);
 entries.unshift(delivered(batch([1,2],'replacement')));
 assert.equal(await deliveredReviewEvidence(conversation,()=>true,{pageNumbers:[1,2],evidenceToken:'first'}),first);
 entries.splice(0,2);
 entries.unshift({kind:'pi.compaction',model:[{role:'user'}]});
 assert.equal(await deliveredReviewEvidence(conversation,()=>true,{evidenceToken:'ev-349f16f1-p1234',findings:[]}),first);
 entries.unshift({kind:'deckwise.user',model:[{role:'user'}]});
 assert.equal(await deliveredReviewEvidence(conversation,()=>true,{evidenceToken:'first'}),undefined);
});
