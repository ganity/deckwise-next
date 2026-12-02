import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startServer} from './server.mjs';
import {root} from './core.mjs';

test('compaction status follows the durable task and rejects another session',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/compaction-'));let app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input,expected=200)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const body=await response.json();assert.equal(response.status,expected,JSON.stringify(body));return body;};
 const project=(await post('/api/project/create',{name:'压缩状态'})).project;
 const session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 const other=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 const {taskId}=await post('/api/chat/compact',{sessionId:session.id});assert.ok(taskId>0);
 let result;for(let i=0;i<100;i++){result=await post('/api/chat/compact/status',{sessionId:session.id,taskId});if(result.status!=='running')break;await delay(20);}
 assert.deepEqual(result,{status:'completed',compacted:false});
 await post('/api/chat/compact/status',{sessionId:other.id,taskId},400);
 await app.close();app=await startServer({port:0,directory});
 assert.deepEqual(await post('/api/chat/compact/status',{sessionId:session.id,taskId}),result);
});
