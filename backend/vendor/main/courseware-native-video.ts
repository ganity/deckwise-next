import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { videoRequestHash, type VideoRequest } from "./courseware-video-media";
import type { CoursewareTaskRef, CoursewareTeachingView, CoursewareProject } from "@pi-desktop/shared";
import type { DesktopAuthSession } from "./auth-session";
import { assertCoursewareRetryable, coursewareRetryIntentId } from "./courseware-retry";
import { coursewareMediaSubmissionProject } from "./courseware-media-scope";
type Host = { call<T>(method: string, params: unknown): Promise<T> };
type Intent = { id: string; actionId: string; pageId: string; request: VideoRequest; durationSeconds?: number; key: string; hash: string;
  phase: "prepared" | "submission-unknown" | "submitted"; ref: CoursewareTaskRef | null; assetId?: string };
type Journal = { revision: number; value: { intents: Intent[] } };
type Page = CoursewareProject["pages"][number];
type Job = { kind: "video"; intentId: string; actionId: string; pageNumber: number; sourceSha256: string };
export type NativeChatVideoContext = { jobs: Job[]; unresolvedOriginals: Array<Job & { error: string }>; models?: unknown };
type Route = (operation: string, args: Record<string, unknown>, page: number) => Promise<{ value: unknown } | undefined>;
const journalKey = (sessionId: string, projectId: string) => "task:native-video-" + createHash("sha256").update(sessionId + ":" + projectId).digest("hex");
const matchesSlot = (intent: Intent, page: Page, action: Page["actions"][number]) =>
  intent.pageId === page.pageId && intent.actionId === action.id && intent.request.input === action.prompt &&
  (intent.durationSeconds ?? 5) === (action.durationSeconds ?? 5);
const intentsOf = (journal: Journal | null) => {
  const intents = journal?.value.intents ?? [];
  if (!Array.isArray(intents) || intents.length > 1000) throw new Error("Invalid native video journal");
  return intents;
};
const activeIntents = (intents: Intent[]) => {
  const ids = new Set(intents.map(intent => intent.id));
  return intents.filter(intent => !ids.has(coursewareRetryIntentId(intent.id)));
};
const terminal = (state: string) => ["ready", "failed", "cancelled", "archive_failed"].includes(state);

/** Private task receipts never become editable teaching data or leave the authenticated Host. */
export class CoursewareNativeVideo {
  private running = new Set<string>();
  constructor(private auth: Pick<DesktopAuthSession, "getCoursewarePrincipal" | "coursewareMedia">, private host: () => Host | null,
    private session: () => string | null,
    private decode: (bytes: Buffer) => Promise<{ durationMs: number; width: number; height: number }>) {}

  async context(view: CoursewareTeachingView, includeModels: boolean): Promise<NativeChatVideoContext> {
    const host = this.host(), sessionId = this.session(), principal = this.auth.getCoursewarePrincipal();
    if (!host || !sessionId) throw new Error("Native video owner unavailable");
    const key = journalKey(sessionId, view.project.projectId);
    const [journal, models] = await Promise.all([
      host.call<Journal | null>("courseware.mediaRelay.read", { principalKey: principal.key, key }),
      includeModels ? this.auth.coursewareMedia.video.models() : undefined,
    ]);
    principal.assertCurrent();
    if (this.host() !== host || this.session() !== sessionId) throw new Error("Native video owner changed");
    const intents = activeIntents(intentsOf(journal)).filter(intent => intent.phase !== "prepared");
    const jobs: Job[] = [], unresolvedOriginals: NativeChatVideoContext["unresolvedOriginals"] = [];
    for (const [index, page] of view.project.pages.entries()) for (const slot of page.actions) {
      if (slot.type !== "video_slot") continue;
      const matches = intents.filter(intent => matchesSlot(intent, page, slot)).map(intent => ({
        kind: "video" as const, intentId: intent.id, actionId: intent.actionId, pageNumber: index + 1, sourceSha256: view.project.source.sha256,
      }));
      if (matches.length === 1) jobs.push(matches[0]);
      else unresolvedOriginals.push(...matches.map(job => ({ ...job, error: "Multiple matching video tasks; select an original intent explicitly" })));
    }
    return { jobs, unresolvedOriginals, ...(models ? { models } : {}) };
  }

  async execute(input: Record<string, unknown>, prepare: boolean, view: CoursewareTeachingView, route: Route, canDispatch: () => boolean) {
    const host = this.host(), sessionId = this.session(), principal = this.auth.getCoursewarePrincipal(), client = this.auth.coursewareMedia.video;
    if (!host || !sessionId) throw new Error("Native video owner unavailable");
    const pageNumber = view.pageNumber;
    const check = async () => {
      principal.assertCurrent();
      if (!canDispatch() || this.host() !== host || this.session() !== sessionId) throw new Error("Native video owner changed");
      const current = await route("open", {}, pageNumber);
      principal.assertCurrent();
      if (!canDispatch() || JSON.stringify(current?.value) !== JSON.stringify(view)) throw new Error("Native video page changed");
    };
    await check();
    const page = view.project.pages[pageNumber - 1];
    if (view.readOnly || !page || page.pageId !== view.pageId || page.locked) throw new Error("Native video page locked");
    const key = journalKey(sessionId, view.project.projectId);
    let journal = await host.call<Journal | null>("courseware.mediaRelay.read", { principalKey: principal.key, key });
    const intents = intentsOf(journal);
    const save = async () => { principal.assertCurrent(); journal = await host.call<Journal>("courseware.mediaRelay.write", {
      principalKey: principal.key, key, expectedRevision: journal?.revision ?? 0, value: { intents } }); };
    const append = async (intent: Intent) => {
      if (intents.length >= 1000) throw new Error("Native video journal full");
      await check(); intents.push(intent); await save();
      return intent;
    };
    const findTask = (intent: Intent) => intent.ref ? client.get(intent.ref) : client.find({ idempotencyKey: intent.key, requestHash: intent.hash });
    let intent: Intent | undefined;
    if (prepare) {
      const slot = page.actions.find(a => a.id === input.actionId && ["video_slot", "video_clip"].includes(String(a.type)));
      if (slot?.type === "video_clip" && slot.videoAssetId) return { saved: true, videoReady: true, state: "retained" };
      if (!slot || typeof slot.prompt !== "string" || !slot.prompt.trim() || slot.prompt.length > 4000 ||
          typeof input.model !== "string" || !/^[\w.-]{1,128}$/.test(input.model)) throw new Error("Native video slot/model unavailable");
      const durationSeconds = Number(slot.durationSeconds ?? 5);
      if (!Number.isInteger(durationSeconds) || durationSeconds < 4 || durationSeconds > 30) throw new Error("Invalid native video duration");
      const matches = activeIntents(intents).filter(i => matchesSlot(i, page, slot));
      const originals = matches.filter(i => i.phase !== "prepared" || i.id.startsWith("retry-"));
      if (originals.length > 1) throw new Error("Multiple matching video tasks; select an original intent explicitly");
      intent = originals[0] ?? matches.find(i => i.phase === "prepared" && i.request.model === input.model);
      if (!intent) {
        const request: VideoRequest = { kind: "video", model: input.model, input: slot.prompt };
        intent = await append({ id: randomUUID(), actionId: String(slot.id), pageId: page.pageId, request, durationSeconds, key: randomUUID(), hash: videoRequestHash(request), phase: "prepared", ref: null });
      }
    } else intent = intents.find(i => i.id === input.intentId && i.pageId === page.pageId);
    if (!intent) throw new Error("Native video task is stale");
    const retry = input.retryFailed === true;
    const successor = retry ? coursewareRetryIntentId(intent.id) : undefined;
    const existingRetry = successor && intents.find(i => i.id === successor);
    if (existingRetry) intent = existingRetry;
    const slot = page.actions.find(a => a.id === intent!.actionId);
    const job: Job = { kind: "video", intentId: intent.id, actionId: intent.actionId, pageNumber, sourceSha256: view.project.source.sha256 };
    if (slot?.type === "video_clip" && intent.assetId && slot.videoAssetId === intent.assetId) return { job, saved: true, videoReady: true, state: "retained" };
    if (!slot || slot.type !== "video_slot" || !matchesSlot(intent, page, slot)) throw new Error("Native video task is stale");
    if (!prepare && !existingRetry && intent.phase === "prepared") throw new Error("Video task has not been submitted");
    if (successor && !existingRetry) {
      const original = intent, task = await findTask(original); await check();
      assertCoursewareRetryable(task);
      const model = input.model ?? original.request.model;
      if (typeof model !== "string" || !/^[\w.-]{1,128}$/u.test(model)) throw new Error("Native video retry model unavailable");
      const request = { ...original.request, model };
      intent = await append({ id: successor, actionId: original.actionId, pageId: original.pageId, request,
        durationSeconds: original.durationSeconds, key: randomUUID(), hash: videoRequestHash(request), phase: "prepared", ref: null });
      job.intentId = intent.id;
    }
    if (this.running.has(intent.id)) throw new Error("Native video operation already in progress");
    this.running.add(intent.id);
    try {
      let task;
      if (intent.phase === "prepared") {
        const durationSeconds = intent.durationSeconds ?? 5;
        const quote = await client.quote(intent.request.model, durationSeconds); await check();
        try {
          task = await client.submit(intent.key, intent.request, quote, undefined, check, async () => {
            await check();
            const projectId = coursewareMediaSubmissionProject(await host.call("courseware.mediaRelay.scope", { sessionId }), sessionId);
            await check(); intent!.phase = "submission-unknown"; await save(); return projectId;
          }, durationSeconds);
        } catch (error) {
          await check();
          if (!(error instanceof Error) || !["COURSEWARE_MEDIA_TRANSPORT_FAILED", "COURSEWARE_MEDIA_WAIT_CANCELLED"].includes(error.message)) throw error;
          task = await findTask(intent);
        }
      } else task = await findTask(intent);
      await check();
      if (!task) return { job, saved: false, recovery: "unknown", state: "submission_unknown" };
      if (task.requestHash !== intent.hash || task.idempotencyKey !== intent.key || task.model !== intent.request.model) throw new Error("Invalid native video receipt");
      principal.assertCurrent(); intent.ref = { taskId: task.taskId, requestHash: task.requestHash, idempotencyKey: task.idempotencyKey };
      intent.phase = "submitted"; await save(); await check();
      for (let attempt = 0; input.waitForUpdate === true && attempt < 10 && !terminal(task.state); attempt++) {
        await delay(3000); await check(); task = await client.get(intent.ref); await check();
      }
      if (task.state !== "ready") return { job, saved: false, state: task.state, errorCode: task.errorCode, waitingFor: terminal(task.state) ? null : "service" };
      const { task: ready, bytes } = await client.download(intent.ref); await check();
      if (!ready.assetRef || ready.assetRef.byteLength !== bytes.length ||
          createHash("sha256").update(bytes).digest("hex") !== ready.assetRef.sha256) throw new Error("Native video integrity check failed");
      const metadata = await this.decode(bytes); await check();
      const assetId = "video-" + ready.assetRef.sha256;
      if (intent.assetId && intent.assetId !== assetId) throw new Error("Native video asset changed after verification");
      intent.assetId = assetId; await save(); await check();
      const adopted = await route("adopt-audio", { viewId: view.viewId, expectedTeachingRevision: view.project.teachingRevision, command: {
        kind: "video", actionId: intent.actionId, assetId, mimeType: "video/mp4", sha256: ready.assetRef.sha256,
        durationMs: metadata.durationMs, bytes: Uint8Array.from(bytes).buffer } }, pageNumber);
      if (!adopted) throw new Error("Native editor did not adopt the video");
      return { job, assetId, applied: true, saved: false, videoReady: false };
    } finally { this.running.delete(intent.id); }
  }
}
