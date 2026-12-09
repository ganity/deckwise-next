import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canvasMxapi} from './canvas-mxapi.mjs';

test('paid downloads reopen by the original order, preserve each delivery form, and reuse cached bytes',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'canvas-mxapi-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const auth={getCoursewarePrincipal:()=>({key:'teacher',assertCurrent(){}}),resolveAccessToken:async()=>'platform-token'};
 const core={call:async method=>{
  if(method==='courseware.mediaRelay.scope')return {teamProjectId:null,sessionId:'math'};
  if(method==='session.get')return {session:{mode:'agent'}};
  assert.equal(method,'courseware.mediaCanvas.get');
  return {revision:'r1',document:{drafts:[{id:'draft-1',revision:1,kind:'music',title:'数学课',prompt:'轻快'}]}};
 }};
 const wav=Buffer.from('524946462800000057415645666d7420','hex');
 const mp3=Buffer.concat([Buffer.from('ID3'),Buffer.alloc(16,17)]);
 const signed='https://download.example.test/track?x=%2B%2f&y=1';
 const submissions=new Map(), fetches=[];
 let rejectedCode;
 const api=data=>new Response(JSON.stringify({code:200,data}),{headers:{'content-type':'application/json'}});
 const fetcher=async(url,init)=>{
  fetches.push(url);
  if(url===signed){
   assert.equal(init.headers,undefined);
   return new Response(mp3);
  }
  assert.equal(init.headers.Authorization,'Bearer platform-token');
  if(url.endsWith('/tasks/confirmed')){
   const key=init.headers['Idempotency-Key'],{order,confirmation}=JSON.parse(init.body);
   assert.equal(confirmation.maxPoints,1);
   assert.equal(confirmation.chargeOnSuccess,order.operation==='generate'?true:undefined);
   if(rejectedCode){
    const code=rejectedCode;
    rejectedCode=undefined;
    return new Response(JSON.stringify({code}));
   }
   assert.ok(!submissions.has(key));
   submissions.set(key,order);
   return api({state:'running',result:null});
  }
  if(url.endsWith('?audioCandidate=song-1')){
   return api({state:'ready',result:[{result:{custom_id:'song-1',proxy_url:signed,fileInfo:{mp3Url:'http://cn3.m4a.bmnmny.cn/song.mp3'}}}]});
  }
  const match=/\/tasks\/([0-9a-f-]+)(\/asset)?$/.exec(url);
  const order=submissions.get(match?.[1]);
  assert.ok(order);
  if(match[2]){
   if(order.format==='mp3')return api({url:signed});
   return new Response(wav,{headers:{'content-type':'audio/wav'}});
  }
  return api({state:'ready',result:order.operation==='generate'?[{result:{custom_id:'song-1'}}]:null});
 };
 const make=()=>canvasMxapi(dir,auth,core,fetcher);
 let canvas=make();
 const quote={priceVersion:'test',maxPoints:1,quoteToken:'test'};
 const generateKey=randomUUID();
 const generation={operation:'generate',key:generateKey,draftId:'draft-1',expectedRevision:'r1',
  expectedDraftRevision:1,model:'chirp-hawk',quote};
 rejectedCode=46005;
 await assert.rejects(canvas.run('math','submit',generation),/当前可用积分不足/);
 assert.deepEqual(await canvas.run('math','list'),[]);
 await canvas.run('math','submit',generation);
 await canvas.run('math','status',{key:generateKey});
 assert.deepEqual(await canvas.run('math','preview',{key:generateKey,candidateId:'song-1'}),{dataUrl:signed});
 for(const format of ['mp3','wav']){
  const args={operation:'download',format,sourceKey:generateKey,candidateId:'song-1',supplierCostFen:5,quote};
  const order=await canvas.run('math','submit',args);
  assert.equal((await canvas.run('math','submit',args)).key,order.key);
  await canvas.run('math','status',{key:order.key});
  const result=await canvas.run('math','archive',{key:order.key});
  assert.deepEqual(Buffer.from(result.dataUrl.split(',')[1],'base64'),format==='mp3'?mp3:wav);
 }
 canvas.close();
 canvas=make();
 try{
  const [wavOrder,mp3Order]=await canvas.run('math','list');
  assert.equal(wavOrder.cached,true);
  assert.equal(mp3Order.cached,true);
  assert.equal(submissions.size,3);
  assert.equal(fetches.filter(url=>url===signed).length,1);
  const count=fetches.length;
  await canvas.run('math','archive',{key:mp3Order.key});
  assert.equal(fetches.length,count);
  assert.deepEqual(await canvas.run('science','list'),[]);
  await assert.rejects(canvas.run('science','archive',{key:mp3Order.key}),/没有这笔音乐订单/);
 }finally{canvas.close();}
});
