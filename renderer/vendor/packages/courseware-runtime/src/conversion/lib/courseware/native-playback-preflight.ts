import { fixedSlideSchema } from '../../../player/lib/courseware/load-fixed-build';
import { mapSlideIrToScenes } from '../import/mappers/import-ir-to-classroom';
import { playbackActions } from './playback-actions';
import { z } from 'zod';
import type { ImportWarning, SlideIR } from '../import/types';
import { fixedBuildInputSchema } from './fixed-build-input';
import { resolveSingleChildSpeechAnimations } from './native-animation-fallback';
import { projectPlaybackAnimations } from './playback-animations';
import { savedSourceObjectId } from '../import/pptx/saved-source-identity';
import { speechAnimationConflict } from '../../../speech-animation-sequence';
import { nativeMotionPreset } from '../../../generated-native-motion';

const identitySchema = z.object({ pages: z.array(z.object({ pageId: z.string(), objects: z.array(z.object({
  logicalId: z.string(), importElementId: z.string().optional(), sourceShapeId: z.string(), sourceObjectName: z.string().optional(),
})) })) });

/** Read-only generation preflight; no snapshot publication, provider requests or source edits. */
export function inspectNativePlayback(source: SlideIR, sha256: string, pages: unknown, identity: unknown) {
  const savedPages = z.array(z.object({ pageId: z.string(), actions: z.array(z.record(z.string(), z.unknown())) })).parse(pages);
  const teaching = fixedBuildInputSchema.shape.teaching.parse({ revision: sha256, sourceSha256: sha256,
    pages: savedPages.map(page => ({ ...page, actions: playbackActions(page.actions) })) });
  const identities = identitySchema.parse(identity);
  const ir = structuredClone(source);
  if (ir.pages.length !== teaching.pages.length || identities.pages.length !== teaching.pages.length) throw new Error('PAGE_BINDING_MISMATCH');
  const mapping = { revision: sha256, sourceSha256: sha256, pages: ir.pages.map((page, index) => {
    const saved = identities.pages[index];
    if (saved.pageId !== teaching.pages[index].pageId) throw new Error('PAGE_BINDING_MISMATCH');
    const objects = page.elements.map(element => {
      if (!element.sourceShapeId && /^pptx_fallback_(?:layout|master)_/.test(element.id))
        return { objectId: savedSourceObjectId(sha256, page.id, element.id).replace(/^object:/, 'inherited-'), importElementId: element.id };
      const matches = saved.objects.filter(object => object.sourceShapeId === element.sourceShapeId &&
        (object.importElementId === undefined || object.importElementId === element.id));
      if (matches.length !== 1) throw new Error(`OBJECT_BINDING_MISMATCH: page ${index + 1}, shape ${element.sourceShapeId}`);
      return { objectId: matches[0].logicalId, importElementId: element.id };
    });
    const groups = saved.objects.filter(object => page.elements.some(element => element.sourceGroupShapeIds?.includes(object.sourceShapeId)))
      .map(object => ({ objectId: object.logicalId, sourceShapeId: object.sourceShapeId }));
    return { pageId: saved.pageId, importPageId: page.id, objects, groups };
  }) };
  const diagnostics: ImportWarning[] = [...(ir.warnings ?? [])];
  const errors: Array<{ code: string; pageNumber: number; pageId: string; message: string; animationRepair?: { actionId: string; cueId: string; from: string; to: "pulse" } }> = diagnostics.filter(w => w.severity === 'error').map(w => ({
    code: w.code, pageNumber: w.pageIndex === undefined ? 0 : w.pageIndex + 1,
    pageId: w.pageIndex === undefined ? 'source' : teaching.pages[w.pageIndex]?.pageId ?? 'source', message: w.message,
  }));
  const scenes = mapSlideIrToScenes('preflight', ir);
  for (const [index, page] of teaching.pages.entries()) {
    let motionIssue: string | undefined;
    let animationRepair: typeof errors[number]["animationRepair"];
    try {
      const scene = scenes[index];
      if (scene.content.type !== 'slide' || !fixedSlideSchema.safeParse(scene.content.canvas).success) throw new Error('PACKAGE_SCHEMA_INVALID');
      const claimed = new Set<object>();
      const native = ir.pages[index].pptxAnimation?.steps.flatMap(step => step.items) ?? [];
      for (const action of page.actions) if (action.type === 'speech') for (const cue of action.visualCues ?? []) {
        const effect = cue.effect;
        if (effect.type !== 'element_animation' || cue.nativeAnimation || page.actions.some(action => action.type === 'native_animation')) continue;
        const shapeId = identities.pages[index].objects.find(object => object.logicalId === effect.elementId)?.sourceShapeId;
        if (!shapeId) continue; // Target validation below reports the more precise binding error.
        const target = ir.pages[index].elements.find(element => element.sourceShapeId === shapeId);
        const owners = new Set([shapeId, ...(target?.sourceGroupShapeIds ?? [])]);
        const preset = nativeMotionPreset(effect.effect);
        const candidates = native.filter(item => !claimed.has(item) && item.target && owners.has(item.target.shapeId) &&
          !item.target.paragraphIndexes && !item.target.characterRange &&
          preset && item.nativePreset?.class === preset.ooxmlClass && item.nativePreset.id === preset.presetId &&
          (item.nativePreset.subtype ?? 0) === preset.subtype);
        const duration = cue.endMs - cue.atMs;
        const mirror = candidates.find(item => item.startAtMs === cue.atMs && item.durationMs === duration);
        if (!mirror) {
          const actual = candidates[0];
          motionIssue = `第 ${index + 1} 页，讲解 ${action.id}，对象 ${effect.elementId} 的 ${effect.effect} 应在 ${cue.atMs} ms 开始、持续 ${duration} ms。` +
            (actual ? `PPT 中同类动画在 ${actual.startAtMs} ms 开始、持续 ${actual.durationMs} ms。` : 'PPT 中缺少对应的原生动画。') +
            '请同步并保存这条动画，沿用当前画面和配音。';
          throw new Error('NATIVE_SPEECH_ANIMATION_MISSING');
        }
        claimed.add(mirror);
      }
      resolveSingleChildSpeechAnimations({ mapping: { ...mapping, pages: [mapping.pages[index]] }, teaching: { ...teaching, pages: [page] } }, [ir.pages[index]]);
      const conflict = speechAnimationConflict(page.actions);
      if (conflict) {
        const owner = (id: string | undefined) => savedPages[index].actions.find(action => action.id === id);
        const target = identities.pages[index].objects.find(object => object.logicalId === conflict.elementId);
        const original = (id: string | undefined) => owner(id)?.visualCues;
        motionIssue = `第 ${index + 1} 页对象 ${conflict.elementId}（${target?.sourceObjectName ?? '组合图形的子对象'}）的动画冲突。` +
          `前一讲解 ${conflict.previousActionId}，当前讲解 ${conflict.actionId}。` +
          `组合图形入场也会使其子对象入场；后续强调请用 pulse，不要再次 fadeIn。保留讲稿和已生成语音。` +
          `原始动画：${JSON.stringify([original(conflict.previousActionId), original(conflict.actionId)])}`;
        const current = owner(conflict.actionId)?.visualCues as typeof page.actions[number]['visualCues'];
        const sourceCue = current?.find(cue => cue.id === conflict.cueId);
        const previous = page.actions.find(action => action.id === conflict.previousActionId)?.visualCues?.find(cue => cue.id === conflict.previousCueId);
        if (conflict.actionId && sourceCue && !sourceCue.nativeAnimation && sourceCue.effect.type === 'element_animation' &&
            ['fadeIn', 'zoomIn', 'slideInLeft', 'slideInRight'].includes(sourceCue.effect.effect) &&
            previous?.effect.type === 'element_animation' && previous.effect.effect !== 'fadeOut')
          animationRepair = { actionId: conflict.actionId, cueId: sourceCue.id, from: sourceCue.effect.effect, to: 'pulse' };
        throw new Error('ANIMATION_TARGET_CONFLICT');
      }
      projectPlaybackAnimations(ir.pages[index], page.actions, mapping.pages[index], sha256, diagnostics, index);
    } catch (error) {
      const code = error instanceof Error ? error.message : 'PLAYBACK_PREFLIGHT_FAILED';
      errors.push({ code, pageNumber: index + 1, pageId: page.pageId, message: motionIssue ?? `Page ${index + 1}: ${code}`, ...(animationRepair ? { animationRepair } : {}) });
    }
  }
  return { sourceSha256: sha256, ready: errors.length === 0, issues: errors, diagnostics };
}
