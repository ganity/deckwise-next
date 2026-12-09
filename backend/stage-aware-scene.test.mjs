import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { LiveDoc } from '@earendil-works/pi-durable';
import { createCanvas } from '@napi-rs/canvas';
import JSZip from 'jszip';
import { startServer } from './server.mjs';
import { root } from './core.mjs';
import { visualLibrary } from './visual-library.mjs';
import { buildSceneCourseDeck, CoursewareTtsCoordinator, CoursewareTurnContinuation, createEditorImageHandler, decodeSceneImageBundle, planSceneVisualMaster, runSceneImagePipeline, savedContentReview } from './domain.mjs';
import { decodeImageCanvas } from './electron-adapter.mjs';
import { coursewareContinuation } from './courseware-continuation.mjs';
import { imageThumbnail, prepareGeneratedEditorImage } from './editor-image-pixels.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const image = color => {
  const canvas = createCanvas(12, 12);
  const context = canvas.getContext('2d');
  context.fillStyle = color;
  context.fillRect(0, 0, 12, 12);
  return canvas.toBuffer('image/png');
};
const principal = { key: 'a'.repeat(64), assertCurrent() {} };

test('shared Office and Chat TTS reject unchanged generation outlines before creating an intent', async () => {
  const action = { id: 'narration-0', type: 'speech', text: 'Introduce the topic.' };
  const project = { taskType: 'scene', pages: [{ pageId: 'page', actions: [action] }] };
  let prepares = 0;
  const host = { call: async (name, { selection }) => {
    assert.equal(name, 'courseware.tts.prepare');
    prepares++;
    return { intent: { selection, phase: 'prepared' }, current: true };
  } };
  const coordinator = new CoursewareTtsCoordinator({ ttsContext: async () => ({
    host, project, projectId: 'fixture', pageId: 'page', sessionId: 'chat', assertCurrent() {},
  }) }, { getCoursewarePrincipal: () => principal }, async () => 500);
  const args = { viewId: 'saved-page', expectedTeachingRevision: 'revision', actionId: action.id, model: 'tts', voice: null };
  await assert.rejects(coordinator.prepare(args), /初始提纲/);
  project.taskType = 'plain';
  await assert.rejects(coordinator.prepare(args), /初始提纲/);
  assert.equal(prepares, 0);
  project.taskType = 'import';
  await coordinator.prepare(args);
  project.taskType = 'scene';
  action.source = 'original';
  await coordinator.prepare(args);
  assert.equal(prepares, 2);
});

test('a lost layer-generation response keeps the original order and resumes by querying it', async () => {
  const plan = { sha256: digest('confirmed plan'), pages: [{ pageId: 'cover' }] };
  const cover = { current: true, selected: true, planSha256: plan.sha256, pageId: 'cover', intentId: 'cover',
    target: { kind: 'visualMaster' }, asset: { sha256: digest('cover image') } };
  const split = { current: true, planSha256: plan.sha256, pageId: 'cover', intentId: 'original-split',
    target: { kind: 'cleanPlate' }, referenceImage: { intentId: cover.intentId, sha256: cover.asset.sha256 },
    phase: 'submission-unknown' };
  const rows = [cover], calls = [];
  const services = { images: async () => rows, check() {}, async execute(name, args) {
    calls.push([name, args.intentId]);
    if (name === 'courseware_scene_image_prepare') {
      rows.push(split);
      throw Error('connection closed after submission');
    }
    return { image: split };
  } };
  const first = await runSceneImagePipeline(plan, services);
  assert.equal(first.ready, false);
  assert.deepEqual(first.failures.map(({ intentId, lastState }) => [intentId, lastState]), [['original-split', 'submission-unknown']]);
  await runSceneImagePipeline(plan, services);
  assert.deepEqual(calls, [['courseware_scene_image_prepare', undefined], ['courseware_scene_image_advance', 'original-split']]);
});

test('a reviewed replacement offers its own split while the old scene remains selected', async () => {
  const sha256 = digest('replacement plan');
  const plan = { sha256, pages: [{ pageId: 'cover' }, { pageId: 'body' }] };
  const make = (pageId, intentId, target, selected, master) => ({
    pageId, intentId, target, selected, current: true, planSha256: sha256, asset: { sha256: digest(intentId) },
    ...(master ? { decomposition: true, referenceImage: { intentId: master.intentId, sha256: master.asset.sha256 } } : {}),
  });
  const master = { kind: 'visualMaster' }, base = { kind: 'cleanPlate' }, layer = { kind: 'layer', name: 'Subject' };
  const cover = make('cover', 'cover-master', master, true);
  const old = make('body', 'old-master', master, true);
  const replacement = { ...make('body', 'new-master', master, false), masterReviewed: true };
  const oldBase = make('body', 'old-split', base, true, old);
  const oldLayer = make('body', 'old-split-layer-1', layer, true, old);
  const rows = [cover, make('cover', 'cover-split', base, true, cover), make('cover', 'cover-split-layer-1', layer, true, cover),
    old, oldBase, oldLayer, replacement];
  const result = await runSceneImagePipeline(plan, { images: async () => rows, check() {}, async execute(name, args) {
    if (args.intentId) return { image: rows.find(row => row.intentId === args.intentId) };
    assert.equal(name, 'courseware_scene_image_prepare');
    assert.equal(args.referenceIntentId, replacement.intentId);
    assert.ok([old, oldBase, oldLayer].every(row => row.selected));
    for (const row of [old, oldBase, oldLayer]) row.selected = false;
    replacement.selected = true;
    const split = make('body', 'new-split', base, true, replacement);
    rows.push(split, make('body', 'new-split-layer-1', layer, true, replacement));
    return { image: split };
  } });
  assert.equal(result.ready, true, JSON.stringify(result));
});

test('a supplier PNG with SVG provenance is validated and thumbnailed as a PNG', async () => {
  const png = image('red');
  const payload = Buffer.from('provenance\0<svg width="10" height="10" xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>');
  const chunk = Buffer.alloc(payload.length + 12);
  chunk.writeUInt32BE(payload.length);
  chunk.write('caBX', 4);
  payload.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  const bytes = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
  const decoded = await decodeImageCanvas(bytes);
  assert.equal(decoded.width, 12);
  assert.equal(decoded.height, 12);
  assert.match(await imageThumbnail('data:image/png;base64,' + bytes.toString('base64')), /^data:image\/png;base64,/);
});

test('a wide supplier layer keeps its placement and editing metadata after normalization', async () => {
  const crop = createCanvas(5000, 10);
  const context = crop.getContext('2d');
  context.fillRect(0, 0, 100, 10);
  const normalized = [0, 0, 500, 10];
  const bundle = Buffer.from(JSON.stringify({ data: [
    { z_index: 0, b64_json: image('blue').toString('base64') },
    { z_index: 1, name: '标题', description: '保留文字图层', bounding_box: { normalized },
      b64_json: crop.toBuffer('image/png').toString('base64') },
  ] }));
  const [, layer] = await decodeSceneImageBundle(bundle, { taskId: 'split', idempotencyKey: 'order', requestHash: digest('split') });
  assert.equal(layer.asset.width, 4096);
  assert.deepEqual(layer.asset.normalizedBoundingBox, normalized);
  assert.deepEqual(layer.asset.layerMetadata, { name: '标题', description: '保留文字图层' });
});

test('scene art direction keeps approved lettering and connected diagrams on the same image', async () => {
  const text = '同一条等高线上各点海拔相同';
  const prompt = await planSceneVisualMaster({ sessionId: 'scene', signal: new AbortController().signal,
    plan: { title: '等高线', visualBible: { artDirection: '水彩地图' } },
    educationContext: { schoolStage: 'junior_high', subject: 'geography' },
    page: { title: '读地图', visualIntent: '用地形图呈现等高线', visibleText: [text] },
    instructions: '', courseStyleReferenceSupplied: true,
  }, { modelKey: 'test' }, async ({ system, messages }) => {
    assert.match(system, /Scene body-page Visual Master/);
    assert.deepEqual(JSON.parse(messages[0].content).mustPreserveDisplayText, [text]);
    return { text: JSON.stringify({ prompt: `Render ${text}`, selectedDisplayText: [text], selectedOptionalObjectIds: [] }) };
  });
  assert.match(prompt, /Keep a connected diagram/);
  assert.match(prompt, /Approved art direction: 水彩地图/);
  assert.ok(prompt.includes(text));
});

test('a restarted turn refreshes the original generation intent and waits for cover review', async () => {
  const planSha256 = digest('approved plan'), intentId = 'original-cover';
  const image = { intentId, planSha256, current: true, phase: 'submitted' };
  const toolName = 'courseware_scene_image_prepare';
  const message = { role: 'assistant', content: [{ type: 'toolCall', id: 'call', name: toolName, arguments: { planSha256 } }] };
  const result = { role: 'toolResult', toolName, toolCallId: 'call',
    content: [{ type: 'text', text: JSON.stringify({ image, waitingFor: 'service' }) }] };
  const conversation = {
    id: 'chat',
    watch: async () => ({ value: { docs: { 'pi.live': { run: { first: 1 } } } }, stop() {} }),
    async entries(query) {
      assert.equal(query.minEntryId, 1);
      return { items: [{ id: 2, model: [message] }, { id: 3, model: [result] }] };
    },
  };
  const api = { conversationId: 'chat' };
  const calls = [];
  const continuation = coursewareContinuation({
    state: { conversation, epoch: 1, workflow: { async execute(_id, name, args) {
      calls.push([name, args]);
      if (name === 'courseware_workflow_get') return { task: { taskType: 'scene' },
        plan: { sha256: planSha256, approvedSha256: planSha256 }, images: [image] };
      assert.equal(name, 'courseware_scene_image_advance');
      return { image: { ...image, phase: 'ready', asset: { sha256: digest('cover') } }, requiresHumanSelection: true };
    } } }, authorize: async () => {}, assertWritable: async () => {},
  });
  const ctx = { signal: new AbortController().signal };
  await continuation.draftWriteError('Write', { path: 'unrelated.md' }, api, ctx);
  const answer = await continuation.onYield({ role: 'assistant', content: [{ type: 'text', text: 'Waiting' }], stopReason: 'stop' }, api, ctx);
  assert.equal(answer.kind, 'continue');
  assert.match(answer.continue, /unselected first-page style/);
  assert.doesNotMatch(answer.continue, /decompose|compile|courseware_narration_propose/);
  assert.deepEqual(calls, [['courseware_workflow_get', {}], ['courseware_scene_image_advance', { intentId }]]);
});

test('a scoped scene image waits on its own intent with an older uncertain scene image', async () => {
  const {CoursewareTurnContinuation}=await import('./domain.mjs');
  const planSha256=digest('plan');
  const old={intentId:'old',planSha256,current:true,phase:'submission-unknown'};
  const image={intentId:'new',planSha256,current:true,phase:'submitted'};
  const continuation=new CoursewareTurnContinuation(), polled=[];
  const name='courseware_scene_image_prepare';
  continuation.observe({message:{content:[{type:'toolCall',name,id:'call',arguments:{}}],stopReason:'toolUse'},
    toolResults:[{toolName:name,toolCallId:'call',isError:false,details:{image,waitingFor:'service'}}]});
  await continuation.finish({message:{content:[],stopReason:'stop'},toolResults:[]},{
    canWait:()=>true,
    async execute(name,args){
      if(name==='courseware_workflow_get') return {details:{task:{taskType:'scene'},plan:{sha256:planSha256,approvedSha256:planSha256},images:[old,image]}};
      polled.push(args.intentId);
      assert.equal(name,'courseware_scene_image_advance');
      return {details:{image:{...image,asset:{sha256:digest('image')}},requiresHumanSelection:true}};
    },
  });
  assert.deepEqual(polled,[image.intentId]);
});

test('a submitted plan waits for approval without resubmitting on the final response', async () => {
  const entries = [];
  const conversation = {
    id: 'chat',
    watch: async () => ({ value: { docs: { 'pi.live': { run: { first: 1 } } } }, stop() {} }),
    entries: async () => ({ items: entries }),
  };
  let submissions = 0;
  const state = { conversation, epoch: 1, workflow: { execute: async () => {
    submissions++;
    throw new Error('TimeoutError on redundant submission');
  } } };
  const api = { conversationId: 'chat', entry: async id => entries.find(entry => entry.id === id) };
  const ctx = { signal: new AbortController().signal };
  const continuation = coursewareContinuation({ state, authorize: async () => {}, assertWritable: async () => {} });
  await continuation.beforeRequest({ messages: [] }, api, ctx);
  entries.push(
    { id: 2, model: [{ role: 'assistant', content: [{ type: 'toolCall', id: 'submit', name: 'courseware_scene_plan_submit', arguments: {} }] }] },
    { id: 3, model: [{ role: 'toolResult', toolName: 'courseware_scene_plan_submit', toolCallId: 'submit',
      content: [{ type: 'text', text: JSON.stringify({ validated: true, awaitingPlanApproval: true }) }] }] },
  );
  await continuation.afterTools(2, [3], api, ctx);
  assert.equal(await continuation.beforeRequest({ messages: [] }, api, ctx), undefined);
  const answer = await continuation.onYield({ role: 'assistant', content: [{ type: 'text', text: 'Please review the plan.' }], stopReason: 'stop' }, api, ctx);
  assert.equal(answer, undefined, 'A successful submission must not become a repair instruction');
  assert.equal(submissions, 0, 'Do not resubmit unchanged validated bytes at the end of the turn');
});

test('rehydrating at a completed tool result still runs final acceptance', async () => {
  const ready = { projectId: 'course', sourceSha256: 'a'.repeat(64), teachingRevision: 'rev',
    jobs: [], narrationReady: true, audioReady: true, teachingReady: true, canonicalOnly: true,
    completion: { ready: true, issues: [] }, assessmentMedia: { ready: true }, contentReview: { ready: true } };
  const entries = [
    { id: 2, model: [{ role: 'assistant', content: [{ type: 'toolCall', id: 'check', name: 'courseware_media_context', arguments: { continueTeaching: true } }] }] },
    { id: 3, model: [{ role: 'toolResult', toolName: 'courseware_media_context', toolCallId: 'check', content: [{ type: 'text', text: JSON.stringify(ready) }] }] },
  ];
  const conversation = { id: 'chat',
    watch: async () => ({ value: { docs: { 'pi.live': { run: { first: 1 } } } }, stop() {} }),
    entries: async () => ({ items: entries }),
  };
  const api = { conversationId: 'chat', entry: async id => entries.find(entry => entry.id === id) };
  const ctx = { signal: new AbortController().signal };
  const continuation = coursewareContinuation({ state: { conversation, epoch: 1 }, authorize: async () => {}, assertWritable: async () => {} });
  await continuation.afterTools(2, [3], api, ctx);
  const next = await continuation.beforeRequest({ messages: [] }, api, ctx);
  assert.match(next?.messages.at(-1).content ?? '', /Do not call more tools/);
  assert.match(await continuation.draftWriteError('Bash', {}, api, ctx), /final reporting pass/);
});

test('a changed scene draft is validated again after a successful submission', async () => {
  const continuation = new CoursewareTurnContinuation();
  continuation.observe({ message: { role: 'assistant', content: [] }, toolResults: [{
    toolName: 'courseware_scene_plan_submit', toolCallId: 'submit', content: [],
    details: { validated: true, awaitingPlanApproval: true },
  }] });
  let submissions = 0;
  await continuation.finish({
    message: { role: 'assistant', content: [{ type: 'toolCall', id: 'write', name: 'Write',
      arguments: { path: '.deckwise-ppt/scenes/chat/plan.json', content: '{"title":"changed"}' } }] },
    toolResults: [{ toolName: 'Write', toolCallId: 'write', content: [] }],
  }, { canWait: () => true, execute: async name => {
    assert.equal(name, 'courseware_scene_plan_submit');
    submissions++;
    return { content: [], details: { validated: true, awaitingPlanApproval: true } };
  } });
  assert.equal(submissions, 1, 'A new draft must not reuse the previous validation');
});

test('browser plugin repetitions stop while different previews and source edits remain allowed', async () => {
  const continuation = new CoursewareTurnContinuation();
  const observe = (name, args, content, details) => continuation.observe({
    message: { role: 'assistant', content: [{ type: 'toolCall', id: 'call', name, arguments: args }] },
    toolResults: [{ toolName: name, toolCallId: 'call', content, details }],
  });
  observe('courseware_workflow_get', {}, [], { task: { taskType: 'plain' } });
  const name = 'plugin_pi_browser_Browser';
  const screenshot = data => [{ type: 'image', mimeType: 'image/png', data }];
  for (const data of ['page1', 'page2', 'page3']) observe(name, { action: 'screenshot' }, screenshot(data));
  assert.equal(continuation.draftWriteError(name, { action: 'screenshot' }), undefined);
  observe(name, { action: 'screenshot' }, screenshot('page3'));
  observe(name, { action: 'screenshot' }, screenshot('page3'));
  assert.match(continuation.draftWriteError(name, { action: 'screenshot' }), /unchanged preview/);
  assert.equal(continuation.draftWriteError(name, { action: 'click' }), undefined);
  observe('Write', { path: 'page.svg', content: '<svg/>' }, []);
  assert.equal(continuation.draftWriteError(name, { action: 'screenshot' }), undefined);
});

test('saved courseware continuation retains playback blockers across Host checkpoint reads', async () => {
  const sourceSha256 = digest('saved PPTX'), teachingRevision = 'teaching-1';
  const accepted = { sourceSha256, teachingRevision, ready: true, issues: [] };
  const issue = { code: 'NATIVE_SPEECH_ANIMATION_MISSING', message: '第 2 页动画缺少同步', pageNumber: 2, repair: 'source', repairable: false };
  const details = { projectId: 'project', sourceSha256, teachingRevision, jobs: [], narrationReady: true, audioReady: true,
    teachingReady: false, completion: { ...accepted, ready: false, issues: [issue] } };
  const continuation = new CoursewareTurnContinuation();
  continuation.observe({ message: { role: 'assistant', content: [{ type: 'toolCall', id: 'continue', name: 'courseware_teaching_resume',
    arguments: {} }] }, toolResults: [{ toolCallId: 'continue', toolName: 'courseware_teaching_resume', content: [], details }] });
  let checkpoint;
  const result = await continuation.finish({ message: { role: 'assistant', content: [], stopReason: 'stop' }, toolResults: [] }, {
    canWait: () => true, execute: async name => { assert.equal(name, 'courseware_media_context'); return { content: [], details }; },
    checkpoints: { read: async () => ({ completion: accepted, checkpoint: checkpoint ?? null }), write: async next => { checkpoint = next; } },
  });
  assert.equal(checkpoint.status, 'blocked');
  assert.match(result, /NATIVE_SPEECH_ANIMATION_MISSING/);
  assert.match(result, /第 2 页动画缺少同步/);
});

test('saved courseware continues missing narration before its dependent effects', async () => {
  const sourceSha256 = digest('generated PPTX'), teachingRevision = 'teaching-1';
  const issue = (code, pageNumber) => ({ code, pageNumber, pageId: `page-${pageNumber}`, repair: 'narration', repairable: true });
  const before = { projectId: 'project', sourceSha256, teachingRevision, jobs: [], narrationReady: false, audioReady: false,
    teachingReady: false, completion: { sourceSha256, teachingRevision, ready: false,
      issues: [issue('NARRATION_MISSING', 1), issue('EFFECT_MISSING', 1), issue('EFFECT_MISSING', 2)] } };
  const continuation = new CoursewareTurnContinuation();
  continuation.observe({ message: { role: 'assistant', content: [{ type: 'toolCall', id: 'continue', name: 'courseware_teaching_resume',
    arguments: {} }] }, toolResults: [{ toolCallId: 'continue', toolName: 'courseware_teaching_resume', content: [], details: before }] });
  const proposals = [];
  const result = await continuation.finish({ message: { role: 'assistant', content: [], stopReason: 'stop' }, toolResults: [] }, {
    canWait: () => true,
    execute: async (name, args) => {
      if (name === 'courseware_narration_propose') {
        proposals.push(args);
        return { content: [], details: { saved: false, failures: [{ error: 'Test interruption' }] } };
      }
      assert.equal(name, 'courseware_media_context');
      return { content: [], details: structuredClone(before) };
    },
  });
  assert.equal(proposals.length,0);
  assert.match(result,/courseware_page_teaching_edit/);
  assert.match(result,/NARRATION_MISSING/);
  assert.doesNotMatch(result,/EFFECT_MISSING/);
});

test('durable continuation follows verified native saves and rejects unverified replacements', async () => {
  const oldSha = digest('old source'), sourceSha256 = digest('new source'), teachingRevision = 'teaching-2';
  const completion = { sourceSha256, teachingRevision, ready: true, issues: [] };
  const details = { projectId: 'course', sourceSha256, teachingRevision, completion, jobs: [], narrationReady: true,
    audioReady: true, teachingReady: true, contentReviewAvailable: false };
  const toolName = 'courseware_media_context', toolCallId = 'continue';
  const live = { run: { first: 1 } };
  for (const verified of [true, false]) {
    const document = { projects: { course: { projectId: 'course', revision: 1, sourceSha256: oldSha, status: 'running', repairAttempts: {}, lastResume: null } } };
    const conversation = {
      id: 'chat', watch: async () => ({ value: { docs: { 'pi.live': live } }, stop() {} }),
      entries: async () => ({ items: [
        { id: 2, model: [{ role: 'assistant', content: [{ type: 'toolCall', id: toolCallId, name: toolName, arguments: { continueTeaching: true } }] }] },
        { id: 3, model: [{ role: 'toolResult', toolCallId, toolName, content: [], details: { sourceSha256: oldSha } }] },
      ] }),
      commit: callback => callback({ doc: async doc => doc === LiveDoc ? live : document }),
    };
    let reviews = 0, hostCheckpoint;
    const continuation = coursewareContinuation({ state: { conversation, epoch: 1, workflow: { execute: async (_id, name, args) => {
      assert.ok(['courseware_media_context','courseware_content_review'].includes(name));
      if (name === 'courseware_media_context') return structuredClone(details);
      reviews++;
      return { ...structuredClone(details), contentReview: { ready: true, sourceSha256, teachingRevision } };
    } } },
      core: { call: async (method,args) => method==='courseware.workflow.checkpoint' ? {checkpoint:hostCheckpoint=structuredClone(args.checkpoint)} :
        { completion, checkpoint:hostCheckpoint, nativeSourceLineage: verified ? [oldSha] : [] } }, authorize: async () => {}, assertWritable: async () => {} });
    const result = await continuation.onYield({ role: 'assistant', content: [], stopReason: 'stop' }, { conversationId: 'chat' }, {});
    assert.equal(result.kind, 'continue');
    assert.match(result.continue, verified ? /checks are complete/ : /COURSEWARE_CONFLICT/);
    assert.equal(document.projects.course.sourceSha256, oldSha);
    assert.equal(hostCheckpoint?.sourceSha256, verified ? sourceSha256 : undefined);
    assert.equal(hostCheckpoint?.status, verified ? 'completed' : undefined);
    assert.equal(reviews, 0);
  }
});

test('final review never gains edit permission during a full-course turn', async () => {
  const name = 'courseware_media_context', args = { reviewContent: true };
  for (const prior of [null, 'courseware_scene_compile', 'courseware_presentation_adopt', name]) {
    const conversation = {
      id: 'chat', watch: async () => ({ value: { docs: { 'pi.live': { run: { first: 1 } } } }, stop() {} }),
      entries: async () => ({ items: prior ? [
        { model: [{ role: 'assistant', content: [{ type: 'toolCall', id: 'call', name: prior,
          arguments: prior === name ? { continueTeaching: true } : {} }] }] },
        { model: [{ role: 'toolResult', toolCallId: 'call', toolName: prior, content: [],
          details: { generated: true, sourceSha256: digest('source') } }] },
      ] : [] }),
    };
    const continuation = coursewareContinuation({ state: { conversation, epoch: 1 } });
    await continuation.draftWriteError(name, args, { conversationId: 'chat' }, {});
    assert.deepEqual(continuation.toolArguments(name, args), args);
    const readOnly = { ...args, continueTeaching: false };
    assert.equal(continuation.toolArguments(name, readOnly), readOnly);
    assert.deepEqual(continuation.toolArguments(name, {}), {});
  }
});

test('durable continuation verifies source lineage before its first checkpoint', async () => {
  const oldSha = digest('old source'), sourceSha256 = digest('new source'), teachingRevision = 'teaching-2';
  const completion = { sourceSha256, teachingRevision, ready: true, issues: [] };
  const details = { projectId: 'course', sourceSha256, teachingRevision, completion, jobs: [], narrationReady: true,
    audioReady: true, teachingReady: true, contentReviewAvailable: false };
  const toolName = 'courseware_media_context', toolCallId = 'continue';
  const live = { run: { first: 1 } };
  for (const verified of [true, false]) {
    const document = { projects: {} };
    const conversation = {
      id: 'chat', watch: async () => ({ value: { docs: { 'pi.live': live } }, stop() {} }),
      entries: async () => ({ items: [
        { id: 2, model: [{ role: 'assistant', content: [{ type: 'toolCall', id: toolCallId, name: toolName, arguments: { continueTeaching: true } }] }] },
        { id: 3, model: [{ role: 'toolResult', toolCallId, toolName, content: [], details: { sourceSha256: oldSha } }] },
      ] }),
      commit: callback => callback({ doc: async doc => doc === LiveDoc ? live : document }),
    };
    let reviews = 0, hostCheckpoint;
    const continuation = coursewareContinuation({ state: { conversation, epoch: 1, workflow: { execute: async (_id, name, args) => {
      assert.ok(['courseware_media_context','courseware_content_review'].includes(name));
      if (name === 'courseware_media_context') return structuredClone(details);
      reviews++;
      return { ...structuredClone(details), contentReview: { ready: true, sourceSha256, teachingRevision } };
    } } },
      core: { call: async (method,args) => method==='courseware.workflow.checkpoint' ? {checkpoint:hostCheckpoint=structuredClone(args.checkpoint)} :
        { completion, checkpoint:hostCheckpoint, nativeSourceLineage: verified ? [oldSha] : [] } }, authorize: async () => {}, assertWritable: async () => {} });
    const result = await continuation.onYield({ role: 'assistant', content: [], stopReason: 'stop' }, { conversationId: 'chat' }, {});
    assert.equal(result.kind, 'continue');
    assert.match(result.continue, verified ? /checks are complete/ : /COURSEWARE_CONFLICT/);
    assert.equal(hostCheckpoint?.sourceSha256, verified ? sourceSha256 : undefined);
    assert.equal(hostCheckpoint?.status, verified ? 'completed' : undefined);
    assert.equal(reviews, 0);
  }
});

test('a library pick checks revisions before and after the download', async () => {
  const directory = await mkdtemp(join(root, '.tools/results/setting-library-'));
  let revision = 2;
  const auth = {
    getCoursewarePrincipal: () => principal,
    visualSettings: async library => library ? [{ id: 2, name: 'Fox', images: [
      { id: 3, name: 'Front', fileUrl: 'https://example.com/front' }, { id: 4, name: 'Side', fileUrl: 'https://example.com/side' },
    ] }]
      : [{ id: 1, name: 'Animals', revision }],
  };
  const input = { action: 'attach', libraryId: 1, itemId: 2, imageId: 3, revision };
  const bytes = image('orange');
  await assert.rejects(visualLibrary(auth, directory, 'lesson', { ...input, revision: 1 }, async () => assert.fail('stale selection downloaded')), /已更新/);
  await assert.rejects(visualLibrary(auth, directory, 'lesson', input, async () => { revision++; return bytes; }), /已更新/);
  assert.match((await visualLibrary(auth, directory, 'lesson', { ...input, revision, action: 'preview' }, async () => bytes)).preview, /^data:image\/jpeg/);
  const { files } = await visualLibrary(auth, directory, 'lesson', { ...input, revision }, async () => bytes);
  assert.match(files[0].name, /^setting_1_v3_2_3_/);
  assert.deepEqual(await readFile(files[0].path), bytes);
  const selections = [{itemId:2,imageId:3},{itemId:2,imageId:4},{itemId:2,imageId:3}];
  const batch = {...input,revision,selections};
  await assert.rejects(visualLibrary(auth,directory,'failed-batch',batch,async url => {
    if(url.endsWith('/side')) throw Error('download failed');
    return bytes;
  }), /download failed/);
  await assert.rejects(readFile(join(directory,'scratch','failed-batch','pasted')), {code:'ENOENT'});
  const multiple = await visualLibrary(auth,directory,'lesson',batch,async () => bytes);
  assert.equal(multiple.files.length,2);
  assert.match(multiple.files[0].name,/^setting_1_v3_2_3_/);
  assert.match(multiple.files[1].name,/^setting_1_v3_2_4_/);
});

test('saved narration adopts exact attached words and preserves an explicitly silent page', async t => {
  process.env.DECKWISE_NEXT_MODEL_MODE = 'faux';
  t.after(() => delete process.env.DECKWISE_NEXT_MODEL_MODE);
  const directory = await mkdtemp(join(root, '.tools/results/teaching-materials-'));
  let app = await startServer({ port: 0, directory });
  t.after(() => app.close());
  const post = async (path, data, expected = 200) => {
    const response = await fetch(app.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  };
  const { project } = await post('/api/project/create', { name: 'Script mapping' });
  const { session: { id: sessionId } } = await post('/api/session/create', { projectPath: project.path, taskType: 'import' });
  const { jobId } = await post('/api/import', { sessionId, path: 'fixtures/demo.pptx' });
  let parsed;
  do {
    await delay(80);
    parsed = await post('/api/import/status', { jobId });
  } while (parsed.status === 'RUNNING');
  assert.equal(parsed.status, 'SUCCEEDED');
  await post('/api/import/open', { sessionId, jobId });

  let state = await app.agents.get(sessionId);
  const tool = (name, args) => state.workflow.execute(sessionId, 'courseware_narration_' + name, args, () => true);
  const beforeAudience = await tool('context', {});
  const { task: imported } = await app.core.call('courseware.task.get', {sessionId});
  const sourceBytes = await readFile(imported.importPath);
  const educationContext = {schoolStage:'primary',grade:'四年级',subject:'math'};
  const update = {sessionId,importedSourcePath:imported.importPath,expectedEducationContext:{},educationContext};
  const saveAudience = (params, expected) => post('/api/rpc', {method:'courseware.task.updateEducation',params}, expected);
  await saveAudience({...update,importedSourcePath:imported.importPath+'.old'},400);
  await saveAudience({...update,educationContext:{...educationContext,bodyPageLimit:2}},400);
  assert.deepEqual((await saveAudience(update)).task.educationContext,educationContext);
  await saveAudience(update,400);
  await app.close();
  app = await startServer({ port: 0, directory });
  state = await app.agents.get(sessionId);
  assert.deepEqual((await app.agents.workflow(sessionId)).task.educationContext,educationContext);
  assert.deepEqual(await readFile(imported.importPath),sourceBytes);

  const script = '第1页：今天认识 2.5 米。\n第3页：说说你的发现！';
  const originalWordBytes = Buffer.from('word-document-attachment');
  const { files } = await post('/api/composer/paste', { sessionId, files: [{ name: '讲稿.docx', data: originalWordBytes.toString('base64') }] });
  app.agents.auth.parseDocument = async path => {
    assert.deepEqual(await readFile(path), originalWordBytes);
    return { text: script, semanticText: '一份包含两句讲解和观察活动的讲稿。' };
  };
  await post('/api/chat/input', { sessionId, requestId: 'material', text: '请逐字保留附件讲稿，第二页留白。', attachments: files });
  const original = await tool('context', {});
  assert.deepEqual(original.educationContext,educationContext);
  assert.equal(original.teachingRevision,beforeAudience.teachingRevision);
  const args = { sourceSha256: original.sourceSha256, apply: false, script: {
    sourceId: digest(script), policy: 'preserve', silentPageIds: [original.pages[1].pageId],
  } };
  assert.equal(original.materials.sources[0].sourceId, args.script.sourceId);
  await assert.rejects(tool('import', { ...args, script: { text: '模型捏造的内容', policy: 'preserve' } }), /quote the user-provided/);
  const preview = await tool('import', args);
  assert.equal(preview.preview, true);
  assert.equal(preview.enrichment.script.segments[0].text, '今天认识 2.5 米。');
  assert.equal((await tool('context', {})).teachingRevision, original.teachingRevision);
  const applied = await tool('import', { ...args, apply: true });
  assert.ok(applied.saved);
  assert.equal((await tool('import', { ...args, apply: true })).reused, true);
  const current = await tool('context', {});
  assert.deepEqual(current.pages.map(page => page.speeches.map(speech => speech.text)), [['今天认识 2.5 米。'], [], ['说说你的发现！']]);
  const changedScript = '第1页：这句话会覆盖已经采用的原稿。';
  const { sourceId: changedSource } = await state.recordMaterial('局部讲解词.txt', changedScript, 'utf8/1');
  const change = { sourceSha256: current.sourceSha256, script: { sourceId: changedSource, policy: 'generate-missing' } };
  assert.deepEqual((await tool('import', { ...change, apply: false })).conflicts, [current.pages[0].pageId]);
  await assert.rejects(tool('import', { ...change, apply: true }), /导入讲解与已有讲解或配音冲突/);
  const unchanged = await tool('context', {});
  assert.equal(unchanged.teachingRevision, current.teachingRevision);
  assert.deepEqual(unchanged.pages[0].speeches, current.pages[0].speeches);
  assert.equal(current.pages[1].silent, true);
  assert.ok(!current.completion.issues.some(issue => issue.pageNumber === 2 && issue.code === 'NARRATION_MISSING'));
  const skipped = await tool('propose', { sourceSha256: original.sourceSha256, pageNumbers: [1, 2], instruction: '补齐未写的讲稿' });
  assert.deepEqual(skipped.skippedPages.map(page => page.reason), ['preserved-script', 'explicit-silence']);
  const plan = '回顾今天的讲稿：我们认识了 2.5 米。选择认识的长度。然后请说说你的发现。';
  const { files: planFiles } = await post('/api/composer/paste', { sessionId, files: [{ name: '教案.txt', data: Buffer.from(plan).toString('base64') }] });
  await post('/api/chat/input', { sessionId, requestId: 'plan-material', text: '按附件添加练习。', attachments: planFiles });
  const units = [
    { id: 'lesson-unit-1', title: '回顾长度', evidence: '我们认识了 2.5 米。', pageIds: [current.pages[0].pageId], kind: 'teaching' },
    { id: 'lesson-unit-2', title: '口头练习', evidence: '请说说你的发现。', pageIds: [], kind: 'checkpoint' },
    { id: 'lesson-unit-3', title: '选择长度', evidence: '选择认识的长度。', pageIds: [current.pages[0].pageId], kind: 'quiz' },
  ];
  const instruction = '保留教案中的测验和口头练习。';
  let planningCalls = 0, rejectedReviews = 0;
  state.complete = async request => {
    if (request.system.startsWith('Analyze a supplied lesson plan')) {
      planningCalls++;
      const input = JSON.parse(request.messages[0].content);
      assert.equal(input.source, plan);
      assert.equal(input.instruction, instruction);
      assert.deepEqual(input.educationContext,educationContext);
      assert.deepEqual(input.pages.map(p => p.pageId), current.pages.map(p => p.pageId));
      if (planningCalls === 2) assert.match(input.repair.error, /exact quote from page/);
      assert.ok(planningCalls <= 2, 'adoption must reuse the validated preview');
      const evidence = planningCalls === 1 ? '模型捏造的页面引文' : input.pages[0].text.trim().split('\n')[0];
      assert.ok(evidence);
      return { text: JSON.stringify({ units: units.map(({ id, pageIds, ...unit }) => ({ ...unit,
        mappings: pageIds.map(pageId => ({ pageId, evidence })) })) }) };
    }
    const input = JSON.parse(request.messages[0].content);
    assert.equal(input.activityPage.independent, true);
    if (input.response.answerIndices[0] === 1) {
      rejectedReviews++;
      return { text: JSON.stringify({valid:false,fields:['response.answerIndices'],reason:'The chosen answer is not backed by the source.'}) };
    }
    return { text: '{"valid":true,"reason":""}' };
  };
  const planArgs = { sourceSha256: current.sourceSha256, instruction, lessonPlan: { sourceId: digest(plan) } };
  await assert.rejects(tool('plan', { ...planArgs, apply: true }), /先.*预览/u);
  const mapping = await tool('plan', { ...planArgs, apply: false });
  assert.equal(mapping.preview, true);
  assert.deepEqual(mapping.enrichment.plan.units, units);
  assert.equal((await tool('context', {})).enrichment.plan, undefined);
  await assert.rejects(tool('plan', { ...planArgs, instruction: '其他匹配要求', apply: true }), /先.*预览/u);
  const adopted = await tool('plan', { ...planArgs, apply: true });
  assert.equal(adopted.saved, true);
  assert.deepEqual(adopted.enrichment.plan.units, mapping.enrichment.plan.units);
  assert.equal((await tool('plan', { ...planArgs, apply: true })).reused, true);
  assert.equal(planningCalls, 2);
  const insert = input => state.workflow.execute(sessionId, 'courseware_activity_insert', input, () => true);
  const after = await tool('context', {});
  assert.deepEqual(after.pages.map(p=>p.pageId),current.pages.map(p=>p.pageId));
  assert.equal(after.pages[1].silent,true);
  const oral = await insert({ sourceSha256: after.sourceSha256, unitId: units[1].id, afterPageId: after.pages[2].pageId,
    apply: true, question: '请说说你的发现。', response: { kind: 'discussion', options: [], answerIndices: [] },
    referenceAnswer: { summary: '我发现讲稿提到了 2.5 米。', keyPoints: ['2.5 米'] } });
  assert.equal(oral.saved, true);
  const reopened = await state.classroom.open({ sessionId });
  const finalScene = reopened.classroom.scenes.at(-1);
  assert.equal(finalScene.metadata.nativePageId, oral.pageId);
  assert.equal(finalScene.actions.find(action => action.type === 'interaction_checkpoint').referenceAnswer.summary, '我发现讲稿提到了 2.5 米。');
  const updated = await tool('context', {});
  const quiz = { sourceSha256: updated.sourceSha256, unitId: units[2].id, afterPageId: updated.pages[0].pageId,
    question: '今天认识的长度是 2.5 米吗？', response: { kind: 'judge', options: ['是', '否'], answerIndices: [0] },
    referenceAnswer: { summary: '今天认识了 2.5 米。', keyPoints: ['2.5 米'] } };
  await assert.rejects(insert({ ...quiz, apply: true, response: { ...quiz.response, answerIndices: [1] } }), /not backed by the source/);
  assert.equal(rejectedReviews, 1);
  assert.equal((await insert({ ...quiz, apply: false })).preview, true);
  const inserted = await insert({ ...quiz, apply: true });
  assert.equal(inserted.saved, true);
  const savedQuiz = (await state.classroom.open({ sessionId })).classroom.scenes[1];
  assert.equal(savedQuiz.metadata.nativePageId, inserted.pageId);
  assert.equal(savedQuiz.type, 'quiz');
  assert.deepEqual(savedQuiz.content.questions[0].options.map(option => option.value), ['T', 'F']);
  assert.deepEqual(savedQuiz.content.questions[0].answer, ['T']);


});

test('scene approval checks owning durable Chat and journals its reference sheet across restart', async t => {
  process.env.DECKWISE_NEXT_MODEL_MODE = 'faux';
  t.after(() => delete process.env.DECKWISE_NEXT_MODEL_MODE);
  const directory = await mkdtemp(join(root, '.tools/results/stage-aware-scene-'));
  let app = await startServer({ port: 0, directory });
  t.after(() => app.close());
  const post = async (path, input, expected = 200) => {
    const response = await fetch(app.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  };
  const mockModels = () => {
    app.agents.auth.getCoursewarePrincipal = () => principal;
    app.agents.auth.coursewareMedia.getImageModels = async () => [
      { model: 'draw', supportsReferenceImage: true, imageOptions: { sizeKey:'size', resolutions:['1K'], customSize:{minPixels:921600,maxPixels:4624220,maxAspect:16,step:1,maxSide:8601} } },
      { model: 'scene-master', supportsReferenceImage: true },
    ];
    app.agents.auth.coursewareMedia.getLayerModels = async () => [];
  };
  mockModels();
  const { project } = await post('/api/project/create', { name: 'Scene references' });
  const { session } = await post('/api/session/create', { projectPath: project.path, taskType: 'scene' });
  const sessionId = session.id, bytes = image('red'), id = digest(bytes);
  const { files } = await post('/api/composer/paste', { sessionId, files: [{ name: 'fox.png', data: bytes.toString('base64'), mimeType: 'image/png' }] });
  const plan = { title: 'Forest', pages: [{ title: 'Fox', visualIntent: 'A fox in the forest', narration: 'This is a fox.', visibleText: ['Fox'], visualSettingIds: [id] }] };
  const path = join(project.path, '.deckwise-ppt/scenes', sessionId, 'plan.json');
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(plan));
  const sha256 = digest(JSON.stringify(plan));
  await post('/api/plan/approve', { sessionId, sha256 }, 400);
  await post('/api/chat/input', { sessionId, requestId: 'attach-setting', text: 'Use the attached fox as a reference.', attachments: files });
  let chat;
  for (let i = 0; i < 100; i++) {
    chat = await app.agents.state(sessionId);
    if (!chat.busy && chat.entries.some(entry => entry.role === 'assistant')) break;
    await delay(25);
  }
  assert.equal(chat.busy, false);
  assert.equal((await (await fetch(app.url + '/api/workflow?id=' + sessionId)).json()).visualSettingNames[id], 'fox.png');
  const workflow = (await app.agents.get(sessionId)).workflow;
  let reviewedTypes;
  workflow.checkPresentationCounts = async types => { reviewedTypes = types; };
  const { plan: approved } = await post('/api/plan/approve', { sessionId, sha256 });
  assert.deepEqual(reviewedTypes, ['slide']);
  assert.equal(approved.approvedSha256, sha256);
  const args = { planSha256: sha256, pageId: 'scene-001', target: { kind: 'visualMaster' } };
  const prepared = await post('/api/scene', { sessionId, action: 'prepare', args });
  assert.equal(prepared.model, 'scene-master');
  const sceneState = await app.agents.get(sessionId);
  assert.equal(sceneState.images.layerFallback, sceneState.workflow.generation.layerFallback);
  const relay = t.mock.method(app.agents.auth.coursewareMedia.magicLayers, 'split', async input => {
    assert.equal(input.image, bytes);
    assert.equal(input.key, prepared.intentId);
    assert.equal(typeof input.plan, 'function');
    throw new Error('test relay reached');
  });
  await assert.rejects(sceneState.images.layerFallback({ bytes, key: prepared.intentId }), /test relay reached/);
  relay.mock.restore();
  const recovered = await sceneState.workflow.execute(sessionId, 'courseware_scene_image_refresh', {}, () => true);
  assert.equal(recovered.image.intentId, prepared.intentId);
  assert.equal(recovered.requiresGeneration, true);
  const stored = await app.core.call('courseware.sceneImage.reference.get', { sessionId, principalKey: principal.key, intentId: prepared.intentId });
  assert.equal(stored.intent.settingSheet, true);
  const sheet = await readFile(stored.path);
  assert.equal(digest(sheet), stored.intent.request.referenceImage.sha256);
  assert.match(stored.intent.request.input, /fox\.png/);
  await app.close();
  app = await startServer({ port: 0, directory });
  mockModels();
  const resumed = await post('/api/scene', { sessionId, action: 'prepare', args });
  assert.equal(resumed.intentId, prepared.intentId);
  const archiveCover = async (row, pixels) => {
    const scope = { sessionId, principalKey: principal.key, intentId: row.intentId };
    const { intent: begun } = await app.core.call('courseware.sceneImage.begin', scope);
    const taskRef = { taskId: row.intentId, idempotencyKey: begun.idempotencyKey, requestHash: begun.requestHash };
    await app.core.call('courseware.sceneImage.bind', { ...scope, taskRef });
    const live = await app.agents.get(sessionId);
    const imagePrototype = Object.getPrototypeOf(live.images);
    const originalStatus = imagePrototype.status;
    try {
      imagePrototype.status = async () => ({...row,phase:'submitted',task:{state:'ready',feeState:'settled'}});
      const refreshed = await live.workflow.execute(sessionId,'courseware_scene_image_refresh',{intentId:row.intentId,waitForUpdate:true},()=>true);
      assert.equal(refreshed.nextTool,'courseware_scene_image_advance');
      assert.equal(refreshed.nextArgs.intentId,row.intentId);
    } finally { imagePrototype.status = originalStatus; }
    await app.core.call('courseware.sceneImage.asset.stage', { ...scope,
      asset: { taskRef, sha256: digest(pixels), mimeType: 'image/png', byteLength: pixels.length, width: 12, height: 12 },
      bytesBase64: pixels.toString('base64') });
  };
  await archiveCover(resumed, bytes);
  const { workflow: resumedWorkflow, images: resumedImages } = await app.agents.get(sessionId);
  const readWorkflow = () => resumedWorkflow.execute(sessionId, 'courseware_workflow_get', {}, () => true);
  assert.equal((await readWorkflow()).requiresHumanSelection, true);
  const setModel = model => post('/api/rpc', { method:'settings.set', params:{defaultSceneMasterModel:model} });
  assert.deepEqual((await post('/api/scene/master-models', {})).map(item=>item.model), ['draw','scene-master']);
  await setModel('unpublished');
  const unavailable = await post('/api/scene', { sessionId, action:'prepare', args }, 400);
  assert.match(unavailable.error, /unpublished.*不可用/);
  await setModel('draw');
  const explicit = await post('/api/scene', { sessionId, action:'prepare', args:{...args, model:'scene-master'} });
  assert.equal(explicit.intentId, resumed.intentId);
  const routeCalls = [];
  app.agents.auth.coursewareMedia.resolveScenePool = async (kind, key) => {
    assert.match(key, /^[a-f0-9]{64}$/);
    routeCalls.push([kind, key]);
    return kind === 'image' ? 'draw' : 'mxapi-layers-flash';
  };
  await setModel('@pool');
  const replacement = await post('/api/scene', { sessionId, action: 'prepare', args: { ...args, instructions: 'Change to watercolor' } });
  assert.equal(routeCalls[0][0], 'image');
  assert.equal(replacement.model, 'draw');
  const { intent: draw } = await app.core.call('courseware.sceneImage.get', {sessionId, principalKey:principal.key,intentId:replacement.intentId});
  assert.deepEqual(draw.request.parameters, { size:'1280x800' });
  assert.notEqual(replacement.intentId, resumed.intentId);
  assert.equal((await readWorkflow()).requiresHumanSelection, false);
  const staleAdoption = await post('/api/scene', { sessionId, action: 'adopt',
    args: { intentId: resumed.intentId, expectedSelectedIntentId: null } }, 400);
  assert.match(staleAdoption.error, /Newer cover image exists/);
  await assert.rejects(resumedWorkflow.execute(sessionId, 'courseware_scene_image_refresh',
    { intentId: resumed.intentId }, () => true), /Newer cover image exists/);
  const replacementImage = image('blue');
  await archiveCover(replacement, replacementImage);
  assert.equal((await readWorkflow()).requiresHumanSelection, true);
  resumedImages.reviewMaster = async ({ image }) => assert.equal(image.sha256, digest(replacementImage));
  let finishReview, reviews = 0;
  const reviewFinished = new Promise(resolve => { finishReview = resolve; });
  resumedImages.reviewMaster = async ({ image }) => {
    reviews++;
    assert.equal(image.sha256, digest(replacementImage));
    await reviewFinished;
  };
  let refreshReviews = 0;
  const savedReviewer = resumedWorkflow.generation.reviewMaster;
  resumedWorkflow.generation.reviewMaster = async () => { refreshReviews++; };
  for (let i=0; i<8; i++) {
    const snapshot = await resumedWorkflow.execute(sessionId,'courseware_scene_image_refresh',{intentId:replacement.intentId},()=>true);
    assert.equal(snapshot.image.asset.sha256,digest(replacementImage));
  }
  assert.equal(refreshReviews,0);
  resumedWorkflow.generation.reviewMaster = savedReviewer;
  const adoptionInput = { sessionId, action: 'adoptStart',
    args: { intentId: replacement.intentId, expectedSelectedIntentId: null, requestId: 'cover-review-1' } };
  const started = await post('/api/scene', adoptionInput);
  assert.equal(started.requestId, 'cover-review-1');
  assert.deepEqual(await post('/api/scene', adoptionInput), started);
  assert.deepEqual(await post('/api/scene', { sessionId, action: 'adoptStatus', args: started }), { pending: true });
  await post('/api/scene', { sessionId, action: 'adoptStatus', args: { requestId: 'unknown' } }, 400);
  finishReview();
  let status;
  for (let i = 0; i < 100; i++) {
    status = await post('/api/scene', { sessionId, action: 'adoptStatus', args: started });
    if (!status.pending) break;
    await delay(10);
  }
  assert.equal(status.pending, false);
  assert.equal(reviews, 1);
  const selected = status.result;
  assert.deepEqual(selected.filter(row => row.selected).map(row => row.intentId), [replacement.intentId]);
  assert.equal((await readWorkflow()).styleConfirmed, true);
  const manual = await post('/api/scene', { sessionId, action: 'prepare', args: {
    ...args, replacementImageIds: [id], instructions: 'Redraw only the first page using the uploaded fox',
  } });
  assert.equal(manual.manualSelection, true);
  assert.notEqual(manual.intentId, replacement.intentId);
  const manualImage = image('purple');
  await archiveCover(manual, manualImage);
  const manualRefresh = await resumedWorkflow.execute(sessionId,'courseware_scene_image_refresh',{intentId:manual.intentId},()=>true);
  assert.equal(manualRefresh.requiresHumanSelection,true);
  const beforeAdoption = await resumedImages.list({sessionId});
  assert.deepEqual(beforeAdoption.filter(row=>row.selected).map(row=>row.intentId),[replacement.intentId]);
  resumedImages.reviewMaster = async ({image}) => assert.equal(image.sha256,digest(manualImage));
  const adopted = await post('/api/scene', {sessionId,action:'adopt',
    args:{intentId:manual.intentId,expectedSelectedIntentId:replacement.intentId}});
  assert.deepEqual(adopted.filter(row=>row.selected).map(row=>row.intentId),[manual.intentId]);
  assert.deepEqual(routeCalls[0], routeCalls[1]);
  app.agents.auth.coursewareMedia.getLayerModels = async () => [{model:'mxapi-layers-flash', supportsReferenceImage:true}, {model:'scene-layers', supportsReferenceImage:true}];
  assert.deepEqual((await post('/api/scene/layer-models', {})).map(item=>item.model), ['mxapi-layers-flash','scene-layers']);
  const layerArgs = {...args, target:{kind:'cleanPlate'}, referenceIntentId:manual.intentId};
  const layer = await post('/api/scene', { sessionId, action:'prepare', args:layerArgs });
  assert.equal(layer.model, 'scene-layers');
  const oldScope = {sessionId, principalKey:principal.key, intentId:layer.intentId};
  const {intent:oldRequest} = await app.core.call('courseware.sceneImage.begin', oldScope);
  const oldRef = {taskId:'old-layer-task', idempotencyKey:oldRequest.idempotencyKey, requestHash:oldRequest.requestHash};
  await app.core.call('courseware.sceneImage.bind', {...oldScope, taskRef:oldRef});
  const mediaClient = app.agents.auth.coursewareMedia;
  let oldTask = { ...oldRef, kind:'image-layers', model:'scene-layers', state:'running', feeState:'pending', actualPoints:null };
  mediaClient.getImage = async ref => { assert.deepEqual(ref, oldRef); return oldTask; };
  const oldMagic = t.mock.method(mediaClient.magicLayers, 'split', async input => {
    assert.equal(input.key, oldRef.idempotencyKey);
    throw Error('COURSEWARE_MAGICLAYERS_INCOMPLETE');
  });
  const advance = input => resumedWorkflow.execute(sessionId, 'courseware_scene_image_advance', input, () => true);
  await assert.rejects(advance({intentId:layer.intentId, retryFailed:true}), /CONFIRMED_TERMINAL_FAILURE/);
  oldTask = {...oldTask,state:'failed',feeState:'released',actualPoints:0,errorCode:'UPSTREAM_HTTP_429'};
  await assert.rejects(advance({intentId:layer.intentId}), /COURSEWARE_MAGICLAYERS_INCOMPLETE/);
  assert.equal(oldMagic.mock.callCount(), 1);
  await post('/api/rpc', {method:'settings.set', params:{defaultSceneLayerModel:'@pool'}});
  mediaClient.getImageQuote = async (model, _signal, kind) => {
    assert.equal(model,'mxapi-layers-flash');
    assert.equal(kind,'image-layers');
    return {model, kind, maxChars:4000, maxPoints:3, expiresAt:new Date(Date.now()+30_000).toISOString()};
  };
  const submission = t.mock.method(mediaClient,'submitConfirmedImage',async (key, request, _quote, _signal, _projectId, _check, admit)=>{
    assert.equal(request.model, 'mxapi-layers-flash');
    assert.notEqual(key, oldRef.idempotencyKey);
    assert.equal(request.referenceImage.sha256, oldRequest.request.referenceImage.sha256);
    assert.equal(request.referenceImage.mimeType, 'image/png');
    assert.deepEqual(Buffer.from(request.referenceImage.bytesBase64, 'base64'), manualImage);
    await admit();
    const items = await app.core.call('courseware.sceneImage.list', {sessionId,principalKey:principal.key});
    const {intent} = items.intents.find(row=>row.intent.idempotencyKey===key);
    return {taskId:'new-layer-task', idempotencyKey:key, requestHash:intent.requestHash, model:request.model,
      kind:'image-layers', state:'submitted', feeState:'reserved', actualPoints:null};
  });
  const retry = (await advance({intentId:layer.intentId,retryFailed:true})).image;
  assert.equal(retry.model, 'mxapi-layers-flash');
  assert.notEqual(retry.intentId, layer.intentId);
  assert.equal(retry.referenceImage.intentId, manual.intentId);
  assert.equal(routeCalls.at(-1)[0], 'image-layers');
  assert.notEqual(routeCalls.at(-1)[1], routeCalls[0][1]);
  assert.equal((await app.core.call('courseware.sceneImage.get', oldScope)).intent.taskRef.taskId, oldRef.taskId);
  await assert.rejects(advance({intentId:layer.intentId,retryFailed:true}), /No current saved image/);
  assert.equal(oldMagic.mock.callCount(), 1);
  assert.equal(submission.mock.callCount(), 1);
  await post('/api/rpc', {method:'settings.set', params:{defaultSceneLayerModel:'mxapi-layers-flash'}});
  assert.equal((await post('/api/scene', { sessionId, action:'prepare', args:layerArgs })).intentId, retry.intentId);
  const retired = await post('/api/scene', {sessionId, action:'prepare', args:{...args, model:'scene-master', instructions:'Alternate cover'}});
  assert.equal(retired.model,'scene-master');
  const masterScope = {sessionId, principalKey:principal.key, intentId:retired.intentId};
  const {intent:oldMaster} = await app.core.call('courseware.sceneImage.begin', masterScope);
  const masterRef = {taskId:'retired-master-task', idempotencyKey:oldMaster.idempotencyKey, requestHash:oldMaster.requestHash};
  await app.core.call('courseware.sceneImage.bind', {...masterScope, taskRef:masterRef});
  mediaClient.getImage = async ref => {
    assert.deepEqual(ref, masterRef);
    return {...ref, kind:'image', model:'scene-master', state:'failed', feeState:'released', actualPoints:0};
  };
  mediaClient.getImageModels = async () => [{model:'draw', supportsReferenceImage:true, imageOptions:{sizeKey:'size',resolutions:['1K']}}];
  await post('/api/rpc', {method:'settings.set', params:{defaultSceneMasterModel:'draw'}});
  mediaClient.getImageQuote = async (model, _signal, kind) => ({model, kind, maxChars:4000, maxPoints:3, expiresAt:new Date(Date.now()+30_000).toISOString()});
  submission.mock.mockImplementation(async (key, request, _quote, _signal, _projectId, _check, admit) => {
    assert.equal(request.model, 'draw');
    assert.equal(request.input, oldMaster.request.input);
    assert.equal(request.referenceImage.sha256, oldMaster.request.referenceImage.sha256);
    assert.notEqual(key, masterRef.idempotencyKey);
    await admit();
    const {intents} = await app.core.call('courseware.sceneImage.list',{sessionId,principalKey:principal.key});
    const {intent} = intents.find(row=>row.intent.idempotencyKey===key);
    return {taskId:'replacement-master', idempotencyKey:key, requestHash:intent.requestHash, model:request.model,
      kind:'image', state:'submitted', feeState:'reserved', actualPoints:null};
  });
  const masterRetry = (await advance({intentId:retired.intentId, retryFailed:true})).image;
  assert.equal(masterRetry.model,'draw');
  assert.notEqual(masterRetry.intentId,retired.intentId);
  assert.equal((await app.core.call('courseware.sceneImage.get',masterScope)).intent.taskRef.taskId, masterRef.taskId);
  const sceneStateAfterRestart=await app.agents.get(sessionId);
  app.agents.auth.coursewareMedia.getImageModels = async () => { throw Error('Image model catalog unavailable'); };
  await sceneStateAfterRestart.changeSceneBackground({planSha256:sha256,pageId:args.pageId,imageId:id,expected:null},()=>true);
  const backgroundRequest={sessionId,args:{planSha256:sha256,pageId:args.pageId}};
  const background=await post('/api/scene',{...backgroundRequest,action:'background'});
  assert.equal(background.selected.id,id);
  assert.match(background.preview,/^data:image\/png;base64,/);
  await post('/api/scene',{...backgroundRequest,action:'undoBackground',args:{...backgroundRequest.args,expected:id}});
  assert.equal((await post('/api/scene',{...backgroundRequest,action:'background'})).selected,null);
  const { session: plain } = await post('/api/session/create', { projectPath: project.path, taskType: 'plain' });
  const { files: plainFiles } = await post('/api/composer/paste', { sessionId: plain.id, files: [{ name: 'fox.png', data: bytes.toString('base64'), mimeType: 'image/png' }] });
  await post('/api/chat/input', { sessionId: plain.id, requestId: 'attach-plain-setting', text: 'Use the attached fox for the illustration.', attachments: plainFiles });
  const plainState = await app.agents.get(plain.id);
  for (let i = 0; i < 100; i++) {
    const current = await app.agents.state(plain.id);
    if (!current.busy && current.entries.some(entry => entry.role === 'assistant')) break;
    await delay(25);
  }
  const { references } = await plainState.workflow.execute(plain.id, 'courseware_workflow_get', { visualSettingIds: [id] }, () => true);
  assert.equal(references[0].name, 'fox.png');
  assert.match(references[0].path, /visual-settings\/.*\.png$/);
  assert.deepEqual(await readFile(references[0].path), bytes);
});

test('desktop asks the gateway for one concrete pool alias before quoting', async () => {
  const { DesktopAuthSession } = await import('./domain.mjs');
  const media = new DesktopAuthSession({ dataDir:root, log() {} }).coursewareMedia;
  const principal = {}, key = 'a'.repeat(64);
  let result = {code:200, data:{model:'mxapi-layers-draw-5-5'}};
  Object.assign(media.options, {
    getPrincipal:() => principal, resolveAccessToken:async () => 'test-token',
    fetch:async (url, init) => {
      assert.ok(url.endsWith('/courseware/media/models?kind=image-layers'));
      assert.equal(init.headers.get('x-courseware-scene-route'), key);
      return Response.json(result);
    },
  });
  assert.equal(await media.resolveScenePool('image-layers', key), result.data.model);
  result = {code:46003};
  await assert.rejects(media.resolveScenePool('image-layers', key), /至少一个已发布的分层模型/);
  result = {code:200, data:[{model:'old-catalog'}]};
  await assert.rejects(media.resolveScenePool('image-layers', key), /网关未返回场景模型池成员/);
});

test('desktop downloads a generated image with no ledger receipt yet', async () => {
  const { DesktopAuthSession } = await import('./domain.mjs');
  const bytes = image('blue');
  const ref = { taskId: 'gw-deferred', idempotencyKey: 'deferred', requestHash: 'a'.repeat(64) };
  const path = `/courseware/media/tasks/${ref.taskId}`;
  const task = {
    ...ref, version: 'courseware-media-v1', state: 'ready', kind: 'image', model: 'illustration',
    reservedPoints: 0, maxPoints: 2, feeState: 'pending', actualPoints: null, receiptId: null, errorCode: null,
    assetRef: { assetId: 'generated-image', mime: 'image/png', byteLength: bytes.length,
      sha256: digest(bytes), width: 12, height: 12, downloadPath: path + '/asset' },
  };
  const auth = new DesktopAuthSession({ dataDir: root, log() {} });
  const media = auth.coursewareMedia;
  const principal = {};
  Object.assign(media.options, {
    getPrincipal: () => principal,
    resolveAccessToken: async () => 'test-token',
    fetch: async (url, init) => {
      assert.equal(init.headers.get('x-courseware-asset-readiness'), 'independent');
      if (url.endsWith(path + '/asset')) return new Response(bytes, { headers: { 'content-type': 'image/png' } });
      assert.ok(url.endsWith(path));
      return Response.json({ code: 200, data: task });
    },
  });
  const result = await media.downloadImage(ref);
  assert.equal(result.task.feeState, 'pending');
  assert.equal(result.task.receiptId, null);
  assert.deepEqual(result.bytes, bytes);
  task.receiptId = `courseware-media:${ref.taskId}`;
  await assert.rejects(media.getImage(ref), /COURSEWARE_MEDIA_INVALID_RESPONSE/);
});

test('editor image quotes submit at most once and remain bound to the original page', async () => {
  let submissions = 0, insertions = 0;
  const bytes = image('blue');
  let target = { documentId: 'deck', projectId: 'project', sessionId: 'editor', page: 1, editGeneration: 2, readOnly: false };
  const task = { state: 'ready', taskId: 'gw-task', idempotencyKey: 'intent', requestHash: 'b'.repeat(64), assetRef: null, imageUrl: 'https://images.example.com/slide.png' };
  const handler = createEditorImageHandler({
    getCoursewarePrincipal: () => principal,
    coursewareMedia: {
      getImageModels: async () => [{ model: 'illustration', supportsReferenceImage: true }],
      getImageQuote: async () => ({ maxChars: 100, maxPoints: 2, expiresAt: new Date(Date.now() + 60000).toISOString() }),
      submitConfirmedImage: async () => { submissions++; return task; },
      getImage: async () => task,
      downloadImage: async () => ({ task: { ...task, assetRef: { mime: 'image/png', byteLength: bytes.length } }, bytes }),
    },
  }, async () => target, () => 'active-chat');
  const { id } = await handler('editor-image:quote', { model: 'illustration', prompt: 'Blue bird', placement: 'replace' }, target);
  await assert.rejects(handler('editor-image:status', { id }, target), /Confirm/);
  await handler('editor-image:submit', { id }, target);
  await handler('editor-image:submit', { id }, target);
  assert.equal(submissions, 1);
  const alternative = await handler('editor-image:quote', { model: 'illustration', prompt: 'Blue butterfly', placement: 'replace' }, target);
  assert.notEqual(alternative.id, id);
  assert.equal((await handler('editor-image:status', { id }, target)).state, 'ready');
  await handler('editor-image:insert', { id }, target, async (result, placement) => { assert.match(result.image, /^data:image\/png/); assert.equal(placement, 'replace'); insertions++; });
  await assert.rejects(handler('editor-image:insert', { id }, target, async () => assert.fail('duplicate insertion')), /already/);
  target = { ...target, page: 2 };
  await assert.rejects(handler('editor-image:status', { id }, target), /expired/);
  assert.equal(insertions, 1);
});

test('scene plan submission and approval count project challenges separately from oral interactions', async t => {
  const directory = await mkdtemp(join(root, '.tools/results/scene-plan-counts-'));
  const app = await startServer({ port: 0, directory });
  t.after(() => app.close());
  const post = async (path, input) => {
    const response = await fetch(app.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  };
  const { project } = await post('/api/project/create', { name: 'Scene page limits' });
  const { session: { id: sessionId } } = await post('/api/session/create', { projectPath: project.path, taskType: 'scene' });
  const plan = { title: 'Compare leaf shapes', pages: ['interactive', 'pbl'].map(pageType => ({
    title: pageType, visualIntent: 'Standalone activity', narration: '', visibleText: [],
    teaching: { pageType, phase: 'practice', objective: 'Compare two leaves', durationSeconds: 30, requiredObjects: [],
      question: { text: 'How are two leaves alike?', response: { kind: pageType === 'pbl' ? 'pbl' : 'discussion', options: [], answerIndices: [] } } },
  })) };
  const path = join(project.path, '.deckwise-ppt/scenes', sessionId, 'plan.json');
  await mkdir(dirname(path), { recursive: true });
  const data = JSON.stringify(plan);
  await writeFile(path, data);
  const { workflow } = await app.agents.get(sessionId);
  const counts = [];
  workflow.checkPresentationCounts = async types => { counts.push(types); };
  await workflow.execute(sessionId, 'courseware_scene_plan_submit', {}, () => true);
  await post('/api/plan/approve', { sessionId, sha256: digest(data) });
  assert.deepEqual(counts, [['interactive', 'pbl'], ['interactive', 'pbl']]);
});

test('scene submission and desktop approval both preserve Quiz and oral practice', async t => {
  process.env.DECKWISE_NEXT_MODEL_MODE = 'faux';
  t.after(() => delete process.env.DECKWISE_NEXT_MODEL_MODE);
  const directory = await mkdtemp(join(root, '.tools/results/native-scene-quiz-'));
  const app = await startServer({ port: 0, directory });
  t.after(() => app.close());
  app.agents.auth.getCoursewarePrincipal = () => principal;
  const post = async (path, input) => {
    const response = await fetch(app.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  };
  const { project } = await post('/api/project/create', { name: 'Scene Quiz' });
  const { session } = await post('/api/session/create', { projectPath: project.path, taskType: 'scene' });
  const sessionId = session.id;
  const plan = { title: 'Forest quiz', pages: [{ title: 'Fox quiz', visualIntent: 'Quiz template', narration: '', visibleText: [],
    teaching: { pageType: 'quiz', phase: 'practice', objective: 'Identify a fox', durationSeconds: 30, requiredObjects: [] },
    quiz: { type: 'quiz', interactionMode: 'classroom_instant_feedback', questions: [{ id: 'fox-q', type: 'single', question: 'Who lives in the forest?',
      options: [{ value: 'A', label: 'A fox' }, { value: 'B', label: 'A whale' }], answer: ['A'], analysis: 'A fox lives in the forest.' }] } }] };
  plan.pages.push({ title: 'Say it aloud', visualIntent: 'Oral practice template', narration: '', visibleText: [],
    teaching: { pageType: 'interactive', phase: 'practice', objective: 'Say a full sentence', durationSeconds: 45, requiredObjects: [],
      question: { text: 'What can you see?', response: { kind: 'practice', options: [], answerIndices: [] }, referenceAnswer: { summary: 'I can see a fox.', keyPoints: ['fox'] } } } });
  const body = title => ({ title, visualIntent: 'Draw a forest habitat', narration: 'Foxes live in forests.', visibleText: ['Forest'],
    teaching: { pageType: 'slide', phase: 'explore', objective: title, durationSeconds: 30, requiredObjects: [] } });
  plan.bodyPageLimit = 2;
  plan.pages.unshift(body('Forest habitats'));
  plan.pages.push(body('Review habitats'));
  const draft = join(project.path, '.deckwise-ppt/scenes', sessionId, 'plan.json');
  await mkdir(dirname(draft), { recursive: true });
  await writeFile(draft, JSON.stringify(plan));
  const state = await app.agents.get(sessionId);
  const submit = () => state.workflow.execute(sessionId, 'courseware_scene_plan_submit', {}, () => true);
  const quiz = plan.pages[1].quiz;
  quiz.questions[0].answer = ['C'];
  await writeFile(draft, JSON.stringify(plan));
  await assert.rejects(submit(), /invalid stable options or answer values/);
  quiz.questions[0].answer = ['A'];
  const teaching = plan.pages[1].teaching;
  delete plan.pages[1].teaching;
  await writeFile(draft, JSON.stringify(plan));
  await assert.rejects(submit(), /pageType=quiz and independent MAIC quiz content/);
  plan.pages[1].teaching = teaching;
  const data = JSON.stringify(plan);
  await writeFile(draft, data);
  const submitted = await submit();
  assert.equal(submitted.awaitingPlanApproval, true);
  assert.deepEqual(submitted.plan.pages.map(page => page.teaching.pageType), ['slide', 'quiz', 'interactive', 'slide']);
  const { plan: approved } = await post('/api/plan/approve', { sessionId, sha256: digest(data) });
  assert.deepEqual(approved.pages[1].quiz, quiz);
  assert.equal(approved.pages[2].teaching.question.response.kind, 'practice');
  const visuals = approved.pages.filter(page => page.teaching.pageType === 'slide').map(page => {
    const images = ['green', 'white', 'orange'].map((color, index) => {
      const bytes = image(color);
      return { assetIds: [page.pageId + '-image-' + index], sha256: digest(bytes), width: 12, height: 12, bytes };
    });
    return { pageId: page.pageId, visualMasterAssetId: images[0].assetIds[0], cleanPlateAssetId: images[1].assetIds[0], images,
      foregroundPlacements: [{ assetId: images[2].assetIds[0], bboxPx: [100, 100, 300, 200], semanticRole: 'fox' }] };
  });
  const originalVisuals = structuredClone(visuals);
  const uploadedBackground = image('purple');
  visuals[1].background = { id: digest(uploadedBackground), bytes: uploadedBackground };
  const authoring = await import('../.tools/business/pptx-worker/authoring.mjs');
  const deck = await buildSceneCourseDeck({ sessionId, modelKey: 'unused', pages: approved.pages, visuals, canvas: { width: 1280, height: 800 } },
    () => assert.fail('Approved layers must compile without generating assessments via a model'), authoring);
  const pptx = await JSZip.loadAsync(deck.pptx);
  const quizXml = await pptx.file('ppt/slides/slide2.xml').async('string');
  assert.match(quizXml, /Who lives in the forest/);
  assert.match(quizXml, /A fox/);
  assert.doesNotMatch(quizXml, /A fox lives in the forest/);
  assert.deepEqual(deck.canonicalClassroom.scenes[1].content.questions[0].answer, ['A']);
  assert.equal(deck.canonicalClassroom.scenes[2].actions[0].type, 'interaction_checkpoint');
  const elements = index => deck.canonicalClassroom.scenes[index].content.canvas.elements;
  assert.equal(elements(0)[0].assetId, 'image-' + originalVisuals[0].images[1].sha256);
  assert.equal(elements(3)[0].assetId, 'image-' + digest(uploadedBackground));
  assert.equal(elements(3)[1].assetId, 'image-' + originalVisuals[1].images[2].sha256);
  assert.deepEqual([elements(3)[1].left, elements(3)[1].top, elements(3)[1].width, elements(3)[1].height], [100, 100, 300, 200]);
  assert.ok(!(await app.core.call('courseware.task.get',{sessionId})).task.generatedPath);
});

test('WordArt removes the black backdrop and rejects fully opaque artwork', async () => {
  const canvas = createCanvas(100,100), context = canvas.getContext('2d');
  context.fillStyle = 'black'; context.fillRect(0,0,100,100);
  context.fillStyle = 'orange'; context.fillRect(20,30,50,40);
  const result = await prepareGeneratedEditorImage(canvas.toBuffer('image/png'),'art');
  const bytes = Buffer.from(result.split(',')[1],'base64');
  assert.equal(bytes.readUInt32BE(16),66);
  assert.equal(bytes.readUInt32BE(20),56);
  await assert.rejects(() => prepareGeneratedEditorImage(image('orange'),'art'), /背景无法分离/);
});

test('PPT Master prepares Quiz and oral activity templates without exposing their answers', async t => {
  const directory = await mkdtemp(join(root, '.tools/results/presentation-assessment-'));
  const app = await startServer({ port: 0, directory });
  t.after(() => app.close());
  const workspace = join(directory, 'workspace');
  await mkdir(workspace);
  const sessionId = (await app.core.call('session.create', { projectPath: workspace, mode: 'agent' })).session.id;
  await app.core.call('courseware.task.set', { sessionId, taskType: 'plain', educationContext: { bodyPageLimit: 1 } });
  const state = await app.agents.get(sessionId), projectPath = join(workspace, '.deckwise-ppt/projects/forest');
  await mkdir(projectPath, { recursive: true });
  const args = { projectPath, canvas: { width: 960, height: 540 }, pages: [
    { pageNumber: 1, teaching: { pageType: 'slide', phase: 'explore', objective: 'Teach forest habitats', durationSeconds: 30, requiredObjects: [] } },
    { pageNumber: 2, teaching: { pageType: 'quiz', phase: 'review', objective: 'Check the habitat', durationSeconds: 30, requiredObjects: [] },
      quiz: { type: 'quiz', questions: [{ id: 'review', type: 'single', question: 'Which habitat is a forest?',
        options: [{ value: 'A', label: 'Among trees' }, { value: 'B', label: 'Deep undersea' }], answer: ['A'], analysis: 'Hidden answer explanation.' }] } },
  ] };
  const prepare = value => state.workflow.execute(sessionId, 'courseware_presentation_prepare', value, () => true);
  args.pages.push({pageNumber:3,teaching:{...args.pages[1].teaching,pageType:'interactive',
    question:{text:'Describe a forest habitat.',response:{kind:'discussion',options:[],answerIndices:[]},
      referenceAnswer:{summary:'Trees shelter animals.',keyPoints:['trees']}}}});
  state.workflow.checkPresentationCounts=async(types,prompts)=>{
    assert.deepEqual(types,['slide','quiz','interactive']);
    assert.deepEqual(prompts,[{pageNumber:3,question:'Describe a forest habitat.'}]);
  };
  const missingAnswer = structuredClone(args);
  delete missingAnswer.pages[1].quiz.questions[0].answer;
  await assert.rejects(prepare(missingAnswer), /objective Quiz needs at least two choices and a correct answer/);
  const prepared = await prepare(args);
  assert.deepEqual(prepared.files.map(item => item.generated), [false, true, true]);
  const svg = join(projectPath, prepared.files[1].path), text = await readFile(svg, 'utf8');
  assert.match(text, /Which habitat is a forest/);
  assert.match(text, /Among trees/);
  assert.match(text, /Deep undersea/);
  assert.doesNotMatch(text, /Hidden answer explanation/);
  const oral = await readFile(join(projectPath, prepared.files[2].path), 'utf8');
  assert.match(oral, /Describe a forest habitat/);
  assert.doesNotMatch(oral, /Trees shelter animals/);
  assert.deepEqual((await prepare(args)).files, prepared.files);
  await writeFile(svg, 'custom draft');
  await assert.rejects(prepare(args), /draft conflict/);
  assert.equal(await readFile(svg, 'utf8'), 'custom draft');
});

test('platform delivery journals a lost sync response and only publishes a synchronized classroom', async t => {
  const directory = await mkdtemp(join(root, '.tools/results/classroom-delivery-'));
  const app = await startServer({ port: 0, directory });
  t.after(() => app.close());
  const post = async (path, input, code = 200) => {
    const response = await fetch(app.url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
    const result = await response.json();
    assert.equal(response.status, code, JSON.stringify(result));
    return result;
  };
  const { project } = await post('/api/project/create', { name: 'Delivery' });
  const { session } = await post('/api/session/create', { projectPath: project.path, taskType: 'scene' });
  const sessionId = session.id;
  await app.core.call('courseware.classroom.create', { sessionId, classroom: {
    id: 'delivery', createdAt: new Date(0).toISOString(), stage: { id: 'delivery-stage', name: 'Silent review', createdAt: 0, updatedAt: 0 },
    scenes: [{ id: 'summary', stageId: 'delivery-stage', type: 'quiz', order: 0, title: 'Summary', actions: [], content: { type: 'quiz',
      questions: [{ id: 'review-q', type: 'short_answer', question: 'What did we learn?', answer: ['Foxes live in a forest.'] }] } }],
  } });
  let uploads = 0, operationId, published = false;
  let remote = { synced: false };
  app.agents.auth.getCoursewarePrincipal = () => principal;
  app.agents.auth.uploadCoursewareDelivery = async bytes => {
    uploads++;
    assert.equal(bytes.readUInt32LE(0), 0x04034b50);
    return { fileUrl: 'https://example.com/lesson.zip', packageHash: digest(bytes) };
  };
  app.agents.auth.coursewareDeliveryRequest = async (action, args) => {
    if (action === 'sync') {
      if (!operationId) {
        operationId = args.operationId;
        remote = { synced: true, courseId: 42, revisionId: 'r1', cloudRevisionId: 'r1', version: 1 };
        throw Error('connection closed after platform committed sync');
      }
      assert.equal(args.operationId, operationId);
    } else if (action === 'publish') {
      assert.equal(args.expectedRevisionId, 'r1');
      published = true;
      remote = { ...remote, publishedRevisionId: 'r1' };
    }
    return remote;
  };
  const deliver = (action, code = 200) => post('/api/classroom/delivery', { sessionId, action, ...(action === 'sync' ? { title: 'Silent review' } : {}) }, code);
  assert.match((await deliver('publish', 400)).error, /SYNC_REQUIRED/);
  assert.match((await deliver('sync', 400)).error, /connection closed/);
  assert.equal((await deliver('state')).pendingAction, 'sync');
  assert.equal((await deliver('sync')).dirty, false);
  assert.equal(uploads, 1);
  assert.equal((await deliver('publish')).publishedRevisionId, 'r1');
  assert.equal(published, true);
});
