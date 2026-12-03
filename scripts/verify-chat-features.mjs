import {authenticated} from '../fixtures/desktop-auth.mjs';
import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';import {join} from 'node:path';import {spawn} from 'node:child_process';import {once} from 'node:events';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';import {startServer} from '../backend/server.mjs';import {root} from '../backend/core.mjs';
process.env.DECKWISE_NEXT_MODEL_MODE='faux';const directory=await mkdtemp(join(root,'.tools/results/live-chat-features-'));let app=await startServer({port:8795,directory}),child;
app.agents.auth.setState(authenticated);
try{
 await mkdir(join(directory,'project'));await writeFile(join(directory,'project','补全资料.md'),'实际项目资料');const {project}=await app.core.call('projects.create',{path:join(directory,'project')});
 const response=await fetch(app.url+'/api/session/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:'真实历史与附件',projectPath:project.path,conversationOnly:true})});const {session}=await response.json();assert.ok(session);
 const state=await app.agents.get(session.id);
 for(let i=0;i<70;i++){const submission=await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text:i===0?'真实历史定位目标':'真实历史消息 '+i,attachments:[]},model:[{role:'user',content:i===0?'真实历史定位目标':'真实历史消息 '+i,timestamp:Date.now()}]}},context);await submission.wait(context);}
 assert.equal((await state.conversation.entries({order:'ascending'},1,undefined,context)).items[0].id,7,'update native fixture selector when Durable allocates different IDs');
 child=spawn('xvfb-run',['-a',process.execPath,'scripts/nsh.mjs','test','NativeLiveFeatures.test.tsx','--target','linux','--junit','.tools/results/native-live-features.xml'],{cwd:root,stdio:'inherit'});const [code]=await once(child,'exit');assert.equal(code,0,'native live integration failed');
 let result=await app.agents.state(session.id);for(let i=0;result.busy&&i<100;i++){await new Promise(resolve=>setTimeout(resolve,100));result=await app.agents.state(session.id);}assert.equal(result.busy,false);
 assert.equal(result.revisions.families['7:0'].length,2);await app.agents.revise(session.id,{action:'activate',entryId:'7:0',index:0});assert.ok((await app.agents.history(session.id,{query:'真实历史定位目标'})).hits.some(entry=>entry.id==='7:0'));
 await app.agents.revise(session.id,{action:'activate',entryId:'7:0',index:1});await app.close();app=await startServer({port:8795,directory});app.agents.auth.setState(authenticated);result=await app.agents.state(session.id);assert.ok(result.entries.some(entry=>entry.text==='真实修订后的要求'));assert.equal(result.revisions.families['7:0'].length,2);
 console.log('PASS: native drop → real imported PPTX → document pages; SQLite history search/location; durable revision and restart');
}finally{if(child?.exitCode===null)child.kill('SIGTERM');await app.close();}
