import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assertNativeCoursewareReady } from './domain.mjs';

const { project: fixture } = JSON.parse(await readFile(new URL('./host-core/packages/shared/src/courseware-contract.fixtures/accepted.json', import.meta.url)));
const view = () => ({ project: { ...structuredClone(fixture), pages: [{
  ...structuredClone(fixture.pages[0]), actions: [{ id: 'oral', type: 'interaction_checkpoint', checkpointKind: 'chapter_summary' }],
}] } });

test('a checkpoint on a body page cannot hide missing narration during delivery', () => {
  assert.throws(() => assertNativeCoursewareReady(view()), /NARRATION_MISSING/);
});

test('verified independent activity pages require no body narration or effects', () => {
  const input = view(), pageId = input.project.pages[0].pageId;
  assert.doesNotThrow(() => assertNativeCoursewareReady({ ...input, assessmentPageIds: [pageId] }));
  assert.doesNotThrow(() => assertNativeCoursewareReady({ ...input, teachingRequirements: [{
    pageId, teaching: { pageType: 'interactive', requiredEffects: [], requiredObjects: [] },
  }] }));
});

test('body narration beside an oral activity still requires its saved audio', () => {
  const input = view();
  input.project.pages[0].actions.unshift({ id: 'body-speech', type: 'speech', text: 'Explain the square.' });
  assert.throws(() => assertNativeCoursewareReady(input), /AUDIO_MISSING/);
});
