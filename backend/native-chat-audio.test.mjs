import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { CoursewareNativeAudio, nativeChatAudio } from './domain.mjs';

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
  const args = { pageNumber: 2, intentId: original, retryFailed: true };
  const replacement = await f.command('refresh', args);
  assert.notEqual(replacement.job.intentId, original);
  assert.equal((await f.command('refresh', args)).job.intentId, replacement.job.intentId);
  assert.deepEqual((await f.command('context', {})).jobs.map(job => job.intentId), [replacement.job.intentId]);
  assert.deepEqual(f.counts(), { saves: 0, submissions: 2, quotes: 2 });
});
