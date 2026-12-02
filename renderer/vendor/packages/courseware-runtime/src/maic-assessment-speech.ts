import type { MaicClassroom } from './maic-classroom';
import { interactionText } from './conversion/lib/courseware/ensure-maic-interaction-checkpoint';
import type { SpeechAction } from './maic-types/action';

/** All authoring routes share the same spoken question and audio invalidation rule. */
export function prepareMaicAssessmentSpeech(document: MaicClassroom): MaicClassroom {
  const next = structuredClone(document);
  for (const scene of next.scenes) {
    const actions = scene.actions ?? [];
    const targets = scene.content.type === 'quiz'
      ? [{ key: scene.id, text: scene.content.questions.map(q => q.question).join('\n\n'), before: 0 }]
      : actions.flatMap((action, index) => action.type === 'interaction_checkpoint' && action.checkpointKind === 'chapter_summary'
        ? [{ key: action.id, text: action.question, before: index }] : []);
    if (scene.content.type === 'slide' && targets.length) {
      for (const element of scene.content.canvas.elements) if (element.type === 'text') {
        const hint = interactionText(element);
        if (hint === '请思考后回答，课堂互动结束后将继续播放。')
          element.content = element.content.replace(hint, '请思考后说出你的答案。');
        if (hint === 'Think and answer. Your teacher will continue.')
          element.content = element.content.replace(hint, 'Think and share your answer.');
      }
    }
    const savedBindings = scene.metadata?.assessmentSpeechIds;
    const bindings: Record<string, string> = savedBindings && typeof savedBindings === 'object' && !Array.isArray(savedBindings)
      ? Object.fromEntries(Object.entries(savedBindings).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {};
    for (const [key, speechId] of Object.entries(bindings)) {
      if (targets.some(target => target.key === key)) continue;
      const index = actions.findIndex(action => action.type === 'speech' && action.id === speechId);
      if (index >= 0) actions.splice(index, 1);
      next.audioManifest = next.audioManifest?.filter(entry => entry.sceneId !== scene.id || entry.actionId !== speechId);
      delete bindings[key];
    }
    for (const target of targets.reverse()) {
      let speech = actions.find((action): action is SpeechAction => action.type === 'speech' && (action.id === bindings[target.key] || action.id === `${target.key}-question-tts`));
      if (!target.text.trim()) {
        if (speech) {
          const speechId = speech.id;
          actions.splice(actions.indexOf(speech), 1);
          next.audioManifest = next.audioManifest?.filter(entry => entry.sceneId !== scene.id || entry.actionId !== speechId);
        }
        delete bindings[target.key];
        continue;
      }
      if (scene.metadata?.independentAssessment || scene.content.type === 'quiz') {
        const before = scene.content.type === 'quiz' ? actions : actions.slice(0, actions.findIndex(action => action.id === target.key));
        const previous = before.findLastIndex(action => action.type === 'interaction_checkpoint');
        const readings = before.slice(previous + 1).filter((action): action is SpeechAction =>
          action.type === 'speech' && (action.text === target.text || action.text === speech?.text) && action.id !== speech?.id &&
          action.source === 'generated' && !Object.values(bindings).includes(action.id));
        if (!speech) speech = readings.shift();
        if (speech && readings.length) {
          // Keep the canonical voice before the thinking prompt, including when reopening an older classroom.
          const first = Math.min(actions.indexOf(speech), actions.indexOf(readings[0]));
          actions.splice(actions.indexOf(speech), 1);
          actions.splice(first, 0, speech);
          const obsolete = new Set(readings.map(reading => reading.id));
          for (let i = actions.length - 1; i >= 0; i--) {
            const action = actions[i];
            if (obsolete.has(action.id) || ('speechCue' in action && action.speechCue && obsolete.has(action.speechCue.speechActionId))) actions.splice(i, 1);
          }
          next.audioManifest = next.audioManifest?.filter(entry => entry.sceneId !== scene.id || !obsolete.has(entry.actionId));
        }
      }
      if (!speech) {
        const candidates = scene.content.type === 'quiz' ? actions : actions.slice(0, actions.findIndex(action => action.id === target.key)).slice(-1);
        speech = candidates.find((action): action is SpeechAction => action.type === 'speech' && action.text === target.text && !Object.values(bindings).includes(action.id));
      }
      if (!speech) {
        const id = `${target.key}-question-tts`;
        if (actions.some(action => action.id === id)) throw new Error("Question reading action ID already in use");
        speech = { id, type: 'speech', text: target.text };
        actions.splice(scene.content.type === 'quiz' ? 0 : actions.findIndex(action => action.id === target.key), 0, speech);
      }
      bindings[target.key] = speech.id;
      {
        const checkpointIndex = scene.content.type === 'quiz' ? 0 : actions.findIndex(action => action.id === target.key);
        const speechIndex = actions.indexOf(speech);
        if (speechIndex > checkpointIndex) { actions.splice(speechIndex, 1); actions.splice(checkpointIndex, 0, speech); }
      }
      if (speech.text !== target.text) {
        speech.text = target.text;
        delete speech.audioId; delete speech.audioUrl;
        next.audioManifest = next.audioManifest?.filter(entry => entry.sceneId !== scene.id || entry.actionId !== speech.id);
      }
    }
    for (const action of actions) if (action.type === 'speech' && Object.values(bindings).includes(action.id)) {
      delete action.speechCuePlans; delete action.pptxCue; delete action.pptxTimeline;
    }
    if (Object.keys(bindings).length || savedBindings) scene.metadata = { ...scene.metadata, assessmentSpeechIds: bindings };
    if (actions.length || scene.actions) scene.actions = actions;
  }
  return next;
}
