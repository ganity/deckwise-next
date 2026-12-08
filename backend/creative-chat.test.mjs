import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai/providers/faux';
import { DesktopAuthSession, nativeImage } from './domain.mjs';
import { startServer } from './server.mjs';

test('image submission reports the old gateway billing schema without reposting', async t=>{
  const auth=new DesktopAuthSession({dataDir:tmpdir(),onChanged(){},log(){}});
  t.after(()=>auth.dispose());
  const gateway=auth.coursewareMedia, principal={};
  gateway.options.getPrincipal=()=>principal;
  gateway.options.resolveAccessToken=async()=> 'fixture-token';
  const model='scene-master';
  const expiry=Math.ceil(Date.now()/1000)+60;
  const quote={version:'courseware-media-quote-v1',kind:'image',model,priceVersion:'v1',maxPoints:10,maxChars:4000,
    expiresAt:new Date(expiry*1000).toISOString(),quoteToken:expiry+'.'+'x'.repeat(43)};
  const submit=()=>gateway.submitConfirmedImage(randomUUID(),{kind:'image',model,input:'小花海报'},quote,
    undefined,undefined,undefined,undefined,true);
  const posts=[];
  let refusal='Failed to deserialize the JSON body into the target type: confirmation.chargeOnSuccess: unknown field `chargeOnSuccess`, expected one of `priceVersion`, `maxPoints`, `quoteToken`, `durationSeconds` at line 1 column 200';
  gateway.options.fetch=async (_url,init)=>{
    assert.equal(init.method,'POST');
    posts.push(JSON.parse(init.body).confirmation);
    return new Response(refusal,{status:422,headers:{'Content-Type':'text/plain; charset=utf-8'}});
  };
  await assert.rejects(submit(),{message:'COURSEWARE_MEDIA_SUCCESS_BILLING_UNAVAILABLE'});
  refusal='Unsupported image settings';
  await assert.rejects(submit(),{message:'COURSEWARE_MEDIA_HTTP_422'});
  assert.deepEqual(posts.map(confirmation=>confirmation.chargeOnSuccess),[true,true]);
});

test('creative conversation edits the archived originals, uses the first version for video, and reopens its history', {timeout:90_000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'deckwise-creative-'));
  const savedMode=process.env.DECKWISE_NEXT_MODEL_MODE;
  process.env.DECKWISE_NEXT_MODEL_MODE='faux';
  const teacher='a'.repeat(64), otherAccount='b'.repeat(64);
  let app, principal=teacher;
  t.after(async()=>{
    await app?.close();
    await rm(directory,{recursive:true,force:true});
    if(savedMode===undefined)delete process.env.DECKWISE_NEXT_MODEL_MODE;
    else process.env.DECKWISE_NEXT_MODEL_MODE=savedMode;
  });
  async function open(){
    app=await startServer({port:0,directory,pickFolders:async()=>[directory]});
    app.agents.auth.getCoursewarePrincipal=()=>{
      const key=principal;
      return {key,assertCurrent(){if(key!==principal)throw Error('account changed');}};
    };
  }
  async function post(path,input,status=200){
    const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    const data=await response.json();
    assert.equal(response.status,status,JSON.stringify(data));
    return data;
  }
  const newKey=randomUUID();
  await open();
  const {id}=await post('/api/creative',{action:'create',requestId:newKey});
  assert.deepEqual(await post('/api/creative',{action:'create',requestId:newKey}),{id});
  const chat=(action,args={})=>post('/api/creative',{action,sessionId:id,...args});
  await chat('open');
  const {sessionId}=await app.core.call('courseware.mediaRelay.scope',{sessionId:id});
  assert.equal(sessionId,id);
  const rpc=(method,params={},status=200)=>post('/api/rpc',{method,params},status);
  const {session:{projectPath}}=await rpc('session.get',{id});
  assert.ok(!(await rpc('projects.list')).projects.some(project=>project.path===projectPath));
  assert.ok(!(await rpc('project.groups.list')).groups.some(group=>group.primaryPath===projectPath));
  assert.ok(!(await rpc('search.sessions',{query:'新创作'})).hits.some(hit=>hit.session.id===id));
  const child=await app.core.call('courseware.mediaCanvas.chat.open',{sessionId:id});
  const childState=await app.agents.get(child.id);
  const first=randomUUID(), second=randomUUID(), third=randomUUID(), video=randomUUID();
  const unclear=randomUUID(), clarification=randomUUID(), refused=randomUUID(), submitted=[], videos=[];
  let refusedPosts=0;
  const prepared=randomUUID(), separate=randomUUID();
  const imageIntents=[first,second,third,unclear,separate,prepared];
  const images=imageIntents.map((_,index)=>nativeImage.createFromBitmap(Buffer.from([30,index*40,150,255]),
    {width:1,height:1,scaleFactor:1}).toPNG());
  let gateway=app.agents.auth.coursewareMedia;
  const flash='mxapi-draw-5-0-flash';
  gateway.getImageModels=async()=>[{model:flash,supportsReferenceImage:true,
    imageOptions:{sizeKey:'resolution',resolutions:['1K','2K'],ratios:['1:1','16:9']}},{model:'plain',supportsReferenceImage:false},{model:'editable',supportsReferenceImage:true}];
  gateway.getImageQuote=async model=>({model,maxChars:4000,maxPoints:10,expiresAt:new Date(Date.now()+60_000).toISOString()});
  gateway.submitConfirmedImage=async (idempotencyKey,input,_quote,_project,_signal,current,admit,chargeOnSuccess)=>{
    assert.equal(chargeOnSuccess,true);
    if(input.input==='模拟旧网关拒绝'){
      await admit();
      refusedPosts++;
      throw Error('COURSEWARE_MEDIA_SUCCESS_BILLING_UNAVAILABLE');
    }
    const index=submitted.length;
    const {intent}=await app.core.call('courseware.mediaCanvas.image.get',{
      sessionId:id,principalKey:teacher,intentId:imageIntents[index],
    });
    const parameters=index===0?{aspect_ratio:'16:9',resolution:'2K'}:undefined;
    assert.deepEqual(input.parameters,parameters);
    assert.deepEqual(intent.request.parameters,parameters);
    await current();
    await admit();
    const bytes=images[index];
    const task={taskId:randomUUID(),idempotencyKey,requestHash:intent.requestHash,kind:'image',model:input.model,
      state:index===0?'submitted':'ready',feeState:'settled',reservedPoints:0,actualPoints:1,
      assetRef:{mime:'image/png',byteLength:bytes.length,width:1,height:1,sha256:createHash('sha256').update(bytes).digest('hex')}};
    submitted.push({input,task,bytes});
    return task;
  };
  const imageJob=ref=>submitted.find(job=>job.task.taskId===ref.taskId);
  gateway.getImage=async ref=>imageJob(ref).task;
  gateway.downloadImage=async ref=>imageJob(ref);
  gateway.video.models=async()=>[{model:'video',supportsReferenceImage:true,supportsMultimodalReference:true,
    videoRatios:['16:9','4:3'],videoResolutions:['480p','720p']}];
  gateway.video.quote=async (model,seconds,referenceSeconds,measured)=>{
    assert.deepEqual([model,seconds,referenceSeconds,measured],['video',5,0,true]);
    return {model,priceVersion:'test-v2-5'};
  };
  gateway.video.submit=async (_key,input,_quote,_project,current,admit)=>{
    current();
    await admit();
    videos.push(input);
    return {taskId:randomUUID(),state:'submitted'};
  };
  const faux=fauxProvider({models:[{id:'deckwise-demo',input:['text','image']}]});
  const tool=(name,args)=>fauxAssistantMessage(fauxToolCall(name,args,{id:randomUUID()}),{stopReason:'toolUse'});
  faux.setResponses([
    tool('creative_generate',{kind:'image',action:'new',prompt:'一张小花海报',page:2,resolution:'2K'}),
    fauxAssistantMessage('已收到创作要求'),
    tool('creative_context',{}),
    tool('creative_generate',{kind:'image',action:'edit',prompt:'换蓝背景、红花，加“春天来了”',source:first}),
    fauxAssistantMessage('已在第一版上修改'),
    tool('creative_context',{}),
    tool('creative_generate',{kind:'image',action:'edit',prompt:'仅把字放大',source:second}),
    fauxAssistantMessage('已在第二版上修改'),
    tool('creative_context',{}),
    tool('creative_generate',{kind:'video',action:'edit',prompt:'让海报中的花轻轻摇动',durationSeconds:5}),
    fauxAssistantMessage('已将第一版提交给视频模型'),
    tool('creative_clarify',{kind:'image',action:'edit',prompt:'把花改成黄色',choices:[{source:first},{source:second}]}),
    fauxAssistantMessage('改哪一张？'),
    tool('creative_choose',{clarification:unclear,number:2}),
    fauxAssistantMessage('已选第二张'),
    tool('creative_inspect_image',{source:third}),
    fauxAssistantMessage('第 2 页使用了清晰的配色'),
  ]);
  childState.model.models.setProvider(faux.provider);
  const waitAnswer=async text=>{
    for(let i=0;i<150;i++){
      const snapshot=await chat('state');
      if(!snapshot.busy&&snapshot.entries.some(entry=>entry.text===text))return snapshot;
      await delay(45);
    }
    throw Error('faux model did not deliver '+text);
  };
  async function send(requestId,text,mode='image',settings={}){
    const body={requestId,text,mode,natural:true,references:[],...settings};
    await chat('send',body);
    let snapshot;
    for(let i=0;i<300;i++){
      snapshot=await chat('state');
      if(!snapshot.busy&&snapshot.rounds.some(round=>round.request===requestId&&round.order?.submitted))break;
      await delay(45);
    }
    assert.ok(snapshot.rounds.find(round=>round.request===requestId)?.order?.submitted,JSON.stringify(snapshot));
    return body;
  }
  await app.agents.get(id);
  const call=app.core.call;
  let savedPath=directory, savedModeOverride;
  app.core.call=async (method,params)=>{
    const result=await call.call(app.core,method,params);
    if(method==='session.get'&&params.id===id&&result.session){
      result.session.projectPath=savedPath;
      if(savedModeOverride)result.session.mode=savedModeOverride;
    }
    return result;
  };
  try{
    await chat('send',{requestId:first,text:'请生成一张 2K 小花海报',mode:'agent',natural:true,references:[],
      agentSettings:{image:{model:flash,imageFormat:{ratio:'16:9',resolution:'1K'}}},
      agentModel:{providerId:'deckwise-managed',modelId:'test-creative-model'},
    });
    const failed=(await waitAnswer('已收到创作要求')).rounds.find(round=>round.request===first);
    assert.match(failed?.error,/创作工作区.*订单未提交/);
    assert.equal(submitted.length,0);
    savedPath=projectPath;
    savedModeOverride='plan';
    const readOnly=await post('/api/creative',{action:'retry',sessionId:id,key:first},400);
    assert.match(readOnly.error,/无法保存生成草稿.*订单未提交/);
    assert.equal(submitted.length,0);
    savedModeOverride=undefined;
    savedPath=projectPath.replaceAll('\\','/')+'/';
    const recovered=await chat('retry',{key:first});
    assert.equal(recovered.key,first);
    assert.equal(recovered.submitted,true);
    assert.deepEqual(await chat('retry',{key:first}),recovered);
    assert.equal(submitted.length,1);
  }finally{
    app.core.call=call;
  }
  assert.equal(childState.session.modelId,'test-creative-model');
  const edit={requestId:second,text:'背景换蓝、小花换红，加上“春天来了”',mode:'image',natural:true,references:[]};
  await chat('send',edit);
  let waiting;
  for(let i=0;i<100;i++){
    const snapshot=await chat('state');
    waiting=snapshot.rounds.find(round=>round.request===second);
    if(!snapshot.busy&&waiting?.proposal&&!waiting.order)break;
    await delay(40);
  }
  assert.ok(waiting?.proposal&&!waiting.order);
  assert.equal(submitted.length,1);
  submitted[0].task.state='ready';
  await send(second,edit.text);
  await send(third,'字再大一点');
  await chat('send',edit);
  assert.equal(submitted.length,3);
  assert.equal(submitted[1].input.referenceImage.bytesBase64,images[0].toString('base64'));
  assert.equal(submitted[2].input.referenceImage.bytesBase64,images[1].toString('base64'));
  const videoMessage=await send(video,'把引用的图片做成 5 秒视频','agent',{
    source:first,agentSettings:{video:{model:'video',ratio:'4:3',durationSeconds:6,resolution:'480p'}},
  });
  await chat('send',videoMessage);
  assert.equal(videos.length,1);
  assert.equal(videos[0].referenceImage.bytesBase64,images[0].toString('base64'));
  assert.equal(videos[0].parameters.duration,5);
  assert.equal(videos[0].parameters.ratio,'4:3');
  assert.equal(videos[0].parameters.resolution,'480p');
  await chat('send',{requestId:unclear,text:'把花改黄',mode:'image',natural:true,references:[]});
  const option=await waitAnswer('改哪一张？');
  assert.equal(option.rounds.find(round=>round.request===unclear).order,null);
  assert.equal(submitted.length,3);
  await chat('send',{requestId:clarification,text:'第二张',mode:'image',natural:true,references:[]});
  await waitAnswer('已选第二张');
  assert.equal(submitted.length,4);
  assert.equal(submitted[3].input.referenceImage.bytesBase64,images[1].toString('base64'));
  await chat('choose',{key:unclear,number:2});
  assert.equal(submitted.length,4);
  await chat('send',{requestId:randomUUID(),text:'第 2 页的配色合适吗',mode:'agent',natural:true,references:[]});
  const advice=await waitAnswer('第 2 页使用了清晰的配色');
  assert.equal(submitted.length,4);
  assert.equal(advice.rounds.find(row=>row.request===third).order.page,2);
  assert.equal(advice.rounds.find(row=>row.input.text==='第 2 页的配色合适吗').order,null);
  const scratch=join(directory,'scratch',id,'pasted');
  await mkdir(scratch,{recursive:true});
  const audioPath=join(scratch,'voice.mp3');
  await writeFile(audioPath,execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=frequency=660:duration=2.1','-f','mp3','pipe:1']));
  const attach=(kind,path)=>post('/api/canvas/video',{sessionId:id,action:'reference',args:{kind,path}});
  const audio={...await attach('video',audioPath),number:3};
  const withAudio=randomUUID();
  await chat('send',{requestId:withAudio,mode:'video',text:'让这张图配上 @音频3',natural:false,source:first,references:[audio]});
  assert.deepEqual(videos[1].references.map(ref=>ref.kind),['audio','image']);
  assert.equal(videos[1].input,'图片1是转视频的原图。让这张图配上 音频1');
  const sourceVideo=await post('/api/canvas/video',{sessionId:id,action:'list'});
  const sourceVideoTask=sourceVideo.find(job=>job.key===video).task.taskId;
  const bytes=execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','color=c=blue:s=160x90:d=2.1','-f','mp4','-movflags','frag_keyframe+empty_moov','-c:v','libx264','pipe:1']);
  gateway.video.get=async()=>({taskId:sourceVideoTask,state:'ready'});
  gateway.video.download=async()=>({bytes});
  gateway.video.models=async()=>[{model:'mxapi-seedance2-5',supportsVideoReference:true,supportsVideoExtension:true}];
  gateway.video.quote=async(model,seconds,referenceSeconds,measured)=>{
    assert.deepEqual([model,seconds,referenceSeconds,measured],['mxapi-seedance2-5',5,3,false]);
    return {model,priceVersion:'test-fixed-seconds'};
  };
  const extension={requestId:randomUUID(),text:'继续跟拍五秒',mode:'video',natural:false,
    source:video,extendVideo:true,durationSeconds:5,references:[]};
  await chat('send',extension);
  await chat('send',extension);
  assert.equal(videos.length,3);
  assert.equal(videos[2].parameters.omni_reference_task_type,'extend');
  assert.equal(videos[2].parameters.canvasReferenceVideoTaskId,sourceVideoTask);
  gateway.video.models=async()=>[{model:'mxapi-seedance2-5',maxDurationSeconds:30,supportsVideoEdit:true}];
  gateway.video.quote=async(model,seconds,referenceSeconds,measured,edit)=>{
    assert.deepEqual([model,seconds,referenceSeconds,measured,edit],['mxapi-seedance2-5',30,0,true,true]);
    return {model,priceVersion:'test-v2-30'};
  };
  gateway.video.download=async()=>{throw Error('编辑应直接引用原单');};
  const videoEdit={requestId:randomUUID(),text:'原视频换成夜景',mode:'video',natural:false,
    source:video,editVideo:true,references:[]};
  await chat('send',videoEdit);
  await chat('send',videoEdit);
  assert.equal(videos.length,4);
  assert.deepEqual(videos[3].parameters,{duration:-1,ratio:'adaptive',omni_reference_task_type:'edit',canvasReferenceVideoTaskId:sourceVideoTask});

  const rolePath=join(scratch,'role.png');
  await writeFile(rolePath,images[1]);
  const appearance={...await attach('image',rolePath),role:'appearance',number:1};
  const quote=gateway.getImageQuote;
  gateway.getImageQuote=async()=>{throw Error('COURSEWARE_MEDIA_PLATFORM_46016');};
  const pending={sessionId:id,action:'send',requestId:prepared,mode:'image',text:'保留海报，只改角色',natural:false,source:first,references:[appearance]};
  assert.match((await post('/api/creative',pending,400)).error,/尚未启用画布计费/);
  const inspect=()=>app.core.call('courseware.mediaCanvas.image.get',{sessionId:id,principalKey:teacher,intentId:prepared});
  const preparedIntent=(await inspect()).intent;
  assert.equal(preparedIntent.phase,'prepared');
  const original=preparedIntent.idempotencyKey;
  gateway.getImageQuote=quote;
  await chat('send',{requestId:separate,mode:'image',text:'另一张图',natural:false,references:[]});
  await chat('retry',{key:prepared});
  assert.equal(submitted.at(-1).task.idempotencyKey,original);
  assert.deepEqual(submitted.at(-1).input.referenceImages.map(ref=>ref.bytesBase64),[images[0],images[1]].map(bytes=>bytes.toString('base64')));
  assert.match(submitted.at(-1).input.input,/图1是待修改的底图.*图2仅用于参考角色外观.*保留海报/);
  await post('/api/creative',pending);
  assert.equal(submitted.length,6);
  const unsupported=await post('/api/creative',{...pending,model:'plain',requestId:randomUUID()},400);
  assert.match(unsupported.error,/所选模型 plain/);
  const failedDraft={action:'send',sessionId:id,requestId:refused,text:'模拟旧网关拒绝',mode:'image',natural:false,references:[]};
  for(let attempt=0;attempt<2;attempt++){
    const rejected=await post('/api/creative',failedDraft,400);
    assert.equal(rejected.code,'COURSEWARE_MEDIA_SUCCESS_BILLING_UNAVAILABLE');
    assert.match(rejected.error,/尚未升级到成功后扣费/);
  }
  assert.equal(refusedPosts,1);
  const unknown=randomUUID(), originalSubmit=gateway.submitConfirmedImage, originalFind=gateway.findImage;
  const invalid=randomUUID();
  let invalidPosts=0;
  gateway.submitConfirmedImage=async (_key,input,_quote,_signal,_project,_check,admit)=>{
    assert.equal(input.model,flash);
    await admit();
    invalidPosts++;
    throw Error('COURSEWARE_MEDIA_PLATFORM_46001');
  };
  gateway.findImage=async()=>null;
  const rejected=await post('/api/creative',{action:'send',sessionId:id,requestId:invalid,mode:'image',model:flash,
    text:'模拟网关拒绝参数',natural:false,references:[]},400);
  assert.equal(rejected.code,'COURSEWARE_MEDIA_PLATFORM_46001');
  assert.match(rejected.error,/网关拒绝了图片请求/);
  assert.equal((await chat('image',{key:invalid})).phase,'rejected');
  assert.equal((await post('/api/creative',{action:'retry',sessionId:id,key:invalid},400)).error,rejected.error);
  assert.equal(invalidPosts,1);
  let unknownPosts=0, originalReceipt;
  gateway.submitConfirmedImage=async (key,input,_quote,_signal,_project,_check,admit)=>{
    await admit();
    unknownPosts++;
    const {intent}=await app.core.call('courseware.mediaCanvas.image.get',{sessionId:id,principalKey:teacher,intentId:unknown});
    originalReceipt={taskId:randomUUID(),idempotencyKey:key,requestHash:intent.requestHash,kind:'image',model:input.model,
      state:'submission_unknown',feeState:'pending',reservedPoints:0,errorCode:'BILLING_RESERVATION_UNKNOWN'};
    throw Error('COURSEWARE_MEDIA_PLATFORM_46010');
  };
  const failedOrder=await post('/api/creative',{action:'send',sessionId:id,requestId:unknown,mode:'image',text:'计费故障时的订单',natural:false,references:[]},400);
  assert.match(failedOrder.error,/查询原订单/);
  gateway.findImage=async()=>null;
  const absent=await chat('image',{key:unknown});
  assert.equal(absent.phase,'submission-unknown');
  assert.equal(absent.task,null);
  gateway.findImage=async()=>originalReceipt;
  assert.equal((await chat('image',{key:unknown})).task.errorCode,'BILLING_RESERVATION_UNKNOWN');
  const recovered=(await chat('state')).rounds.find(round=>round.request===unknown);
  assert.equal(recovered.order.submitted,true);
  assert.equal(recovered.error,null);
  assert.equal(unknownPosts,1);
  const getImage=gateway.getImage;
  const failedTask={...originalReceipt,state:'failed',feeState:'released',actualPoints:0,errorCode:'UPSTREAM_HTTP_200',
    upstreamResponse:{status:200,contentType:'application/json',requestId:null,bodyEncoding:'utf-8',truncated:false,
      body:JSON.stringify({data:{status:'failed',error_msg:'任务请求失败: 400: The request failed because the output image may be related to copyright restrictions. Request id: upstream-id'}})}};
  gateway.getImage=async()=>failedTask;
  const imageStatus=()=>post('/api/canvas/media',{sessionId:id,kind:'image',action:'status',args:{intentId:unknown}});
  const rejectedImage=await imageStatus();
  assert.equal(rejectedImage.task.state,'failed');
  assert.equal(rejectedImage.task.failureReason,'供应商拒绝生成，结果可能涉及版权限制。');
  assert.equal(Object.hasOwn(rejectedImage.task,'upstreamResponse'),false);
  failedTask.upstreamResponse.body=JSON.stringify({error:{message:'Unsupported image size. Request ID: upstream-id'}});
  assert.equal((await imageStatus()).task.failureReason,'Unsupported image size.');
  failedTask.upstreamResponse.body='{"error":';
  assert.equal((await imageStatus()).task.failureReason,undefined);
  gateway.getImage=getImage;
  gateway.submitConfirmedImage=originalSubmit;
  gateway.findImage=originalFind;
  await chat('draft',{draft:{text:'明天继续'}});
  principal=otherAccount;
  assert.deepEqual(await post('/api/creative',{action:'list'}),{sessions:[]});
  await post('/api/creative',{action:'state',sessionId:id},400);
  principal=teacher;
  await app.close();
  await open();
  const resumed=await chat('state');
  assert.deepEqual(resumed.rounds.filter(row=>row.order?.submitted).map(row=>row.order.source),[undefined,undefined,first,video,video,first,second,first,second,first,undefined]);
  assert.equal(resumed.rounds.find(row=>row.request===videoEdit.requestId).order.action,'edit');
  assert.match(resumed.rounds.find(row=>row.request===refused).error,/这轮没有下单/);
  assert.equal(resumed.rounds.find(row=>row.request===invalid).error,rejected.error);
  assert.equal(resumed.draft.text,'明天继续');
  assert.ok(resumed.entries.some(entry=>entry.text==='已在第二版上修改'));
  app.agents.auth.coursewareMedia.getImage=async()=>{throw Error('原作品服务暂时无法访问');};
  const reopened=await chat('image',{key:first});
  assert.equal(reopened.asset.sha256,submitted[0].task.assetRef.sha256);
  const {dataUrl}=await chat('thumbnail',{key:first});
  assert.match(dataUrl,/^data:image\/png;base64,/);

  const saveImage=async()=>{
    const {requestId}=await post('/api/creative/creative-save/start',{sessionId:id,key:first});
    for(let attempt=0;attempt<100;attempt++){
      const result=await post('/api/creative/creative-save/status',{requestId});
      if(!result.pending)return result.path;
      await delay(20);
    }
    throw Error('保存图片超时');
  };
  const exported=await saveImage();
  assert.deepEqual(await readFile(exported),images[0]);
  await assert.rejects(saveImage(),/目标文件已存在/);
  assert.deepEqual(await readFile(exported),images[0]);
  const ledger=app.agents.creative;
  const oldSeq=ledger.round(id,first).seq;
  for(let n=0;n<305;n++)ledger.remember(id,randomUUID(),{text:'讨论 '+n,mode:'image',references:[]});
  const recent=ledger.rounds(id);
  assert.equal(recent.length,40);
  let before=recent.at(-1).seq, found=false;
  while(before>oldSeq){
    const page=ledger.rounds(id,before);
    assert.ok(page.length&&page.every(row=>row.seq<before));
    found=page.some(row=>row.request===first);
    before=page.at(-1).seq;
  }
  assert.equal(found,true);
  const oldFlag=process.env.DECKWISE_CREATIVE_READ_ONLY;
  try{
    process.env.DECKWISE_CREATIVE_READ_ONLY='1';
    const blocked=await post('/api/creative',{action:'send',sessionId:id,requestId:randomUUID(),text:'新图',mode:'image',references:[]},400);
    assert.match(blocked.error,/暂停新订单/);
    assert.equal((await chat('image',{key:first})).asset.sha256,reopened.asset.sha256);
  }finally{
    if(oldFlag===undefined)delete process.env.DECKWISE_CREATIVE_READ_ONLY;
    else process.env.DECKWISE_CREATIVE_READ_ONLY=oldFlag;
  }
  const [base]=await ledger.context(id,oldSeq+1,1);
  assert.equal(base.request,first);
  assert.equal(base.candidates[0].sha256,reopened.asset.sha256);

  const format={size:'1920x1080'}, batchId=randomUUID(), batchSent=[];
  const {getImageModels,getImageQuote}=gateway;
  gateway=app.agents.auth.coursewareMedia;
  Object.assign(gateway,{getImageModels,getImageQuote});
  gateway.submitConfirmedImage=async(idempotencyKey,input,_quote,_project,_signal,current,admit)=>{
    await current();await admit();
    const {request:intentId}=ledger.rounds(id).find(round=>round.input.batch&&round.order&&!round.order.submitted);
    const {intent}=await app.core.call('courseware.mediaCanvas.image.get',{sessionId:id,principalKey:teacher,intentId});
    assert.equal(intent.idempotencyKey,idempotencyKey);
    assert.deepEqual(intent.request.parameters,format);
    assert.deepEqual(input.parameters,format);
    batchSent.push(idempotencyKey);
    return {taskId:randomUUID(),idempotencyKey,requestHash:intent.requestHash,kind:'image',model:input.model,
      state:'submitted',feeState:'pending',reservedPoints:0,actualPoints:null,assetRef:null};
  };
  const batch={requestId:batchId,mode:'image',text:'同一张海报的两种版本',natural:true,model:flash,count:2,
    imageParameters:format,references:[]};
  await chat('send',batch);
  await chat('send',batch);
  const batchRounds=ledger.rounds(id).filter(round=>round.input.batch);
  assert.deepEqual(batchRounds.map(round=>round.error),[null,null]);
  assert.equal(new Set(batchSent).size,2);
  assert.equal(batchSent.length,2);
  assert.deepEqual(batchRounds.map(round=>round.input.batch.index),[2,1]);
  assert.ok(batchRounds.every(round=>round.order.submitted));

  gateway.video.models=async()=>[{model:'mxapi-seedance2-5',maxDurationSeconds:30,supportsFirstLastFrames:true,
    framesRequireAdaptiveRatio:true,videoResolutions:['480p','720p','1080p']}];
  gateway.video.quote=async(model,seconds,referenceSeconds,measured,edit,resolution)=>{
    assert.deepEqual([model,seconds,referenceSeconds,measured,edit,resolution],['mxapi-seedance2-5',7,0,false,false,'480p']);
    return {model,priceVersion:'test-fixed-seconds'};
  };
  gateway.video.submit=async (_key,input,_quote,_project,current,admit)=>{
    current();
    await admit();
    videos.push(input);
    return {taskId:randomUUID(),state:'submitted'};
  };
  const framePath=join(scratch,'second-frame.png');
  await writeFile(framePath,images[2]);
  const endFrame={...await attach('image',framePath),number:2};
  await chat('send',{requestId:randomUUID(),mode:'video',model:'mxapi-seedance2-5',text:'过渡到第二张图',natural:false,
    durationSeconds:7,resolution:'480p',ratio:'16:9',frameRoles:['first_frame','last_frame'],references:[appearance,endFrame]});
  assert.deepEqual(videos.at(-1).parameters,{duration:7,ratio:'adaptive',resolution:'480p',frameRoles:['first_frame','last_frame']});
  assert.deepEqual(videos.at(-1).references.map(ref=>ref.asset.bytesBase64),[images[1],images[2]].map(bytes=>bytes.toString('base64')));

  const team=randomUUID();
  let member=true;
  app.agents.auth.coursewareMedia.getTeamProjects=async()=>member?[{projectId:team}]:[];
  const {id:teamId}=await post('/api/creative',{action:'create',requestId:randomUUID(),teamProjectId:team});
  await post('/api/creative',{action:'open',sessionId:teamId});
  const teamScope=await app.core.call('courseware.mediaRelay.scope',{sessionId:teamId});
  assert.equal(teamScope.teamProjectId,team);
  assert.deepEqual((await post('/api/creative',{action:'list'})).sessions.map(session=>session.id),[teamId,id]);
  const crossTeam=await post('/api/canvas/adopt',{sessionId:id,sourceSessionId:teamId,kind:'video',page:1},400);
  assert.match(crossTeam.error,/从创作页选择/);
  member=false;
  assert.deepEqual((await post('/api/creative',{action:'list'})).sessions.map(session=>session.id),[id]);
  await rpc('session.get',{id:teamId},400);
  await post('/api/creative',{action:'state',sessionId:teamId},400);
  await post('/api/canvas/video',{sessionId:teamId,action:'list'},400);
});
