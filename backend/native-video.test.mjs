import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { CoursewareNativeVideo } from './domain.mjs';

function fixture() {
  const sourceSha256 = 'a'.repeat(64);
  const view = { viewId: 'v2', pageId: 'lesson', pageNumber: 2, project: {
    projectId: 'native-deck', teachingRevision: 'rev-1', source: { sha256: sourceSha256 },
    pages: [{ pageId: 'cover', actions: [] }, { pageId: 'lesson', actions: [
      { id: 'slot', type: 'video_slot', prompt: '一滴水落入杯中', durationSeconds: 7 },
      { id: 'speech', type: 'speech', text: '观察水面的变化。', audioAssetId: 'original' },
    ] }],
  }};
  const bytes = Buffer.from('test video bytes');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const tasks = new Map();
  let journal, submits = 0, quotes = 0, adopts = 0, missingReceipt = true, lateDecode = false, badDownload = false;
  const host = { async call(method, args) {
    if (method === 'courseware.mediaRelay.scope') return { sessionId: 'chat', teamProjectId: null };
    if (method === 'courseware.mediaRelay.read') return structuredClone(journal);
    assert.equal(method, 'courseware.mediaRelay.write');
    assert.equal(args.expectedRevision, journal?.revision ?? 0);
    journal = structuredClone({ value: args.value, revision: args.expectedRevision + 1 });
    return structuredClone(journal);
  }};
  const client = {
    models: async () => [{ model: 'video-a' }],
    async quote(_model, duration) { assert.equal(duration, 7); quotes++; return {}; },
    async submit(key, request, _quote, _project, check, admit, duration) {
      assert.equal(duration, 7); await check(); assert.equal(await admit(), undefined); submits++;
      const intent = journal.value.intents.find(row => row.key === key);
      const task = { taskId: key, idempotencyKey: key, requestHash: intent.hash, model: request.model,
        state: 'queued', feeState: 'reserved', actualPoints: null };
      tasks.set(key, task);
      if (missingReceipt) throw new Error('COURSEWARE_MEDIA_TRANSPORT_FAILED');
      return task;
    },
    get: async ref => tasks.get(ref.taskId),
    find: async ref => missingReceipt ? null : tasks.get(ref.idempotencyKey),
    async download(ref) {
      return { task: { ...tasks.get(ref.taskId), assetRef: { sha256, byteLength: bytes.length } },
        bytes: badDownload ? Buffer.alloc(bytes.length) : bytes };
    },
  };
  const auth = { getCoursewarePrincipal: () => ({ key: 'owner', assertCurrent() {} }), coursewareMedia: { video: client } };
  const make = () => new CoursewareNativeVideo(auth, () => host, () => 'chat', async () => {
    if (lateDecode) view.project.teachingRevision = 'changed-during-decode';
    return { durationMs: 1000, width: 320, height: 240 };
  });
  const route = async (operation, args, page) => {
    assert.equal(page, 2);
    if (operation === 'adopt-audio') {
      assert.equal(args.expectedTeachingRevision, view.project.teachingRevision);
      assert.equal(args.command.kind, 'video');
      assert.deepEqual(Buffer.from(args.command.bytes), bytes);
      const actions = view.project.pages[1].actions;
      actions[0] = { ...actions[0], type: 'video_clip', videoAssetId: args.command.assetId };
      adopts++;
    } else assert.equal(operation, 'open');
    return { value: structuredClone(view) };
  };
  return {
    view, make, run: (service, args, prepare) => service.execute(args, prepare, structuredClone(view), route, () => true),
    allowLookup: () => { missingReceipt = false; }, late: () => { lateDecode = true; }, corrupt: () => { badDownload = true; },
    lastTask: () => [...tasks.values()].at(-1), counts: () => ({ submits, quotes, adopts }),
  };
}

test('native video recovers the original across restart, keeps narration, and adopts once', async () => {
  const f = fixture(), run = (args, prepare = false) => f.run(f.make(), args, prepare);
  const lost = await run({ actionId: 'slot', model: 'video-a' }, true);
  assert.equal(lost.state, 'submission_unknown');
  const pending = await f.make().context(f.view, true);
  assert.deepEqual(pending.jobs, [lost.job]);
  assert.deepEqual(pending.models, [{ model: 'video-a' }]);
  await assert.rejects(run({ intentId: lost.job.intentId, retryFailed: true }), /CONFIRMED_TERMINAL_FAILURE/);
  const repeated = await run({ actionId: 'slot', model: 'video-b' }, true);
  assert.deepEqual(repeated.job, lost.job);
  f.allowLookup();
  Object.assign(f.lastTask(), { state: 'ready', feeState: 'settled', actualPoints: 1 });
  const adopted = await run({ intentId: lost.job.intentId });
  assert.equal(adopted.applied, true);
  assert.equal(adopted.saved, false);
  assert.equal(f.view.project.pages[1].actions[1].audioAssetId, 'original');
  assert.deepEqual((await f.make().context(f.view, false)).jobs, []);
  assert.equal((await run({ intentId: lost.job.intentId })).state, 'retained');
  assert.deepEqual(f.counts(), { submits: 1, quotes: 1, adopts: 1 });
});

test('native video retries a confirmed failed receipt once and blocks corrupt or stale output', async () => {
  const f = fixture(), run = (args, prepare = false) => f.run(f.make(), args, prepare);
  f.allowLookup();
  const original = await run({ actionId: 'slot', model: 'video-a' }, true);
  Object.assign(f.lastTask(), { state: 'failed', feeState: 'released', actualPoints: 0 });
  const request = { intentId: original.job.intentId, retryFailed: true, model: 'video-b' };
  const retry = await run(request);
  assert.notEqual(retry.job.intentId, original.job.intentId);
  assert.equal(f.lastTask().model, 'video-b');
  assert.deepEqual((await run(request)).job, retry.job);
  assert.deepEqual((await f.make().context(f.view, false)).jobs, [retry.job]);
  Object.assign(f.lastTask(), { state: 'ready', feeState: 'settled', actualPoints: 1 });
  f.late();
  await assert.rejects(run(request), /page changed/);
  f.corrupt();
  await assert.rejects(run(request), /integrity/);
  assert.equal(f.view.project.pages[1].actions[0].type, 'video_slot');
  assert.deepEqual(f.counts(), { submits: 2, quotes: 2, adopts: 0 });
});
