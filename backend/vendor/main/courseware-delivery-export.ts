import { coursewareRuntimeEnvironment } from "./courseware-runtime";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { adaptCanonicalSnapshot, buildFixedCourseware, exportMaicClassroom, mapMaicSlideIrToScenes, parseMaicClassroom, type MaicClassroom } from "@pi-desktop/courseware-runtime/node";
import { inspectCoursewareEnrichment, inspectCoursewareTeaching, isCoursewareSnapshot, type CoursewareEnrichment, type CoursewareSnapshot, type CoursewareTeachingView } from "@pi-desktop/shared";
import { isInitialGeneratedTeaching, readNativeTeachingPackage } from "./courseware-native-package";
import { projectDeliveryAssessments } from "./courseware-delivery-assessment";
import { reconcileMaicNativeSource, type NativeClassroomSeed } from "./courseware-classroom-native";
import type { NativeResource } from "./courseware-classroom-timeline";
import type { SavedCourseware } from "./courseware-saved-narration";
import { readClassroomAsset } from "./courseware-classroom-assets";
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const DELIVERY_ADAPTER_VERSION = "native-maic-delivery/4";
export const coursewareDeliveryFingerprint = (sourceHash: string, converterHash: string) => digest(Buffer.from(JSON.stringify([DELIVERY_ADAPTER_VERSION, sourceHash, converterHash])));
type DeliveryTeachingView = Pick<CoursewareTeachingView, "project" | "teachingRequirements"> & {
  enrichment?: CoursewareEnrichment;
  assessmentPageIds?: string[];
};

export function assertNativeCoursewareReady(view: DeliveryTeachingView) {
  const silent = new Set(view.enrichment?.script?.silentPageIds ?? []);
  const requirements = new Map((view.teachingRequirements ?? []).map(({ pageId, teaching }) => [pageId, teaching]));
  const assessments = new Set(view.assessmentPageIds ?? []);
  for (const [pageId, teaching] of requirements) if (teaching.pageType !== "slide") assessments.add(pageId);
  const teaching = inspectCoursewareTeaching(view.project, requirements, assessments, true);
  const enrichment = inspectCoursewareEnrichment(view.enrichment, view.project.pages);
  const issues = teaching.issues.filter(issue => issue.code !== "FOCUS_MISSING" &&
    !(silent.has(issue.pageId) && ["NARRATION_MISSING", "AUDIO_MISSING"].includes(issue.code)));
  for (const [index, page] of view.project.pages.entries()) if (!silent.has(page.pageId) && !assessments.has(page.pageId) &&
      !page.actions.some(action => action.type === "speech" && typeof action.text === "string" && action.text.trim()))
    issues.push({ code: "NARRATION_MISSING", pageId: page.pageId, pageNumber: index + 1, repair: "narration", repairable: !page.locked });
  if (issues.length || !enrichment.ready)
    throw new Error(`Complete courseware before synchronizing: ${[...issues.map(issue => issue.message ?? `${issue.code} on ${issue.pageId}${issue.actionId ? " / " + issue.actionId : ""}`), ...enrichment.issues.map(issue => [issue.code, issue.pageId, issue.sourceId].filter(Boolean).join(" / "))].join(", ")}`);
}

/** Export verified source and native teaching in the platform's playback format. */
export async function exportNativeDelivery(input: { sessionId: string; workspace: string; saved: SavedCourseware;
  reviewedWarningCodes: string[]; assertOwner(): Promise<void>; legacyTeaching?: boolean }) {
  const { bytes } = await buildSavedNative(input);
  if (!bytes) throw new Error("Complete MAIC export is unavailable");
  return Buffer.from(bytes);
}

export async function buildNativePlayback(input: { sessionId: string; workspace: string; saved: SavedCourseware;
  reviewedWarningCodes: string[]; assertOwner(): Promise<void>; outputDirectory: string; signal?: AbortSignal;
  snapshot?: CoursewareSnapshot; rememberSnapshot(snapshot: CoursewareSnapshot): void }) {
  const { snapshot, build } = await buildSavedNative(input, input);
  return { snapshot, build };
}

async function buildSavedNative(input: Parameters<typeof exportNativeDelivery>[0], playback?: Parameters<typeof buildNativePlayback>[0]) {
  const {outputDirectory,signal}=playback??{};
  const { saved, sessionId } = input, { host, jobId } = saved;
  const check = async () => { signal?.throwIfAborted(); await input.assertOwner(); await saved.check(); await input.assertOwner(); };
  await check();
  const args = { sessionId, projectId: saved.project.projectId };
  const carrier = await readNativeTeachingPackage(saved.bytes);
  const useSavedPlayback = playback && !saved.scriptPackage && carrier && (saved.project.teachingRevision !== carrier.revision ||
    isInitialGeneratedTeaching(carrier) && (await host.call<{ revision: string | null }>("courseware.classroom.get", args)).revision);
  const native = input.legacyTeaching || useSavedPlayback ? undefined : carrier;
  const context = await host.call<DeliveryTeachingView & {
    savedObjects: { pages: Array<{ pageId: string; objects: Array<{ objectId: string; sourceShapeId?: string }> }> };
  }>("courseware.project.context", args);
  if (context && (context.project.source.sha256 !== saved.project.source.sha256 || context.project.teachingRevision !== saved.project.teachingRevision))
    throw new Error("Saved teaching changed during export");
  const seed = native ? undefined : await host.call<NativeClassroomSeed>("courseware.classroom.source", { ...args, jobId });
  const project = native ? {
    ...saved.project,
    projectId: native.documentId,
    source: { ...saved.project.source, revision: native.revision },
    teachingRevision: native.revision,
    pages: native.pages,
  } : structuredClone(saved.project);
  const canonical = seed?.classroom && parseMaicClassroom(seed.classroom);
  if (!native && !canonical && !outputDirectory) throw new Error("Save a classroom before synchronizing");
  const assessments: Record<string, Extract<MaicClassroom["scenes"][number]["content"], { type: "quiz" }>> = {};
  const canonicalByPage = new Map(project.pages.map(page => [page.pageId,
    canonical?.scenes.find(scene => scene.metadata?.nativePageId === page.pageId || scene.id === page.pageId)]));
  const assessmentPageIds = new Set([...(context.assessmentPageIds ?? []), ...Object.keys(native?.assessments ?? {})]);
  for (const [pageId, scene] of canonicalByPage) {
    if (!scene || !canonical) {
      if (native || outputDirectory) continue;
      throw new Error("Classroom does not match the current slide order");
    }
    if (scene.content.type === "quiz") {
      assessmentPageIds.add(pageId);
      assessments[pageId] = structuredClone(scene.content);
      for (const question of assessments[pageId].questions) for (const image of [question.image, ...(question.options ?? []).map(option => option.image)]) if (image) {
        const asset = canonical.mediaManifest?.find(entry => entry.src === image.src);
        const mimeType = image.mimeType ?? asset?.mimeType;
        if (!mimeType || !["image/png", "image/jpeg", "image/webp"].includes(mimeType)) throw new Error("Unsupported native assessment image");
        const bytes = await readClassroomAsset(input.workspace, { assetId: image.assetId ?? image.src, url: image.src, mimeType });
        if (bytes.length > 5 * 1024 * 1024) throw new Error("Native assessment image exceeds 5 MiB");
        image.src = `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;
      }
    }
    if (scene.metadata?.independentAssessment === true) assessmentPageIds.add(pageId);
  }
  const enrichment = native ? native.enrichment : context?.enrichment;
  if (!outputDirectory) assertNativeCoursewareReady({ ...context, enrichment, project, assessmentPageIds: [...assessmentPageIds] });
  const embeddedAssessments = playback ? { ...carrier?.assessments, ...assessments } : native?.assessments ?? assessments;
  const worker = coursewareRuntimeEnvironment().DECKWISE_PPTX_WORKER;
  if (!worker) throw new Error("Installed courseware compiler is unavailable");
  const workerDirectory = dirname(worker), manifest = await readFile(join(workerDirectory, "manifest.json"));
  const directory = await mkdtemp(join(input.workspace, ".deckwise-native-delivery-"));
  try {
    const used = new Set<string>();
    for (const page of project.pages) for (const action of page.actions) {
      if ("audioAssetId" in action && action.audioAssetId) used.add(action.audioAssetId);
      if ("videoAssetId" in action && action.videoAssetId) used.add(action.videoAssetId);
    }
    const media = [...used].flatMap(id => {
      const embedded = native?.media.find(item => item.id === id);
      const archived = seed?.assets.find(item => item.id === id);
      if (archived) return [{ ...archived, data: undefined }];
      if (embedded) return [{ ...embedded, path: undefined }];
      throw new Error("Saved media is missing");
    });
    const files = new Map<string, string>();
    for (const item of media) if (!files.has(item.sha256)) {
      const path = join(directory, item.sha256 + ".bin");
      const data = item.path ? await readFile(item.path) : Buffer.from(item.data!, "base64");
      if (digest(data) !== item.sha256) throw new Error("Saved media changed during export");
      await writeFile(path, data, { flag: "wx", mode: 0o600 });
      files.set(item.sha256, path);
    }
    for (const page of project.pages) for (const action of page.actions)
      if (action.type === "native_animation") action.sourceSha256 = project.source.sha256;
    const snapshotId = playback?.snapshot?.snapshotId??randomUUID();
    const snapshot = playback?.snapshot ?? (await host.call<{ snapshot: unknown }>("courseware.snapshot.importNative", {
      sessionId, jobId, snapshotId, project, identity: native?.identity ?? { pages: project.pages.map(page => ({
        pageId: page.pageId,
        objects: context?.savedObjects.pages.find(row => row.pageId === page.pageId)?.objects.map(({ objectId, sourceShapeId }) => ({ logicalId: objectId, sourceShapeId })) ?? [],
      })) },
      assets: media.map(({ id, sha256, mimeType }) => ({ asset: { id, sha256, mimeType }, path: files.get(sha256) })),
    })).snapshot;
    if (!isCoursewareSnapshot(snapshot) || snapshot.snapshotId !== snapshotId || snapshot.projectId !== project.projectId ||
        snapshot.teachingRevision !== project.teachingRevision || snapshot.source.sha256 !== project.source.sha256)
      throw new Error("Invalid native snapshot receipt");
    playback?.rememberSnapshot(snapshot);
    const raw = await host.call<{ project: NativeClassroomSeed["project"]; mapping: NativeClassroomSeed["mapping"]; sourcePath: string; assets: unknown }>("courseware.snapshot.get", {
      sessionId, projectId: snapshot.projectId, snapshotId });
    await check();
    const buildInput = adaptCanonicalSnapshot(raw.project, snapshot, { sourcePath: raw.sourcePath, mapping: raw.mapping, assets: raw.assets,
      converter: { version: "maic-pptx-import-ir/1", manifestSha256: digest(manifest) }, reviewedWarningCodes: input.reviewedWarningCodes ?? [] }, { nativeTeaching: true });
    if (playback && canonical) {
      for (const page of buildInput.teaching.pages) {
        const scene = canonicalByPage.get(page.pageId);
        if (scene?.content.type !== "quiz") continue;
        const speechIds = new Set(Object.values(scene.metadata?.assessmentSpeechIds ?? {}));
        for (const action of scene.actions ?? []) {
          if (action.type !== "speech" || !speechIds.has(action.id) || !action.audioId ||
              page.actions.some(savedAction => savedAction.id === action.id)) continue;
          const resource = canonical.audioManifest?.find(entry => entry.sceneId === scene.id &&
            entry.actionId === action.id && entry.audioId === action.audioId && entry.url === action.audioUrl);
          if (!resource) continue;
          const bytes = await readClassroomAsset(input.workspace, resource);
          const sha256 = digest(bytes), id = `quiz-tts-${sha256}`;
          if (!buildInput.assets.some(asset => asset.id === id)) {
            const path = join(directory, id + ".bin");
            await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
            buildInput.assets.push({ id, path, sha256, mimeType: resource.mimeType });
          }
          page.actions.push({ id: action.id, type: "speech", text: action.text, audioAssetId: id, pauseAfterMs: action.pauseAfterMs });
        }
      }
    }
    let bytes: Uint8Array | undefined;
    const nativePageTitles = Object.fromEntries(project.pages.filter(page => page.title?.trim()).map(page => [page.pageId, page.title!]));
    const build = await buildFixedCourseware(buildInput, { workerDirectory, outputDirectory: outputDirectory ?? join(directory, "output"), signal,
      nativeAssessments: embeddedAssessments,
      ...(outputDirectory ? { nativePageTitles } : {}),
      onConverted: outputDirectory ? undefined : async ({ ir, input: convertedInput, pages, directory, assets }) => {
        await check();
        const deliveryPages = project.pages.map(page => {
          const converted = convertedInput.teaching.pages.find(candidate => candidate.pageId === page.pageId);
          if (!converted) throw new Error("Native teaching page binding is incomplete");
          return { ...page, actions: converted.actions };
        });
        const now = 0, resources = new Map<string, NativeResource>();
        for (const asset of assets) resources.set(asset.id, { url: asset.path, mimeType: asset.mimeType, durationMs: media.find(m => m.sha256 === asset.sha256)?.durationMs });
        const imageAssets = new Map<string, { url: string; mimeType: string }>();
        for (const assessment of Object.values(embeddedAssessments)) {
          const quiz = assessment as { questions?: Array<{ image?: { src: string }; options?: Array<{ image?: { src: string } }> }> };
          for (const question of quiz.questions ?? []) for (const image of [question.image, ...(question.options ?? []).map(option => option.image)]) if (image) {
            const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(image.src);
            if (!match) throw new Error("Invalid native assessment image");
            const id = `quiz-${digest(Buffer.from(match[2], "base64"))}`;
            const asset = assets.find(item => item.id === id);
            if (!asset) throw new Error("Native assessment image was not included in the fixed build");
            imageAssets.set(image.src, { url: asset.path, mimeType: asset.mimeType });
          }
        }
        const seed: NativeClassroomSeed = { projectId: snapshot.projectId, revision: null, sourceRevision: snapshot.source.revision,
          currentSourceRevision: snapshot.source.revision, ir, project: { ...raw.project, pages: deliveryPages },
          mapping: convertedInput.mapping, convertedSlides: new Map(pages.map(page => [page.pageId, page])), assets: [],
          classroom: parseMaicClassroom({ id: snapshot.projectId, createdAt: new Date(now).toISOString(),
            stage: { id: snapshot.projectId, name: project.title || ir.title || "Course", createdAt: now, updatedAt: now },
          scenes: mapMaicSlideIrToScenes(snapshot.projectId, ir).map((scene, index) => {
            const pageId = raw.project.pages[index].pageId;
            return { ...scene, id: pageId, title: canonicalByPage.get(pageId)?.title ?? project.pages[index].title ?? scene.title, actions: [],
              metadata: { nativePageId: pageId, nativeEmbeddedAssessments: true, nativeTeachingSignature: "" } };
          }) }) };
        const reconciled = reconcileMaicNativeSource(seed, resources, true);
        const assessmentAudio = new Map<string, NonNullable<MaicClassroom["audioManifest"]>[number]>();
        for (const scene of reconciled.scenes) {
          if (scene.metadata?.nativeTeachingSyncPending) throw new Error(String(scene.metadata.nativeTeachingSyncReason));
          if (!assessmentPageIds.has(scene.id)) continue;
          const original = canonicalByPage.get(scene.id);
          const speechIds = new Set(Object.values(original?.metadata?.assessmentSpeechIds ?? {}));
          for (const action of original?.actions ?? []) {
            if (action.type === "speech" && action.audioUrl && (speechIds.has(action.id) || original?.type === "quiz")) {
              const audio = canonical?.audioManifest?.find(asset => asset.sceneId === original!.id && asset.actionId === action.id && asset.url === action.audioUrl);
              if (!audio) throw new Error("Assessment narration asset is missing");
              scene.actions = [action, ...(scene.actions ?? []).filter(item => item.id !== action.id && !(item.type === "speech" && item.text === action.text))];
              assessmentAudio.set(audio.url, audio);
              reconciled.audioManifest = [...(reconciled.audioManifest ?? []).filter(item =>
                item.sceneId !== scene.id || scene.actions?.some(candidate => candidate.id === item.actionId && candidate.id !== action.id)), { ...audio, sceneId: scene.id }];
            }
            if (action.type === "interaction_checkpoint" && action.checkpointKind === "chapter_summary" &&
                !scene.actions?.some(item => item.type === "interaction_checkpoint" && item.checkpointKind === "chapter_summary"))
              scene.actions = [...scene.actions ?? [], { ...action, context: { ...action.context, sourceSceneIds: [scene.id] } }];
          }
        }
        const classroom: MaicClassroom = projectDeliveryAssessments(reconciled, deliveryPages, embeddedAssessments, imageAssets);
        const educationContext = project.educationContext;
        const durationByUrl = new Map([...resources.values()].map(asset => [asset.url, asset.durationMs]));
        const timedMedia = classroom.scenes.flatMap(scene => (scene.actions ?? []).flatMap(action => {
          if (action.type === "speech" && action.audioUrl) {
            const duration = durationByUrl.get(action.audioUrl);
            return [duration === undefined ? undefined : duration + (action.pauseAfterMs ?? 0)];
          }
          if (action.type !== "play_audio" && action.type !== "play_video") return [];
          const asset = classroom.mediaManifest?.find(entry => entry.sceneId === scene.id && entry.elementId === action.elementId);
          return [asset && durationByUrl.get(asset.src)];
        }));
        const durationMs = timedMedia.every((duration): duration is number => typeof duration === "number" && Number.isFinite(duration))
          ? timedMedia.reduce((sum, duration) => sum + duration, 0)
          : 0;
        classroom.metadata = {
          ...classroom.metadata,
          ...(educationContext ? { educationContext } : {}),
          ...(durationMs > 0 ? { playbackDurationSeconds: Math.ceil(durationMs / 1000) } : {}),
        };
        if (educationContext?.fullEnglishTeaching) classroom.stage.language = "en";
        // A final package may never silently fall back to runtime TTS.
        if (classroom.scenes.some(s => s.actions?.some(a => a.type === "speech" && a.text.trim() && !a.audioUrl))) throw new Error("Complete narration audio before synchronizing");
        bytes = await exportMaicClassroom(classroom, async asset => {
          if (assessmentAudio.has(asset.url)) return readClassroomAsset(input.workspace, asset);
          const source = assets.find(item => item.path === asset.url);
          if (!source) throw new Error("Unarchived native resource");
          const data = await readFile(join(directory, source.path));
          if (digest(data) !== source.sha256) throw new Error("Native resource changed");
          return data;
        });
      } });
    await check();
    if (playback && seed && canonical) {
      const latest = await host.call<Pick<NativeClassroomSeed, "revision" | "sourceRevision">>("courseware.classroom.get", args);
      if (latest.revision !== seed.revision || latest.sourceRevision !== seed.sourceRevision)
        throw new Error("Classroom changed during playback build");
      await check();
    }
    return { snapshot, build, bytes };
  } finally { await rm(directory, { recursive: true, force: true }); }
}
