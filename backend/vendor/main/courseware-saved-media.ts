import { coursewareMediaRecovery } from "@pi-desktop/shared";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { CoursewareCanvasMusicView, CoursewareProject, CoursewareTtsView, MediaCanvasDocument } from "@pi-desktop/shared";
import type { DesktopAuthSession } from "./auth-session";
import type { CoursewareSavedNarration, SavedCourseware } from "./courseware-saved-narration";
import { CoursewareTtsCoordinator } from "./courseware-tts";
import { CoursewareCanvasMusic } from "./courseware-canvas-music";
import { assessmentPageIds, sceneTeachingForPage } from "./courseware-scene-object-view";
import { pageVoiceKey } from "./courseware-saved-review";
import { savedMediaPage } from "./courseware-saved-media-page";
import { COURSEWARE_GENERATION_LIMITS } from "./courseware-generation-queue";
import { musicRequestHash, type MusicOptions } from "./courseware-music-request";
import { savedVideo, type SavedVideoIntent } from "./courseware-saved-video";
import { assertCoursewareRetryable, coursewareRetryable, coursewareRetryIntentId, currentCoursewareAttempts, resolveMusicPreparation } from "./courseware-retry";
import { persistSavedSpeechAnimations } from "./courseware-saved-animations";
import { inspectNativePlayback } from "@pi-desktop/courseware-runtime/node";
import { hasEmbeddedTeaching, readNativeTeachingPackage, type NativeTeachingPackage } from "./courseware-native-package";
import type { NativeClassroomSeed } from "./courseware-classroom-native";
import type { NativeChatAudioContext } from "./courseware-native-chat-audio";
import type { NativeChatVideoContext } from "./courseware-native-video";
import type { NativeChatMusicContext } from "./courseware-native-music";

type Auth = Pick<DesktopAuthSession, "getCoursewarePrincipal" | "coursewareMedia">;
type Job = { actionId?: string; kind: "tts" | "music" | "video"; intentId: string; pageNumber: number; sourceSha256: string };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown): v is string => typeof v === "string" && /^[\w.-]{1,128}$/u.test(v) && ![".", ".."].includes(v);
const slotKey = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 16);
const musicPrefix = (sha: string, page: number) => `auto-music-${sha}-p${page}-`;
const waiting = (v: CoursewareTtsView | CoursewareCanvasMusicView) => coursewareMediaRecovery({ media: v }) === "pending";

export class CoursewareSavedMedia {
  constructor(private saved: CoursewareSavedNarration, private auth: Auth,
    private decodeAudio: (bytes: Buffer, mime: "audio/wav" | "audio/mpeg") => Promise<number>,
    private decodeVideo?: (bytes: Buffer) => Promise<{ durationMs: number; width: number; height: number }>,
    private nativeAudio?: (sessionId: string, name: string, input: Record<string, unknown>,
      binding: { projectId: string; sourceSha256: string }, canDispatch: () => boolean) => Promise<unknown> | undefined,
    private nativeSlot?: (kind: "video" | "music", sessionId: string, name: string, input: Record<string, unknown>,
      binding: { projectId: string; sourceSha256: string }, canDispatch: () => boolean) => Promise<unknown> | undefined) {}

  private async embeddedAudio(saved: SavedCourseware, sessionId: string, name: string, input: Record<string, unknown>, canDispatch: () => boolean) {
    await saved.check();
    const result = this.nativeAudio?.(sessionId, name, input, {
      projectId: saved.project.projectId, sourceSha256: saved.project.source.sha256,
    }, canDispatch);
    if (result) {
      const value = await result;
      if (value !== undefined) return value;
    }
    if (name !== "courseware_media_context") throw new Error("请在当前会话打开原生课件的「课件编辑」，再继续处理已有配音任务");
  }

  private async embeddedSlot(kind: "video" | "music", saved: SavedCourseware, sessionId: string, name: string, input: Record<string, unknown>, canDispatch: () => boolean) {
    await saved.check();
    const result = this.nativeSlot?.(kind, sessionId, name, input, {
      projectId: saved.project.projectId, sourceSha256: saved.project.source.sha256,
    }, canDispatch);
    if (result) {
      const value = await result;
      if (value !== undefined) return value;
    }
    if (name !== "courseware_media_context") throw new Error(`请在当前会话打开原生课件的「课件编辑」，再继续处理${kind === "video" ? "视频" : "音乐"}`);
  }

  private scope(sessionId: string, projectId: string) {
    const principal = this.auth.getCoursewarePrincipal();
    principal.assertCurrent();
    return { sessionId, projectId, principalKey: principal.key };
  }

  async execute(sessionId: string, name: string, args: unknown, canDispatch: () => boolean, retryProjectId?: string): Promise<unknown> {
    if (!record(args)) throw new Error("Invalid saved media arguments");
    const input = structuredClone(args);
    if (name === "courseware_media_context") {
      if (Object.keys(input).some(k => !["kind", "continueTeaching"].includes(k)) ||
          input.continueTeaching !== undefined && typeof input.continueTeaching !== "boolean" || input.kind !== undefined && !["tts", "music", "video"].includes(String(input.kind)))
        throw new Error("Invalid saved media context");
      const narration = await this.saved.execute(sessionId, "courseware_narration_context", {}, canDispatch);
      if (!record(narration) || typeof narration.projectId !== "string")
        throw new Error("当前课件目标已改变，请重新读取任务和教学状态");
      const embedded = narration.embeddedTeaching === true;
      const pagesWithTeaching = embedded && Array.isArray(narration.pages) ? narration.pages as CoursewareProject["pages"] : undefined;
      const videoReadyInNative = !pagesWithTeaching?.some(page => page.actions.some(a => a.type === "video_slot"));
      let native: NativeChatAudioContext | undefined, nativeVideo: NativeChatVideoContext | undefined, nativeMusic: NativeChatMusicContext | undefined;
      if (embedded && typeof narration.projectId === "string" && typeof narration.sourceSha256 === "string") {
        const binding = { projectId: narration.projectId, sourceSha256: narration.sourceSha256 };
        // A background save can need the parser. Read the native orders before taking its slot.
        native = await this.nativeAudio?.(sessionId, name, input, binding, canDispatch) as NativeChatAudioContext | undefined;
        if (!videoReadyInNative || input.kind === "video")
          nativeVideo = await this.nativeSlot?.("video", sessionId, name, input, binding, canDispatch) as NativeChatVideoContext | undefined;
        nativeMusic = await this.nativeSlot?.("music", sessionId, name, input, binding, canDispatch) as NativeChatMusicContext | undefined;
      }
      const status = await this.saved.withSaved(sessionId, canDispatch, async saved => {
        const { host, project } = saved, jobs: Job[] = [];
        const principal = this.auth.getCoursewarePrincipal();
        if (narration.projectId !== project.projectId) throw new Error("当前课件目标已改变，请重新读取任务和教学状态");
        if (narration.sourceSha256 !== project.source.sha256 || narration.teachingRevision !== project.teachingRevision) return null;
        const scope = this.scope(sessionId, project.projectId);
        const pages = pagesWithTeaching ?? project.pages;
        const assessmentNumbers = new Set(Array.isArray(narration.pages) ? narration.pages.filter(page => record(page) &&
          page.independentAssessment === true).map(page => page.pageNumber) : []);
        const videoReady = !pages.some(page => page.actions.some(a => a.type === "video_slot"));
        if (native) jobs.push(...native.jobs.filter(job => !assessmentNumbers.has(job.pageNumber)));
        if (nativeVideo) jobs.push(...nativeVideo.jobs);
        if (nativeMusic) jobs.push(...nativeMusic.jobs);
        if (!embedded) {
          const { intents } = await host.call<{ intents: Array<{ selection: { intentId: string; pageId: string; actionId: string }; phase: string }> }>("courseware.tts.list", scope);
          if (!Array.isArray(intents) || intents.length > 1000) throw new Error("Invalid saved TTS jobs");
          const activeIntents = currentCoursewareAttempts(intents.map(intent => ({ ...intent, intentId: intent.selection.intentId })));
          for (const [index, page] of project.pages.entries()) for (const action of page.actions) {
            if (assessmentNumbers.has(index + 1) || action.type !== "speech" || action.audioAssetId) continue;
            for (const intent of activeIntents.filter(i => i.selection.pageId === page.pageId && i.selection.actionId === action.id)) {
              const journal = await host.call<{ intent: { sourceSha256: string; boundSource?: { sha256: string }; request: { input: string } } }>("courseware.tts.get", { ...scope, intentId: intent.selection.intentId });
              if ((journal.intent.boundSource?.sha256 ?? journal.intent.sourceSha256) === project.source.sha256 && journal.intent.request.input === action.text && !["prepared", "rejected"].includes(intent.phase))
                jobs.push({ kind: "tts", actionId: action.id as string, intentId: intent.selection.intentId, pageNumber: index + 1, sourceSha256: project.source.sha256 });
            }
          }
        }
        const music = this.music(saved, sessionId, 1, canDispatch);
        const tracks = currentCoursewareAttempts(await music.list({ sessionId }));
        const unresolvedOriginals = tracks.filter(t => t.unresolvedProjectId === project.projectId && t.operation === "music" && !["prepared", "rejected"].includes(t.phase))
          .map(t => ({ kind: "music", intentId: t.intentId, recovery: "unknown", reason: "Legacy original has no verified saved target" }));
        for (const [index, page] of pages.entries()) {
          const matching = tracks.filter(t => t.target ? t.target.projectId === project.projectId && t.target.pageId === page.pageId : t.draft.id.startsWith(musicPrefix(project.source.sha256, index + 1)));
          for (const track of matching.filter(t => t.operation === "music" && !["prepared", "rejected"].includes(t.phase))) {
            const exported = matching.find(t => t.operation === "music-export" && t.sourceIntentId === track.intentId);
            const suffix = track.draft.id.slice(musicPrefix(project.source.sha256, index + 1).length);
            const slot = track.target ? slotKey(track.target.actionId) : /^[a-f0-9]{16}-[a-f0-9]{24,32}$/u.test(suffix) ? suffix.slice(0, 16) : undefined;
            if (slot && page.actions.some(a => a.type === "audio_clip" && slotKey(String(a.id)) === slot)) continue;
            if (exported?.asset && page.actions.some(a => a.type === "audio_clip" && a.audioAssetId === `music-${exported.asset!.sha256}` && (!slot || slotKey(String(a.id)) === slot))) continue;
            const actionId = slot ? page.actions.find(a => slotKey(String(a.id)) === slot)?.id as string | undefined : undefined;
            if (embedded) {
              if (nativeMusic?.jobs.some(job => job.intentId === track.intentId)) continue;
              unresolvedOriginals.push({ kind: "music", intentId: track.intentId, recovery: "unknown",
                pageNumber: index + 1, ...(actionId ? { actionId } : {}), reason: "Legacy music order has no verified binding to the native PPTX" });
              continue;
            }
            jobs.push({ kind: "music", ...(actionId ? { actionId } : {}), intentId: track.intentId, pageNumber: index + 1, sourceSha256: project.source.sha256 });
          }
        }
        if (!embedded && project.pages.some(page => page.actions.some(a => a.type === "video_slot" || a.type === "video_clip"))) {
          const videos = await host.call<{ intents: SavedVideoIntent[] }>("courseware.video.list", scope);
          for (const intent of currentCoursewareAttempts(videos.intents)) {
            const index = project.pages.findIndex(page => page.pageId === intent.pageId && page.actions.some(a => a.id === intent.slotId &&
              a.type === "video_slot" && a.prompt === intent.prompt && (a.durationSeconds ?? 5) === (intent.durationSeconds ?? 5)));
            if (index >= 0 && (intent.boundSource ?? intent.source).sha256 === project.source.sha256 && intent.phase !== "prepared" && intent.phase !== "adopted")
              jobs.push({ kind: "video", actionId: intent.slotId, intentId: intent.intentId, pageNumber: index + 1, sourceSha256: project.source.sha256 });
          }
        }
        const models = input.kind === "video" ? embedded ? nativeVideo?.models : await this.auth.coursewareMedia.video.models()
          : input.kind === "tts" ? embedded ? native?.models : await this.auth.coursewareMedia.getTtsModels(undefined, project.educationContext)
          : input.kind === "music" ? embedded ? nativeMusic?.models : await music.models({ sessionId }) : undefined;
        await saved.check(); principal.assertCurrent();
        const originals = [...unresolvedOriginals, ...(native?.unresolvedOriginals.filter(job => !assessmentNumbers.has(job.pageNumber)) ?? []), ...(nativeVideo?.unresolvedOriginals ?? []), ...(nativeMusic?.unresolvedOriginals ?? [])];
        const playbackPreflight = !jobs.length && !originals.length && narration.teachingReady === true && videoReady
          ? await this.playbackPreflight(saved, sessionId) : undefined;
        const completion = embedded && record(narration.completion) && Array.isArray(narration.completion.issues) && Array.isArray(narration.pages)
          ? { ...narration.completion, issues: narration.completion.issues.map(issue => {
              if (!record(issue)) return issue;
              if (!native && issue.repair === "narration") return { ...issue, repairable: false };
              const page = (narration.pages as typeof project.pages)[Number(issue.pageNumber) - 1];
              if (issue.code === "VIDEO_PENDING" && nativeVideo && page && !page.locked)
                return { ...issue, repair: "video", repairable: true };
              if (issue.code === "MUSIC_PENDING" && nativeMusic && page && !page.locked)
                return { ...issue, repair: "music", repairable: true };
              if (!native || !["AUDIO_MISSING", "NARRATION_MISSING"].includes(String(issue.code))) return issue;
              return page && !page.locked ? { ...issue, repair: issue.code === "AUDIO_MISSING" ? "tts" : "narration", repairable: true } : issue;
            }) }
          : undefined;
        return { ...narration, jobs, unresolvedOriginals: originals, videoReady,
          ...(embedded ? { nativeTeaching: true, ...(!native ? { embeddedEditorRequired: true } : {}) } : {}), ...(models ? { models } : {}),
          ...(completion ? { completion } : {}), ...(playbackPreflight ? { playbackPreflight } : {}) };
      });
      if (status !== null && (retryProjectId === undefined || status.projectId === retryProjectId)) return status;
      if (retryProjectId !== undefined || !canDispatch()) throw new Error("课件版本再次改变，请等保存完成后读取 courseware_media_context");
      return this.execute(sessionId, name, input, canDispatch, narration.projectId);
    }
    if (name === "courseware_media_refresh" && input.kind === "tts" && input.recover === true) {
      return this.recoverTts(sessionId, input, canDispatch);
    }
    if (!["courseware_media_prepare", "courseware_media_refresh"].includes(name) ||
        !["tts", "music", "video"].includes(String(input.kind)) || !Number.isInteger(input.pageNumber) || Number(input.pageNumber) < 1 ||
        typeof input.sourceSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(input.sourceSha256)) throw new Error("Invalid saved media request");
    const prepare = name === "courseware_media_prepare";
    const expectedRevision=input.expectedTeachingRevision;
    const expectedPageVoiceKey=input.expectedPageVoiceKey;
    if (prepare && input.kind==="tts") {
      delete input.expectedTeachingRevision;
      delete input.expectedPageVoiceKey;
    }
    const allowed = prepare ? ["kind", "pageNumber", "sourceSha256", "model", ...(input.kind === "tts" ? ["actionId", "actionIds", "voice"] : input.kind === "video" ? ["actionId"] : ["prompt", "music", "actionId", "replaceFailedIntentId"])]
      : ["kind", "pageNumber", "sourceSha256", "intentId", ...(input.kind === "tts" ? ["intentIds"] : []), "waitForUpdate", "retryFailed", "model", ...(input.kind === "tts" ? ["voice"] : [])];
    if (Object.keys(input).some(k => !allowed.includes(k)) || input.replaceFailedIntentId !== undefined && (!id(input.replaceFailedIntentId) || !id(input.actionId)) || prepare && !id(input.model) ||
        !prepare && input.intentIds === undefined && !id(input.intentId) ||
        input.waitForUpdate !== undefined && typeof input.waitForUpdate !== "boolean" ||
        input.retryFailed !== undefined && typeof input.retryFailed !== "boolean" ||
        input.retryFailed === true && (!id(input.intentId) || input.intentIds !== undefined) ||
        !prepare && (input.model !== undefined || input.voice !== undefined) && input.retryFailed !== true ||
        !prepare && input.model !== undefined && !id(input.model) ||
        !prepare && input.voice !== undefined && input.voice !== null &&
          (typeof input.voice !== "string" || !/^[A-Za-z0-9_-]{1,64}$/u.test(input.voice))) throw new Error("Invalid saved media fields");
    return this.saved.withSaved(sessionId, canDispatch, async saved => {
      if (saved.project.source.sha256 !== input.sourceSha256) throw new Error("Saved media source changed");
      if (expectedPageVoiceKey !== undefined) {
        const page = saved.project.pages[Number(input.pageNumber) - 1];
        if (!page || pageVoiceKey(saved.project, page) !== expectedPageVoiceKey) throw new Error("Saved speech changed after review");
      } else if (expectedRevision !== undefined && saved.project.teachingRevision !== expectedRevision) {
        throw new Error("Saved speech changed after review");
      }
      if (input.kind === "video") {
        if (await this.hasEmbeddedTeaching(saved)) {
          await saved.release();
          return this.embeddedSlot("video", saved, sessionId, name, input, canDispatch);
        }
        if (!this.decodeVideo) throw new Error("Video decoder unavailable");
        return savedVideo(input, saved, sessionId, this.auth, this.decodeVideo, prepare);
      }
      if (input.kind === "tts" && await this.hasEmbeddedTeaching(saved)) {
        await saved.release();
        return this.embeddedAudio(saved, sessionId, name, input, canDispatch);
      }
      if (input.kind === "music" && await this.hasEmbeddedTeaching(saved)) {
        const pageNumber = Number(input.pageNumber), page = saved.project.pages[pageNumber - 1];
        if (!page || page.locked) throw new Error("Saved media page missing or locked");
        if (prepare) {
          const rows = currentCoursewareAttempts(await this.music(saved, sessionId, pageNumber, canDispatch).list({ sessionId }));
          const prefix = musicPrefix(saved.project.source.sha256, pageNumber);
          const unresolvedSlot = (row: CoursewareCanvasMusicView) => row.target
            ? row.target.projectId === saved.project.projectId && row.target.pageId === page.pageId && row.target.actionId === input.actionId &&
              (row.target.source.sha256 !== saved.project.source.sha256 || row.target.prompt !== row.draft.prompt)
            : row.draft.id.startsWith(prefix) && (typeof input.actionId === "string"
              ? row.draft.id.startsWith(prefix + slotKey(input.actionId) + "-") : row.draft.prompt === input.prompt);
          if (rows.some(row => row.operation === "music" && !["prepared", "rejected"].includes(row.phase) && unresolvedSlot(row)))
            throw new Error("此音乐位置的旧订单缺少可验证的绑定，请核对该订单和课件位置。");
        }
        await saved.release();
        return this.embeddedSlot("music", saved, sessionId, name, input, canDispatch);
      }
      const pageNumber = Number(input.pageNumber), page = saved.project.pages[pageNumber - 1];
      if (!page || page.locked) throw new Error("Saved media page missing or locked");
      if (input.kind === "tts") {
        if (prepare ? input.actionIds !== undefined : input.intentIds !== undefined) {
          const result = await this.ttsBatch(saved, sessionId, input, prepare);
          return result.saved ? this.finishAnimations(saved, sessionId, canDispatch, result) : result;
        }
        if (prepare && page.actions.some(a => a.type === "speech" && a.id === input.actionId && a.audioAssetId))
          return this.finishAnimations(saved, sessionId, canDispatch, { saved: true, audioReady: true, pageNumber, actionId: input.actionId });
        const value = await this.tts(saved, sessionId, input, prepare);
        if (value.archived) return this.finishAnimations(saved, sessionId, canDispatch, await this.adoptTts(saved, sessionId, value.job));
        return { job: value.job, media: value.media, saved: false, waitingFor: waiting(value.media) ? "service" : null };
      }
      let bound = savedMediaPage(saved, sessionId, pageNumber);
      let job: Job;
      const slot = input.actionId === undefined ? undefined : page.actions.find(a => ["music_slot", "audio_clip"].includes(String(a.type)) && a.id === input.actionId);
      if (prepare && input.actionId !== undefined && (!id(input.actionId) || !slot)) throw new Error("Saved music slot changed");
      if (prepare && page.actions.some(a => a.type === "music_slot") && !slot) throw new Error("Music requires its saved slot actionId");
      let musicSlotId = slot?.id as string | undefined;
      const music = this.music(saved, sessionId, pageNumber, canDispatch);
      const allRows = await music.list({ sessionId });
      const rows = currentCoursewareAttempts(allRows);
      let row: CoursewareCanvasMusicView;
      if (prepare) {
        if (typeof input.prompt !== "string" || input.prompt.length > 4000 || !record(input.music)) throw new Error("Invalid music prompt/options");
        if (slot?.type === "audio_clip") return { saved: true, audioReady: true, pageNumber, actionId: slot.id };
        if (saved.project.taskType === "scene") {
          const context = await saved.host.call("courseware.project.context", { sessionId, projectId: saved.project.projectId });
          const teaching = sceneTeachingForPage(context, saved.project, page.pageId);
          await bound.check();
          if (teaching && !teaching.music) throw new Error("Music is not approved on this logical page; repair its unsubmitted slot instead");
        }
        if (rows.some(r => r.unresolvedProjectId === saved.project.projectId && !["prepared", "rejected"].includes(r.phase)))
          throw new Error("Original legacy music binding is unresolved; inspect its original intent before another submission");
        const request = { kind: "music" as const, model: input.model as string, input: input.prompt, music: input.music as MusicOptions };
        const requestHash = musicRequestHash(request);
        const draftId = musicPrefix(saved.project.source.sha256, pageNumber) + (musicSlotId ? `${slotKey(musicSlotId)}-` : "") + requestHash.slice(0, musicSlotId ? 24 : 32);
        const matching = rows.filter(r => r.operation === "music" && r.phase !== "rejected" && (musicSlotId
          ? r.target ? r.target.projectId === saved.project.projectId && r.target.pageId === page.pageId && r.target.actionId === musicSlotId : r.draft.id.startsWith(musicPrefix(saved.project.source.sha256, pageNumber) + slotKey(musicSlotId) + "-")
          : r.draft.id === draftId));
        const submitted = matching.filter(r => r.phase !== "prepared");
        if (submitted.length > 1) throw new Error("Multiple music orders for this slot; inspect their original receipts");
        const original = submitted[0] ?? matching.find(r => r.music &&
          musicRequestHash({ kind: "music", model: r.model, input: r.draft.prompt, music: r.music }) === requestHash);
        if (original?.target && original.target.source.sha256 !== saved.project.source.sha256) throw new Error("Original music source binding is unresolved; retain its intent");
        const preparation = await resolveMusicPreparation(original, input.replaceFailedIntentId, request,
          { pageNumber, sourceSha256: saved.project.source.sha256, actionId: musicSlotId }, intentId => music.status({ sessionId, intentId }));
        if (preparation.retained) return preparation.retained;
        if (preparation.successor) {
          if (slot?.type !== "music_slot" || !request.input.trim() ||
              slot.prompt !== original!.draft.prompt && slot.prompt !== request.input) throw new Error("音乐位置已变化，请重新读取该页");
          if (slot.prompt !== request.input || slot.title !== request.music.title) {
            await bound.check();
            const actions = page.actions.map(action => action.id === slot.id ? { ...slot, prompt: request.input, title: request.music.title } : action);
            const { project } = await saved.host.call<{ project: CoursewareProject }>("courseware.teaching.write", { sessionId, write: {
              projectId: saved.project.projectId, pageId: page.pageId, expectedSourceRevision: saved.project.source.revision,
              expectedTeachingRevision: saved.project.teachingRevision, actions } });
            if (project.projectId !== saved.project.projectId || project.source.sha256 !== saved.project.source.sha256 ||
                !project.pages[pageNumber - 1]?.actions.some(a => a.id === slot.id && a.type === "music_slot" && a.prompt === request.input && a.title === request.music.title))
              throw new Error("未能核对换词后的音乐位置");
            saved.project = project;
            bound = savedMediaPage(saved, sessionId, pageNumber);
            await bound.check();
          }
        }
        const existing = preparation.row;
        const exported = existing && rows.find(r => r.operation === "music-export" && r.sourceIntentId === existing.intentId);
        if (exported?.asset && page.actions.some(a => a.type === "audio_clip" && a.audioAssetId === `music-${exported.asset!.sha256}` && (!musicSlotId || a.id === musicSlotId)))
          return { saved: true, audioReady: true, pageNumber, intentId: existing!.intentId };
        if (existing) row = existing;
        else {
          const projectId = `canvas:${sessionId}`;
          const canvas = await saved.host.call<{ revision: string | null; document: MediaCanvasDocument | null }>("courseware.mediaCanvas.get", { sessionId, projectId });
          const document = canvas.document ?? { version: 1, projectId, revision: 0, viewport: { x: 0, y: 0, zoom: 1 }, drafts: [] };
          let draft = document.drafts.find(d => d.id === draftId);
          let revision = canvas.revision;
          if (!draft) {
            draft = { id: draftId, revision: 0, kind: "music", title: String(input.music.title), prompt: input.prompt, references: [], x: 0, y: 0 };
            const updated = await saved.host.call<{ revision: string }>("courseware.mediaCanvas.set", { sessionId, projectId,
              expectedRevision: revision, document: { ...document, revision: document.revision + 1, drafts: [...document.drafts, draft] } });
            revision = updated.revision;
          }
          await bound.check();
          row = await music.prepare({ sessionId, intentId: preparation.successor ?? randomUUID(), draftId, expectedRevision: revision,
            expectedDraftRevision: draft.revision, model: input.model, music: input.music as MusicOptions,
            ...(slot?.type === "music_slot" ? { target: { version: 1, projectId: saved.project.projectId, pageId: page.pageId, actionId: slot.id, source: saved.project.source, prompt: preparation.successor ? request.input : slot.prompt } } : {}) });
        }
        if (row.phase === "prepared") {
          if (input.replaceFailedIntentId !== undefined) await bound.check();
          const quote = await music.quote({ sessionId, intentId: row.intentId });
          try { row = await music.submitConfirmed({ sessionId, intentId: row.intentId, quoteId: quote.quoteId }); }
          catch (error) {
            if (!(error instanceof Error) || error.message !== "COURSEWARE_MEDIA_TRANSPORT_FAILED") throw error;
            await bound.check();
            row = await music.status({ sessionId, intentId: row.intentId });
          }
        }
      } else {
        const requested = allRows.find(r => r.intentId === input.intentId);
        row = requested?.operation === "music-export"
          ? allRows.find(r => r.intentId === requested.sourceIntentId && r.operation === "music" && r.draft.id === requested.draft.id)!
          : requested!;
        if (!row || (row.target ? row.target.projectId !== saved.project.projectId || row.target.pageId !== page.pageId || row.target.source.sha256 !== saved.project.source.sha256 : !row.draft.id.startsWith(musicPrefix(saved.project.source.sha256, pageNumber)))) throw new Error("Music job belongs to another saved page");
        if (row.target) {
          musicSlotId = row.target.actionId;
          if (page.actions.some(a => a.type === "audio_clip" && a.id === musicSlotId)) return { saved: true, audioReady: true, pageNumber, intentId: row.intentId };
        }
        const suffix = row.draft.id.slice(musicPrefix(saved.project.source.sha256, pageNumber).length);
        if (!row.target && /^[a-f0-9]{16}-[a-f0-9]{24,32}$/u.test(suffix)) {
          const matches = page.actions.filter(a => ["music_slot", "audio_clip"].includes(String(a.type)) && slotKey(String(a.id)) === suffix.slice(0, 16));
          if (matches.length !== 1) throw new Error("Original music slot changed; retain the generated asset without reassigning it");
          musicSlotId = matches[0].id as string;
          if (matches[0].type === "audio_clip") return { saved: true, audioReady: true, pageNumber, intentId: row.intentId };
        }
        if (input.retryFailed === true) {
          const exportOrder = requested!.operation === "music-export" ? requested : rows.find(r =>
            r.operation === "music-export" && r.sourceIntentId === row.intentId && r.phase !== "rejected" &&
            (r.phase !== "prepared" || r.intentId.startsWith("retry-")));
          const failed = exportOrder ? await music.exportStatus({ sessionId, intentId: exportOrder.intentId })
            : await music.status({ sessionId, intentId: row.intentId });
          const retryInProgress = exportOrder && !coursewareRetryable(failed.task) &&
            allRows.some(previous => coursewareRetryIntentId(previous.intentId) === exportOrder.intentId);
          if (!retryInProgress) {
            assertCoursewareRetryable(failed.task);
            const retryId = coursewareRetryIntentId(failed.intentId);
            let retried = allRows.find(value => value.intentId === retryId);
            if (!retried) {
              if (failed.operation === "music-export") {
                retried = await music.exportPrepare({ sessionId, intentId: row.intentId, exportIntentId: retryId,
                  candidateId: failed.candidateId, model: input.model ?? failed.model });
              } else {
                const canvas = await saved.host.call<{ revision: string | null }>("courseware.mediaCanvas.get", { sessionId, projectId: `canvas:${sessionId}` });
                retried = await music.prepare({ sessionId, intentId: retryId, draftId: failed.draft.id, expectedRevision: canvas.revision,
                  expectedDraftRevision: failed.draft.revision, model: input.model ?? failed.model, music: failed.music, ...(failed.target ? { target: failed.target } : {}) });
              }
            }
            if (failed.operation === "music-export") {
              rows.splice(0, rows.length, ...currentCoursewareAttempts([...allRows, retried]));
            } else {
              row = retried;
              if (row.phase === "prepared") {
                const quote = await music.quote({ sessionId, intentId: row.intentId });
                row = await music.submitConfirmed({ sessionId, intentId: row.intentId, quoteId: quote.quoteId });
              }
            }
          }
        }
        row = await music.status({ sessionId, intentId: row.intentId });
      }
      job = { kind: "music", intentId: row.intentId, pageNumber, sourceSha256: saved.project.source.sha256 };
      for (let attempt = 0; !prepare && input.waitForUpdate === true && attempt < 10 && waiting(row) && row.task?.state !== "ready"; attempt++) {
        await delay(3000); await bound.check(); row = await music.status({ sessionId, intentId: row.intentId });
      }
      const candidate = row.candidates.find(c => c.exportable && c.state === "completed");
      if (row.task?.state === "ready" && candidate) {
        const exports = rows.filter(r => r.operation === "music-export" && r.sourceIntentId === row.intentId && r.phase !== "rejected");
        let exported = exports.find(r => r.phase !== "prepared");
        if (!exported) {
          const models = await music.models({ sessionId }, candidate.candidateId);
          if (!models.export.length) throw new Error("No configured music export model");
          exported = exports.find(r => models.export.some(model => model.model === r.model)) ??
            await music.exportPrepare({ sessionId, intentId: row.intentId, exportIntentId: randomUUID(), candidateId: candidate.candidateId, model: models.export[0].model });
        }
        if (exported.phase === "prepared") {
          const quote = await music.exportQuote({ sessionId, intentId: exported.intentId });
          try { exported = await music.exportSubmitConfirmed({ sessionId, intentId: exported.intentId, quoteId: quote.quoteId }); }
          catch (error) {
            if (!(error instanceof Error) || error.message !== "COURSEWARE_MEDIA_TRANSPORT_FAILED") throw error;
            await bound.check();
            exported = await music.exportStatus({ sessionId, intentId: exported.intentId });
          }
        } else exported = await music.exportStatus({ sessionId, intentId: exported.intentId });
        if (exported.task?.state === "ready" && exported.task.feeState === "settled") {
          await music.exportArchive({ sessionId, intentId: exported.intentId });
          const targetMusic = musicSlotId ? this.music(saved, sessionId, pageNumber, canDispatch, musicSlotId) : music;
          const adopted = await targetMusic.adopt({ sessionId, intentId: exported.intentId, ...bound.input() });
          return { job, saved: true, audioReady: true, teachingRevision: adopted.project.teachingRevision };
        }
        return { job, media: exported, saved: false, waitingFor: waiting(exported) ? "service" : null };
      }
      return { job, media: row, saved: false, waitingFor: waiting(row) ? "service" : null };
    });
  }

  private async recoverTts(sessionId: string, input: Record<string, unknown>, canDispatch: () => boolean) {
    const validSelection = (values: unknown, valid: (value: unknown) => boolean) => values === undefined ||
      Array.isArray(values) && values.length > 0 && values.length <= 100 && new Set(values).size === values.length && values.every(valid);
    if (Object.keys(input).some(key => !["kind", "recover", "sourceSha256", "pageNumbers", "actionIds", "model", "voice"].includes(key)) ||
        typeof input.sourceSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(input.sourceSha256) ||
        !validSelection(input.pageNumbers, value => Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 100) ||
        !validSelection(input.actionIds, id) || input.model !== undefined && !id(input.model) ||
        input.voice !== undefined && input.voice !== null && !id(input.voice)) throw new Error("Invalid saved TTS recovery fields");
    return this.saved.withSaved(sessionId, canDispatch, async saved => {
      if (saved.project.source.sha256 !== input.sourceSha256) throw new Error("Saved media source changed");
      if (await this.hasEmbeddedTeaching(saved)) {
        await saved.release();
        return this.embeddedAudio(saved, sessionId, "courseware_media_refresh", input, canDispatch);
      }
      const pageNumbers = (input.pageNumbers as number[] | undefined) ?? saved.project.pages.map((_, index) => index + 1);
      if (pageNumbers.some(number => !saved.project.pages[number - 1])) throw new Error("Saved media page missing");
      const actionIds = input.actionIds as string[] | undefined;
      const results = [], failures = [];
      const scope = this.scope(sessionId, saved.project.projectId);
      for (const pageNumber of pageNumbers) {
        const page = saved.project.pages[pageNumber - 1];
        const speeches = page.actions.filter(action => action.type === "speech" && (!actionIds || actionIds.includes(String(action.id))));
        if (!speeches.length) continue;
        const bound = savedMediaPage(saved, sessionId, pageNumber);
        const tts = new CoursewareTtsCoordinator(bound, this.auth, this.decodeAudio);
        let rows;
        try {
          rows = speeches.some(speech => !speech.audioAssetId) && !page.locked
            ? currentCoursewareAttempts(await tts.list(bound.input())) : [];
        } catch (error) {
          await saved.check();
          failures.push({ pageNumber, error: String(error) });
          continue;
        }
        const intentIds: string[] = [];
        for (const speech of speeches) {
          await saved.check();
          const identity = { pageNumber, actionId: String(speech.id) };
          if (speech.audioAssetId) {
            results.push({ ...identity, saved: true, state: "retained" });
            continue;
          }
          if (page.locked) { failures.push({ ...identity, error: "Saved media page is locked" }); continue; }
          const matches = [];
          let failedLookup = false;
          for (const row of rows.filter(row => row.actionId === speech.id &&
              !["prepared", "rejected"].includes(row.phase) &&
              (input.model === undefined || row.model === input.model) && (input.voice === undefined || row.voice === input.voice))) {
            try {
              const { intent } = await saved.host.call<{ intent: { sourceSha256: string; boundSource?: { sha256: string }; request: { input: string } } }>(
                "courseware.tts.get", { ...scope, intentId: row.intentId });
              if ((intent.boundSource?.sha256 ?? intent.sourceSha256) === input.sourceSha256 && intent.request.input === speech.text) matches.push(row.intentId);
            } catch (error) {
              await saved.check();
              failures.push({ ...identity, intentId: row.intentId, error: String(error) });
              failedLookup = true;
              break;
            }
          }
          if (failedLookup) continue;
          if (matches.length === 1) intentIds.push(matches[0]);
          else if (matches.length > 1) failures.push({ ...identity, candidates: matches, error: "Multiple matching speech tasks; select an explicit intent ID" });
          else results.push({ ...identity, saved: false, state: "missing" });
        }
        if (!intentIds.length) continue;
        try {
          const batch = await this.ttsBatch(saved, sessionId, { kind: "tts", sourceSha256: input.sourceSha256, pageNumber, intentIds }, false);
          results.push(...batch.results.map(result => ({ ...result, pageNumber })));
          failures.push(...batch.failures.map(failure => ({ ...failure, pageNumber })));
        } catch (error) {
          await saved.check();
          for (const intentId of intentIds) failures.push({ pageNumber, intentId, error: String(error) });
        }
      }
      await saved.check();
      const jobs = results.flatMap(result => "job" in result && result.job && !result.saved ? [result.job] : []);
      return this.finishAnimations(saved, sessionId, canDispatch, { results, failures, jobs,
        saved: failures.length === 0 && results.every(result => result.saved),
        waitingFor: jobs.length && results.some(result => "waitingFor" in result && result.waitingFor === "service") ? "service" : null });
    });
  }

  private async hasEmbeddedTeaching(saved: SavedCourseware) {
    if (saved.scriptPackage) return true;
    if (saved.project.taskType !== "import") return false;
    const embedded = await readNativeTeachingPackage(saved.bytes);
    return hasEmbeddedTeaching(embedded, saved.project);
  }

  private async finishAnimations(saved: SavedCourseware, sessionId: string, canDispatch: () => boolean, result: Record<string, unknown>) {
    const project = await persistSavedSpeechAnimations(saved, sessionId, () => {
      if (!canDispatch()) throw new Error("Courseware turn ended before native animation save");
    });
    return { ...result, sourceSha256: project.source.sha256, teachingRevision: project.teachingRevision };
  }

  async syncSavedAnimations(sessionId: string, sourceSha256: string, pageNumbers: number[], active: () => boolean) {
    return this.saved.withSaved(sessionId, active, async saved => {
      if (sourceSha256 !== saved.project.source.sha256 || pageNumbers.some(n => n > saved.project.pages.length || saved.project.pages[n-1].locked))
        throw new Error("课件版本或目标页已改变");
      const project = await persistSavedSpeechAnimations(saved, sessionId, () => {
        if (!active()) throw new Error("课件操作已取消");
      }, undefined, pageNumbers);
      return {saved:true,sourceSha256:project.source.sha256,teachingRevision:project.teachingRevision};
    });
  }

  async repairEmbeddedSpeechAnimations(sessionId: string, sourceSha256: string, pageNumbers: number[],
    canDispatch: () => boolean, beforeCommit: (projectId: string, outputSha256: string) => Promise<void>,
    onPreflight?: (issues: ReturnType<typeof inspectNativePlayback>["issues"]) => void) {
    const assertCurrent = () => {
      if (!canDispatch()) throw new Error("Courseware turn ended before native animation save");
    };
    return this.saved.withSaved(sessionId, canDispatch, async saved => {
      const { project, bytes } = saved;
      if (project.source.sha256 !== sourceSha256) throw new Error("课件文件已变化，请重新读取教学状态");
      const data = await readNativeTeachingPackage(bytes);
      if (!data || pageNumbers.some(number => number > data.pages.length)) return;
      const playback = await this.playbackPreflight(saved, sessionId, data);
      onPreflight?.(playback.issues);
      if (playback.issues.some(issue => issue.pageNumber === 0) || !pageNumbers.every(number =>
        playback.issues.some(issue => issue.pageNumber === number && issue.code === "NATIVE_SPEECH_ANIMATION_MISSING") &&
        playback.issues.every(issue => issue.pageNumber !== number || issue.code === "NATIVE_SPEECH_ANIMATION_MISSING"))) return;
      const updated = await persistSavedSpeechAnimations(saved, sessionId, assertCurrent, {
        data, pageNumbers, beforeCommit: sha256 => beforeCommit(project.projectId, sha256),
      });
      if (updated.source.sha256 === sourceSha256) throw new Error("未能同步所选页面的原生动画，请检查配音和对象");
      return { sourceSha256: updated.source.sha256, saved: true, applied: true, failures: [], diagnostics: [],
        savedPages: pageNumbers.map(pageNumber => ({ pageNumber, pageId: data.pages[pageNumber - 1].pageId,
          teachingRevision: data.revision, saved: true })) };
    });
  }

  private async playbackPreflight(saved: SavedCourseware, sessionId: string,
    embedded?: NativeTeachingPackage): Promise<ReturnType<typeof inspectNativePlayback>> {
    const { host, project, jobId, bytes } = saved;
    const seed = await host.call<NativeClassroomSeed>("courseware.classroom.source", { sessionId, projectId: project.projectId, jobId });
    const context = await host.call<{ project: CoursewareProject; savedObjects: { pages: Array<{
      pageId: string; objects: Array<{ objectId: string; sourceShapeId?: string; sourceObjectName?: string }>;
    }> } }>("courseware.project.context", { sessionId, projectId: project.projectId });
    if (seed.currentSourceRevision !== project.source.revision ||
        seed.project.source?.sha256 !== project.source.sha256 || seed.project.teachingRevision !== project.teachingRevision ||
        context.project.source.sha256 !== project.source.sha256 || context.project.teachingRevision !== project.teachingRevision)
      throw new Error("Playback preflight source changed");
    embedded ??= saved.scriptPackage ?? (project.taskType === "import" ? await readNativeTeachingPackage(bytes) : undefined);
    const usesEmbedded = hasEmbeddedTeaching(embedded, project);
    const pages = structuredClone(usesEmbedded ? embedded.pages : project.pages);
    // Independent questions use the saved classroom audio, not obsolete PPT notes.
    const assessments = assessmentPageIds(context, project);
    const classroomIssues: ReturnType<typeof inspectNativePlayback>["issues"] = [];
    if (seed.sourceRevision === project.source.revision) {
      for (const scene of seed.classroom?.scenes ?? []) {
        if (!scene.metadata?.nativeTeachingSyncPending || scene.metadata.nativeTeachingRevision !== project.teachingRevision) continue;
        const index = project.pages.findIndex(page => page.pageId === (scene.metadata?.nativePageId ?? scene.id));
        if (index >= 0) classroomIssues.push({ code: scene.metadata.nativeCueRepairPending ? "NATIVE_CUE_REPAIR_REQUIRED" : "NATIVE_TEACHING_SYNC_PENDING", pageNumber: index + 1,
          pageId: pages[index].pageId, message: String(scene.metadata.nativeTeachingSyncReason ?? "Native teaching requires repair") });
      }
    }
    // Existing quiz assets belong to the classroom and have no slide narration requirement.
    for (const [index, page] of pages.entries()) {
      if (assessments.has(project.pages[index].pageId)) page.actions = [];
    }
    const identity = usesEmbedded ? embedded.identity : { pages: context.savedObjects.pages.map(page => {
      const binding = seed.mapping.pages.find(item => item.pageId === page.pageId);
      const elementIds = new Map(binding?.objects?.map(item => [item.objectId,item.importElementId]));
      return {pageId:page.pageId, objects:page.objects.flatMap(object => object.sourceShapeId ? [{
        logicalId:object.objectId, sourceShapeId:object.sourceShapeId, sourceObjectName:object.sourceObjectName,
        importElementId:elementIds.get(object.objectId),
      }] : [])};
    }) };
    await saved.check();
    try {
      const playback = inspectNativePlayback(seed.ir, project.source.sha256, pages, identity);
      return { ...playback, ready: playback.ready && classroomIssues.length === 0,
        issues: [...playback.issues, ...classroomIssues] };
    } catch (error) {
      return { ready: false, sourceSha256: project.source.sha256, diagnostics: [], issues: [{
        code: "PLAYBACK_PREFLIGHT_FAILED", pageNumber: 0, pageId: "source",
        message: error instanceof Error ? error.message : String(error),
      }, ...classroomIssues] };
    }
  }

  private async tts(saved: SavedCourseware, sessionId: string, input: Record<string, unknown>, prepare: boolean) {
    const pageNumber = Number(input.pageNumber), page = saved.project.pages[pageNumber - 1];
    const bound = savedMediaPage(saved, sessionId, pageNumber);
    const tts = new CoursewareTtsCoordinator(bound, this.auth, this.decodeAudio);
    const params = () => bound.input();
    let row: CoursewareTtsView;
    if (prepare) {
      const speech = page.actions.find(a => a.type === "speech" && a.id === input.actionId);
      if (!id(input.actionId) || !speech || !String(speech.text).trim()) throw new Error("No saved body speech matches this action. For QUESTION_AUDIO_MISSING use courseware_question_audio_prepare({}) to restore the classroom question reading.");
      const rows = currentCoursewareAttempts(await tts.list(params()));
      const matching = [];
      for (const existing of rows.filter(r => r.actionId === input.actionId && r.phase !== "rejected" &&
        (r.phase !== "prepared" || r.intentId.startsWith("retry-") || r.model === input.model && r.voice === (input.voice ?? null)))) {
        const journal = await saved.host.call<{ intent: { sourceSha256: string; boundSource?: { sha256: string }; request: { input: string } } }>("courseware.tts.get", {
          ...this.scope(sessionId, saved.project.projectId), intentId: existing.intentId,
        });
        if ((journal.intent.boundSource?.sha256 ?? journal.intent.sourceSha256) === saved.project.source.sha256 && journal.intent.request.input === speech.text &&
            (existing.phase !== "prepared" || existing.current)) matching.push(existing);
      }
      const submitted = matching.filter(r => r.phase !== "prepared");
      if (submitted.length > 1) throw new Error("Multiple saved speech orders match; query the original by intent ID");
      row = submitted[0] ?? matching.at(-1) ?? await tts.prepare({ ...params(), actionId: input.actionId, model: input.model, voice: input.voice ?? null });
      if (row.phase === "prepared") {
        const quote = await tts.quote({ ...params(), intentId: row.intentId });
        try { row = await tts.submitConfirmed({ ...params(), intentId: row.intentId, quoteId: quote.quoteId }); }
        catch (error) {
          if (!(error instanceof Error) || error.message !== "COURSEWARE_MEDIA_TRANSPORT_FAILED") throw error;
          await bound.check();
          row = await tts.status({ ...params(), intentId: row.intentId });
        }
      } else row = row.phase === "submission-unknown"
        ? await tts.submit({ ...params(), intentId: row.intentId })
        : await tts.status({ ...params(), intentId: row.intentId });
    } else {
      row = await tts.status({ ...params(), intentId: input.intentId });
      if (input.retryFailed === true) {
        const speech = page.actions.find(a => a.type === "speech" && a.id === row.actionId);
        if (!speech || speech.audioAssetId) throw new Error("TTS retry target is already satisfied or changed");
        assertCoursewareRetryable(row.task);
        const journal = await saved.host.call<{ intent: { sourceSha256: string; boundSource?: { sha256: string }; request: { input: string } } }>("courseware.tts.get", {
          ...this.scope(sessionId, saved.project.projectId), intentId: row.intentId,
        });
        if ((journal.intent.boundSource?.sha256 ?? journal.intent.sourceSha256) !== saved.project.source.sha256 || journal.intent.request.input !== speech.text)
          throw new Error("TTS retry source or speech changed");
        const retryId = coursewareRetryIntentId(row.intentId);
        const existing = (await tts.list(params())).find(value => value.intentId === retryId);
        const model = input.model ?? row.model;
        const voice = input.voice !== undefined ? input.voice : model === row.model ? row.voice : null;
        row = existing ?? await tts.prepare({ ...params(), actionId: row.actionId, model, voice }, retryId);
        if (row.phase === "prepared") {
          const quote = await tts.quote({ ...params(), intentId: row.intentId });
          row = await tts.submitConfirmed({ ...params(), intentId: row.intentId, quoteId: quote.quoteId });
        } else row = await tts.status({ ...params(), intentId: row.intentId });
      }
    }
    const job: Job = { kind: "tts", intentId: row.intentId, pageNumber, sourceSha256: saved.project.source.sha256 };
    for (let attempt = 0; !prepare && input.waitForUpdate === true && attempt < 10 && waiting(row) && row.task?.state !== "ready"; attempt++) {
      await delay(3000); await bound.check();
      row = await tts.status({ ...params(), intentId: row.intentId });
    }
    if (row.task?.state === "ready") {
      await tts.archive({ ...params(), intentId: row.intentId });
      return { job, media: row, archived: true };
    }
    return { job, media: row, archived: false };
  }

  private async adoptTts(saved: SavedCourseware, sessionId: string, job: Job) {
    const bound = savedMediaPage(saved, sessionId, job.pageNumber);
    const tts = new CoursewareTtsCoordinator(bound, this.auth, this.decodeAudio);
    const adopted = await tts.adopt({ ...bound.input(), intentId: job.intentId });
    saved.project = adopted.project;
    return { job, saved: true, audioReady: true, teachingRevision: adopted.project.teachingRevision };
  }

  private async ttsBatch(saved: SavedCourseware, sessionId: string, input: Record<string, unknown>, prepare: boolean) {
    const pageNumber = Number(input.pageNumber), page = saved.project.pages[pageNumber - 1];
    const key = prepare ? "actionId" : "intentId";
    const ids = input[prepare ? "actionIds" : "intentIds"] as string[];
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length ||
        input[key] !== undefined || ids.some(value => !id(value) || prepare && !page.actions.some(a =>
          a.id === value && a.type === "speech" && typeof a.text === "string" && a.text.trim())))
      throw new Error("Invalid saved TTS batch");
    const results: Array<{ actionId?: string; intentId?: string; saved: boolean; job?: Job; media?: CoursewareTtsView; waitingFor?: string | null }> = [];
    const failures: Array<{ actionId?: string; intentId?: string; error: string }> = [];
    const missing = ids.filter(value => {
      if (!prepare || !page.actions.some(a => a.id === value && a.audioAssetId)) return true;
      results.push({ actionId: value, saved: true }); return false;
    });
    for (let offset = 0; offset < missing.length; offset += COURSEWARE_GENERATION_LIMITS.tts) {
      await saved.check();
      const wave = missing.slice(offset, offset + COURSEWARE_GENERATION_LIMITS.tts);
      const settled = await Promise.allSettled(wave.map(value => this.tts(saved, sessionId, { ...input, [key]: value }, prepare)));
      // All remote work and decoding finish before revision-checked adoption advances the shared project.
      for (const [index, result] of settled.entries()) {
        const identity = { [key]: wave[index] };
        try {
          if (result.status === "rejected") throw result.reason;
          const value = result.value;
          if (value.archived) results.push({ ...identity, ...await this.adoptTts(saved, sessionId, value.job) });
          else results.push({ ...identity, job: value.job, media: value.media, saved: false, waitingFor: waiting(value.media) ? "service" : null });
        } catch (error) { failures.push({ ...identity, error: error instanceof Error ? error.message : String(error) }); }
      }
    }
    await saved.check();
    return { sourceSha256: saved.project.source.sha256, pageNumber, results, failures,
      jobs: results.filter(r => !r.saved && r.job).map(r => r.job!),
      saved: failures.length === 0 && results.every(r => r.saved),
      waitingFor: failures.length === 0 && results.some(r => !r.saved) && results.every(r => r.saved || r.waitingFor === "service") ? "service" : null,
      teachingRevision: saved.project.teachingRevision };
  }

  private music(saved: SavedCourseware, sessionId: string, page: number, canDispatch: () => boolean, slotId?: string) {
    return new CoursewareCanvasMusic(() => saved.host, () => sessionId, () => !canDispatch(), this.auth,
      { teaching: savedMediaPage(saved, sessionId, page, slotId), decodeAudio: this.decodeAudio });
  }
}
