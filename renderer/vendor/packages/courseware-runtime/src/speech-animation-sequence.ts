type SpeechAction = {
  id?: string;
  type: string;
  visualCues?: readonly { id?: string; trigger?: unknown; effect: { type: string; elementId?: string; effect?: string } }[];
};

/** Speech clocks run in order: an entrance may be followed by emphasis or an exit. */
export function speechAnimationConflict(actions: readonly SpeechAction[]) {
  const previous = new Map<string, { motion: string; actionId?: string; cueId?: string }>();
  for (const action of actions) {
    if (action.type !== 'speech') continue;
    const current = new Set<string>();
    for (const cue of action.visualCues ?? []) {
      const { effect, trigger } = cue;
      if (effect.type !== 'element_animation') continue;
      const id = effect.elementId, motion = effect.effect, prior = id ? previous.get(id) : undefined;
      if (!id || !motion || !['fadeIn', 'fadeOut', 'pulse', 'zoomIn', 'slideInLeft', 'slideInRight', 'gentleRotate'].includes(motion) ||
          current.has(id) && !trigger || prior && (!['pulse', 'gentleRotate', 'fadeOut'].includes(motion) || prior.motion === 'fadeOut'))
        return { actionId: action.id, cueId: cue.id, elementId: id, previousActionId: prior?.actionId, previousCueId: prior?.cueId };
      current.add(id);
      previous.set(id, { motion, actionId: action.id, cueId: cue.id });
    }
  }
}

export function validSpeechAnimationSequence(actions: readonly SpeechAction[]): boolean {
  return !speechAnimationConflict(actions);
}
