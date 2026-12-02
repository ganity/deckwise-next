import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import * as preview from '../.tools/business/teaching-preview.mjs';

test('native oral playback accepts saved canonical answer and context metadata', () => {
  const question = { id: 'oral', type: 'interaction_checkpoint', checkpointId: 'oral',
    checkpointKind: 'chapter_summary', chapterId: 'chapter', chapterTitle: 'Fractions',
    question: 'Why must the parts be equal?', constraintPrompt: 'Collect an oral answer.',
    referenceAnswer: { summary: 'Equal parts define the same unit.', keyPoints: ['Equal parts'], label: 'Reference' },
    context: { chapterSummary: 'Fractions', sourceSceneIds: ['body'], sourceOutlineIds: ['outline'], keyTerms: ['quarter'] } };
  const before = structuredClone(question);
  const page = preview.createTeachingTimelinePreview({ pageId: 'page', nodes: [question],
    onMode() {}, onProgress() {}, onNode() {}, onError(error) { throw error; }, onComplete() {} });
  page.dispose();
  assert.deepEqual(question, before);
  assert.throws(() => preview.createTeachingTimelinePreview({ pageId: 'page',
    nodes: [{ ...question, context: { ...question.context, keyTerms: [42] } }],
    onMode() {}, onProgress() {}, onNode() {}, onError() {}, onComplete() {} }));
});

test('native lesson pages reuse admitted audio and retry a blocked Quiz without replacing its source', async () => {
  let userGesture = true;
  const elements = [];
  const Audio = globalThis.Audio;
  globalThis.Audio = class extends EventTarget {
    src = '';
    paused = true;
    duration = 1;
    currentTime = 0;
    constructor() {
      super();
      elements.push(this);
    }
    async play() {
      if (!userGesture && !this.admitted) throw new DOMException('Gesture required', 'NotAllowedError');
      this.admitted = true;
      this.paused = false;
    }
    pause() { this.paused = true; }
    removeAttribute() { this.src = ''; }
    load() {}
  };
  const errors = [];
  const completed = [];
  const pages = [];
  try {
    // The lesson can begin with a silent page or await loading the first speaking page.
    preview.primeTeachingPlayback();
    await delay(20);
    userGesture = false;
    for (const pageId of ['first', 'second']) {
      const page = preview.createTeachingTimelinePreview({
        pageId,
        nodes: [{ id: pageId, type: 'speech', audioUrl: 'blob:' + pageId, text: pageId }],
        onMode() {}, onProgress() {}, onNode() {},
        onError: error => errors.push(error),
        onComplete: () => completed.push(pageId),
      });
      pages.push(page);
      page.start();
      await delay(20);
      assert.deepEqual(errors, []);
      assert.equal(elements.length, 1);
      assert.equal(elements[0].src, 'blob:' + pageId);
      elements[0].dispatchEvent(new Event('ended'));
      await delay(20);
      page.dispose();
    }
    assert.deepEqual(completed, ['first', 'second']);
    assert.equal(elements[0].src, '');

    elements[0].admitted = false;
    const modes = [];
    const quiz = preview.createTeachingTimelinePreview({
      pageId: 'quiz',
      nodes: [{ id: 'question-audio', type: 'speech', audioUrl: 'blob:question', text: '哪一项正确？' }],
      onMode: mode => modes.push(mode), onProgress() {}, onNode() {},
      onError: error => errors.push(error),
      onComplete: () => completed.push('quiz'),
    });
    pages.push(quiz);
    quiz.start();
    await delay(20);
    assert.equal(modes.at(-1), 'paused');
    assert.equal(errors.length, 1);
    assert.equal(errors[0].cause?.name, 'NotAllowedError');
    assert.match(errors[0].message, /手动继续或重试/u);
    userGesture = true;
    quiz.resume();
    userGesture = false;
    await delay(20);
    assert.equal(modes.at(-1), 'playing');
    assert.equal(elements.length, 1);
    assert.equal(elements[0].src, 'blob:question');
    elements[0].dispatchEvent(new Event('ended'));
    await delay(20);
    assert.deepEqual(completed, ['first', 'second', 'quiz']);
    assert.equal(errors.length, 1);
  } finally {
    for (const page of pages) page.dispose();
    globalThis.Audio = Audio;
  }
});
