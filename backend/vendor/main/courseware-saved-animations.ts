import type { CoursewareProject } from '@pi-desktop/shared';
import type { NativeClassroomSeed } from './courseware-classroom-native';
import type { SavedCourseware } from './courseware-saved-narration';
import { commitSavedPptx } from './courseware-classroom-save';
import { sourceHash } from './courseware-source-files';
import { coursewareAuthoringUrl } from './courseware-runtime';
import type { NativeTeachingPackage } from './courseware-native-package';

/** Final speech adoption materializes native animations for every generation/import path. */
export async function persistSavedSpeechAnimations(saved: SavedCourseware, sessionId: string, assertCurrent: () => void,
  embedded?: { data: NativeTeachingPackage; pageNumbers: number[]; beforeCommit(outputSha256: string): Promise<void> }, bodyPageNumbers?: number[]) {
  const sourcePages = embedded?.data.pages ?? saved.project.pages;
  const included = bodyPageNumbers ? new Set(bodyPageNumbers) : undefined;
  if (included?.size === 0) return saved.project;
  const speeches = sourcePages.filter((_, index) => !included || included.has(index + 1)).flatMap(page => page.actions.filter(action => action.type === 'speech'));
  // Changing the PPTX hash while paid voice jobs are pending would invalidate their source.
  if (speeches.some(action => !action.audioAssetId)) return saved.project;
  const hasMotion = speeches.some(action => Array.isArray(action.visualCues) &&
    action.visualCues.some(cue => cue.effect.type === 'element_animation'));
  const authoring = coursewareAuthoringUrl();
  if (!hasMotion) {
    if (!authoring) return saved.project;
    const { hasManagedSpeechAnimations } = await import(/* @vite-ignore */ authoring) as typeof import('@pi-desktop/courseware-runtime/authoring');
    if (!await hasManagedSpeechAnimations(saved.bytes)) return saved.project;
  }
  const { host } = saved;
  await saved.check(); assertCurrent();
  const seed = await host.call<NativeClassroomSeed>('courseware.classroom.source', { sessionId, projectId: saved.project.projectId, jobId: saved.jobId });
  if (seed.project.source?.sha256 !== saved.project.source.sha256 || seed.project.teachingRevision !== saved.project.teachingRevision ||
      seed.ir.pages.length !== saved.project.pages.length || seed.mapping.pages.length !== saved.project.pages.length)
    throw new Error('Speech animation source changed; read the current saved course');
  if (!authoring) throw new Error('Installed native animation compiler is unavailable');
  const { syncSpeechAnimations } = await import(/* @vite-ignore */ authoring) as typeof import('@pi-desktop/courseware-runtime/authoring');
  const pages = saved.project.pages.map((page, index) => ({ actions: page.actions, objects: seed.ir.pages[index].elements.map(element => ({
    id: seed.mapping.pages[index].objects?.find(object => object.importElementId === element.id)?.objectId ?? element.id,
    ...(element.sourceShapeId ? { sourceShapeId: element.sourceShapeId } : { objectName: element.sourceObjectName ?? element.id }),
  })) }));
  const motionPages = embedded ? embedded.data.pages.map((page, index) => ({ actions: page.actions,
    objects: embedded.data.identity.pages[index].objects.map(object => ({ id: object.logicalId, sourceShapeId: object.sourceShapeId })),
  })) : pages;
  const result = await syncSpeechAnimations({ source: saved.bytes, pages: motionPages, pageNumbers: embedded?.pageNumbers ?? bodyPageNumbers });
  if (!result.changedPages.some(Boolean)) return saved.project;
  if (saved.project.pages.some((page, index) => result.changedPages[index] && (page.locked || embedded?.data.pages[index].locked)))
    throw new Error('Unlock the page before writing its native speech animations');
  const { session } = await host.call<{ session: { projectPath: string } }>('session.get', { id: sessionId, messageLimit: 1 });
  const { task } = await host.call<{ task: { importPath?: string; generatedPath?: string } }>('courseware.task.get', { sessionId });
  const sourcePath = task.importPath ?? task.generatedPath;
  if (!session?.projectPath || !sourcePath) throw new Error('Native speech animation workspace is unavailable');
  const pageTokens = saved.project.pages.map(page => page.pageId);
  const animationUnchanged = result.changedPages.map(changed => !changed);
  const lineage = {
    protocol: 'deckwise-office-page-lineage/2' as const,
    pageTokens, animationUnchanged,
    objects: seed.ir.pages.map((page, index) => {
      const shapes = new Map<string, string>();
      for (const element of page.elements) {
        if (element.sourceShapeId) shapes.set(element.sourceShapeId, element.sourceObjectName ?? '');
        for (const group of element.sourceGroupShapeIds ?? []) if (!shapes.has(group)) shapes.set(group, '');
      }
      return [...shapes].map(([shapeId, name]) => ({ name, shapeId, sourceShapeId: shapeId, sourcePageToken: pageTokens[index] }));
    }),
  };
  const bytes = Buffer.from(result.pptx);
  const outputSha256 = sourceHash(bytes);
  const commit = () => commitSavedPptx({ saved, sessionId, workspace: session.projectPath, sourcePath, bytes, assertCurrent, lineage });
  if (!embedded && saved.commitSpeechAnimations) {
    await saved.commitSpeechAnimations({ workspace: session.projectPath, path: sourcePath, sha256: saved.project.source.sha256, outputSha256 }, commit);
  } else {
    await embedded?.beforeCommit(outputSha256);
    await commit();
  }
  assertCurrent();
  return (await host.call<{ project: CoursewareProject }>('courseware.project.get', { sessionId, projectId: saved.project.projectId })).project;
}
