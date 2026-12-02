import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp}from'node:fs/promises';import{join}from'node:path';import{createHash,randomUUID}from'node:crypto';import{setTimeout as delay}from'node:timers/promises';
import{startServer}from'./server.mjs';import{root}from'./core.mjs';
import {workflowTools} from './domain.mjs';

test('courseware tools only advertise body media', () => {
 assert.deepEqual(workflowTools.filter(tool=>tool.name.startsWith('courseware_media_')).map(tool=>tool.name).sort(),
   ['courseware_media_context','courseware_media_prepare','courseware_media_refresh']);
});

test('saved-page TTS uses one confirmed submission, archives decoded audio and adopts with revision checks',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);const directory=await mkdtemp(join(root,'.tools/results/native-tts-'));const app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input,code=200)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const result=await response.json();assert.equal(response.status,code,JSON.stringify(result));return result;};
 const{project}=await post('/api/project/create',{name:'TTS 绑定验证'});const{session}=await post('/api/session/create',{projectPath:project.path,taskType:'import',educationContext:{bodyPageLimit:8}});const id=session.id;
 const job=await post('/api/import',{sessionId:id,path:'fixtures/demo.pptx'});let parsed;do{await delay(80);parsed=await post('/api/import/status',{jobId:job.jobId});}while(parsed.status==='RUNNING');assert.equal(parsed.status,'SUCCEEDED');await post('/api/import/open',{sessionId:id,jobId:job.jobId});
 const original=await post('/api/teaching',{sessionId:id,action:'context'});const edited=await post('/api/teaching',{sessionId:id,action:'write',args:{pageId:original.project.pages[0].pageId,expectedSourceRevision:original.project.source.revision,expectedTeachingRevision:original.project.teachingRevision,actions:[{id:'tts-speech',type:'speech',text:'真实音频归档与教学绑定'}]}});
 const wav=Buffer.alloc(44+1600);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(1600,40);
 const sha=createHash('sha256').update(wav).digest('hex');let task,submissions=0,expired=false;
 const auth=app.agents.auth;auth.getCoursewarePrincipal=()=>({key:'a'.repeat(64),assertCurrent(){}});
 auth.coursewareMedia.getTtsModels=async()=>[{model:'tts-contract'}];auth.coursewareMedia.getTtsQuote=async()=>({kind:'tts',model:'tts-contract',maxPoints:1,maxChars:4000,expiresAt:new Date(Date.now()+(expired?-1000:60000)).toISOString()});
 auth.coursewareMedia.submitConfirmedTts=async(key,input,quote,signal,projectId,check,admit)=>{await check();await admit();submissions++;const fields=[input.kind,input.model,input.input,input.voice??null];const canonical=fields.reduce((text,field)=>`${text}:${field===null?-1:field.length}:${field??''}`,'courseware-media-v1');task={taskId:randomUUID(),idempotencyKey:key,requestHash:createHash('sha256').update(canonical).digest('hex'),kind:'tts',model:input.model,state:'ready',feeState:'settled',reservedPoints:1,actualPoints:1,errorCode:null,assetRef:{assetId:'audio-contract',sha256:sha,mime:'audio/wav',byteLength:wav.length}};return task;};
 auth.coursewareMedia.get=async()=>task;auth.coursewareMedia.download=async()=>({task,bytes:wav});
 const args={pageNumber:1,expectedTeachingRevision:edited.project.teachingRevision};const call=(action,more={},code=200)=>post('/api/teaching/tts',{sessionId:id,action,args:{...args,...more}},code);
 const prepared=await call('prepare',{actionId:'tts-speech',model:'tts-contract',voice:null});
 await call('submitConfirmed',{intentId:prepared.intentId,quoteId:randomUUID()},400);assert.equal(submissions,0);
 expired=true;const staleOffer=await call('quote',{intentId:prepared.intentId});await call('submitConfirmed',{intentId:prepared.intentId,quoteId:staleOffer.quoteId},400);assert.equal(submissions,0);expired=false;
 const offer=await call('quote',{intentId:prepared.intentId});await call('submitConfirmed',{intentId:prepared.intentId,quoteId:offer.quoteId});await call('submitConfirmed',{intentId:prepared.intentId,quoteId:offer.quoteId});assert.equal(submissions,1);
 const archived=await call('archive',{intentId:prepared.intentId});assert.equal(archived.durationMs,100);
 const refresh=(selection,code=200)=>post('/api/teaching',{sessionId:id,action:'media-refresh',args:{
  kind:'tts',sourceSha256:edited.project.source.sha256,recover:true,...selection,
 }},code);
 await refresh({pageNumbers:[1,1]},400);
 const recovered=await refresh({pageNumbers:[1],actionIds:['tts-speech']});
 assert.equal(recovered.saved,true);assert.equal(submissions,1);
 const adopted=await post('/api/teaching',{sessionId:id,action:'context'});
 assert.equal(adopted.project.pages[0].actions[0].audioAssetId,'tts-'+sha);
 const context=await post('/api/teaching',{sessionId:id,action:'narration-context',args:{pageNumbers:[1]}});
 assert.equal(context.pages[0].narrationTiming.durationMs,100);
 assert.equal(context.pages[0].narrationTiming.overBudget,false);
 await call('prepare',{actionId:'tts-speech',model:'tts-contract',voice:null},400);assert.equal(submissions,1);
});
