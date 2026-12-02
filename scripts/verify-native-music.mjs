import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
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
const app = await startServer({ port: 0, directory });
let browser;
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
      kind: request.kind, model: request.model, state: submissions.length === 3 ? 'queued' : 'ready',
      feeState: submissions.length === 3 ? 'reserved' : 'settled', actualPoints: submissions.length === 3 ? null : 1, reservedPoints: 1,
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
  music.candidates = async ref => ({ task: await music.get(ref), candidates: [{ candidateId, order: 0, state: 'completed', exportable: true }] });
  music.downloadExport = async ref => ({ task: await music.get(ref), bytes: mp3 });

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
  const generation = await run('prepare', prepare);
  assert.equal(generation.media.phase, 'submission-unknown');
  assert.throws(() => app.agents.editor(sessionId), /打开已绑定的课件/);

  browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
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
  const exported = await run('refresh', refresh);
  assert.equal(exported.media.operation, 'music-export');
  assert.equal(exported.media.phase, 'submission-unknown');
  assert.deepEqual(exported.job, generation.job);
  assert.deepEqual(submissions, ['music', 'music-export']);
  console.log('PASS generation and export receipts each remain query-only after disconnect');

  await post('/api/editor/close', { sessionId });
  const office = await connect();
  assert.deepEqual((await run('context', {})).jobs.filter(job => job.kind === 'music'), [generation.job]);
  const exportRefresh = { ...refresh, intentId: exported.media.intentId };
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
  assert.deepEqual(quotes, ['music', 'music-export', 'music-export']);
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
  console.log(JSON.stringify({ pages: saved.pages.length, quotes: quotes.length, submissions: submissions.length, realCharges: 0,
    manualInterventions: 0, simulatedFailures: ['lost generation receipt', 'lost export receipt', 'failed first export'], seconds: (performance.now() - started) / 1000 }));
} finally {
  await browser?.close();
  await app.close();
}
