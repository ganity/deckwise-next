import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { CoursewareCanvasMusic, DesktopAuthSession } from './domain.mjs';
import { downloadKey } from './vendor/main/mxapi-music-wire.mjs';

const ref = ({taskId, idempotencyKey, requestHash}) => ({taskId, idempotencyKey, requestHash});
const envelope = data => Response.json({code:200, data});

test('main Chat recovers llm-ha orders, previews candidates and archives one MP3 download in the original team', async t => {
  const journal = new Map(), orders = new Map(), project = randomUUID(), principal = {};
  const key = randomUUID(), songId = 'supplier-song:123', signed = 'https://cdn.example.test/music?signature=signed';
  const bytes = Buffer.from('ID3-test-mp3-header');
  let drops = 1, downloads = 0;
  const fetch = async (url, init) => {
    if (url === signed) {
      assert.equal(init.headers, undefined);
      assert.equal(init.redirect, 'error');
      return new Response(bytes);
    }
    const path = new URL(url).pathname;
    assert.ok(path.includes('/llm-ha/v1/courseware/team/projects/'+project+'/media/mxapi/music/'), path);
    assert.equal(init.headers.get('Authorization'), 'Bearer test');
    if (path.endsWith('/models')) return envelope({generation:['chirp-v4'], downloadFormats:['mp3','wav','m4a'], supplierCostFen:5});
    if (path.endsWith('/quote')) {
      const {operation, model} = JSON.parse(init.body);
      const expiry = Math.floor(Date.now()/1000)+300;
      return envelope({version:'courseware-media-quote-v1', kind:operation==='generate'?'music':'music-download',
        model, maxChars:4000, maxPoints:4, priceVersion:'p1', expiresAt:new Date(expiry*1000).toISOString(), quoteToken:expiry+'.'+'a'.repeat(43)});
    }
    if (path.endsWith('/tasks/confirmed')) {
      const wireKey = init.headers.get('Idempotency-Key'), {order, confirmation} = JSON.parse(init.body);
      assert.ok(!orders.has(wireKey), 'duplicate paid submission');
      if (order.operation === 'generate') {
        assert.deepEqual(order,{operation:'generate',model:'chirp-v4',title:'原创',input:'我的歌词',lyrics:'我的歌词',tags:'pop',negativeTags:'rock',instrumental:false});
        assert.equal(confirmation.chargeOnSuccess,true);
      } else {
        assert.deepEqual(order,{operation:'download',sourceKey:key,candidateId:songId,format:'mp3',supplierCostFen:5,
          ...(order.retryOf ? {retryOf:downloadKey({sourceKey:key,candidateId:songId,format:'mp3'})} : {})});
        assert.equal(wireKey,downloadKey(order,order.retryOf));
      }
      const task = {id:randomUUID(),state:'running',feeState:'pending',actualPoints:null,result:null};
      orders.set(wireKey,task);
      if (drops-- > 0) throw Error('response lost after acceptance');
      return envelope(task);
    }
    if (path.endsWith('/asset')) { downloads++; return envelope({url:signed}); }
    assert.ok(orders.has(path.split('/').at(-1)), path);
    return envelope(orders.get(path.split('/').at(-1)));
  };
  function reopen() {
    const auth = new DesktopAuthSession({dataDir:tmpdir(),log(){}});
    t.after(()=>auth.dispose());
    Object.assign(auth.coursewareMedia.options,{getPrincipal:()=>principal,resolveAccessToken:async()=>'test',fetch,
      relayJournal: async (method,key,value,rev) => {
        const saved = journal.get(key);
        if (method==='read') return structuredClone(saved ?? null);
        assert.equal(rev,saved?.revision ?? 0);
        journal.set(key,structuredClone({revision:rev+1,value}));
      }});
    return auth.coursewareMedia.music;
  }
  let music = reopen();
  assert.deepEqual(await music.models('music',undefined,undefined,project),[{model:'chirp-v4'}]);
  assert.deepEqual(await music.models('music-export',undefined,undefined,project),[{model:'mp3'}]);
  const body = {kind:'music',input:'我的歌词',model:'chirp-v4',music:{title:'原创',tags:'pop',negativeTags:'rock'}};
  const offer = await music.quote(body.model,body.kind,undefined,undefined,project);
  await assert.rejects(music.submitConfirmed(key,body,offer,undefined,project),/TRANSPORT_FAILED/);
  music = reopen();
  const saved = journal.get('task:'+key).value.task, generation = ref(saved);
  assert.equal((await music.submitConfirmed(key,body,offer,undefined,project)).state,'submission_unknown');
  assert.equal((await music.get(generation,'music')).state,'submitted');
  const result = [{status:'failed'}, {status:'completed',result:{custom_id:songId,fileInfo:{mp3Url:signed,duration:'12.5'}}}];
  Object.assign(orders.get(key),{state:'ready',result});
  assert.equal((await music.get(generation,'music')).state,'archiving');
  Object.assign(orders.get(key),{feeState:'settled',actualPoints:2});
  const {candidates} = await music.candidates(generation);
  assert.deepEqual(candidates.map(c=>c.exportable),[false,true]);
  const candidateId = candidates[1].candidateId;
  assert.equal(candidates[1].durationMs,12500);
  assert.deepEqual((await music.preview(generation,candidateId)).bytes,bytes);
  const exportKey = randomUUID(), exp = {kind:'music-export',model:'mp3',input:candidateId};
  const exportOffer = await music.quote('mp3',exp.kind,undefined,candidateId,project);
  const download = await music.submitConfirmed(exportKey,exp,exportOffer,undefined,project);
  Object.assign([...orders.values()][1],{state:'failed',feeState:'released',actualPoints:0,errorCode:'SUPPLIER_EXPORT_FAILED'});
  assert.equal((await music.get(ref(download),'music-export')).state,'failed');
  const retryKey=randomUUID(), replacement=await music.submitConfirmed(retryKey,exp,exportOffer,undefined,project,undefined,undefined,ref(download));
  assert.notEqual(replacement.taskId,download.taskId);
  assert.equal((await music.submitConfirmed(retryKey,exp,exportOffer,undefined,project,undefined,undefined,ref(download))).taskId,replacement.taskId);
  Object.assign([...orders.values()][2],{state:'ready',feeState:'settled',actualPoints:1,result:{url:signed}});
  assert.deepEqual((await music.downloadExport(ref(replacement))).bytes,bytes);
  assert.deepEqual((await reopen().downloadExport(ref(replacement))).bytes,bytes);
  assert.equal(downloads,1);
  assert.equal(orders.size,3);

  const badKey=randomUUID(), failure=await music.submitConfirmed(badKey,body,offer,undefined,project);
  Object.assign(orders.get(badKey),{state:'failed',feeState:'released',actualPoints:0,errorMessage:'Lyrics rejected for copyright',result:[{status:'failed'}]});
  const intent={intentId:'failed-song',draft:{kind:'music',id:'song',revision:1,references:[],title:'原创',prompt:body.input},
    request:body,idempotencyKey:badKey,requestHash:failure.requestHash,phase:'submitted',taskRef:ref(failure),ready:false,candidates:[],previews:[]};
  const host={call:async (method,args)=>{
    if(method==='session.get')return {session:{mode:'agent',projectPath:'/test'}};
    if(method.endsWith('candidates.record'))intent.candidates=args.candidates;
    return {current:true,intent};
  }};
  const canvas=new CoursewareCanvasMusic(()=>host,()=>'chat',()=>false,{getCoursewarePrincipal:()=>({key:'owner',assertCurrent(){}}),coursewareMedia:{music}});
  const failed=await canvas.status({sessionId:'chat',intentId:'failed-song'});
  assert.match(failed.task.errorMessage,/Lyrics rejected for copyright.*原创或已获授权/);
  assert.ok(failed.task.errorMessage.includes(badKey));

  const legacy={...saved,taskId:'local-'+randomUUID(),idempotencyKey:randomUUID(),state:'submitted',
    feeState:'settled',reservedPoints:4,actualPoints:2,errorCode:null};
  delete legacy.maxPoints;
  legacy.receiptId='courseware-media:'+legacy.taskId;
  const receipt='old.'+'a'.repeat(43), oldCandidate=randomUUID();
  journal.set('task:'+legacy.idempotencyKey,{revision:1,value:{task:legacy,receipts:[receipt],
    candidates:[{receipt,candidate:{order:0,state:'pending',exportable:false,candidateId:oldCandidate}}]}});
  music.options.fetch=async url=>{
    assert.ok(url.includes('/courseware/media/relay/query?receipt='+receipt));
    return envelope({success:true,taskId:'old-id',status:'completed'});
  };
  assert.equal((await music.candidates(ref(legacy))).candidates[0].candidateId,oldCandidate);
  music.options.fetch=async url=>{
    assert.ok(url.endsWith('/courseware/media/models?kind=music-export'));
    return envelope([{model:'legacy-export',voices:[],providerDefaultVoice:false}]);
  };
  assert.deepEqual(await music.models('music-export',undefined,oldCandidate),[{model:'legacy-export'}]);
});
