import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startServer } from './server.mjs';
import { root } from './core.mjs';

test('historical import stays passive, is idempotent and permits continuing the task', async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/history-import-'));
 const app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input,code=200)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const value=await response.json();assert.equal(response.status,code,JSON.stringify(value));return value;};
 const {project}=await post('/api/project/create',{name:'历史隔离验证'});
 const file=join(directory,'history.jsonl');
 await writeFile(file,[{type:'session',id:'original',cwd:'/do-not-write',timestamp:'2026-11-07T00:00:00Z'},{type:'message',message:{role:'user',content:'保留 8 页正文'}},{type:'message',message:{role:'assistant',content:[{type:'text',text:'历史回答'},{type:'toolCall',id:'danger',name:'Write',arguments:{path:'replayed.txt',content:'must not run'}}]}},{type:'message',message:{role:'toolResult',toolCallId:'danger',toolName:'Write',content:'历史工具回执'}}].map(JSON.stringify).join('\n'));
 const input={source:'pi',path:file,projectPath:project.path,title:'导入历史'};
 const first=await post('/api/import/session',input);assert.equal(first.messages,3);
 let state=await app.agents.state(first.sessionId);assert.equal(state.busy,false);assert.equal(state.entries.length,3);assert.match(state.entries[2].text,/历史工具记录/);
 await post('/api/import/session',input);state=await app.agents.state(first.sessionId);assert.equal(state.entries.length,3);
 const search=await post('/api/rpc',{method:'search.sessions',params:{query:'历史回答'}});assert.equal(search.hits[0].session.id,first.sessionId);
 await assert.rejects(readFile(join(project.path,'replayed.txt')),{code:'ENOENT'});
 await post('/api/rpc',{method:'session.configure',params:{id:first.sessionId,mode:'chat',thinkingLevel:'low'}});
 await post('/api/fs/write',{sessionId:first.sessionId,path:'denied.md',content:'x'},400);
 await post('/api/rpc',{method:'session.configure',params:{id:first.sessionId,mode:'agent',thinkingLevel:'off'}});
 await post('/api/fs/write',{sessionId:first.sessionId,path:'drawing.svg',content:'<svg xmlns="http://www.w3.org/2000/svg"/>'});
 const svg=await post('/api/fs/read',{sessionId:first.sessionId,path:'drawing.svg'});assert.equal(svg.kind,'text');assert.ok(svg.dataUrl.startsWith('data:image/svg+xml;'));
 await post('/api/fs/write',{sessionId:first.sessionId,path:'drawing.svg',content:'changed',expectedSha256:'0'.repeat(64)},400);
 await post('/api/editor/close',{sessionId:first.sessionId,save:true});
});
