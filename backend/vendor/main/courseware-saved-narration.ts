import { assessmentPageIds, sceneTeachingForPage } from "./courseware-scene-object-view";
import { parseSceneCoursePlan } from "./courseware-scene-plan";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { generateSavedNarrationBatch, generationEducationContext, type NarrationPageCache } from "./courseware-narration-batch";
import { persistSavedSpeechAnimations } from "./courseware-saved-animations";
import type { NativeClassroomSeed } from "./courseware-classroom-native";
import { hasEmbeddedTeaching, readNativeTeachingPackage } from "./courseware-native-package";
import { completedRepairFailures, nativeRepairStore, requiredNarrationPending, requiredRepairPending } from "./courseware-native-repairs";
import type { CoursewareSceneCompleteInput } from "./courseware-scene-context";
import { objectsForTeaching } from "./courseware-scene-object-view";
import type { NarrationEvidence } from "./courseware-narration-visuals";
import { hasDetailedCoursewareNarration, inspectCoursewareEnrichment, inspectCoursewareTeaching, isCoursewareAttentionCue, isCoursewareAttentionIntent, isCoursewareEnrichment, isCoursewareProject, isTeachingWrite, resolveCoursewareRequiredObjects, type CoursewareProject, type CoursewareNarrationReview } from "@pi-desktop/shared";
import { speechAnimationConflict } from "@pi-desktop/courseware-runtime/node";
import { adoptionRevision, readLiveSource, sourceHash } from "./courseware-source-files";
import { jobIdFor } from "./ppt-editor-files";
import type { NarrationComplete, CandidateModelResolver } from "./courseware-candidates";

type Host = { progress?: import("../../courseware-progress.mjs").CoursewareProgress; call<T>(method: string, params: unknown): Promise<T> };
type Task = { task?: { taskType?: string; scriptPages?: import("@pi-desktop/shared").CoursewareScriptPage[]; importPath?: string; generatedPath?: string; importAudienceUpdated?: boolean; educationContext?: CoursewareProject["educationContext"] } };
const importAudience = (task: Task["task"]) => task?.taskType === "import" && task.importPath && task.importAudienceUpdated ? task.educationContext : undefined;
export type SavedCourseware = { host: Host; jobId: string; path: string; project: CoursewareProject; scriptPackage?: import("./courseware-native-package").NativeTeachingPackage; generationEducation?: CoursewareProject["educationContext"]; bytes: Uint8Array; check(expectedSha256?: string): Promise<void>; release(): Promise<void>; releaseForGeneration(): Promise<void>;
  commitSpeechAnimations?(source: { workspace: string; path: string; sha256: string; outputSha256: string }, commit: () => Promise<void>): Promise<void>;
};
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const savedId = (v: unknown): v is string => typeof v === "string" && /^saved-[\w.-]{1,120}$/u.test(v);

export function hasDetailedNarration(page: CoursewareProject["pages"][number], importedNative = false): boolean {
  const speeches = page.actions.filter(action => action.type === "speech");
  return speeches.length > 0 && speeches.every(action =>
    hasDetailedCoursewareNarration({ ...page, actions: [action] }, importedNative || action.source === "original" || action.source === "manual"));
}

/** Saved file and logical page identity own narration; Office visibility and selection do not. */
export class CoursewareSavedNarration {
  private opening: Promise<void> = Promise.resolve();
  private pageEvidenceCache: NarrationPageCache = new Map();
  private reviews = new Map<string, { sessionId: string; view: CoursewareNarrationReview }>();
  constructor(private getHost: () => Host | null, private getSession: () => string | null,
    private complete: NarrationComplete, private resolveModel?: CandidateModelResolver,
    private completeVision?: (input: CoursewareSceneCompleteInput) => Promise<{ text: string }>,
    private commitSpeechAnimations?: SavedCourseware["commitSpeechAnimations"],
    private readTurnId?: () => Promise<string | undefined>) {}

  // Agent work pins its own turn; UI reviews without a turn guard require the visible Chat.
  async withSaved<T>(sessionId: string, canDispatch: (() => boolean) | undefined, operation: (saved: SavedCourseware) => Promise<T>): Promise<T> {
    const host = this.getHost();
    const assert = () => {
      if (!host || this.getHost() !== host) throw new Error("Courseware runtime changed; read saved workflow before continuing");
      if (!canDispatch && this.getSession() !== sessionId)
        throw new Error("Courseware conversation changed; return to this Chat and read saved workflow");
      if (canDispatch && !canDispatch()) throw new Error("Courseware Chat turn ended or was cancelled; read saved workflow in a new turn");
    };
    assert();
    if (!host || !/^[\w-]{1,128}$/u.test(sessionId)) throw new Error("Invalid courseware session");
    const previous = this.opening;
    let release!: () => void;
    this.opening = new Promise<void>(resolve => { release = resolve; });
    await previous;
    let jobId: string | undefined, terminal = false;
    try {
      assert();
      const { session } = await host.call<{ session?: { projectPath?: string; mode?: string } }>("session.get", { id: sessionId, messageLimit: 1 });
      const { task } = await host.call<Task>("courseware.task.get", { sessionId });
      const generationEducation = importAudience(task);
      assert();
      const workspace = session?.projectPath, path = task?.importPath ?? task?.generatedPath;
      if (!workspace || session?.mode !== "agent" || !path) throw new Error("Import or generate a PPTX in this Chat first");
      const bytes = await readLiveSource(workspace, path);
      const sha256 = sourceHash(bytes);
      const revision = await adoptionRevision(workspace, path, bytes);
      if (revision.sha256 !== sha256) throw new Error("Saved PPTX changed while reading");
      const check = async (expectedSha256 = sha256) => {
        assert();
        const current = await host.call<{ session?: { projectPath?: string; mode?: string } }>("session.get", { id: sessionId, messageLimit: 1 });
        const latest = await host.call<Task>("courseware.task.get", { sessionId });
        if (current.session?.projectPath !== workspace || current.session.mode !== "agent" ||
            (latest.task?.importPath ?? latest.task?.generatedPath) !== path ||
            sourceHash(await readLiveSource(workspace, path)) !== expectedSha256)
          throw new Error("Saved courseware source changed; read the deck again");
        if (JSON.stringify(importAudience(latest.task)) !== JSON.stringify(generationEducation))
          throw new Error("教学对象已改变，请重新读取教学状态");
        assert();
      };
      await check();
      jobId = (await host.call<{ jobId: string }>("courseware.parseStart", { sessionId, path: revision.documentPath })).jobId;
      const deadline = Date.now() + 90_000;
      while (true) {
        assert();
        const status = await host.call<{ status: string; message?: string; summary?: { sourceSha256: string } }>("courseware.parseStatus", { jobId });
        if (status.status === "RUNNING") {
          if (Date.now() > deadline) throw new Error("Saved courseware parsing timed out");
          await delay(100); continue;
        }
        terminal = true;
        if (status.status !== "SUCCEEDED" || status.summary?.sourceSha256 !== sha256)
          throw new Error(status.message || "Saved PPTX parsing failed or source changed");
        break;
      }
      const { project } = await host.call<{ project: unknown }>("courseware.project.openSaved", { sessionId, jobId });
      if (!isCoursewareProject(project) || project.source.sha256 !== sha256 || project.projectId !== `office-${jobIdFor(workspace, path)}`)
        throw new Error("Invalid saved courseware project");
      const scriptPackage = task?.scriptPages ? await readNativeTeachingPackage(bytes) : undefined;
      if (task?.scriptPages) {
        if (!scriptPackage?.enrichment?.script || scriptPackage.pages.length !== project.pages.length)
          throw new Error("Saved courseware is missing its original script bindings");
        // The Host owns mapping and revision IDs; the portable PPTX owns script speech, audio and cues.
        project.pages = project.pages.map((page,index)=>({...page,actions:scriptPackage.pages[index].actions,locked:page.locked || scriptPackage.pages[index].locked}));
      }
      await check();
      const releaseParse = async () => {
        if (!jobId) return;
        await host.call("courseware.parseRelease", { jobId });
        jobId = undefined;
      };
      return await operation({
        host, jobId, path, project, scriptPackage, generationEducation, bytes, check, release: releaseParse, commitSpeechAnimations: this.commitSpeechAnimations,
        releaseForGeneration: async () => { await releaseParse(); release(); } });
    } finally {
      try {
        if (jobId) {
          if (!terminal) {
            await host.call("courseware.parseCancel", { jobId });
            while ((await host.call<{ status: string }>("courseware.parseStatus", { jobId })).status === "RUNNING") await delay(100);
          }
          await host.call("courseware.parseRelease", { jobId });
        }
      } finally {
        release();
      }
    }
  }

  async execute(sessionId: string, name: string, args: unknown, canDispatch: () => boolean): Promise<unknown> {
    if (!record(args) || !["courseware_narration_context", "courseware_narration_propose"].includes(name)) throw new Error("Invalid saved narration request");
    const input = structuredClone(args), propose = name === "courseware_narration_propose";
    if (Object.keys(input).some(k => !(propose ? ["pageNumbers", "sourceSha256", "instruction", "speechCount", "repairRequiredTeaching", "replaceExistingSpeech"] : ["pageNumbers"]).includes(k)) ||
        (propose && (typeof input.instruction !== "string" || !input.instruction.trim() || input.instruction.length > 8000 || typeof input.sourceSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(input.sourceSha256))))
      throw new Error("Invalid saved narration arguments");
    if (input.repairRequiredTeaching !== undefined && typeof input.repairRequiredTeaching !== "boolean") throw new Error("Invalid teaching repair mode");
    if (input.replaceExistingSpeech !== undefined && (typeof input.replaceExistingSpeech !== "boolean" || input.repairRequiredTeaching)) throw new Error("Invalid narration rewrite request");
    if (input.speechCount !== undefined &&
        (!Number.isInteger(input.speechCount) || Number(input.speechCount) < 1 || Number(input.speechCount) > 100 || input.repairRequiredTeaching))
      throw new Error("Exact speech count requires a narration rewrite with 1–100 speech blocks");
    const numbers = input.pageNumbers;
    if ((propose || numbers !== undefined) && (!Array.isArray(numbers) || !numbers.length || numbers.length > (propose ? 5 : 100) ||
        new Set(numbers).size !== numbers.length || numbers.some(n => !Number.isInteger(n) || n < 1 || n > 100)))
      throw new Error(propose ? "Select one to five unique saved page numbers per narration batch" : "Invalid saved page numbers");
    return this.withSaved(sessionId, canDispatch, async ({ host, jobId, path, project, scriptPackage, generationEducation, bytes, check, releaseForGeneration }) => {
      if (Array.isArray(numbers) && numbers.some(n => n > project.pages.length)) throw new Error("Selected page is not in the saved courseware");
      if (propose && project.source.sha256 !== input.sourceSha256) throw new Error("Saved source changed; read narration context again");
      const selected: number[] = Array.isArray(numbers) ? numbers : project.pages.map((_, i) => i + 1);
      const approval = project.taskType === "scene" ? await host.call<{ approval: { plan: unknown } | null }>("courseware.scenePlan.get", { sessionId }) : null;
      const approvedPlan = approval?.approval ? parseSceneCoursePlan(JSON.stringify(approval.approval.plan)) : undefined;
      await check();
      const raw = await host.call("courseware.project.context", { sessionId, projectId: project.projectId });
      const embedded = scriptPackage ?? (project.taskType === "import" ? await readNativeTeachingPackage(bytes) : undefined);
      if (embedded && embedded.pages.length !== project.pages.length &&
          (hasEmbeddedTeaching(embedded) || embedded.media.length || embedded.enrichment))
        throw new Error("Native teaching page order differs from saved source");
      const keepEmbedded = hasEmbeddedTeaching(embedded, project);
      if (propose && keepEmbedded)
        throw new Error("导入的 PPTX 已内嵌教学数据。请在课件编辑中修改讲解，避免把新讲解另存成和原稿不同的版本。");
      const currentTeachingPlan = approvedPlan && {
        ...approvedPlan,
        pages: approvedPlan.pages.map(page => {
          const scenePages = record(raw) && record(raw.sceneObjects) && Array.isArray(raw.sceneObjects.pages)
            ? raw.sceneObjects.pages : [];
          const savedPage = scenePages.find(item => record(item) && item.planPageId === page.pageId && typeof item.pageId === "string");
          if (page.teaching && !savedPage) throw new Error(`Saved Scene teaching mapping is missing for ${page.pageId}`);
          const teaching = savedPage ? sceneTeachingForPage(raw, project, savedPage.pageId as string) : undefined;
          if (page.teaching && !teaching) throw new Error(`Saved Scene teaching requirements are missing for ${page.pageId}`);
          return teaching ? { ...page, teaching } : page;
        }),
      };
      const nativeSaved = project.taskType === "import" && record(raw) && raw.nativeSaved === true;
      const assessments = new Set(assessmentPageIds(raw, project));
      if (keepEmbedded) for (const [index, page] of embedded.pages.entries()) {
        if (embedded.assessments?.[page.pageId]) assessments.add(project.pages[index].pageId);
      }
      const enrichment = record(raw) && isCoursewareEnrichment(raw.enrichment) ? raw.enrichment : undefined;
      const silent = new Set(enrichment?.script?.silentPageIds ?? []);
      if (keepEmbedded) for (const [index, page] of embedded.pages.entries()) {
        if (embedded.enrichment?.script?.silentPageIds?.includes(page.pageId)) silent.add(project.pages[index].pageId);
      }
      const scriptPages = new Set(enrichment?.script?.segments.flatMap(segment => segment.pageId ? [segment.pageId] : []) ?? []);
      if (!propose) {
        const embeddedMaterials = keepEmbedded ? embedded.enrichment : undefined;
        const material = embeddedMaterials ?? enrichment;
        const materialPages = embeddedMaterials ? embedded!.pages : project.pages;
        const materialCoverage = inspectCoursewareEnrichment(material, materialPages);
        const materialIssues = materialCoverage.issues.map(issue => {
          const index = materialPages.findIndex(page => page.pageId === issue.pageId);
          return { ...issue, pageId: project.pages[index]?.pageId ?? "unmatched", pageNumber: index + 1,
            repair: "materials", repairable: false };
        });
        const unresolved = await nativeRepairStore(host, path, check).read(sessionId, keepEmbedded ? embedded.documentId : project.projectId);
        const repairIssues = project.pages.flatMap((page, index) => {
          const id = keepEmbedded ? embedded.pages[index].pageId : page.pageId;
          return Object.hasOwn(unresolved.failures, id) ? [{
            code: unresolved.failures[id] === requiredNarrationPending ? "NARRATION_MISSING" : "NARRATION_REPAIR_UNRESOLVED", pageId: page.pageId, pageNumber: index + 1,
            message: unresolved.failures[id], repair: "narration", repairable: !page.locked,
          }] : [];
        });
        const assessmentPages = new Map<string, CoursewareProject["pages"][number]["actions"]>();
        const assessmentScenes = new Map<string, NonNullable<NativeClassroomSeed["classroom"]>["scenes"][number]>();
        if (assessments.size) {
          const source = await host.call<NativeClassroomSeed>("courseware.classroom.source", { sessionId, projectId: project.projectId, jobId });
          if (source.projectId !== project.projectId || source.currentSourceRevision !== project.source.revision || source.project.source?.sha256 !== project.source.sha256 ||
              source.project.teachingRevision !== project.teachingRevision)
            throw new Error("Saved assessment context changed; read teaching again");
          for (const pageId of source.sourceRevision === project.source.revision ? assessments : []) {
            const scene = source.classroom?.scenes.find(scene => scene.id === pageId || scene.metadata?.nativePageId === pageId);
            if (!scene || !(scene.content.type === "quiz" || scene.metadata?.independentAssessment)) continue;
            assessmentScenes.set(pageId, scene);
            // Independent questions play canonical speech; embedded notes may still contain an old placeholder.
            assessmentPages.set(pageId, (scene.actions ?? []).filter(action => action.type === "speech" || action.type === "interaction_checkpoint")
              .map(action => ({ ...action, ...(action.type === "speech" && action.audioId && source.classroom?.audioManifest?.some(entry =>
                entry.sceneId === scene.id && entry.actionId === action.id && entry.audioId === action.audioId) ? { audioAssetId: action.audioId } : {}) })));
          }
        }
        const teachingProject = { ...project, pages: project.pages.map((page, index) =>
          ({ ...(keepEmbedded ? embedded.pages[index] : page), pageId: page.pageId, locked: page.locked || !!(keepEmbedded && embedded.pages[index].locked),
            ...(assessments.has(page.pageId) ? { actions: assessmentPages.get(page.pageId) ?? [] } : {}) })) };
        const teachingByPage = new Map(project.pages.flatMap(page => {
          const teaching = sceneTeachingForPage(raw, project, page.pageId);
          return teaching ? [[page.pageId, teaching] as const] : [];
        }));
        const pages = [], requiredObjectBindings = [], objectWarnings = [];
        let playbackSource: NativeClassroomSeed | undefined;
        const effectIssues: Array<{ code: string; pageId: string; pageNumber: number; actionId?: string; message: string; repair: "narration"; repairable: boolean }> = [];
        for (const pageNumber of selected) {
          const page = teachingProject.pages[pageNumber - 1];
          let text: string | undefined, notes: string | undefined, hasImages: boolean | undefined, diagnostic: string | undefined;
          if (numbers) try {
            const evidence = await host.call<NarrationEvidence>("courseware.pageEvidence", { sessionId, jobId, pageNumber });
            text = evidence.text; notes = evidence.notes; hasImages = evidence.elements.some(element => element.kind === "image");
          }
          catch (error) { diagnostic = String(error); }
          const savedSpeech = page.actions.filter(a => a.type === "speech");
          const speeches = savedSpeech.map(a => ({ actionId: a.id, text: a.text,
            audioReady: typeof a.audioAssetId === "string", ...(a.audioAssetId ? { audioAssetId: a.audioAssetId } : {}) }));
          const teaching = teachingByPage.get(page.pageId);
          const inspectObjects = teaching?.requiredObjects.length || savedSpeech.some(action =>
            action.attention !== undefined || Array.isArray(action.visualCues) && action.visualCues.length > 0);
          const mapped = inspectObjects ? (objectsForTeaching(raw, project, page.pageId) ?? []).filter(object => object.status === "mapped") : [];
          const nativeIds = keepEmbedded ? new Map(embedded.identity.pages[pageNumber - 1].objects.map(object =>
            [object.sourceShapeId, object.logicalId])) : undefined;
          const validTargets = new Set(mapped.flatMap(object => {
            if (!object.effectTargetEligible) return [];
            if (!nativeIds) return [object.objectId];
            const nativeId = object.sourceShapeId ? nativeIds.get(object.sourceShapeId) : undefined;
            return nativeId ? [nativeId] : [];
          }));
          if (teaching?.requiredObjects.length) {
            const requirements = resolveCoursewareRequiredObjects(teaching.requiredObjects, mapped);
            requiredObjectBindings.push({ pageId: page.pageId, pageNumber, requirements });
            const missing = requirements.filter(binding => !binding.resolved).map(binding => binding.requirement);
            if (missing.length) objectWarnings.push({ code: "OBJECT_BINDING_ADVISORY", pageId: page.pageId, pageNumber,
              message: `尚未单独对应到课件对象：${missing.join("、")}。请按实际画面讲解，效果只绑定已验证的对象。` });
          }
          const addEffectIssue = (code: string, message: string, actionId?: string) => effectIssues.push({
            code, pageNumber, pageId: page.pageId, ...(actionId ? { actionId } : {}), message, repair: "narration", repairable: !page.locked,
          });
          const conflict = speechAnimationConflict(page.actions.map(action => ({ id: String(action.id), type: String(action.type),
            visualCues: Array.isArray(action.visualCues) ? action.visualCues.filter(isCoursewareAttentionCue) : undefined })));
          if (conflict) addEffectIssue("ANIMATION_TARGET_CONFLICT",
            `第 ${pageNumber} 页讲解 ${conflict.actionId} 的动画 ${conflict.cueId} 在对象 ${conflict.elementId} 上发生顺序冲突。`, conflict.actionId);
          const effects = { highlight: new Set<string>(), spotlight: new Set<string>(), animation: new Set<string>() };
          for (const action of savedSpeech) {
            const targets = new Set<string>();
            if (isCoursewareAttentionIntent(action.attention)) {
              for (const id of action.attention.objectIds) {
                targets.add(id);
                effects[action.attention.type].add(id);
                if (action.attention.animation) effects.animation.add(id);
              }
            }
            for (const cue of Array.isArray(action.visualCues) ? action.visualCues : []) {
              if (!isCoursewareAttentionCue(cue)) continue;
              const effect = cue.effect;
              const kind = effect.type === "element_animation" ? "animation" : effect.type;
              for (const id of effect.type === "highlight" ? effect.elementIds : [effect.elementId, ...(effect.elementIds ?? [])]) {
                targets.add(id);
                effects[kind].add(id);
              }
            }
            for (const target of targets) {
              if (validTargets.has(target)) continue;
              const nativeShape = keepEmbedded && embedded.identity.pages[pageNumber - 1].objects.find(object => object.logicalId === target);
              if (nativeShape) {
                playbackSource ??= await host.call<NativeClassroomSeed>("courseware.classroom.source", { sessionId, projectId: project.projectId, jobId });
                if (playbackSource.project.source?.sha256 !== project.source.sha256 || playbackSource.project.teachingRevision !== project.teachingRevision)
                  throw new Error("Saved native object context changed; reload teaching");
                if (playbackSource.ir.pages[pageNumber - 1]?.elements.some(element => element.sourceGroupShapeIds?.includes(nativeShape.sourceShapeId)))
                  continue;
              }
              addEffectIssue("EFFECT_TARGET_MISSING", `第 ${pageNumber} 页讲解 ${action.id} 的效果目标 ${target} 未对应到本页可用对象。`, String(action.id));
            }
          }
          const durationMs = savedSpeech.length && savedSpeech.every(a => a.audioAssetId && Number.isSafeInteger(a.durationMs) && Number(a.durationMs) > 0)
            ? savedSpeech.reduce((sum, a) => sum + Number(a.durationMs), 0) : null;
          const budgetSeconds = teaching?.durationSeconds ?? null;
          const assessment = assessments.has(page.pageId);
          const isSilent = silent.has(page.pageId);
          const narrationReady = assessment || isSilent || hasDetailedNarration(page, nativeSaved || !!keepEmbedded);
          const assessmentScene = assessmentScenes.get(page.pageId);
          pages.push({ pageNumber, pageId: page.pageId, ...(keepEmbedded ? { nativePageId: embedded.pages[pageNumber - 1].pageId } : {}),
            locked: page.locked, ...(assessment ? { independentAssessment: true } : {}), hasNarration: speeches.length > 0,
            narrationReady, audioReady: assessment || isSilent || speeches.length > 0 && speeches.every(a => a.audioReady),
            teachingReady: !repairIssues.some(issue => issue.pageId === page.pageId) &&
              (assessment || isSilent || speeches.length > 0 && speeches.every(a => a.audioReady)) &&
              !page.actions.some(a => a.attention !== undefined || ["video_slot", "music_slot"].includes(String(a.type))),
            ...(isSilent ? { silent: true } : {}), ...(teaching && Array.isArray(numbers) ? { teaching } : {}),
            ...(assessmentScene ? { assessment: assessmentScene.content.type === "quiz"
              ? assessmentScene.content : page.actions.find(action => action.type === "interaction_checkpoint") } : {}),
            actions: page.actions, speeches, effects: Object.fromEntries(Object.entries(effects).map(([kind, ids]) => [kind, [...ids]])),
            narrationTiming: { durationMs, budgetSeconds, overBudget: durationMs !== null && budgetSeconds !== null && durationMs > budgetSeconds * 1000 },
            ...(text === undefined ? {} : { text, notes, hasImages }), ...(diagnostic ? { diagnostic } : {}) });
        }
        const materials = await host.call("courseware.material.list", { sessionId });
        await check();
        const quality = inspectCoursewareTeaching(teachingProject, teachingByPage, new Set([...assessments, ...silent]), nativeSaved || !!keepEmbedded);
        let completion = record(raw) && record(raw.completion) ? raw.completion : undefined;
        if (keepEmbedded && completion && Array.isArray(completion.issues)) {
          const nativeCodes = new Set(["NARRATION_MISSING", "AUDIO_MISSING", "ATTENTION_PENDING", "MUSIC_PENDING", "VIDEO_PENDING", "EFFECT_MISSING"]);
          const issues = completion.issues.filter(issue => !record(issue) || !nativeCodes.has(String(issue.code)));
          const requirementsUnknown = completion.issues.some(issue => record(issue) && issue.code === "EFFECT_MISSING" &&
            typeof issue.pageId === "string" && !teachingByPage.has(issue.pageId) && !assessments.has(issue.pageId) && !silent.has(issue.pageId));
          issues.push(...quality.issues.filter(issue => issue.code === "EFFECT_MISSING"));
          for (const [index, page] of teachingProject.pages.entries()) {
            if (assessments.has(page.pageId)) continue;
            const add = (code: string, message: string, actionId?: unknown) => issues.push({ code, pageId: page.pageId, pageNumber: index + 1,
              repair: "source", repairable: false, message: `第 ${index + 1} 页${actionId ? "的 " + actionId : ""}：${message}`, ...(actionId ? { actionId } : {}) });
            if (!silent.has(page.pageId) && !hasDetailedNarration(page, true))
              add("NARRATION_MISSING", "尚未保存完整讲解文字。");
            for (const action of page.actions) {
              if (action.type === "speech" && !action.audioAssetId) add("AUDIO_MISSING", "这段讲解尚未绑定配音。", action.id);
              else if (action.type === "music_slot") add("MUSIC_PENDING", "该音乐位置尚未绑定音乐。", action.id);
              else if (action.type === "video_slot") add("VIDEO_PENDING", "该视频位置尚未绑定视频。", action.id);
              else if (action.attention !== undefined) add("ATTENTION_PENDING", "该讲解的效果仍待同步。", action.id);
            }
          }
          const actions = teachingProject.pages.filter(page => !assessments.has(page.pageId)).flatMap(page => page.actions);
          const speeches = actions.filter(action => action.type === "speech");
          const audioReady = speeches.filter(action => action.audioAssetId).length;
          completion = { ...completion, ready: !requirementsUnknown && issues.length === 0 && (completion.ready === true || completion.issues.length > 0), issues, counts: { pages: project.pages.length,
            speeches: speeches.length, audioReady, audioMissing: speeches.length - audioReady,
            musicClips: actions.filter(action => action.type === "audio_clip").length,
            musicPending: actions.filter(action => action.type === "music_slot").length,
            questions: actions.filter(action => action.type === "interaction_checkpoint" && action.checkpointKind === "chapter_summary").length } };
        }
        if (completion && assessments.size) {
          const actions = teachingProject.pages.filter(page => !assessments.has(page.pageId)).flatMap(page => page.actions), speeches = actions.filter(action => action.type === "speech");
          const audioReady = speeches.filter(action => action.audioAssetId).length;
          completion = { ...completion, counts: { ...(record(completion.counts) ? completion.counts : {}),
            speeches: speeches.length, audioReady, audioMissing: speeches.length - audioReady,
            questions: [...assessmentScenes.values()].reduce((count, scene) => count + (scene.content.type === "quiz" ? scene.content.questions.length : 0),
              actions.filter(action => action.type === "interaction_checkpoint" && action.checkpointKind === "chapter_summary").length) } };
        }
        if (completion) completion = { ...completion, ready: completion.ready === true && !effectIssues.length && !repairIssues.length && materialCoverage.ready,
          issues: [...(Array.isArray(completion.issues) ? completion.issues : []), ...effectIssues, ...repairIssues, ...materialIssues],
          warnings: [...(Array.isArray(completion.warnings) ? completion.warnings : []), ...objectWarnings] };
        return { projectId: project.projectId, sourceRevision: project.source.revision,
          teachingRevision: project.teachingRevision, sourceSha256: project.source.sha256,
          ...(keepEmbedded ? { embeddedTeaching: true } : {}),
          educationContext: generationEducationContext(project.educationContext, generationEducation), pageCount: project.pages.length, pages, requiredObjectBindings,
          quality: { ...quality, issues: quality.issues.filter(issue => issue.code !== "NARRATION_MISSING" || !pages[issue.pageNumber - 1]?.narrationReady) },
          materials, ...(material ? { enrichment: material, materialCoverage } : {}),
          ...(completion ? { completion } : {}),
          ...(currentTeachingPlan ? { approvedPlan: currentTeachingPlan } : {}),
          narrationReady: materialCoverage.ready && pages.every(page => page.narrationReady), audioReady: pages.every(page => page.audioReady),
          teachingReady: materialCoverage.ready && !effectIssues.length && !repairIssues.length && pages.every(page => page.teachingReady) };
      }
      const repairs = nativeRepairStore(host, path, check);
      let repairState = await repairs.read(sessionId, project.projectId);
      const skippedPages = selected.flatMap(pageNumber => {
        const pageId = project.pages[pageNumber - 1].pageId;
        const reason = assessments.has(pageId) ? "independent-assessment" : silent.has(pageId) ? "explicit-silence" :
          enrichment?.script?.policy !== "revise" && scriptPages.has(pageId) && !input.repairRequiredTeaching ? "preserved-script" :
          !input.repairRequiredTeaching && !input.replaceExistingSpeech && !repairState?.failures[pageId] &&
          hasDetailedNarration(project.pages[pageNumber - 1], nativeSaved) ? "saved-narration" : "";
        return reason ? [{ pageNumber, pageId, reason }] : [];
      });
      const skipped = new Set(skippedPages.map(page => page.pageNumber));
      let bodySelected = selected.filter(n => !skipped.has(n));
      if (!bodySelected.length) return { savedPages: [], skippedPages, failures: [], diagnostics: [], applied: false, saved: true, audioReady: true };
      if (input.repairRequiredTeaching) {
        const unfinished = bodySelected.filter(number => !hasDetailedNarration(project.pages[number - 1], nativeSaved));
        if (unfinished.length) throw new Error(`Detailed narration is missing on pages ${unfinished.join(", ")}; call courseware_narration_propose without repairRequiredTeaching to generate and save detailed narration before TTS. Repair mode preserves existing speech and cannot promote an outline.`);
      }
      const detail = await host.call<{ session?: { providerId?: string; modelId?: string; thinkingLevel?: string; mode?: string } }>("session.get", { id: sessionId, messageLimit: 1 });
      const session = detail.session;
      if (!session || session.mode !== "agent" || !this.resolveModel && (!session.providerId || !session.modelId))
        throw new Error("Select an Agent model first");
      const model = this.resolveModel ? await this.resolveModel(sessionId) : { modelKey: `${session.providerId}/${session.modelId}`, thinkingLevel: session.thinkingLevel };
      const current = async (expected = project) => {
        await check();
        const latest = await host.call<{ project: unknown }>("courseware.project.get", { sessionId, projectId: project.projectId });
        const next = await host.call<typeof detail>("session.get", { id: sessionId, messageLimit: 1 });
        const effective = this.resolveModel ? await this.resolveModel(sessionId) : model;
        if (JSON.stringify(latest.project) !== JSON.stringify(expected) || !next.session ||
            ["providerId", "modelId", "thinkingLevel", "mode"].some(k => Reflect.get(next.session!, k) !== Reflect.get(session, k)) ||
            effective.modelKey !== model.modelKey || effective.thinkingLevel !== model.thinkingLevel) throw new Error("Teaching or Chat model changed during generation");
        await check();
      };
      const turnId = await this.readTurnId?.();
      const blocked: Array<{ pageNumber: number; error: string; code: string; retriable: boolean }> = [];
      const draftVersions: Record<number,string> = {};
      const drafts = new Set(host.progress?.list(sessionId,path).filter(row => row.project === project.projectId && row.kind === "narration" && row.draftHash && row.state !== "approved").map(row => row.version));
      const attemptKeys = new Map<number, string>();
      if (turnId) {
        const pages = structuredClone(repairState.narration?.turnId === turnId ? repairState.narration.pages : {});
        for (const number of bodySelected) {
          const page = project.pages[number - 1];
          const evidence = await host.call<NarrationEvidence>("courseware.pageEvidence", { sessionId, jobId, pageNumber: number });
          const key = createHash("sha256").update(JSON.stringify([page, evidence, model, generationEducation,
            sceneTeachingForPage(raw, project, page.pageId), input.repairRequiredTeaching === true])).digest("hex");
          attemptKeys.set(number, key);
          draftVersions[number] = createHash("sha256").update(JSON.stringify([1,key,project.source.sha256,currentTeachingPlan,
            String(input.instruction).split("\n\n本次补缺建议")[0],input.speechCount])).digest("hex");
          if (drafts.has(draftVersions[number])) continue;
          const attempt = pages[key] ?? { attempts: 0 };
          if (attempt.error || attempt.attempts >= 3) blocked.push({ pageNumber: number,
            error: attempt.error ?? "Unchanged page exhausted its narration attempts for this user turn; preserve saved pages and report the failure",
            code: attempt.code ?? "COURSEWARE_NARRATION_RETRY_EXHAUSTED", retriable: false });
          else pages[key] = { ...attempt, attempts: attempt.attempts + 1 };
        }
        await current();
        if (await this.readTurnId() !== turnId) throw new Error("Courseware user turn changed");
        bodySelected = bodySelected.filter(number => !blocked.some(page => page.pageNumber === number));
        if (!bodySelected.length) return { savedPages: [], skippedPages, failures: blocked, diagnostics: [], applied: false, saved: false, audioReady: false };
        // Reserve before model work, including failures before speech generation starts.
        repairState = await repairs.writeNarration(sessionId, project.projectId, repairState, { turnId, pages });
      }
      if (input.repairRequiredTeaching === true) {
        const pending = Object.fromEntries(bodySelected.map(number => [project.pages[number - 1].pageId, requiredRepairPending]));
        repairState = await repairs.write(sessionId, project.projectId, repairState, { ...repairState.failures, ...pending });
      }
      const result = await generateSavedNarrationBatch({ host, sessionId, jobId, project, generationEducation,progress:host.progress,document:path,turnId,draftVersions, bytes, selected: bodySelected, approvedPlan: currentTeachingPlan,
        instruction: input.instruction as string, speechCount: input.speechCount as number | undefined,
        repairRequiredTeaching: input.repairRequiredTeaching === true, model, complete: this.complete, completeVision: this.completeVision,
        releaseForGeneration, withSaveJob: (expected, save) => this.withSaved(sessionId, canDispatch, async parsed => {
          if (JSON.stringify(parsed.project) !== JSON.stringify(expected)) throw new Error("Teaching changed during generation");
          await current(expected);
          return save(parsed.jobId);
        }),
        current, cache: this.pageEvidenceCache, canDispatch });
      if (turnId && result.failures.some(failure => failure.retriable === false)) {
        const pages = structuredClone(repairState.narration!.pages);
        for (const failure of result.failures) {
          const key = attemptKeys.get(failure.pageNumber);
          if (failure.retriable !== false || !key) continue;
          pages[key] = { ...pages[key], error: failure.error.slice(0, 2000),
            ...(failure.code && /^[A-Z][A-Z0-9_]{0,99}$/u.test(failure.code) ? { code: failure.code } : {}) };
        }
        if (await this.readTurnId() !== turnId) throw new Error("Courseware user turn changed");
        repairState = await repairs.writeNarration(sessionId, project.projectId, repairState, { turnId, pages });
      }
      result.failures.push(...blocked);
      if (blocked.length) result.saved = false;
      if (!result.savedPages.length || !canDispatch()) return { ...result, skippedPages };
      return this.withSaved(sessionId, canDispatch, async saved => {
        if (saved.project.source.sha256 !== project.source.sha256 || saved.project.teachingRevision !== result.teachingRevision)
          throw new Error("Saved teaching changed before native animation synchronization");
        const updated = await persistSavedSpeechAnimations(saved, sessionId, () => {
          if (!canDispatch()) throw new Error("Courseware turn ended before native animation save");
        });
        const remaining = completedRepairFailures(repairState, result.savedPages);
        if (remaining) await nativeRepairStore(host, path, () => saved.check(updated.source.sha256))
          .write(sessionId, project.projectId, repairState, remaining);
        return { ...result, skippedPages, sourceSha256: updated.source.sha256, teachingRevision: updated.teachingRevision };
      });
    });
  }

  ownsReview(payload: unknown, decide: boolean): boolean {
    return record(payload) && savedId(payload[decide ? "reviewId" : "candidateId"]);
  }
  ownsView(payload: unknown): boolean { return record(payload) && savedId(payload.viewId); }

  async review(payload: unknown): Promise<CoursewareNarrationReview> {
    if (!record(payload) || Object.keys(payload).sort().join(",") !== "candidateId,sessionId" || typeof payload.sessionId !== "string" || !savedId(payload.candidateId)) throw new Error("Invalid saved narration review");
    const { sessionId, candidateId } = payload;
    return this.withSaved(sessionId, undefined, async ({ host, project, check }) => {
      const candidate = await host.call<unknown>("courseware.narrationCandidate.get", { sessionId, projectId: project.projectId, candidateId });
      if (!record(candidate) || candidate.candidateId !== candidateId || !isTeachingWrite(candidate.write) || candidate.write.projectId !== project.projectId ||
          !["needs-review", "adopted", "rejected"].includes(String(candidate.status)) || candidate.audioReady !== false) throw new Error("Invalid saved narration candidate");
      const write = candidate.write;
      const pageNumber = project.pages.findIndex(p => p.pageId === write.pageId) + 1;
      if (!pageNumber) throw new Error("Candidate page is missing");
      const context = await host.call("courseware.project.context", { sessionId, projectId: project.projectId });
      const teaching = { viewId: `saved-${randomUUID()}`, project, pageId: candidate.write.pageId, pageNumber,
        teachingObjects: objectsForTeaching(context, project, candidate.write.pageId) };
      const view: CoursewareNarrationReview = { reviewId: `saved-${randomUUID()}`, candidateId, teaching, actions: candidate.write.actions,
        status: candidate.status as CoursewareNarrationReview["status"], stale: candidate.stale !== false, audioReady: false };
      await check();
      this.reviews.set(view.reviewId, { sessionId, view });
      if (this.reviews.size > 100) this.reviews.delete(this.reviews.keys().next().value!);
      return structuredClone(view);
    });
  }

  async draft(payload: unknown) {
    if (!record(payload) || Object.keys(payload).join(",") !== "viewId" || !savedId(payload.viewId)) throw new Error("Invalid saved narration view");
    const review = [...this.reviews.values()].find(r => r.view.teaching.viewId === payload.viewId);
    if (!review || this.getSession() !== review.sessionId) throw new Error("Narration review changed");
    const host = this.getHost();
    if (!host) throw new Error("Host is unavailable");
    return host.call("courseware.teachingDraft.get", { sessionId: review.sessionId, projectId: review.view.teaching.project.projectId, pageId: review.view.teaching.pageId });
  }

  async decide(payload: unknown) {
    if (!record(payload) || Object.keys(payload).sort().join(",") !== "decision,reviewId" || typeof payload.reviewId !== "string" || !["adopt", "reject"].includes(String(payload.decision))) throw new Error("Invalid saved narration decision");
    const review = this.reviews.get(payload.reviewId);
    if (!review || review.view.status !== "needs-review") throw new Error("Open the narration review again");
    return this.withSaved(review.sessionId, undefined, async saved => {
      const { host, jobId, project, check } = saved;
      if (JSON.stringify(project) !== JSON.stringify(review.view.teaching.project)) throw new Error("Teaching changed; review the candidate again");
      if ((await this.draft({ viewId: review.view.teaching.viewId }) as { draft: unknown }).draft) throw new Error("Resolve the saved narration draft before adopting");
      await check();
      this.reviews.delete(payload.reviewId as string);
      const identity = { sessionId: review.sessionId, candidateId: review.view.candidateId };
      const result = payload.decision === "adopt" ? await host.call<{ project: CoursewareProject }>("courseware.narrationCandidate.adopt", { ...identity, jobId })
        : (await host.call("courseware.narrationCandidate.reject", { ...identity, projectId: project.projectId }), { project });
      return { ...review.view.teaching, project: payload.decision === "adopt"
        ? await persistSavedSpeechAnimations({ ...saved, project: result.project }, review.sessionId, () => {
          if (this.getSession() !== review.sessionId) throw new Error("Narration review changed");
        }) : result.project };
    });
  }
}
