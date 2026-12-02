import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { MaicClassroom } from "@pi-desktop/courseware-runtime/node";
import type { CoursewareTeachingCoordinator } from "./courseware-teaching";
import type { PptEditorController } from "./ppt-editor";
import type { ClassroomView } from "./courseware-classroom";
import type { NativeClassroomSeed } from "./courseware-classroom-native";
import { adoptionRevision, sourceHash } from "./courseware-source-files";
import { jobIdFor, replaceSourceFile } from "./ppt-editor-files";
import { CoursewareNativeSave } from "./courseware-native-save";
import type { SavedCourseware } from "./courseware-saved-narration";
import { coursewareAuthoringUrl } from "./courseware-runtime";
import { readClassroomAsset } from "./courseware-classroom-assets";

export type ActivityInsert = { planSha256: string; expectedTeachingRevision: string; unitId: string; afterPageId: string; sceneId: string; checkpoint: Record<string, unknown> };
export type NativeClassroomWrite = { sessionId: string; projectId: string; expectedRevision: string | null; expectedSourceRevision: string; classroom: MaicClassroom; refreshPageIds?: string[]; activity?: ActivityInsert };
function slideContent(content: MaicClassroom["scenes"][number]["content"]) {
  if (content.type !== "quiz") return content;
  const { optionImagePolicy: _policy, ...visible } = content;
  return visible;
}
const projection = (classroom: MaicClassroom) => JSON.stringify(classroom.scenes.map(scene => ({
  id: scene.id, page: scene.metadata?.nativePageId, copy: scene.metadata?.copiedFromNativePageId,
  quiz: scene.content.type === "quiz" ? [scene.title, slideContent(scene.content)] : undefined,
  question: scene.actions?.filter(a => a.type === "interaction_checkpoint" && a.checkpointKind === "chapter_summary")
    .map(a => [a.question, a.referenceAnswer, a.constraintPrompt]),
  speeches: scene.actions?.filter(a => a.type === "speech").filter(a => !Object.values(scene.metadata?.assessmentSpeechIds ?? {}).includes(a.id)).map(a => a.text),
})));

/** Agent media updates use the same compiler and durable native-save receipt with Office closed. */
type ArchivedPage = { path: string; sha256: string; index: number; scene: MaicClassroom["scenes"][number]; objects: Array<{ id: string; objectName: string }> };
export async function writeSavedAssessmentClassroom(input: {
  args: NativeClassroomWrite; saved: SavedCourseware; workspace: string; sourcePath: string; assertCurrent(): void;
  manualArchive?: Map<string, ArchivedPage>;
}): Promise<ClassroomView> {
  const { args, saved, workspace, sourcePath, manualArchive } = input, { host } = saved;
  const check = async () => { input.assertCurrent(); await saved.check(); input.assertCurrent(); };
  await check();
  const seed = await host.call<NativeClassroomSeed>("courseware.classroom.source", { sessionId: args.sessionId, projectId: args.projectId, jobId: saved.jobId });
  if (!seed.classroom || seed.revision !== args.expectedRevision || seed.currentSourceRevision !== args.expectedSourceRevision || seed.sourceRevision !== seed.currentSourceRevision)
    throw new Error("Saved assessment classroom changed; read context again");
  // Managed question narration lives in canonical teaching data, without changing the slide projection.
  const canvasProjection = (document: MaicClassroom) => JSON.stringify(document.scenes.map(scene => ({ id: scene.id, title: scene.title, content: slideContent(scene.content) })));
  if (!args.refreshPageIds?.length && canvasProjection(seed.classroom) === canvasProjection(args.classroom) && projection(seed.classroom) === projection(args.classroom)) {
    await check();
    return host.call<ClassroomView>("courseware.classroom.write", { sessionId: args.sessionId, projectId: args.projectId,
      expectedRevision: args.expectedRevision, expectedSourceRevision: args.expectedSourceRevision, classroom: args.classroom });
  }
  const retained = args.classroom.scenes.filter(scene => scene.id !== args.activity?.sceneId);
  if (!manualArchive && (retained.length !== seed.classroom.scenes.length || retained.some((scene, index) =>
      scene.id !== seed.classroom!.scenes[index].id || scene.metadata?.nativePageId !== seed.classroom!.scenes[index].metadata?.nativePageId)))
    throw new Error("Assessment media cannot reorder or replace saved pages");
  const authoring = coursewareAuthoringUrl();
  if (!authoring) throw new Error("Installed courseware compiler is unavailable");
  const { syncClassroomPptx } = await import(/* @vite-ignore */ authoring) as typeof import("@pi-desktop/courseware-runtime/authoring");
  const pages = seed.project.pages.map((page, index) => ({ pageId: page.pageId, objects: seed.ir.pages[index].elements.map(element => ({
    id: seed.mapping.pages[index].objects?.find(object => object.importElementId === element.id)?.objectId ?? element.id,
    objectName: element.sourceObjectName ?? element.id,
  })) }));
  const restoredPages = [];
  if (manualArchive) {
    const currentIds = new Set(pages.map(page => page.pageId));
    const requestedIds = new Set(args.classroom.scenes.flatMap(scene => [scene.metadata?.nativePageId, scene.metadata?.copiedFromNativePageId].filter((value): value is string => typeof value === "string")));
    const removed = pages.filter(page => !args.classroom.scenes.some(scene => scene.metadata?.nativePageId === page.pageId));
    if (removed.length) {
      const revision = await adoptionRevision(workspace, sourcePath, Buffer.from(saved.bytes));
      for (const page of removed) {
        const scene = seed.classroom.scenes.find(scene => scene.metadata?.nativePageId === page.pageId);
        if (scene) manualArchive.set(page.pageId, { path: revision.documentPath, sha256: saved.project.source.sha256, index: pages.indexOf(page), scene, objects: page.objects });
      }
    }
    for (const pageId of requestedIds) {
      if (currentIds.has(pageId)) continue;
      const old = manualArchive.get(pageId);
      if (!old) throw new Error("找不到该页面的已保存版本");
      const source = await readFile(old.path);
      if (sourceHash(source) !== old.sha256) throw new Error("历史页面已改变");
      restoredPages.push({ ...old, pageId, source });
    }
  }
  const previous = !args.refreshPageIds?.length ? seed.classroom : { ...seed.classroom,
    scenes: seed.classroom.scenes.filter(scene => !args.refreshPageIds!.includes(scene.id)) };
  const result = await syncClassroomPptx({ source: saved.bytes, sourceHash: `sha256:${saved.project.source.sha256}`,
    previous, classroom: args.classroom, pages, restoredPages,
    readImage: src => {
      const image = args.classroom.scenes.flatMap(scene => scene.content.type === "quiz"
        ? scene.content.questions.flatMap(question => [question.image, ...(question.options ?? []).map(option => option.image)])
        : scene.content.type === "slide" ? scene.content.canvas.elements.filter(element => element.type === "image") : []).find(image => image?.src === src);
      if (!image) throw new Error("Image is not part of the saved assessment");
      return readClassroomAsset(workspace, { url: src, assetId: "assetId" in image ? image.assetId ?? src : src, mimeType: "mimeType" in image ? image.mimeType ?? "image/*" : "image/*" });
    } });
  await check();
  await commitSavedPptx({ saved, workspace, sourcePath, sessionId: args.sessionId, assertCurrent: input.assertCurrent,
    bytes: Buffer.from(result.pptx), lineage: {
      pageTokens: result.pages.map((page, index) => {
        const id = args.classroom.scenes[index].metadata?.nativePageId;
        return typeof id === "string" ? id : `scene-${page.sceneId}`;
      }),
      objects: result.pages.map(page => page.objectNames.map(name => ({ name,
        ...(page.sourcePageId && page.animationUnchanged ? { sourceName: name, sourcePageToken: page.sourcePageId } : {}),
      }))), animationUnchanged: result.pages.map(page => page.animationUnchanged),
    }, classroomSave: { expectedRevision: args.expectedRevision, classroom: args.classroom, ...(args.activity ? { activity: args.activity } : {}) } });
  return host.call<ClassroomView>("courseware.classroom.get", { sessionId: args.sessionId, projectId: args.projectId });
}

/** Use the same native-save receipt for compiler output and classroom edits. */
export async function commitSavedPptx(input: {
  saved: SavedCourseware; workspace: string; sourcePath: string; sessionId: string; bytes: Buffer;
  lineage: { protocol?: "deckwise-office-page-lineage/2"; pageTokens: string[];
    objects: Array<Array<{ name: string; sourceName?: string; sourcePageToken?: string; shapeId?: string; sourceShapeId?: string }>>; animationUnchanged: boolean[] };
  classroomSave?: { expectedRevision: string | null; classroom: MaicClassroom; activity?: ActivityInsert }; assertCurrent(): void;
}): Promise<void> {
  const { saved, workspace, sourcePath, sessionId, bytes } = input, { host } = saved;
  const outputSha256 = sourceHash(bytes);
  const check = async () => { input.assertCurrent(); await saved.check(); input.assertCurrent(); };
  await check();
  const original = await adoptionRevision(workspace, sourcePath, Buffer.from(saved.bytes));
  const output = await adoptionRevision(workspace, sourcePath, bytes);
  const binding = { projectId: createHash("sha256").update(workspace).digest("hex"), documentId: jobIdFor(workspace, sourcePath), sessionId: `saved-${sessionId}` };
  const saveRequestId = randomUUID();
  const lineage = { protocol: "deckwise-office-page-lineage/1", ...binding, saveRequestId,
    sourceSha256: saved.project.source.sha256, outputSha256, openedPageTokens: saved.project.pages.map(page => page.pageId), ...input.lineage };
  const saves = new CoursewareNativeSave(() => host, () => sessionId, async () => workspace,
    () => input.assertCurrent(), operation => operation());
  await saved.release();
  const receipt = await saves.prepare({ workspace, sourcePath, sourceRevisionPath: original.documentPath,
    sourceSha256: saved.project.source.sha256, outputPath: output.documentPath, outputSha256, binding, saveRequestId, lineage,
    ...(input.classroomSave ? { classroomSave: input.classroomSave } : {}) });
  try {
    await check();
    await replaceSourceFile(sourcePath, bytes, "pptx", saved.project.source.sha256);
    await receipt.commit();
  } catch (error) {
    // Resolve an uncertain replacement from actual bytes before allowing any later write.
    const pending = await host.call<{ save: { saveId: string } | null }>("courseware.nativeSave.forPath", { sessionId, sourcePath });
    if (pending.save) await host.call("courseware.nativeSave.resolve", { sessionId, saveId: pending.save.saveId });
    throw error;
  }
  input.assertCurrent();
}

/** A single Host save receipt commits the PPT identity and canonical classroom together. */
export function createClassroomNativeWriter(input: {
  teaching: CoursewareTeachingCoordinator; editor: PptEditorController;
  getWorkspace(): Promise<string | null>;
  assertOwned(sessionId: string): void;
  reopen(path: string, sessionId: string, page?: number, savedDraft?: unknown): Promise<void | boolean>;
}) {
  // Undo can restore a deleted body page from an immutable, previously verified native
  // revision. Keep paths rather than PPT bytes, scoped to this editor process/project.
  const archives = new Map<string, Map<string, ArchivedPage>>();
  return async ({ submittedDraft, refreshPageIds, assertCurrent, ...args }: NativeClassroomWrite & { submittedDraft?: unknown; assertCurrent?(): void }): Promise<ClassroomView> => {
    if (args.classroom.scenes.some(scene => scene.content.type === "quiz" && scene.content.questions.length !== 1))
      throw new Error("每个 Quiz 页面必须且只能包含一道题，请将多道题拆为独立页面");
    const workspace = await input.getWorkspace();
    if (!workspace) throw new Error("Classroom workspace is unavailable");
    await input.editor.ensureSaved(workspace);
    let selectedPage: number | undefined;
    let saveLive: (() => Promise<ClassroomView>) | undefined;
    const saved = await input.teaching.withSaved(args.sessionId, async (host, jobId, snapshot, context, sessionId, parseOutput) => {
      selectedPage = context.page;
      const seed = await host.call<NativeClassroomSeed>("courseware.classroom.source", { sessionId, projectId: args.projectId, jobId });
      if (!seed.classroom || seed.revision !== args.expectedRevision || seed.currentSourceRevision !== args.expectedSourceRevision || seed.sourceRevision !== seed.currentSourceRevision)
        throw new Error("Classroom or source changed; reopen before saving");
      if (!refreshPageIds?.length && projection(seed.classroom) === projection(args.classroom)) {
        await input.teaching.assertCurrent(snapshot, context, sessionId, host);
        return host.call<ClassroomView>("courseware.classroom.write", args);
      }
      const changedPages = args.classroom.scenes.flatMap((item, position) => {
        const prior = seed.classroom!.scenes[position];
        return prior && projection({ ...args.classroom, scenes: [item] }) ===
          projection({ ...seed.classroom!, scenes: [prior] }) ? [] : [position];
      });
      const index = changedPages[0];
      const scene = args.classroom.scenes[index], previous = seed.classroom.scenes[index];
      if (!refreshPageIds?.length && changedPages.length === 1 && args.classroom.scenes.length === seed.classroom.scenes.length &&
          scene?.content.type === "quiz" && previous?.content.type === "quiz" &&
          projection({ ...args.classroom, scenes: [{ ...scene, title: previous.title, content: previous.content }] }) ===
          projection({ ...seed.classroom, scenes: [previous] })) {
        const authoring = coursewareAuthoringUrl();
        if (!authoring) throw new Error("Installed courseware compiler is unavailable");
        const { prepareAssessmentPage, assessmentPptxScene } = await import(/* @vite-ignore */ authoring) as typeof import("@pi-desktop/courseware-runtime/authoring");
        const canvas = { width: seed.ir.pages[index].width, height: seed.ir.pages[index].height };
        const { projected, assets } = await prepareAssessmentPage(scene, `sha256:${snapshot.sha256}`, canvas, src => {
          const image = scene.content.type === "quiz" ? scene.content.questions.flatMap(q => [q.image, ...(q.options ?? []).map(o => o.image)]).find(image => image?.src === src) : undefined;
          if (!image) throw new Error("Quiz image is not part of the canonical classroom");
          return readClassroomAsset(workspace, { url: src, assetId: image.assetId ?? src, mimeType: image.mimeType ?? "image/*" });
        });
        await input.teaching.assertCurrent(snapshot, context, sessionId, host);
        const payload = { binding: { projectId: snapshot.projectId, documentId: snapshot.documentId, sessionId: snapshot.sessionId },
          page: index + 1, selectedPage: context.page, editGeneration: context.editGeneration,
          previous: assessmentPptxScene(previous, `sha256:${snapshot.sha256}`, canvas), next: projected, assets };
        // Native save takes the same teaching lock: release the read before dispatch/export.
        saveLive = async () => {
          input.assertOwned(sessionId);
          await input.editor.applyClassroomPage(workspace, snapshot, payload, { expectedRevision: args.expectedRevision, classroom: args.classroom, ...(args.activity ? { activity: args.activity } : {}) });
          input.assertOwned(sessionId);
          return host.call<ClassroomView>("courseware.classroom.get", { sessionId, projectId: args.projectId });
        };
        return undefined;
      }
      const pages = seed.project.pages.map((page, index) => ({ pageId: page.pageId,
        objects: seed.ir.pages[index].elements.map(element => ({
          id: seed.mapping.pages[index].objects?.find(o => o.importElementId === element.id)?.objectId ?? element.id,
          objectName: element.sourceObjectName ?? element.id,
        })),
      }));
      const scope = `${workspace}:${args.projectId}`;
      const archive = archives.get(scope) ?? new Map(); archives.set(scope, archive);
      for (const [index, page] of pages.entries()) {
        const scene = seed.classroom.scenes.find(scene => scene.metadata?.nativePageId === page.pageId);
        if (scene) archive.set(page.pageId, { path: snapshot.path, sha256: snapshot.sha256, index, scene, objects: page.objects });
      }
      const restoredPages = [];
      for (const scene of args.classroom.scenes) {
        const pageId = scene.metadata?.nativePageId ?? scene.metadata?.copiedFromNativePageId;
        if (typeof pageId !== "string" || pages.some(page => page.pageId === pageId)) continue;
        const old = archive.get(pageId);
        if (!old) continue;
        const source = await readFile(old.path);
        if (sourceHash(source) !== old.sha256) throw new Error("Archived undo source changed");
        restoredPages.push({ ...old, pageId, source });
      }
      // Native dependencies must resolve beside the staged worker, outside Main's bundle.
      const authoring = coursewareAuthoringUrl();
      if (!authoring) throw new Error("Installed courseware compiler is unavailable");
      const { syncClassroomPptx } = await import(/* @vite-ignore */ authoring) as typeof import("@pi-desktop/courseware-runtime/authoring");
      const previousClassroom = !refreshPageIds?.length ? seed.classroom : { ...seed.classroom,
        scenes: seed.classroom.scenes.filter(scene => !refreshPageIds.includes(scene.id)) };
      const result = await syncClassroomPptx({ source: await readFile(snapshot.path), sourceHash: `sha256:${snapshot.sha256}`,
        previous: previousClassroom, classroom: args.classroom, pages, restoredPages,
        readImage: async src => {
          const image = args.classroom.scenes.flatMap(scene => scene.content.type === "quiz"
            ? scene.content.questions.flatMap(q => [q.image, ...(q.options ?? []).map(o => o.image)])
            : scene.content.type === "slide" ? scene.content.canvas.elements.filter(element => element.type === "image") : []).find(image => image?.src === src);
          if (!image) throw new Error("Quiz image is not part of the canonical classroom");
          return readClassroomAsset(workspace, { url: src, assetId: "assetId" in image ? image.assetId ?? src : src, mimeType: "mimeType" in image ? image.mimeType ?? "image/*" : "image/*" });
        } });
      const bytes = Buffer.from(result.pptx), outputSha256 = sourceHash(bytes);
      const revision = await adoptionRevision(workspace, snapshot.sourcePath, bytes);
      const outputJob = await parseOutput(revision.documentPath, outputSha256);
      const lineage = { protocol: "deckwise-office-page-lineage/1", projectId: snapshot.projectId,
        documentId: snapshot.documentId, sessionId: snapshot.sessionId, saveRequestId: randomUUID(),
        sourceSha256: snapshot.sha256, outputSha256, openedPageTokens: seed.project.pages.map(page => page.pageId),
        pageTokens: result.pages.map((page, index) => args.classroom.scenes[index].metadata?.nativePageId ?? `scene-${page.sceneId}`),
        objects: result.pages.map(page => page.objectNames.map(name => ({ name,
          ...(page.sourcePageId && page.animationUnchanged ? { sourceName: name, sourcePageToken: page.sourcePageId } : {}),
        }))), animationUnchanged: result.pages.map(page => page.animationUnchanged) };
      assertCurrent?.();
      const receipt = await host.call<{ saveId: string; status: string }>("courseware.nativeSave.prepare", {
        sessionId, jobId: outputJob, sourcePath: snapshot.sourcePath, lineage,
        classroomSave: { expectedRevision: args.expectedRevision, classroom: args.classroom, ...(args.activity ? { activity: args.activity } : {}) },
      });
      if (!receipt.saveId || receipt.status !== "pending") throw new Error("Invalid classroom save receipt");
      let closed = false, committed = false;
      try {
        await input.teaching.assertCurrent(snapshot, context, sessionId, host);
        await (input.editor as unknown as { freezeForSourceAdoption(workspace: string, snapshot: unknown, context: unknown): void | Promise<void> }).freezeForSourceAdoption(workspace, snapshot, context); closed = true;
        input.assertOwned(sessionId);
        assertCurrent?.();
        await replaceSourceFile(snapshot.sourcePath, bytes, "pptx", snapshot.sha256);
        const saved = await host.call<{ status: string }>("courseware.nativeSave.resolve", { sessionId, saveId: receipt.saveId });
        if (saved.status !== "committed") throw new Error("Classroom save requires recovery");
        committed = true;
      } catch (error) {
        // Resolve against actual live bytes, including replacement that completed before an interruption.
        await host.call("courseware.nativeSave.resolve", { sessionId, saveId: receipt.saveId });
        throw error;
      } finally {
        if (closed) {
          input.assertOwned(sessionId);
          const page = selectedPage ? Math.min(selectedPage, args.classroom.scenes.length) : undefined;
          const savedDraft = committed && submittedDraft !== undefined ? { projectId: args.projectId, revision: args.expectedRevision,
            sourceRevision: args.expectedSourceRevision, classroom: submittedDraft } : undefined;
          const restored = await input.reopen(snapshot.sourcePath, sessionId, page, savedDraft);
          if (page && !restored) input.editor.configureUi({ page });
        }
      }
      input.assertOwned(sessionId);
      return host.call<ClassroomView>("courseware.classroom.get", { sessionId, projectId: args.projectId });
    });
    if (saveLive) return saveLive();
    if (!saved) throw new Error("Missing classroom save result");
    return saved;
  };
}
