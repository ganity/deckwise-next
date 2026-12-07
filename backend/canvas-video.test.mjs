import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canvasVideo } from './canvas-video.mjs';
import { videoRequestHash } from './domain.mjs';
import { compileReferencePrompt, removeReferenceToken } from '../native/generation-references.ts';

test('mentions stay attached when a previous reference is removed',()=>{
  const image={kind:'image',number:1}, next={kind:'image',number:12};
  const kept=removeReferenceToken('@图片1 + @图片12 + @图片12',image);
  assert.equal(compileReferencePrompt(kept,[next]),' + 图片1 + 图片1');
  assert.throws(()=>compileReferencePrompt('@视频1',[next]),/尚未添加/);
});

test('video sends scoped image, video and audio references once and cleans up signed uploads',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'generation-video-'));
  const sessionId='reference-task', scratch=join(directory,'scratch',sessionId,'pasted');
  await mkdir(scratch,{recursive:true});
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64');
  const clip=execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=c=blue:s=160x90:d=2.1','-f','mp4','-movflags','frag_keyframe+empty_moov','-c:v','libx264','pipe:1']);
  const audio=execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=frequency=660:duration=2.1','-f','mp3','pipe:1']);
  const paths=['role.png','move.mp4','voice.mp3'].map(name=>join(scratch,name));
  await Promise.all(paths.map((path,index)=>writeFile(path,[png,clip,audio][index])));
  const sent=[], removed=[], uploaded=[], registered=[];
  let chosen;
  const task={taskId:'order-1',state:'submitted'};
  const auth={
    getCoursewarePrincipal:()=>({key:'teacher',assertCurrent(){}}),
    coursewareMedia:{video:{
      models:async()=>[
        {model:'mxapi-seedance2-fast',supportsMultimodalReference:true},
        {model:'mxapi-seedance2-5',supportsMultimodalReference:true,supportsAudioOnlyReference:true},
      ],
      submit:async (_key,input,_quote,_project,_current,admit)=>{await admit();sent.push(input);return task;},
      get:async()=>({...task,state:'ready'}),
      download:async()=>({bytes:clip}),
    }},
    uploadGenerationReference:async(bytes,mime)=>{
      uploaded.push({bytes,mime});
      const type=mime.startsWith('audio/')?'audio':'clip';
      return {key:`temp-${type}`,url:`https://signed.example.test/${type}`};
    },
    removeGenerationReference:async key=>{removed.push(key);},
  };
  const core={call:async(method,args)=>{
    if(method==='session.get')return {session:{mode:'agent'}};
    if(method==='courseware.mediaRelay.scope')return {sessionId:args.sessionId};
    if(method==='courseware.mediaCanvas.image.reference.import'){registered.push(args);return {};}
    if(method==='courseware.mediaCanvas.image.asset.get'){
      assert.equal(args.sessionId,sessionId);
      assert.equal(args.intentId,'generated-role');
      return {path:paths[0],intent:{asset:{mimeType:'image/png',byteLength:png.length,
        sha256:createHash('sha256').update(png).digest('hex')}}};
    }
    assert.equal(method,'courseware.mediaCanvas.get');
    return {revision:'r1',document:{drafts:[{
      id:'draft',revision:1,kind:'video',title:'动作演示',prompt:'让图片1模仿视频1，声音参考音频1',references:chosen,
    }]}};
  }};
  const canvas=canvasVideo(directory,auth,core,videoRequestHash);
  t.after(async()=>{canvas.close();await rm(directory,{recursive:true,force:true});});
  const run=(action,args)=>canvas.run(sessionId,action,args);
  await assert.rejects(run('reference',{kind:'image',path:paths[1]}),/仅支持参考图/);
  await assert.rejects(canvas.run('another-task','reference',{kind:'video',path:paths[1]}),/当前任务/);
  await run('reference',{kind:'image',path:paths[0]});
  chosen=await Promise.all(paths.map(path=>run('reference',{kind:'video',path})));
  assert.equal(registered.length,1);
  assert.equal(registered[0].bytesBase64,png.toString('base64'));
  const args={key:randomUUID(),model:'seedance-2-5',durationSeconds:5,ratio:'16:9',draftId:'draft',
    expectedRevision:'r1',expectedDraftRevision:1,quote:{maxPoints:10}};
  const first=await run('submit',args);
  assert.equal(first.state,'submitted');
  assert.equal((await run('submit',args)).hash,first.hash);
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].references.map(ref=>ref.kind),['image','video','audio']);
  assert.deepEqual(uploaded,[{bytes:clip,mime:'video/mp4'}]);
  assert.equal(sent[0].references[1].url,'https://signed.example.test/clip');
  assert.equal(sent[0].references[2].asset.bytesBase64,audio.toString('base64'));
  assert.equal((await run('status',{key:args.key})).state,'ready');
  assert.deepEqual(removed,['temp-clip']);
  const generated={...chosen[0],assetId:'canvas-image:generated-role',revision:createHash('sha256').update(png).digest('hex')};
  for(const ordered of [[generated,chosen[1],chosen[2]],[chosen[1],chosen[2],generated]]){
    chosen=ordered;
    await run('submit',{...args,key:randomUUID()});
    const references=sent.at(-1).references;
    assert.deepEqual(references.map(ref=>ref.kind),ordered.map(ref=>ref.kind));
    assert.equal(references.find(ref=>ref.kind==='image').asset.bytesBase64,png.toString('base64'));
  }
  const mxapi={...args,model:'mxapi-seedance2-fast',key:randomUUID()};
  chosen=[chosen.find(ref=>ref.kind==='image')];
  await run('submit',mxapi);
  assert.equal(sent.at(-1).referenceImage.bytesBase64,png.toString('base64'));
  assert.equal(sent.at(-1).references,undefined);
  const clipRef=await run('reference',{kind:'video',path:paths[1]});
  chosen=[clipRef];
  const sourceKey=randomUUID();
  await run('submit',{...mxapi,key:sourceKey});
  assert.equal(sent.at(-1).references[0].url,'https://signed.example.test/clip');
  await run('status',{key:sourceKey});
  chosen=[await run('generatedReference',{key:sourceKey})];
  await run('submit',{...mxapi,key:randomUUID()});
  assert.equal(sent.at(-1).parameters.canvasReferenceVideoTaskId,task.taskId);
  assert.equal(sent.at(-1).references,undefined);
  await run('submit',{...mxapi,model:'mxapi-seedance2-5',key:randomUUID(),operation:'extend'});
  assert.deepEqual(sent.at(-1).parameters,{duration:5,ratio:'adaptive',omni_reference_task_type:'extend',canvasReferenceVideoTaskId:task.taskId});

  const audioRef=await run('reference',{kind:'video',path:paths[2]});
  chosen=[audioRef];
  await assert.rejects(run('submit',{...mxapi,key:randomUUID()}),/需要同时添加参考图或参考视频/);
  for(const [model,refs] of [
    ['mxapi-seedance2-fast',[generated,clipRef,audioRef]],
    ['mxapi-seedance2-5',[audioRef]],
  ]){
    chosen=refs;
    const key=randomUUID();
    const submitted=await run('submit',{...mxapi,model,key});
    const input=sent.at(-1);
    assert.deepEqual(input.references.map(ref=>ref.kind),refs.length===1?['audioUrl']:['image','video','audioUrl']);
    const audioReference=input.references.at(-1);
    assert.equal(audioReference.url,'https://signed.example.test/audio');
    assert.equal(audioReference.asset,undefined);
    assert.deepEqual(uploaded.at(-1),{bytes:audio,mime:'audio/mp3'});
    assert.equal(videoRequestHash(input),submitted.hash);
    audioReference.url='https://signed.example.test/refreshed-audio';
    assert.equal(videoRequestHash(input),submitted.hash);
    await run('status',{key});
    assert.equal(removed.at(-1),'temp-audio');
  }
});
