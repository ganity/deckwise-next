import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import JSZip from '../backend/node_modules/jszip/lib/index.js';
import { packNativeTeachingPptx } from '../.tools/business/pptx-worker/authoring.mjs';
import { startServer } from '../backend/server.mjs';
import { root } from '../backend/core.mjs';
import { readNativeTeachingPackage } from '../backend/domain.mjs';
import { musicRequestHash } from '../backend/vendor/main/courseware-music-request.ts';

const started = performance.now();
const directory = await mkdtemp(join(root, '.tools/results/native-music-'));
process.env.DECKWISE_NEXT_MODEL_MODE = 'faux';
let canvasAudio;
const mockGateway = createServer(async (request,response) => {
  const result = (data) => {
    response.setHeader('content-type','application/json');
    response.end(JSON.stringify({code:200,data}));
  };
  if(request.url.endsWith('/confirmed')){
    const chunks = [];
    for await(const chunk of request) chunks.push(chunk);
    const {order} = JSON.parse(Buffer.concat(chunks));
    return result({state:'ready',result:order.operation==='generate'?[{result:{custom_id:'canvas-song'}}]:null});
  }
  if(request.url.endsWith('/asset')){
    response.setHeader('content-type','audio/mpeg');
    response.end(canvasAudio);
    return;
  }
  response.writeHead(404).end();
});
await new Promise(resolve=>mockGateway.listen(0,'127.0.0.1',resolve));
process.env.DECKWISE_LLM_BASE_URL = `http://127.0.0.1:${mockGateway.address().port}/v1`;
const app = await startServer({ port: 0, directory });
let browser;
let surfacesTimer;
const surfaces = new Map();
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const post = async (path, input) => {
  const response = await fetch(app.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  const value = await response.json();
  assert.equal(response.status, 200, JSON.stringify(value));
  return value;
};
try {
  const wav = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=340:duration=0.5', '-f', 'wav', 'pipe:1']);
  const mp3 = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=520:duration=1.2', '-f', 'mp3', 'pipe:1']);
  canvasAudio = execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1.1', '-f', 'mp3', 'pipe:1']);
  const prompt = '轻快的器乐节奏，提示学生观察图形';
  const actionId = 'music-slot-' + 'x'.repeat(101);
  const pptx = await packNativeTeachingPptx({
    source: await readFile(join(root, 'fixtures/demo.pptx')), title: '音乐播放验证', generation: {},
    pages: [1, 2, 3].map(i => ({ pageId: `page-${i}`, narration: i < 3 ? `请观察第 ${i} 页中的图形，并说出你发现的特点。` : '',
      actions: i === 2 ? [{ id: actionId, type: 'music_slot', title: '观察练习', prompt }] : [] })),
  });
  const zip = await JSZip.loadAsync(pptx);
  const part = 'customXml/deckwise-native.xml';
  const xml = await zip.file(part).async('string');
  const carrier = JSON.parse(xml.slice(xml.indexOf('>') + 1, xml.lastIndexOf('<')));
  const ttsId = 'tts-' + hash(wav), musicId = 'music-' + hash(mp3);
  for (const page of carrier.pages) if (page.actions[0]?.type === 'speech') Object.assign(page.actions[0], { audioAssetId: ttsId, durationMs: 500 });
  carrier.media.push({ id: ttsId, sha256: hash(wav), mimeType: 'audio/wav', byteLength: wav.length, durationMs: 500, data: wav.toString('base64') });
  zip.file(part, `<teaching xmlns="urn:deckwise:native-teaching:1">${JSON.stringify(carrier).replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</teaching>`);
  const input = await zip.generateAsync({ type: 'nodebuffer' });
  const path = join(directory, 'input.pptx');
  await writeFile(path, input);

  const { project } = await post('/api/project/create', { name: '原生音乐恢复与播放' });
  const { session: { id: sessionId } } = await post('/api/session/create', { projectPath: project.path, taskType: 'import' });
  const { jobId } = await post('/api/import', { sessionId, path });
  let imported;
  for (let deadline = Date.now() + 30000; !imported || imported.status === 'RUNNING';) {
    assert.ok(Date.now() < deadline, 'Import did not finish');
    await delay(100);
    imported = await post('/api/import/status', { jobId });
  }
  assert.equal(imported.status, 'SUCCEEDED');
  await post('/api/import/open', { sessionId, jobId });

  const auth = app.agents.auth, music = auth.coursewareMedia.music, candidateId = randomUUID();
  const hidden = new Set(['music', 'music-export']), jobs = new Map(), quotes = [], submissions = [];
  auth.getCoursewarePrincipal = () => ({ key: 'a'.repeat(64), assertCurrent() {} });
  auth.coursewareMedia.getTtsModels = async () => [];
  music.models = async kind => [{ model: kind + '-a' }, { model: kind + '-b' }];
  music.quote = async (model, kind) => {
    quotes.push(kind);
    return { model, kind, maxPoints: 1, maxChars: 4000, expiresAt: new Date(Date.now() + 60000).toISOString() };
  };
  music.submitConfirmed = async (key, request, _quote, _signal, _project, check, admit) => {
    await check();
    await admit();
    submissions.push(request.kind);
    const task = { taskId: randomUUID(), idempotencyKey: key, requestHash: musicRequestHash(request),
      kind: request.kind, model: request.model, state: submissions.length === 4 ? 'queued' : 'ready',
      feeState: submissions.length === 4 ? 'reserved' : 'settled', actualPoints: submissions.length === 4 ? null : 1, reservedPoints: 1,
      assetRef: request.kind === 'music-export' ? { mime: 'audio/mpeg', sha256: hash(mp3), byteLength: mp3.length } : null };
    jobs.set(key, task);
    if (hidden.has(request.kind)) throw new Error('COURSEWARE_MEDIA_TRANSPORT_FAILED');
    return task;
  };
  music.get = async ref => {
    const task = jobs.get(ref.idempotencyKey);
    assert.equal(task.taskId, ref.taskId);
    return task;
  };
  music.find = async (ref, kind) => hidden.has(kind) ? null : jobs.get(ref.idempotencyKey) ?? null;
  music.candidates = async ref => {
    const task = await music.get(ref);
    return { task, candidates: task.state === 'ready' ? [{ candidateId, order: 0, state: 'completed', exportable: true }] : [] };
  };
  music.downloadExport = async ref => ({ task: await music.get(ref), bytes: mp3 });
  browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const syncSurfaces = async () => {
    const response = await fetch(app.url+'/api/desktop/office-surfaces?webview=ready');
    const {urls}=await response.json();
    for(const url of urls){
      if(surfaces.has(url))continue;
      const opened=browser.newPage();
      surfaces.set(url,opened);
      await (await opened).goto(url,{waitUntil:'domcontentloaded'});
    }
    for(const [url,opened] of surfaces){
      if(urls.includes(url))continue;
      surfaces.delete(url);
      await (await opened).close();
    }
  };
  await syncSurfaces();
  surfacesTimer=setInterval(()=>void syncSurfaces().catch(()=>{}),300);

  const state = await app.agents.get(sessionId);
  const run = (action, args) => state.workflow.execute(sessionId, 'courseware_media_' + action, args, () => true);
  const { task: { importPath: savedPath } } = await app.core.call('courseware.task.get', { sessionId });
  assert.throws(() => app.agents.editor(sessionId), /打开已绑定的课件/);
  const original = await readFile(savedPath);
  const script = '把手指放在图形的一个角上。沿着边慢慢移动，数一数回到起点前一共经过了几条边。';
  const { sourceId } = await state.recordMaterial('讲解词.txt', '第3页\n' + script, 'utf8/1');
  const apply = (sourceSha256, confirmed) => state.workflow.execute(sessionId, 'courseware_narration_import',
    { sourceSha256, apply: confirmed, script: { sourceId, policy: 'generate-missing' } }, () => true);
  const preview = await apply(hash(original), false);
  assert.equal(preview.preview, true);
  assert.deepEqual(preview.conflicts, []);
  assert.deepEqual(await readFile(savedPath), original, 'Preview modified the saved source');
  const applied = await apply(hash(original), true);
  assert.equal(applied.saved, true, JSON.stringify(applied));
  const adopted = await readNativeTeachingPackage(await readFile(savedPath));
  assert.equal(adopted.pages[2].actions[0].text, script);
  assert.deepEqual(adopted.pages.slice(0, 2), carrier.pages.slice(0, 2));
  assert.deepEqual(adopted.media, carrier.media);
  await assert.rejects(apply(hash(original), true), /课件文件已变化/);
  console.log('PASS background script preview leaves the file intact and adoption preserves original speech and audio');

  const before = await run('context', { kind: 'music' });
  const target = { kind: 'music', sourceSha256: before.sourceSha256, pageNumber: 2 };
  const prepare = { ...target, model: 'music-a', actionId, prompt, music: { title: '观察练习', instrumental: true } };
  let generation = await run('prepare', prepare);
  assert.equal(generation.media.phase, 'submission-unknown');
  assert.throws(() => app.agents.editor(sessionId), /打开已绑定的课件/);

  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const browserErrors = [];
  const played = [];
  const adoptionRequests = new Set(), adoptionReplies = [];
  await page.exposeBinding('teachingMediaEnded', ({ frame }, info) => played.push({ ...info, frame: new URL(frame.url()).pathname }));
  page.on('pageerror', error => browserErrors.push(error.message));
  page.on('console', message => {
    if (message.text().startsWith('[teaching-media-read]')) browserErrors.push(message.text());
  });
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/api/editor/event') return;
    const message = request.postDataJSON()?.message;
    if (message?.type === 'document:teaching-request' && message.payload.operation === 'media:adopt') adoptionRequests.add(message.id);
  });
  page.on('response', response => {
    if (new URL(response.url()).pathname !== '/api/editor/next') return;
    void response.json().then(({ command }) => {
      if (command?.type === 'document:teaching-response' && adoptionRequests.has(command.id)) adoptionReplies.push(command.payload.error ?? 'adopted');
    }).catch(() => {});
  });
  await page.addInitScript(() => {
    const capture = event => {
      const media = event.currentTarget;
      void window.teachingMediaEnded({ time: media.currentTime, duration: media.duration, played: media.played.length ? media.played.end(0) : 0 });
    };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function(...args) {
      this.addEventListener('ended', capture, true);
      return play.apply(this, args);
    };
  });
  const connect = async () => {
    const editor = await post('/api/editor/open', { sessionId });
    await page.goto(editor.url, { waitUntil: 'domcontentloaded' });
    const office = app.agents.editor(sessionId);
    for (let deadline = Date.now() + 60000; !office.status().nativeTeaching;) {
      assert.ok(!office.status().failure && Date.now() < deadline, JSON.stringify(office.status()));
      await delay(150);
    }
    return office;
  };
  await connect();
  assert.equal((await run('context', { kind: 'music' })).completion.issues.find(issue => issue.code === 'MUSIC_PENDING')?.repairable, true);
  assert.deepEqual((await run('context', {})).jobs.filter(job => job.kind === 'music'), [generation.job]);
  const refresh = { ...target, intentId: generation.job.intentId };
  await assert.rejects(run('refresh', { ...refresh, retryFailed: true }), /CONFIRMED_TERMINAL_FAILURE/);
  assert.deepEqual((await run('prepare', { ...prepare, model: 'music-b' })).job, generation.job);
  assert.deepEqual(submissions, ['music']);
  hidden.delete('music');
  const originalTask = jobs.values().next().value;
  Object.assign(originalTask, { state: 'failed', feeState: 'released', actualPoints: 0, errorCode: 'SUPPLIER_GENERATION_FAILED' });
  const denied = await run('refresh', refresh);
  assert.equal(denied.media.task.state, 'failed');
  const revisedPrompt = '原创歌词：小手轻轻拍，两步向前迈。';
  generation = await run('prepare', {...prepare, replaceFailedIntentId:refresh.intentId, prompt:revisedPrompt, music:{title:'新观察歌',instrumental:false}});
  assert.notEqual(generation.job.intentId,refresh.intentId);
  const revised = await readNativeTeachingPackage(await readFile(savedPath));
  assert.equal(revised.pages[1].actions[1].prompt,revisedPrompt);
  assert.equal(revised.pages[1].actions[1].id,actionId);
  assert.equal(jobs.get([...jobs.keys()][1]).requestHash,musicRequestHash({kind:'music',model:prepare.model,input:revisedPrompt,music:{title:'新观察歌',instrumental:false}}));
  target.sourceSha256=generation.job.sourceSha256;
  const exported = generation;
  console.log('PASS revised lyrics saved to the original slot and submitted with a new generation receipt');
  assert.equal(exported.media.operation, 'music-export');
  assert.equal(exported.media.phase, 'submission-unknown');
  assert.deepEqual(exported.job, generation.job);
  assert.deepEqual(submissions, ['music', 'music', 'music-export']);
  console.log('PASS generation and export receipts each remain query-only after disconnect');

  await post('/api/editor/close', { sessionId });
  const office = await connect();
  assert.deepEqual((await run('context', {})).jobs.filter(job => job.kind === 'music'), [generation.job]);
  const exportRefresh = { ...target, intentId: exported.media.intentId };
  await assert.rejects(run('refresh', { ...exportRefresh, retryFailed: true }), /CONFIRMED_TERMINAL_FAILURE/);
  hidden.delete('music-export');
  Object.assign(jobs.get([...jobs.keys()].at(-1)), { state: 'failed', feeState: 'released', actualPoints: 0, assetRef: null });
  const retry = await run('refresh', { ...exportRefresh, retryFailed: true });
  assert.equal(retry.waitingFor, 'service');
  assert.deepEqual(retry.job, generation.job);
  const retryTask = jobs.get([...jobs.keys()].at(-1));
  Object.assign(retryTask, { state: 'ready', feeState: 'settled', actualPoints: 1 });
  await office.configurePage(2);
  const frame = page.frames().find(item => item.url().includes('/presentationeditor/main/index.html'));
  const panel = frame.locator('.deckwise-teaching-sidebar');
  const add = panel.getByText('添加已有音乐或视频', { exact: true });
  const library = panel.getByLabel('已有音乐和视频', { exact: true });
  await library.waitFor({ state: 'attached', timeout: 18000 }).catch(async error => {
    console.error('Teaching library', await panel.innerText(), browserErrors);
    throw error;
  });
  if (!await library.isVisible()) await add.click();
  await library.selectOption({ label: '音乐 · 待采纳音乐' }, { timeout: 6000 });
  await panel.getByRole('button', { name: '加入当前页', exact: true }).click();
  for (let deadline = Date.now() + 30000; adoptionReplies.length === 0 && Date.now() < deadline;) await delay(100);
  assert.deepEqual(adoptionReplies, ['adopted'], JSON.stringify({ adoptionRequests: adoptionRequests.size, browserErrors, panel: await panel.innerText() }));
  assert.deepEqual(quotes, ['music', 'music', 'music-export', 'music-export']);
  assert.deepEqual(submissions, quotes);
  assert.deepEqual(await readFile(path), input, 'Original input was modified');
  const saved = await readNativeTeachingPackage(await readFile(savedPath));
  assert.equal(saved.pages.length, 3);
  assert.deepEqual(saved.pages.map(page => page.actions[0]), adopted.pages.map(page => page.actions[0]));
  const clip = saved.pages[1].actions[1];
  assert.equal(clip.id, actionId);
  assert.equal(clip.type, 'audio_clip');
  assert.equal(clip.audioAssetId, musicId);
  assert.deepEqual(Buffer.from(saved.media.find(asset => asset.id === musicId).data, 'base64'), mp3);
  assert.deepEqual((await run('context', {})).jobs.filter(job => job.kind === 'music'), []);
  console.log('PASS export-only retry preserves the original generation, music bytes, position and narration in the saved PPTX');

  auth.resolveAccessToken=async()=> 'canvas-test-user';
  const canvas = (action,args) => post('/api/canvas',{sessionId,action,args});
  const musicOrder = (action,args) => post('/api/canvas/mxapi',{sessionId,action,args});
  const canvasView = await canvas('get',{});
  const draft = {id:randomUUID(),revision:1,kind:'music',title:'画布里的音乐',prompt:'清晰的提示音',references:[],x:100,y:50};
  const document = canvasView.document;
  const written = await canvas('set',{expectedRevision:canvasView.revision,document:{...document,revision:document.revision+1,drafts:[...document.drafts,draft]}});
  const quote = {priceVersion:'test',maxPoints:1,quoteToken:'test'};
  const order = await musicOrder('submit',{key:randomUUID(),operation:'generate',model:'chirp-hawk',quote,
    draftId:draft.id,expectedRevision:written.revision,expectedDraftRevision:draft.revision});
  const download = await musicOrder('submit',{operation:'download',format:'mp3',sourceKey:order.key,candidateId:'canvas-song',supplierCostFen:5,quote});
  await office.configurePage(1);
  const canvasTarget = await post('/api/editor/image',{sessionId,action:'target'});
  await post('/api/canvas/adopt',{sessionId,key:download.key,kind:'music',page:1,editGeneration:canvasTarget.editGeneration});
  const withCanvas = await readNativeTeachingPackage(await readFile(savedPath));
  assert.ok(withCanvas.pages[0].actions.some(row=>row.audioAssetId==='music-'+hash(canvasAudio)));
  assert.deepEqual(Buffer.from(withCanvas.media.find(asset=>asset.id==='music-'+hash(canvasAudio)).data,'base64'),canvasAudio);
  console.log('PASS canvas embeds verified MXAPI MP3 bytes on the selected saved page');

  const canvasVideo = execFileSync('ffmpeg', ['-loglevel','error','-f','lavfi','-i','color=c=blue:s=160x90:d=1',
    '-c:v','libx264','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
  const videoClient=auth.coursewareMedia.video;
  videoClient.submit=async(key,_input,_quote,_project,check,admit)=>{
    await check();
    await admit();
    return {taskId:'gw-canvas-video',idempotencyKey:key,state:'ready'};
  };
  videoClient.download=async(_reference,canvas)=>{assert.equal(canvas,true);return {bytes:canvasVideo};};
  const videoDraft={...draft,id:randomUUID(),kind:'video',title:'画布里的视频'};
  const videoView=await canvas('set',{expectedRevision:written.revision,document:{
    ...written.document,revision:written.document.revision+1,drafts:[...written.document.drafts,videoDraft]}});
  const videoOrder=await post('/api/canvas/video',{sessionId,action:'submit',args:{
    key:randomUUID(),model:'video-test',quote,durationSeconds:5,draftId:videoDraft.id,
    expectedRevision:videoView.revision,expectedDraftRevision:videoDraft.revision}});
  const videoTarget = await post('/api/editor/image',{sessionId,action:'target'});
  await post('/api/canvas/adopt',{sessionId,key:videoOrder.key,kind:'video',page:1,editGeneration:videoTarget.editGeneration});
  const withVideo=await readNativeTeachingPackage(await readFile(savedPath));
  const videoId='video-'+hash(canvasVideo);
  assert.ok(withVideo.pages[0].actions.some(row=>row.videoAssetId===videoId));
  assert.deepEqual(Buffer.from(withVideo.media.find(asset=>asset.id===videoId).data,'base64'),canvasVideo);
  console.log('PASS canvas embeds verified MP4 bytes on the selected saved page');
  await office.configurePage(2);
  await panel.getByText('音乐 / 音频', { exact: true }).waitFor({ timeout: 20000 });
  const timeline = frame.locator('input[aria-label="当前讲解或媒体进度"]');
  await panel.getByRole('button', { name: '幻灯片放映', exact: true }).click({ timeout: 20000 });
  let maxMusicPosition = 0;
  for (let deadline = Date.now() + 15000; Date.now() < deadline;) {
    const progress = await timeline.evaluateAll(items => items.map(item => ({ position: Number(item.value), duration: Number(item.max) })));
    for (const item of progress) if (item.duration >= 1150) maxMusicPosition = Math.max(maxMusicPosition, item.position);
    if (await panel.getByText('本页教学播放完成', { exact: true }).isVisible()) break;
    await delay(35);
  }
  await panel.getByText('本页教学播放完成', { exact: true }).waitFor({ timeout: 3000 });
  assert.ok(played.some(media => media.duration >= 1.15 && media.time >= 1.15 && media.played >= 1.15),
    JSON.stringify({ played, maxMusicPosition, browserErrors }));
  console.log('PASS WiseOffice played the saved 1.2 second MP3 to completion', { played, maxMusicPosition });
  const {id:creativeId}=await post('/api/creative',{action:'create',requestId:randomUUID()});
  const creative=(action,args={})=>post('/api/creative',{action,sessionId:creativeId,...args});
  const creativeKey=randomUUID();
  videoClient.models=async()=>[{model:'video-test'}];
  videoClient.quote=async()=>({...quote,priceVersion:'test-v2-5'});
  await creative('send',{requestId:creativeKey,text:'教学用视频',mode:'video',natural:false,references:[]});
  assert.ok((await creative('targets',{kind:'video'})).targets.some(item=>item.id===sessionId));
  const adopt=async sourceSha256=>{
    const {requestId}=await creative('adopt-start',{targetId:sessionId,sourceSha256,page:3,kind:'video',key:creativeKey});
    for(let i=0;i<200;i++){
      const result=await creative('adopt-status',{requestId});
      if(!result.pending)return result;
      await delay(200);
    }
    throw Error('采用创作视频超时');
  };
  const oldHash=(await creative('target',{targetId:sessionId})).sourceSha256;
  await adopt(oldHash);
  await assert.rejects(adopt(oldHash),/课件文件已变化/);
  await adopt((await creative('target',{targetId:sessionId})).sourceSha256);
  const updated=await readNativeTeachingPackage(await readFile(savedPath));
  assert.deepEqual(updated.pages.slice(0,2),withVideo.pages.slice(0,2));
  assert.equal(updated.pages[2].actions.filter(action=>action.videoAssetId===videoId).length,1);
  console.log('PASS independent creative video adopted once on page 3, stale target refused');
  console.log(JSON.stringify({ pages: saved.pages.length, quotes: quotes.length, submissions: submissions.length, realCharges: 0,
    manualInterventions: 0, simulatedFailures: ['lost generation receipt', 'failed original lyrics', 'lost export receipt', 'failed first export'], seconds: (performance.now() - started) / 1000 }));
} finally {
  clearInterval(surfacesTimer);
  await browser?.close();
  await app.close();
  await new Promise(resolve=>mockGateway.close(resolve));
}
