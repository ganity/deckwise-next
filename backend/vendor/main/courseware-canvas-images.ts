import { randomUUID } from "node:crypto";
import { coursewareMediaSubmissionProject, isCoursewareMediaPermissionRefusal } from "./courseware-media-scope";
import { isCoursewareTaskRef, type CoursewareCanvasImageView, type CoursewareCanvasImageQuoteView,
  type CoursewareCanvasImagePreview, type CoursewareCanvasImageReferencePreview, type CoursewareSceneImageAsset, type CoursewareTaskRef } from "@pi-desktop/shared";
import type { DesktopAuthSession } from "./auth-session";
import { imageRequest } from "./courseware-media-contracts";
import { requestHash, type CoursewareImageQuote, type CoursewareImageRequestMetadata, type CoursewareImageTask } from "./courseware-media";
import { isSceneImageAsset, readSceneImageAsset, verifySceneImageAsset } from "./courseware-scene-image-assets";

type Host = { call<T>(method: string, params: unknown): Promise<T> };
type Journal = { current: boolean; intent: {
  intentId: string; draft: CoursewareCanvasImageView["draft"];
  request: CoursewareImageRequestMetadata;
  idempotencyKey: string; requestHash: string; phase: "prepared" | "submission-unknown" | "submitted" | "rejected"; taskRef: CoursewareTaskRef | null;
  submissionScope?: unknown;
  asset?: (CoursewareSceneImageAsset & { taskRef: CoursewareTaskRef }) | null;
} };
type CanvasImageTaskView = Omit<CoursewareCanvasImageView, "task"> & {
  task: (NonNullable<CoursewareCanvasImageView["task"]> & { failureReason?: string }) | null;
};
type CanvasImageQuoteView = CoursewareCanvasImageQuoteView;
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9._-]{1,128}$/u.test(value) && value !== "." && value !== "..";
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
function input(value: unknown, fields: string[] = []): Record<string, string> {
  const keys = ["sessionId", ...fields];
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some(key => !id(value[key])))
    throw new Error("COURSEWARE_CANVAS_IMAGE_INVALID_REQUEST");
  return { ...value } as Record<string, string>;
}
const references = (request: CoursewareImageRequestMetadata) =>
  request.referenceImages ?? (request.referenceImage ? [request.referenceImage] : []);
function checked(value: Journal, expectedId?: string): Journal {
  const intent = value?.intent, draft = intent?.draft, request = intent?.request;
  const refs = request ? references(request) : [];
  if (typeof value?.current !== "boolean" || !intent || !id(intent.intentId) || expectedId !== undefined && intent.intentId !== expectedId ||
      !draft || typeof draft.id !== "string" || !draft.id.trim() || draft.id.length > 160 || draft.kind !== "image" ||
      !Number.isSafeInteger(draft.revision) || draft.revision < 0 || typeof draft.title !== "string" || !draft.title.trim() || draft.title.length > 160 ||
      !Array.isArray(draft.references) || draft.references.length > 4 ||
      request?.kind !== "image" || !id(request.model) || typeof request.input !== "string" || !request.input.trim() || request.input.length > 4000 || request.input !== draft.prompt ||
      Buffer.from(request.input, "utf8").toString("utf8") !== request.input ||
      draft.references.some(reference => !reference || typeof reference.assetId !== "string" || !reference.assetId.trim() || reference.assetId.length > 512 ||
        !hash(reference.revision) || typeof reference.label !== "string" || !reference.label.trim() || reference.label.length > 512) ||
      !Array.isArray(refs) || refs.length !== draft.references.length ||
      request.referenceImages !== undefined && (request.referenceImage !== undefined || refs.length < 2) ||
      Array.from(refs).some((ref, index) => !object(ref) || Object.keys(ref).sort().join(",") !== "byteLength,mimeType,sha256" ||
        !hash(ref.sha256) || !["image/png", "image/jpeg"].includes(ref.mimeType) || !Number.isSafeInteger(ref.byteLength) ||
        ref.byteLength < 1 || ref.byteLength > 8 * 1024 * 1024 || ref.sha256 !== draft.references[index].revision) ||
      refs.reduce((sum, ref) => sum + ref.byteLength, 0) > 12 * 1024 * 1024 ||
      !/^[a-f0-9-]{36}$/u.test(intent.idempotencyKey) || !hash(intent.requestHash) || intent.requestHash !== requestHash(request) ||
      !["prepared", "submission-unknown", "submitted", "rejected"].includes(intent.phase) || (intent.phase === "submitted") !== (intent.taskRef !== null) ||
      intent.taskRef !== null && (!isCoursewareTaskRef(intent.taskRef) || intent.taskRef.idempotencyKey !== intent.idempotencyKey || intent.taskRef.requestHash !== intent.requestHash) ||
      intent.asset != null && (!isSceneImageAsset(intent.asset) || !intent.taskRef || !isCoursewareTaskRef(intent.asset.taskRef) ||
        intent.asset.taskRef.taskId !== intent.taskRef.taskId || intent.asset.taskRef.idempotencyKey !== intent.idempotencyKey || intent.asset.taskRef.requestHash !== intent.requestHash))
    throw new Error("COURSEWARE_CANVAS_IMAGE_INVALID_JOURNAL");
  return value;
}
function imageFailureReason(task: CoursewareImageTask): string | undefined {
  const response = task.upstreamResponse;
  if (task.state !== "failed" || response?.bodyEncoding !== "utf-8" || response.truncated) return;
  let body: unknown;
  try { body = JSON.parse(response.body); } catch { return; }
  if (!object(body)) return;
  const message = object(body.data) && typeof body.data.error_msg === "string" ? body.data.error_msg
    : object(body.error) ? body.error.message : body.error_msg;
  if (typeof message !== "string") return;
  if (/output image may be related to copyright restrictions/iu.test(message))
    return "供应商拒绝生成，结果可能涉及版权限制。";
  return message.replace(/\p{Cc}/gu, " ").replace(/\s*request[ _-]?id\s*[:：].*$/iu, "")
    .replace(/https?:\/\/\S+/giu, "[链接]").trim().slice(0, 240) || undefined;
}
function view(journal: Journal, task: CoursewareImageTask | null = null): CanvasImageTaskView {
  const i = journal.intent;
  return { intentId: i.intentId, draft: i.draft, model: i.request.model, phase: i.phase, current: journal.current,
    ...(i.asset === undefined ? {} : { asset: i.asset ? { sha256: i.asset.sha256, mimeType: i.asset.mimeType,
      byteLength: i.asset.byteLength, width: i.asset.width, height: i.asset.height } : null }),
    task: task && { state: task.state, feeState: task.feeState, reservedPoints: task.reservedPoints, actualPoints: task.actualPoints, errorCode: task.errorCode,
      failureReason: imageFailureReason(task) } };
}

/** Canvas request lifecycle; only a valid explicit quote confirmation may POST. */
export class CoursewareCanvasImages {
  private quotes = new Map<string, { scope: string; hash: string; quote: CoursewareImageQuote }>();
  private submitting = new Set<string>();
  private archiving = new Set<string>();
  constructor(private getHost: () => Host | null, private getSession: () => string | null,
    private isRunning: (sessionId: string) => boolean,
    private auth: Pick<DesktopAuthSession, "getCoursewarePrincipal" | "coursewareMedia">) {}

  private async context(params: Record<string, string>, requireAgent = false) {
    const p = { ...params }, host = this.getHost(), principal = this.auth.getCoursewarePrincipal();
    const assertCurrent = () => {
      principal.assertCurrent();
      if (!host || this.getHost() !== host || this.getSession() !== p.sessionId || this.isRunning(p.sessionId))
        throw new Error("COURSEWARE_CANVAS_IMAGE_CONTEXT_CHANGED");
    };
    assertCurrent();
    if (!host) throw new Error("Host unavailable");
    const { session } = await host.call<{ session?: { projectPath?: string; mode?: string } }>("session.get", { id: p.sessionId });
    assertCurrent();
    if (!session?.projectPath || requireAgent && session.mode !== "agent") throw new Error("COURSEWARE_CANVAS_IMAGE_AGENT_REQUIRED");
    return { host, assertCurrent, scope: { sessionId: p.sessionId, principalKey: principal.key, ...(p.intentId ? { intentId: p.intentId } : {}) } };
  }

  async models(value: unknown) {
    const c = await this.context(input(value));
    const models = await this.auth.coursewareMedia.getImageModels(undefined, true); c.assertCurrent();
    return models.map(({ model, displayName, supportsReferenceImage, imageOptions }) => ({
      model, displayName, imageOptions, supportsReferenceImage: supportsReferenceImage === true,
    }));
  }

  async estimate(value: unknown) {
    const p = input(value, ["model"]), c = await this.context(p);
    const quote = await this.auth.coursewareMedia.getImageQuote(p.model); c.assertCurrent();
    return {maxPoints:quote.maxPoints};
  }

  async prepare(value: unknown): Promise<CanvasImageTaskView> {
    if (!object(value) || Object.keys(value).filter(key => key !== "parameters").sort().join(",") !== "draftId,expectedDraftRevision,expectedRevision,intentId,model,sessionId" ||
        typeof value.draftId !== "string" || !value.draftId.trim() || value.draftId.length > 160 ||
        typeof value.expectedRevision !== "string" || !value.expectedRevision || value.expectedRevision.length > 128 ||
        !Number.isSafeInteger(value.expectedDraftRevision) || Number(value.expectedDraftRevision) < 0)
      throw new Error("COURSEWARE_CANVAS_IMAGE_INVALID_REQUEST");
    const frozen = structuredClone(value), { expectedDraftRevision, expectedRevision, draftId, parameters, ...ids } = frozen;
    const p = input(ids, ["intentId", "model"]), c = await this.context(p, true);
    const requested = parameters === undefined ? undefined : imageRequest({kind:"image", model:p.model, input:"canvas", parameters}).parameters;
    const result = checked(await c.host.call<Journal>("courseware.mediaCanvas.image.prepare", {
      ...c.scope, model: p.model, draftId, expectedRevision, expectedDraftRevision, ...(requested ? {parameters:requested} : {}),
    }), p.intentId);
    c.assertCurrent();
    if (!result.current || result.intent.draft.id !== draftId || result.intent.draft.revision !== expectedDraftRevision || result.intent.request.model !== p.model)
      throw new Error("COURSEWARE_CANVAS_IMAGE_INVALID_JOURNAL");
    return view(result);
  }

  async list(value: unknown): Promise<CanvasImageTaskView[]> {
    const c = await this.context(input(value));
    const saved = await c.host.call<{ intents: Journal[] }>("courseware.mediaCanvas.image.list", c.scope); c.assertCurrent();
    if (!Array.isArray(saved.intents) || saved.intents.length > 300) throw new Error("COURSEWARE_CANVAS_IMAGE_INVALID_JOURNAL");
    return saved.intents.map(journal => view(checked(journal)));
  }

  private async reference(c: Awaited<ReturnType<CoursewareCanvasImages["context"]>>, journal: Journal) {
    const refs = references(journal.intent.request);
    if (!refs.length) return;
    const models = await this.auth.coursewareMedia.getImageModels(); c.assertCurrent();
    if (!models.some(model => model.model === journal.intent.request.model && model.supportsReferenceImage === true))
      throw new Error("COURSEWARE_CANVAS_IMAGE_REFERENCE_UNSUPPORTED");
    for (const [index, ref] of refs.entries()) {
      const resolved = await this.resolveReference(c, index);
      if (JSON.stringify(resolved.reference) !== JSON.stringify(ref)) throw new Error("COURSEWARE_CANVAS_IMAGE_REFERENCE_CHANGED");
    }
  }

  private async resolveReference(c: Awaited<ReturnType<CoursewareCanvasImages["context"]>>, index: number) {
    c.assertCurrent();
    const saved = await c.host.call<{ reference: unknown; path: unknown; asset: unknown }>("courseware.mediaCanvas.image.reference",
      index === 0 ? c.scope : { ...c.scope, referenceIndex: index }); c.assertCurrent();
    return saved;
  }

  private async readReference(c: Awaited<ReturnType<CoursewareCanvasImages["context"]>>, journal: Journal, index = 0) {
    const ref = references(journal.intent.request)[index];
    if (!ref) throw new Error("COURSEWARE_CANVAS_IMAGE_REFERENCE_REQUIRED");
    const saved = await this.resolveReference(c, index);
    if (JSON.stringify(saved.reference) !== JSON.stringify(ref) || !isSceneImageAsset(saved.asset) || saved.asset.sha256 !== ref.sha256 ||
        saved.asset.mimeType !== ref.mimeType || saved.asset.byteLength !== ref.byteLength) throw new Error("COURSEWARE_CANVAS_IMAGE_REFERENCE_CHANGED");
    const bytes = await readSceneImageAsset(saved.path, saved.asset); c.assertCurrent();
    return { ...ref, bytesBase64: bytes.toString("base64") };
  }

  async referencePreview(value: unknown): Promise<CoursewareCanvasImageReferencePreview> {
    const p = input(value, ["intentId"]), c = await this.context(p);
    const journal = checked(await c.host.call<Journal>("courseware.mediaCanvas.image.get", c.scope), p.intentId); c.assertCurrent();
    const ref = await this.readReference(c, journal); c.assertCurrent();
    return { intentId: p.intentId, reference: { ...journal.intent.draft.references[0] }, dataUrl: `data:${ref.mimeType};base64,${ref.bytesBase64}` };
  }

  async quote(value: unknown): Promise<CanvasImageQuoteView> {
    const p = input(value, ["intentId"]), c = await this.context(p, true);
    const journal = checked(await c.host.call<Journal>("courseware.mediaCanvas.image.get", c.scope), p.intentId); c.assertCurrent();
    if (!journal.current || journal.intent.phase !== "prepared") throw new Error("COURSEWARE_CANVAS_IMAGE_DRAFT_CHANGED");
    await this.reference(c, journal);
    const quote = { ...await this.auth.coursewareMedia.getImageQuote(journal.intent.request.model) }; c.assertCurrent();
    if (journal.intent.request.input.length > quote.maxChars) throw new Error("COURSEWARE_CANVAS_IMAGE_PROMPT_TOO_LONG");
    const latest = checked(await c.host.call<Journal>("courseware.mediaCanvas.image.get", c.scope), p.intentId); c.assertCurrent();
    if (!latest.current || latest.intent.phase !== "prepared" || JSON.stringify(latest.intent) !== JSON.stringify(journal.intent))
      throw new Error("COURSEWARE_CANVAS_IMAGE_DRAFT_CHANGED");
    const scope = JSON.stringify(c.scope);
    for (const [key, stored] of this.quotes) if (Date.parse(stored.quote.expiresAt) <= Date.now() || stored.scope === scope) this.quotes.delete(key);
    if (this.quotes.size >= 100) this.quotes.delete(this.quotes.keys().next().value!);
    const quoteId = randomUUID(); this.quotes.set(quoteId, { scope, hash: journal.intent.requestHash, quote });
    return { quoteId, intentId: p.intentId, model: quote.model, maxPoints: quote.maxPoints, maxChars: quote.maxChars, expiresAt: quote.expiresAt };
  }

  async submitConfirmed(value: unknown, creative = false): Promise<CanvasImageTaskView> {
    const p = input(value, ["intentId", "quoteId"]), c = await this.context(p, true), key = JSON.stringify(c.scope);
    if (this.submitting.has(key)) throw new Error("COURSEWARE_CANVAS_IMAGE_IN_FLIGHT");
    this.submitting.add(key);
    try {
      const journal = checked(await c.host.call<Journal>("courseware.mediaCanvas.image.get", c.scope), p.intentId); c.assertCurrent();
      if (journal.intent.phase !== "prepared") return this.read(c, journal);
      if (!journal.current) throw new Error("COURSEWARE_CANVAS_IMAGE_DRAFT_CHANGED");
      const offer = this.quotes.get(p.quoteId);
      if (!offer || offer.scope !== key || offer.hash !== journal.intent.requestHash || Date.parse(offer.quote.expiresAt) <= Date.now())
        throw new Error("COURSEWARE_CANVAS_IMAGE_QUOTE_REQUIRED");
      await this.reference(c, journal);
      const refs = [];
      for (const index of references(journal.intent.request).keys()) {
        refs.push(await this.readReference(c, journal, index)); c.assertCurrent();
      }
      this.quotes.delete(p.quoteId);
      let begun = journal, teamProjectId: string | undefined;
      const admit = async () => {
        begun = checked(await c.host.call<Journal>("courseware.mediaCanvas.image.begin", c.scope), p.intentId); c.assertCurrent();
      if (begun.intent.phase !== "submission-unknown" || begun.intent.idempotencyKey !== journal.intent.idempotencyKey ||
          JSON.stringify(begun.intent.request) !== JSON.stringify(journal.intent.request) || begun.intent.requestHash !== journal.intent.requestHash)
        throw new Error("COURSEWARE_CANVAS_IMAGE_INVALID_JOURNAL");
        teamProjectId = coursewareMediaSubmissionProject(begun.intent.submissionScope, p.sessionId);
      c.assertCurrent();
        return teamProjectId;
      };
      let task: CoursewareImageTask;
      try {
        task = await this.auth.coursewareMedia.submitConfirmedImage(journal.intent.idempotencyKey,
          { kind: "image", model: journal.intent.request.model, input: journal.intent.request.input,
            ...(journal.intent.request.parameters ? { parameters: journal.intent.request.parameters } : {}),
            ...(refs.length > 1 ? { referenceImages: refs } : refs.length ? { referenceImage: refs[0] } : {}) }, offer.quote, undefined, undefined, async () => { c.assertCurrent(); await this.reference(c, journal); c.assertCurrent(); }, admit, true);
      } catch (failure) {
        if (begun.intent.phase !== "submission-unknown") throw failure;
        const invalidRequest = creative && failure instanceof Error && failure.message === "COURSEWARE_MEDIA_PLATFORM_46001";
        if (invalidRequest) {
          // Platform billing can also return 46001 after the gateway saved a task.
          const original = await this.read(c, begun).catch(() => { throw failure; });
          if (original.phase === "submitted") return original;
        } else if (!isCoursewareMediaPermissionRefusal(failure, teamProjectId)) throw failure;
        const rejected = checked(await c.host.call<Journal>("courseware.mediaCanvas.image.reject", { ...c.scope,
          rejectedRequest: { idempotencyKey: begun.intent.idempotencyKey, requestHash: begun.intent.requestHash } }), p.intentId);
        if (rejected.intent.phase !== "rejected" || rejected.intent.idempotencyKey !== begun.intent.idempotencyKey ||
            rejected.intent.requestHash !== begun.intent.requestHash) throw new Error("COURSEWARE_CANVAS_IMAGE_INVALID_JOURNAL");
        c.assertCurrent();
        if (invalidRequest) throw failure;
        return view(rejected);
      }
      // Persist a valid late receipt in its original scope before rejecting stale UI.
      const bound = await this.bind(c, begun, task); c.assertCurrent();
      return view(bound, task);
    } finally { this.submitting.delete(key); }
  }

  async local(value: unknown): Promise<CanvasImageTaskView | null> {
    const p = input(value, ["intentId"]), c = await this.context(p);
    try {
      const journal = checked(await c.host.call<Journal>("courseware.mediaCanvas.image.get", c.scope), p.intentId);
      c.assertCurrent();
      return view(journal);
    } catch (error) {
      if (object(error) && error.errorCode === "COURSEWARE_NOT_FOUND") return null;
      throw error;
    }
  }

  async status(value: unknown): Promise<CanvasImageTaskView> {
    const p = input(value, ["intentId"]), c = await this.context(p);
    const journal = checked(await c.host.call<Journal>("courseware.mediaCanvas.image.get", c.scope), p.intentId); c.assertCurrent();
    return this.read(c, journal);
  }

  async archive(value: unknown): Promise<CoursewareCanvasImagePreview> {
    return this.retrieve(value, false);
  }

  async restore(value: unknown): Promise<CoursewareCanvasImagePreview> {
    return this.retrieve(value, true);
  }

  private async retrieve(value: unknown, restore: boolean): Promise<CoursewareCanvasImagePreview> {
    const p = input(value, ["intentId"]), c = await this.context(p), key = JSON.stringify([c.scope.sessionId, c.scope.principalKey]);
    if (this.archiving.has(key)) throw new Error("COURSEWARE_CANVAS_IMAGE_IN_FLIGHT");
    this.archiving.add(key);
    try {
      const journal = checked(await c.host.call<Journal>("courseware.mediaCanvas.image.get", c.scope), p.intentId); c.assertCurrent();
      const taskRef = journal.intent.taskRef;
      if (!taskRef) throw new Error("COURSEWARE_CANVAS_IMAGE_TASK_REQUIRED");
      if (restore && !journal.intent.asset) throw new Error("COURSEWARE_CANVAS_IMAGE_ASSET_REQUIRED");
      if (!journal.intent.asset || restore) {
        const { task, bytes } = await this.auth.coursewareMedia.downloadImage(taskRef); c.assertCurrent();
        if (task.kind !== "image" || task.taskId !== taskRef.taskId || task.idempotencyKey !== journal.intent.idempotencyKey ||
            task.requestHash !== journal.intent.requestHash || task.model !== journal.intent.request.model ||
            task.state !== "ready" || !task.assetRef)
          throw new Error("COURSEWARE_CANVAS_IMAGE_INVALID_TASK");
        const a = task.assetRef, asset = { taskRef, sha256: a.sha256, mimeType: a.mime,
          byteLength: a.byteLength, width: a.width, height: a.height };
        const original = journal.intent.asset;
        if (original && (original.sha256 !== asset.sha256 || original.mimeType !== asset.mimeType ||
            original.byteLength !== asset.byteLength || original.width !== asset.width || original.height !== asset.height))
          throw new Error("COURSEWARE_CANVAS_IMAGE_INVALID_TASK");
        await verifySceneImageAsset(bytes, asset);
        c.assertCurrent();
        checked(await c.host.call<Journal>(restore ? "courseware.mediaCanvas.image.asset.restore" : "courseware.mediaCanvas.image.asset.stage",
          { ...c.scope, asset, bytesBase64: bytes.toString("base64") }), p.intentId);
        c.assertCurrent();
      }
      const preview = await this.archived(c, p.intentId); c.assertCurrent();
      return preview;
    } finally { this.archiving.delete(key); }
  }

  async preview(value: unknown): Promise<CoursewareCanvasImagePreview> {
    const p = input(value, ["intentId"]), c = await this.context(p);
    return this.archived(c, p.intentId);
  }

  private async archived(c: Awaited<ReturnType<CoursewareCanvasImages["context"]>>, intentId: string): Promise<CoursewareCanvasImagePreview> {
    c.assertCurrent();
    const saved = await c.host.call<Journal & { path: unknown }>("courseware.mediaCanvas.image.asset.get", c.scope); c.assertCurrent();
    const journal = checked(saved, intentId), asset = journal.intent.asset;
    if (!asset) throw new Error("COURSEWARE_CANVAS_IMAGE_ASSET_REQUIRED");
    const bytes = await readSceneImageAsset(saved.path, asset); c.assertCurrent();
    return { image: view(journal), dataUrl: `data:${asset.mimeType};base64,${bytes.toString("base64")}` };
  }

  private async bind(c: Awaited<ReturnType<CoursewareCanvasImages["context"]>>, journal: Journal, task: CoursewareImageTask) {
    if (task.kind !== "image" || task.model !== journal.intent.request.model || task.idempotencyKey !== journal.intent.idempotencyKey || task.requestHash !== journal.intent.requestHash)
      throw new Error("COURSEWARE_CANVAS_IMAGE_INVALID_TASK");
    return checked(await c.host.call<Journal>("courseware.mediaCanvas.image.bind", { ...c.scope,
      taskRef: { taskId: task.taskId, idempotencyKey: task.idempotencyKey, requestHash: task.requestHash } }), journal.intent.intentId);
  }

  private async read(c: Awaited<ReturnType<CoursewareCanvasImages["context"]>>, journal: Journal): Promise<CanvasImageTaskView> {
    if (journal.intent.phase === "prepared" || journal.intent.phase === "rejected") { c.assertCurrent(); return view(journal); }
    c.assertCurrent();
    const task = journal.intent.taskRef ? await this.auth.coursewareMedia.getImage(journal.intent.taskRef)
      : await this.auth.coursewareMedia.findImage({ idempotencyKey: journal.intent.idempotencyKey, requestHash: journal.intent.requestHash });
    if (!task) { c.assertCurrent(); return view(journal); }
    const bound = await this.bind(c, journal, task); c.assertCurrent();
    return view(bound, task);
  }
}
