import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { root } from './core.mjs';
import { startServer } from './server.mjs';

test('speech sends scoped files and text to the configured models and saves synthesized audio', async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/speech-'));
 const projectPath=join(directory,'project');
 await mkdir(projectPath);
 const audio=join(projectPath,'lesson.wav');
 await writeFile(audio,'RIFF mock fixture');
 const outside=join(directory,'elsewhere.wav');
 await writeFile(outside,'outside');await symlink(outside,join(projectPath,'escape.wav'));
 const requests=[];
 const providerServer=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  requests.push({url:req.url,authorization:req.headers.authorization,body:Buffer.concat(chunks).toString()});
  if(req.url==='/v1/audio/speech')res.writeHead(200,{'content-type':'audio/mpeg'}).end('mock speech audio');
  else res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({text:'认识分数'}));
 });
 providerServer.listen(0,'127.0.0.1');await once(providerServer,'listening');
 let app;
 try{
  app=await startServer({directory:join(directory,'data'),port:0});
  const {session}=await app.core.call('session.create',{projectPath,mode:'agent'});
  const {provider}=await app.core.call('providers.create',{name:'Local audio',type:'custom',protocol:'openai',
    baseUrl:'http://127.0.0.1:'+providerServer.address().port+'/v1',authKind:'api-key',secretValue:'fixture-key'});
  const post=path=>fetch(app.url+'/api/speech/transcribe',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session.id,path})});
  assert.equal((await post(audio)).status,400);
  await app.core.call('settings.set',{speech:{transcribe:{protocol:'openai_audio',providerId:provider.id,modelId:'whisper-1'}}});
  const response=await post(audio),value=await response.json();
  assert.equal(response.status,200,JSON.stringify(value));assert.deepEqual(value,{text:'认识分数'});
  assert.equal((await post('escape.wav')).status,400);assert.equal(requests.length,1);
  assert.equal(requests[0].url,'/v1/audio/transcriptions');assert.equal(requests[0].authorization,'Bearer fixture-key');
  assert.match(requests[0].body,/whisper-1/);assert.match(requests[0].body,/RIFF mock fixture/);
  await app.core.call('settings.set',{speech:{synthesize:{protocol:'openai_audio',providerId:provider.id,modelId:'tts-1',voice:'alloy'}}});
  const synthesis=await fetch(app.url+'/api/speech/synthesize',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session.id,text:'认识分数'})});
  const saved=await synthesis.json();assert.equal(synthesis.status,200,JSON.stringify(saved));assert.equal(saved.mimeType,'audio/mpeg');
  assert.equal(await readFile(saved.path,'utf8'),'mock speech audio');
  assert.deepEqual(JSON.parse(requests[1].body),{input:'认识分数',model:'tts-1',voice:'alloy',response_format:'mp3'});
 }finally{
  await app?.close();providerServer.closeAllConnections();await new Promise(resolve=>providerServer.close(resolve));
  await rm(directory,{recursive:true,force:true});
 }
});
