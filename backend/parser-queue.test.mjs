import test from 'node:test';
import assert from 'node:assert/strict';
import {ParserQueue} from './parser-queue.mjs';
import {mkdtemp,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startServer} from './server.mjs';
import {root} from './core.mjs';

test('parser jobs across sessions wait until the prior job is released',async()=>{
 const queue=new ParserQueue(),calls=[];let count=0;
 const host=async(method,params)=>{calls.push([method,params]);return method.endsWith('parseStart')?{jobId:`job-${++count}`}:{ok:true};};
 const first=await queue.start(host,{sessionId:'a'});
 let secondDone=false;const second=queue.start(host,{sessionId:'b'}).then(result=>{secondDone=true;return result;});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(secondDone,false);assert.equal(calls.length,1);
 await queue.release(host,first);assert.equal((await second).jobId,'job-2');
 await queue.release(host,{jobId:'job-2'});assert.equal(queue.busy,false);
});

test('failed release and uncertain start never admit a competing parser',async()=>{
 const queue=new ParserQueue();await queue.start(async()=>({jobId:'a'}),{});
 await assert.rejects(queue.release(async()=>{throw Error('release failed');},{jobId:'a'}));assert.equal(queue.busy,true);
 await queue.release(async()=>({}),{jobId:'a'});assert.equal(queue.busy,false);
 await assert.rejects(queue.start(async()=>{throw Error('parseStart 超时');},{}));assert.equal(queue.busy,true);
});

test('real host enforces platform support and serializes supported PPT parses',{timeout:60000},async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/parser-queue-'));const app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;};
 const {project}=await post('/api/project/create',{name:'并发解析'});const {session}=await post('/api/session/create',{projectPath:project.path,taskType:'import'});
 const path=join(project.path,'sample.pptx');await copyFile(join(root,'fixtures/demo.pptx'),path);
 if(!['darwin','win32'].includes(process.platform)&&(process.platform!=='linux'||process.arch!=='x64')){
  await assert.rejects(app.core.call('courseware.parseStart',{sessionId:session.id,path}),/PPTX worker.*(platform|supported)/i);
  assert.equal(app.core.parserQueue.busy,false);
  return;
 }
 const first=await app.core.call('courseware.parseStart',{sessionId:session.id,path});let complete=false;
 const second=app.core.call('courseware.parseStart',{sessionId:session.id,path}).then(value=>{complete=true;return value;});
 let state;do{await delay(100);state=await app.core.call('courseware.parseStatus',{jobId:first.jobId});}while(state.status==='RUNNING');
 assert.equal(state.status,'SUCCEEDED');assert.equal(complete,false);
 await app.core.call('courseware.parseRelease',{jobId:first.jobId});const next=await second;
 do{await delay(100);state=await app.core.call('courseware.parseStatus',{jobId:next.jobId});}while(state.status==='RUNNING');
 assert.equal(state.status,'SUCCEEDED');await app.core.call('courseware.parseRelease',{jobId:next.jobId});
});
