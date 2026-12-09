import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { CoursewareNativeAudio, DesktopAuthSession, nativeChatAudio } from './domain.mjs';

function fixture() {
  const hash = value => createHash('sha256').update(value).digest('hex');
  const speech = id => ({ id, type: 'speech', text: '讲解 ' + id });
  const project = {
    projectId: 'native-deck', source: { sha256: hash('original') }, teachingRevision: 'initial',
    pages: [{ pageId: 'intro', actions: [{ ...speech('old'), audioAssetId: 'old-audio' }] },
      { pageId: 'body', actions: [speech('first'), speech('second')] }],
  };
  let journal, saves = 0, submissions = 0, quotes = 0, loseReply = false;
  const bytes = Buffer.from('fixture-audio'), sha = hash(bytes);
  const tasks = new Map(), open = async page => structuredClone({
    project, pageNumber: page, pageId: project.pages[page - 1].pageId, viewId: 'view-' + page,
  });
  const host = { async call(method, args) {
    if (method === 'courseware.mediaRelay.read') return structuredClone(journal);
    if (method === 'courseware.mediaRelay.scope') return { sessionId: 'chat', teamProjectId: null };
    assert.equal(method, 'courseware.mediaRelay.write');
    assert.equal(args.expectedRevision, journal?.revision ?? 0);
    journal = structuredClone({ value: args.value, revision: args.expectedRevision + 1 });
    return structuredClone(journal);
  }};
  const auth = {
    getCoursewarePrincipal: () => ({ key: 'owner', assertCurrent() {} }),
    coursewareMedia: {
      getTtsModels: async () => [{ model: 'tts' }],
      async getTtsQuote(model) {
        quotes++;
        return { model, expiresAt: new Date(Date.now() + 60_000).toISOString(), maxChars: 4000, maxPoints: 16 };
      },
      async submitConfirmedTts(key, input, _quote, _signal, _project, check) {
        await check();
        submissions++;
        const requestHash = hash([input.kind, input.model, input.input, input.voice].reduce((text, field) =>
          text + ':' + (field?.length ?? -1) + ':' + (field ?? ''), 'courseware-media-v1'));
        const task = { taskId: key, idempotencyKey: key, requestHash, model: input.model,
          state: 'running', feeState: 'reserved', assetRef: { sha256: sha, mime: 'audio/wav' } };
        tasks.set(key, task);
        if (loseReply) throw new Error('COURSEWARE_MEDIA_TRANSPORT_FAILED');
        return task;
      },
      get: async ref => tasks.get(ref.taskId),
      findTts: async ref => loseReply ? null : tasks.get(ref.idempotencyKey),
      download: async ref => ({ task: tasks.get(ref.taskId), bytes }),
    },
  };
  const route = async (operation, args, page) => {
    if (operation === 'adopt-audio') {
      const target = project.pages[page - 1].actions.find(action => action.id === args.command.actionId);
      assert.equal(args.expectedTeachingRevision, project.teachingRevision);
      assert.equal(target.audioAssetId, undefined);
      target.audioAssetId = args.command.assetId;
      project.teachingRevision += '-audio';
    } else assert.equal(operation, 'open');
    return { value: await open(page) };
  };
  const audio = new CoursewareNativeAudio(auth, () => host, () => 'chat', route, async () => 500);
  const execute = audio.execute.bind(audio);
  const command = (name, args, check = () => {}) => nativeChatAudio('courseware_media_' + name, args,
    { sourceSha256: args.sourceSha256 ?? project.source.sha256 }, {
      open, execute, check,
      persist: async page => {
        project.source.sha256 = hash('saved-' + ++saves);
        return open(page);
      },
    });
  const sidebar = async actionId => {
    const view = await open(2), scope = { viewId: view.viewId, expectedTeachingRevision: view.project.teachingRevision };
    const intent = await execute('tts:prepare', { ...scope, actionId, model: 'tts', voice: null }, 2, view);
    const quote = await execute('tts:quote', { ...scope, intentId: intent.intentId }, 2, view);
    await execute('tts:submit', { ...scope, intentId: intent.intentId, quoteId: quote.quoteId }, 2, view);
    return intent.intentId;
  };
  return {
    project, command, sidebar, tasks,
    counts: () => ({ saves, submissions, quotes }),
    ready: () => { for (const task of tasks.values()) Object.assign(task, { state: 'ready', feeState: 'settled' }); },
    loseReply: value => { loseReply = value; },
  };
}

test('native chat finds sidebar originals and recovers two speech assets across PPTX saves', async () => {
  const f = fixture(), original = f.project.source.sha256;
  const first = await f.sidebar('first');
  const pending = await f.command('prepare', { pageNumber: 2, actionIds: ['first', 'second'], model: 'different-model' });
  assert.equal(pending.waitingFor, 'service');
  assert.equal(pending.jobs[0].intentId, first);
  assert.deepEqual(f.counts(), { saves: 0, submissions: 2, quotes: 2 });
  const context = await f.command('context', { kind: 'tts' });
  assert.deepEqual(context.jobs, pending.jobs);
  assert.deepEqual(context.unresolvedOriginals, []);
  f.ready();
  const saved = await f.command('refresh', { recover: true });
  assert.equal(saved.saved, true);
  assert.deepEqual(saved.results.map(row => row.state), ['retained', 'adopted', 'adopted']);
  assert.notEqual(saved.sourceSha256, original);
  assert.equal(f.project.pages[0].actions[0].audioAssetId, 'old-audio');
  assert.deepEqual(f.counts(), { saves: 2, submissions: 2, quotes: 2 });
  assert.deepEqual((await f.command('context', {})).jobs, []);
  await assert.rejects(f.command('refresh', { sourceSha256: original, pageNumber: 2, intentId: first }), /target changed/);
});

test('an uncertain native speech submission remains query-only and can be found from another page', async () => {
  const f = fixture();
  f.loseReply(true);
  const unknown = await f.command('prepare', { pageNumber: 2, actionId: 'first', model: 'tts' });
  assert.equal(unknown.media.phase, 'submission-unknown');
  const duplicate = await f.command('prepare', { pageNumber: 2, actionId: 'first', model: 'new-model' });
  assert.equal(duplicate.job.intentId, unknown.job.intentId);
  const retry = await f.command('refresh', { pageNumber: 2, intentId: unknown.job.intentId, retryFailed: true });
  assert.equal(retry.saved, false);
  assert.match(retry.failures[0].error, /retry target changed/);
  assert.deepEqual(f.counts(), { saves: 0, submissions: 1, quotes: 1 });
  f.loseReply(false);
  f.ready();
  const result = await f.command('refresh', { pageNumber: 1, intentId: unknown.job.intentId });
  assert.equal(result.saved, true);
  assert.equal(result.results[0].pageNumber, 2);
  assert.deepEqual(f.counts(), { saves: 1, submissions: 1, quotes: 1 });
});

test('an explicitly retried failed receipt has only one successor', async () => {
  const f = fixture();
  const original = await f.sidebar('first');
  for (const task of f.tasks.values()) Object.assign(task, { state: 'failed', feeState: 'released', actualPoints: 0 });
  const args = { pageNumber: 2, intentId: original, retryFailed: true, model: "tts-backup", voice: "voice-b" };
  const replacement = await f.command('refresh', args);
  assert.notEqual(replacement.job.intentId, original);
  assert.equal([...f.tasks.values()].at(-1).model, "tts-backup");
  assert.equal((await f.command('refresh', args)).job.intentId, replacement.job.intentId);
  assert.deepEqual((await f.command('context', {})).jobs.map(job => job.intentId), [replacement.job.intentId]);
  assert.deepEqual(f.counts(), { saves: 0, submissions: 2, quotes: 2 });
});

test('managed TTS uses the DeckWise voice catalog and sends the chosen voice to LLM-HA', async t => {
 const auth=new DesktopAuthSession({dataDir:tmpdir(),log(){}});
 t.after(()=>auth.dispose());
 const media=auth.coursewareMedia, principal={};
 const model='tts-doubao-v2';
 const child='zh_male_tiancaitongsheng_uranus_bigtts';
 const tina='zh_female_yingyujiaoxue_uranus_bigtts';
 const quotes=[], submissions=[];
 Object.assign(media.options, {
  getPrincipal:()=>principal,
  resolveAccessToken:async()=> 'test-token',
  async fetch(raw,init) {
   const url=new URL(raw);
   assert.match(url.pathname,/\/llm-ha\/v1\/courseware\/media\//);
   let data;
   if(url.pathname.endsWith('/models')) {
    assert.equal(url.searchParams.get('kind'),'tts');
    assert.equal(init.headers.get('x-courseware-tts-voice'),'client');
    data=[{model,voices:[],providerDefaultVoice:false},
      {model:'tts-doubao-tina',voices:[tina],providerDefaultVoice:true}];
   } else if(url.pathname.endsWith('/quote')) {
    assert.ok(url.pathname.endsWith('/'+model+'/quote'));
    const voice=url.searchParams.get('voice');
    quotes.push(voice);
    const expiry=Math.ceil(Date.now()/1000)+60;
    data={version:'courseware-media-quote-v1',kind:'tts',model,priceVersion:'gateway-tts-micro-3-40000000-6',
      maxPoints:16,maxChars:4000,expiresAt:new Date(expiry*1000).toISOString(),quoteToken:expiry+'.'+'a'.repeat(43)};
   } else {
    assert.ok(url.pathname.endsWith('/tasks/confirmed'));
    const {request,confirmation}=JSON.parse(init.body);
    assert.equal(confirmation.chargeOnSuccess,true);
    submissions.push(request.voice);
    const canonical=[request.kind,request.model,request.input,request.voice].reduce((text,field)=>
      text+':'+field.length+':'+field,'courseware-media-v1');
    data={version:'courseware-media-v1',taskId:'gw-'+randomUUID(),idempotencyKey:init.headers.get('idempotency-key'),
      requestHash:createHash('sha256').update(canonical).digest('hex'),kind:'tts',model,state:'submitting',
      maxPoints:16,reservedPoints:0,feeState:'pending',actualPoints:null,receiptId:null,errorCode:null,assetRef:null};
   }
   return Response.json({code:200,data});
  },
 });
 assert.deepEqual(await media.getTtsModels(),[{model,voices:[child,tina],providerDefaultVoice:false}]);
 const [english]=await media.getTtsModels(undefined,{schoolStage:'kindergarten',subject:'English'});
 assert.deepEqual(english.voices,[tina,child]);
 await assert.rejects(media.getTtsQuote(model),/COURSEWARE_MEDIA_INVALID_REQUEST/);
 for(const voice of [english.voices[0],'other_upstream_voice']){
  const quote=await media.getTtsQuote(model,voice);
  const task=await media.submitConfirmedTts(randomUUID(),{kind:'tts',model,voice,input:'Hello 小朋友'},quote);
  assert.equal(task.feeState,'pending');
 }
 assert.deepEqual(quotes,[tina,'other_upstream_voice']);
 assert.deepEqual(submissions,quotes);
});

test('saved body TTS checks the same uncertain speech order even when given a different model',async t=>{
 const {CoursewareSavedMedia,CoursewareTtsCoordinator}=await import('./domain.mjs');
 const sha256='a'.repeat(64);
 const project={projectId:'p',source:{sha256},pages:[{pageId:'page',actions:[{id:'speech',type:'speech',text:'Hello'}]}]};
 const old={intentId:'old',actionId:'speech',model:'old-model',voice:'old-voice',phase:'submission-unknown',task:null,current:true};
 const host={call:async(method,args)=>{
  assert.equal(method,'courseware.tts.get');
  assert.equal(args.intentId,'old');
  return {intent:{sourceSha256:sha256,request:{input:'Hello'}}};
 }};
 const service=new CoursewareSavedMedia({withSaved:(_id,_active,run)=>run({project,host,check:async()=>{}})},
  {getCoursewarePrincipal:()=>({key:'principal',assertCurrent(){}})});
 service.hasEmbeddedTeaching=async()=>false;
 t.mock.method(CoursewareTtsCoordinator.prototype,'list',async()=>[old]);
 t.mock.method(CoursewareTtsCoordinator.prototype,'submit',async({intentId})=>{
  assert.equal(intentId,'old');
  return old;
 });
 const prepare=t.mock.method(CoursewareTtsCoordinator.prototype,'prepare',async()=>assert.fail('a new model cannot submit another order for an uncertain speech'));
 const result=await service.execute('chat','courseware_media_prepare',{
  kind:'tts',pageNumber:1,sourceSha256:sha256,actionId:'speech',model:'new-model',
 },()=>true);
 assert.equal(result.job.intentId,'old');
 assert.equal(prepare.mock.callCount(),0);
});

test('recovering saved body TTS continues past an unavailable order on another page',async t=>{
 const {CoursewareSavedMedia,CoursewareTtsCoordinator}=await import('./domain.mjs');
 const sha256='a'.repeat(64);
 const project={projectId:'p',source:{sha256},pages:[4,8].map(n=>({pageId:'page-'+n,actions:[{id:'speech-'+n,type:'speech',text:'Hello'}]}))};
 const originals=[4,8].map(n=>({intentId:'original-'+n,actionId:'speech-'+n,phase:'submitted',current:true}));
 const host={call:async(method,args)=>{
  assert.equal(method,'courseware.tts.get');
  if(args.intentId==='original-4')throw Error('Original receipt unavailable');
  assert.equal(args.intentId,'original-8');
  return {intent:{sourceSha256:sha256,request:{input:'Hello'}}};
 }};
 const service=new CoursewareSavedMedia({withSaved:(_id,_active,run)=>run({project,host,check:async()=>{}})},
  {getCoursewarePrincipal:()=>({key:'principal',assertCurrent(){}})});
 t.mock.method(service,'hasEmbeddedTeaching',async()=>false);
 t.mock.method(service,'finishAnimations',async(_saved,_id,_active,result)=>result);
 t.mock.method(CoursewareTtsCoordinator.prototype,'list',async()=>originals);
 t.mock.method(service,'ttsBatch',async(_saved,_id,args,prepare)=>{
  assert.equal(prepare,false);
  assert.equal(args.pageNumber,2);
  assert.deepEqual(args.intentIds,['original-8']);
  return {results:[{saved:true,intentId:'original-8'}],failures:[]};
 });
 const result=await service.execute('chat','courseware_media_refresh',{kind:'tts',recover:true,sourceSha256:sha256},()=>true);
 assert.deepEqual(result.results,[{pageNumber:2,saved:true,intentId:'original-8'}]);
 assert.deepEqual(result.failures,[{pageNumber:1,actionId:'speech-4',intentId:'original-4',error:'Error: Original receipt unavailable'}]);
});
