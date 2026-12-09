import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { coursewareMediaRecovery, type CoursewareCanvasMusicView, type CoursewareProject, type CoursewareTeachingView, type MediaCanvasDocument } from "@pi-desktop/shared";
import { CoursewareCanvasMusic } from "./courseware-canvas-music";
import { musicRequest, musicRequestHash, type MusicOptions } from "./courseware-music-request";
import { assertCoursewareRetryable, coursewareRetryable, coursewareRetryIntentId, currentCoursewareAttempts, resolveMusicPreparation } from "./courseware-retry";
import type { DesktopAuthSession } from "./auth-session";

type Host = { call<T>(method: string, params: unknown): Promise<T> };
type Route = (operation: string, args: Record<string, unknown>, page: number) => Promise<{ value: unknown } | undefined>;
type Page = CoursewareProject["pages"][number];
type Job = { kind: "music"; intentId: string; actionId: string; pageNumber: number; sourceSha256: string };
export type NativeChatMusicContext = { jobs: Job[]; unresolvedOriginals: Array<Job & { error: string }>;
  models?: Awaited<ReturnType<CoursewareCanvasMusic["models"]>> };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const prefixFor = (project: CoursewareProject, page: Page) => `native-${hash(project.projectId + ":" + page.pageId).slice(0, 32)}-`;
const draftSlot = (id: string) => id.length <= 99 ? id : "~" + hash(id);
const scopeAction = (page: Page, value: string) =>
  page.actions.find(action => ["music_slot", "audio_clip"].includes(String(action.type)) && draftSlot(String(action.id)) === value);
const slotFromDraft = (draft: string, prefix: string) => draft.slice(prefix.length, -21);
const freeTrack = (draft: string, prefix: string) => slotFromDraft(draft, prefix) === "music-" + draft.slice(-20);
const musicSlotKey = (row: CoursewareCanvasMusicView, project: CoursewareProject, page: Page, prefix: string) => {
  if (row.draft.id.startsWith(prefix)) return slotFromDraft(row.draft.id, prefix);
  if (row.target?.projectId === project.projectId && row.target.pageId === page.pageId &&
      row.target.source.sha256 === project.source.sha256 && row.target.prompt === row.draft.prompt)
    return draftSlot(row.target.actionId);
};
const submitted = (row: CoursewareCanvasMusicView) => row.phase === "submitted" || row.phase === "submission-unknown";
const recoverable = (row: CoursewareCanvasMusicView) => submitted(row) || row.phase === "prepared" && row.intentId.startsWith("retry-");

/** Reuse DeckWise's private generation/export journal and adopt verified music into the native timeline. */
export class CoursewareNativeMusic {
  private running = false;

  constructor(private auth: Pick<DesktopAuthSession, "getCoursewarePrincipal" | "coursewareMedia">, private host: () => Host | null,
    private session: () => string | null, private decode: (bytes: Buffer, mime: "audio/mpeg") => Promise<number>) {}

  async context(view: CoursewareTeachingView, includeModels: boolean): Promise<NativeChatMusicContext> {
    const sessionId = this.session();
    if (!sessionId) throw new Error("Native music owner unavailable");
    const music = new CoursewareCanvasMusic(this.host, this.session, () => false, this.auth);
    const [rows, models] = await Promise.all([music.list({ sessionId }), includeModels ? music.models({ sessionId }) : undefined]);
    const originals = currentCoursewareAttempts(rows).filter(row => row.operation === "music" && recoverable(row));
    const jobs: Job[] = [], unresolvedOriginals: NativeChatMusicContext["unresolvedOriginals"] = [];
    for (const [index, page] of view.project.pages.entries()) {
      const prefix = prefixFor(view.project, page);
      const grouped = new Map<string, Job[]>();
      for (const row of originals) {
        const key = musicSlotKey(row, view.project, page, prefix);
        if (key === undefined) continue;
        const slot = scopeAction(page, key);
        if (slot?.type === "audio_clip" && slot.audioAssetId) continue;
        const job: Job = { kind: "music", intentId: row.intentId, actionId: String(slot?.id ?? key),
          pageNumber: index + 1, sourceSha256: view.project.source.sha256 };
        if (page.locked || (!slot && !freeTrack(row.draft.id, prefix)) || slot?.type === "music_slot" && slot.prompt !== row.draft.prompt) {
          unresolvedOriginals.push({ ...job, error: "Original music slot changed or is locked" });
          continue;
        }
        const matches = grouped.get(key) ?? [];
        matches.push(job);
        grouped.set(key, matches);
      }
      for (const matches of grouped.values()) {
        if (matches.length === 1) jobs.push(matches[0]);
        else unresolvedOriginals.push(...matches.map(job => ({ ...job, error: "Multiple music tasks for this slot; select an original explicitly" })));
      }
    }
    return { jobs, unresolvedOriginals, ...(models ? { models } : {}) };
  }

  async execute(input: Record<string, unknown>, prepare: boolean, view: CoursewareTeachingView, route: Route, canDispatch: () => boolean) {
    if (this.running) throw new Error("Native music operation already in progress");
    this.running = true;
    try { return await this.run(input, prepare, view, route, canDispatch); }
    finally { this.running = false; }
  }

  private async run(input: Record<string, unknown>, prepare: boolean, view: CoursewareTeachingView, route: Route, canDispatch: () => boolean) {
    const host = this.host(), sessionId = this.session(), principal = this.auth.getCoursewarePrincipal();
    if (!host || !sessionId) throw new Error("Native music owner unavailable");
    const current = () => {
      principal.assertCurrent();
      return canDispatch() && this.host() === host && this.session() === sessionId;
    };
    const pageNumber = view.pageNumber;
    let page = view.project.pages[pageNumber - 1];
    if (view.readOnly || !page || page.pageId !== view.pageId || page.locked) throw new Error("Native music page locked");
    const check = async () => {
      if (!current() || JSON.stringify((await route("open", {}, pageNumber))?.value) !== JSON.stringify(view) || !current())
        throw new Error("Native music page changed");
    };
    await check();
    const prefix = prefixFor(view.project, page);
    let actionId: string, adoptedAssetId: string | undefined;
    const music = new CoursewareCanvasMusic(this.host, this.session, () => !current(), this.auth, { decodeAudio: this.decode,
      teaching: { musicAdoptionContext: async args => {
        await check();
        if (args.viewId !== view.viewId || args.expectedTeachingRevision !== view.project.teachingRevision) throw new Error("Native music revision changed");
        return { host, sessionId, projectId: view.project.projectId, pageId: page.pageId, project: view.project,
          expectedSourceRevision: view.project.source.revision, expectedTeachingRevision: view.project.teachingRevision, assertCurrent: check,
          adoptAudio: async () => { throw new Error("Music adoption expected"); },
          adoptMusic: async asset => {
            await check();
            const next = (await route("adopt-audio", { viewId: view.viewId, expectedTeachingRevision: view.project.teachingRevision,
              command: { kind: "music", actionId, assetId: asset.assetId, sha256: asset.sha256, mimeType: "audio/mpeg",
                durationMs: asset.durationMs, bytes: Uint8Array.from(asset.bytes).buffer } }, pageNumber))?.value as CoursewareTeachingView | undefined;
            if (!next || !next.project.pages[pageNumber - 1]?.actions.some(action =>
              action.id === actionId && action.type === "audio_clip" && action.audioAssetId === asset.assetId))
              throw new Error("Native editor did not adopt the music");
            adoptedAssetId = asset.assetId;
            return next;
          } };
      } } });
    const allRows = await music.list({ sessionId });
    await check();
    const active = currentCoursewareAttempts(allRows);
    const canvasScope = { sessionId, projectId: "canvas:" + sessionId };
    const readCanvas = () => host.call<{ revision: string | null; document: MediaCanvasDocument | null }>("courseware.mediaCanvas.get", canvasScope);
    let row: CoursewareCanvasMusicView, retryExport: CoursewareCanvasMusicView | undefined;
    const exportsFor = (intent: CoursewareCanvasMusicView) =>
      active.filter(value => value.operation === "music-export" && value.sourceIntentId === intent.intentId && value.phase !== "rejected");
    if (prepare) {
      const request = musicRequest({ kind: "music", model: input.model, input: input.prompt, music: input.music });
      if (request.kind !== "music") throw new Error("Invalid native music request");
      const slot = page.actions.find(action => action.id === input.actionId && ["music_slot", "audio_clip"].includes(String(action.type)));
      if (!slot && (input.actionId !== undefined || page.actions.some(action => action.type === "music_slot")))
        throw new Error("Music requires its saved slot actionId");
      if (slot?.type === "audio_clip" && slot.audioAssetId) return { saved: true, audioReady: true, state: "retained" };
      const requestHash = musicRequestHash(request).slice(0, 20);
      const key = slot ? draftSlot(String(slot.id)) : "music-" + requestHash;
      const draftId = prefix + key + "." + requestHash;
      const originals = active.filter(value => value.operation === "music" && recoverable(value) &&
        (slot ? musicSlotKey(value, view.project, page, prefix) === key : value.draft.id === draftId));
      if (originals.length > 1) throw new Error("Original music binding is unresolved; inspect its original intent before another submission");
      const original = originals[0] ?? active.find(value => value.operation === "music" && value.phase === "prepared" && value.draft.id === draftId);
      const preparation = await resolveMusicPreparation(original, input.replaceFailedIntentId, request,
        { pageNumber, sourceSha256: view.project.source.sha256, actionId: slot?.id as string | undefined }, intentId => music.status({ sessionId, intentId }));
      if (preparation.retained) { await check(); return preparation.retained; }
      const replacing = preparation.successor || (typeof input.replaceFailedIntentId === "string" && original?.intentId === coursewareRetryIntentId(input.replaceFailedIntentId));
      if (replacing) {
        const parent = allRows.find(value => value.intentId === input.replaceFailedIntentId);
        if (!parent || slot?.type !== "music_slot" || !request.input.trim() ||
            slot.prompt !== parent.draft.prompt && slot.prompt !== request.input) throw new Error("音乐位置已变化，请重新读取该页");
      } else if (slot && slot.prompt !== (preparation.row?.draft.prompt ?? request.input)) {
        throw new Error("Native music prompt changed; use the exact saved prompt");
      }
      if (preparation.row) row = preparation.row;
      else {
        const canvas = await readCanvas();
        const document = canvas.document ?? { version: 1, projectId: canvasScope.projectId, revision: 0, viewport: { x: 0, y: 0, zoom: 1 }, drafts: [] };
        const existing = document.drafts.find(draft => draft.id === draftId);
        const draft = existing ?? { id: draftId, revision: 0, kind: "music" as const, title: request.music.title, prompt: request.input, references: [], x: 0, y: 0 };
        await check();
        const updated = existing ? canvas : await host.call<{ revision: string }>("courseware.mediaCanvas.set", {
          ...canvasScope, expectedRevision: canvas.revision, document: { ...document, revision: document.revision + 1, drafts: [...document.drafts, draft] } });
        await check();
        row = await music.prepare({ sessionId, intentId: preparation.successor ?? randomUUID(), draftId, expectedRevision: updated.revision,
          expectedDraftRevision: draft.revision, model: request.model, music: request.music });
      }
      if (replacing && slot && (slot.prompt !== request.input || slot.title !== request.music.title)) {
        await check();
        const actions = page.actions.map(action => action.id === slot.id ? { ...slot, prompt: request.input, title: request.music.title } : action);
        const revised = (await route("write", { viewId: view.viewId, expectedTeachingRevision: view.project.teachingRevision, actions }, pageNumber))?.value as CoursewareTeachingView | undefined;
        if (!revised || revised.pageId !== page.pageId || revised.project.projectId !== view.project.projectId ||
            !revised.project.pages[pageNumber - 1]?.actions.some(a => a.id === slot.id && a.type === "music_slot" && a.prompt === request.input && a.title === request.music.title))
          throw new Error("未能核对换词后的音乐位置");
        view = revised;
        page = view.project.pages[pageNumber - 1];
      }
    } else {
      const requested = allRows.find(value => value.intentId === input.intentId);
      const original = requested?.operation === "music-export"
        ? allRows.find(value => value.operation === "music" && value.intentId === requested.sourceIntentId && value.draft.id === requested.draft.id) : requested;
      if (!original || musicSlotKey(original, view.project, page, prefix) === undefined) throw new Error("Native music task belongs to another page");
      row = original;
      if (requested?.operation === "music-export") retryExport = requested;
    }
    const key = musicSlotKey(row, view.project, page, prefix)!;
    const slot = scopeAction(page, key);
    actionId = String(slot?.id ?? key);
    if (slot?.type === "audio_clip" && slot.audioAssetId) {
      if (allRows.some(value => value.sourceIntentId === row.intentId && value.asset && slot.audioAssetId === "music-" + value.asset.sha256))
        return { saved: true, audioReady: true, state: "retained" };
      throw new Error("The original music slot already contains another clip");
    }
    if ((!slot && !freeTrack(row.draft.id, prefix)) || slot?.type === "music_slot" && slot.prompt !== row.draft.prompt)
      throw new Error("Original music slot changed");
    if (!prepare && !recoverable(row)) throw new Error("Music task has not been submitted");

    const status = (value: CoursewareCanvasMusicView) => (value.operation === "music"
      ? music.status({ sessionId, intentId: value.intentId }) : music.exportStatus({ sessionId, intentId: value.intentId }));
    const ready = (value: CoursewareCanvasMusicView) => value.task?.state === "ready" && value.task.feeState === "settled";
    let waits = 0;
    const advance = async (value: CoursewareCanvasMusicView) => {
      const args = { sessionId, intentId: value.intentId }, generation = value.operation === "music";
      if (value.phase === "prepared") {
        if (input.adoptOnly === true) return value;
        await check();
        const { quoteId } = await (generation ? music.quote(args) : music.exportQuote(args));
        await check();
        try { value = await (generation ? music.submitConfirmed({ ...args, quoteId }) : music.exportSubmitConfirmed({ ...args, quoteId })); }
        catch (error) {
          if (!(error instanceof Error) || error.message !== "COURSEWARE_MEDIA_TRANSPORT_FAILED") throw error;
          await check(); value = await status(value);
        }
        if (generation && ready(value) && !value.candidates.length) value = await status(value);
      } else if (!prepare || !value.task) value = await status(value);
      while (input.waitForUpdate === true && waits < 10 && !ready(value) && coursewareMediaRecovery({ media: value }) === "pending") {
        waits++; await delay(3000); await check(); value = await status(value);
      }
      await check();
      return value;
    };
    const retry = async (original: CoursewareCanvasMusicView) => {
      const intentId = coursewareRetryIntentId(original.intentId);
      const existing = allRows.find(value => value.intentId === intentId);
      if (existing) return existing;
      const failed = await status(original);
      if (original.operation === "music-export" && !coursewareRetryable(failed.task) &&
          allRows.some(previous => coursewareRetryIntentId(previous.intentId) === original.intentId)) return failed;
      assertCoursewareRetryable(failed.task);
      await check();
      if (failed.operation === "music-export")
        return music.exportPrepare({ sessionId, intentId: row.intentId, exportIntentId: intentId, candidateId: failed.candidateId, model: input.model ?? failed.model });
      const canvas = await readCanvas();
      await check();
      return music.prepare({ sessionId, intentId, draftId: failed.draft.id, expectedRevision: canvas.revision,
        expectedDraftRevision: failed.draft.revision, model: input.model ?? failed.model, music: failed.music as MusicOptions,
        ...(failed.target ? { target: failed.target } : {}) });
    };
    const explicitRetry = input.retryFailed === true;
    const originalExport = retryExport ?? exportsFor(row).find(recoverable);
    if (explicitRetry && !originalExport) row = await retry(row);
    row = await advance(row);
    const job: Job = { kind: "music", intentId: row.intentId, actionId, pageNumber, sourceSha256: view.project.source.sha256 };
    const pending = (media: CoursewareCanvasMusicView) => ({
      job, media, saved: false, waitingFor: coursewareMediaRecovery({ media }) === "pending" ? "service" : null,
    });
    const candidate = row.candidates.find(c => c.exportable && c.state === "completed");
    if (!ready(row) || !candidate) return pending(row);
    let exported = explicitRetry && originalExport ? await retry(originalExport) : exportsFor(row).find(recoverable) ?? exportsFor(row)[0];
    if (!exported) {
      if (input.adoptOnly === true) return pending(row);
      const models = await music.models({ sessionId }, candidate.candidateId);
      await check();
      if (!models.export.length) throw new Error("No music export model configured");
      exported = await music.exportPrepare({ sessionId, intentId: row.intentId, exportIntentId: randomUUID(),
        candidateId: candidate.candidateId, model: models.export[0].model });
    }
    exported = await advance(exported);
    if (!ready(exported)) return pending(exported);
    if (!exported.asset) await music.exportArchive({ sessionId, intentId: exported.intentId });
    await check();
    await music.adopt({ sessionId, intentId: exported.intentId, viewId: view.viewId, expectedTeachingRevision: view.project.teachingRevision });
    return { job, assetId: adoptedAssetId, applied: true, saved: false, audioReady: true };
  }
}
