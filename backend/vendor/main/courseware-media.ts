import { imageRequest, mediaQuote, mediaTask as task, taskRef, mediaModelDisplayHeaders, validMediaModelDisplayName, validCanvasImageOptions, type MediaQuote, type MediaTasks } from "./courseware-media-contracts";
import type { CanvasImageOptions } from "../../generation-references";
import { CoursewareMediaTransport, mediaEnvelope as envelope, mediaSubmissionPath as submissionPath, type CoursewareMediaOptions } from "./courseware-media-transport";
import { createHash } from "node:crypto";
import { CoursewareLocalMedia } from "./courseware-local-media";
import { CoursewareMusicMediaClient } from "./courseware-music-media";
import { CoursewareVideoMediaClient } from "./courseware-video-media";
import { CoursewareMagicLayersMedia } from "./courseware-magic-layers-media";
import { session } from "electron";
import { createPublicHttpsClient } from "./public-https-fetch";
import { directSceneImageMetadata, MAX_DIRECT_IMAGE_BYTES } from "./courseware-scene-image-assets";
import { COURSEWARE_DOUBAO_TTS_V2, COURSEWARE_MAX_MEDIA_ASSET_BYTES, coursewareDoubaoVoices, type CoursewareEducationContext, isCoursewareTeamAssetRef, isCoursewareTeamMember, isCoursewareTeamProject, type CoursewareTaskRef, type CoursewareTeamAssetRef, type CoursewareTeamMember, type CoursewareTeamProject } from "@pi-desktop/shared";

export type CoursewareTtsRequest = { kind: "tts"; model: string; input: string; voice?: string | null };
export type CoursewareTtsQuote = MediaQuote<"tts">;
export type CoursewareImageQuote = MediaQuote<"image" | "image-layers">;
export type CoursewareImageReference = { sha256: string; mimeType: "image/png" | "image/jpeg"; byteLength: number; bytesBase64: string };
export type CoursewareImageParameters = Partial<Record<"quality" | "image_size" | "aspect_ratio" | "resolution" | "size" | "output_format" | "response_format", string>> & { watermark?: boolean; complexity?: "low" | "medium" | "high" };
export type CoursewareImageRequest = { kind: "image" | "image-layers"; model: string; input: string; referenceImage?: CoursewareImageReference; referenceImages?: CoursewareImageReference[]; parameters?: CoursewareImageParameters };
export type CoursewareTeamFixedFile = { path: string; sha256: string; mimeType: string; byteLength: number };
export type CoursewareTeamFixedPlayback = {
  pointer: { projectId: string; channel: string; buildId: string; snapshotId: string; packageSha256: string; version: number };
  fixedBuild: { build: { buildId: string; snapshotId: string; packageSha256: string };
    manifestSha256: string; files: Array<{ file: CoursewareTeamFixedFile; downloadUrl: string }>; expiresAt: string };
};
export type CoursewareBuildUpload = { manifestHash: string; manifestBytes: Uint8Array;
  files: Array<{ path: string; sha256: string; bytes: Uint8Array }> };
export type CoursewareFixedShareSelection = { projectId: string; snapshotId: string; buildId: string;
  manifestSha256: string; teamProjectId: string; channel: "shared" | "formal" };
export type CoursewareTtsTask = MediaTasks["tts"];
export type CoursewareImageTask = MediaTasks["image"] | MediaTasks["image-layers"];
export const MAX_AUDIO_BYTES = COURSEWARE_MAX_MEDIA_ASSET_BYTES;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const exact = (v: unknown, required: string[], optional: string[] = []): v is Record<string, unknown> =>
  record(v) && required.every((key) => Object.hasOwn(v, key)) && Object.keys(v).every((key) => required.includes(key) || optional.includes(key));
const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9._-]{1,128}$/u.test(v) && v !== "." && v !== "..";
const integer = (v: unknown, max: number): v is number => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= max;
const invalid = () => new Error("COURSEWARE_MEDIA_INVALID_RESPONSE");
const teamAssetPath = /^assets\/[a-f0-9]{64}\.[a-z0-9]{1,16}$/u;
const teamProjectId = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

const positiveId = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const uuid = (v: unknown): v is string => typeof v === "string" && teamProjectId.test(v);
const groupRole = (value: unknown) => value === "OWNER" || value === "ADMIN" || value === "MEMBER";
const namedGroupMember = (value: unknown) => exact(value, ["userId", "name", "role"]) &&
  positiveId(value.userId) && typeof value.name === "string" && groupRole(value.role);
const projectCollaborator = (value: unknown) => exact(value, ["userId", "name", "role"]) &&
  typeof value.name === "string" && isCoursewareTeamMember(value);
const boundedArray = <T>(value: unknown, max: number, valid: (item: unknown) => boolean): value is T[] =>
  Array.isArray(value) && value.length <= max && value.every(valid);

function teamPlayback(value: unknown, projectId: string, channel: string): CoursewareTeamFixedPlayback {
  if (!exact(value, ["pointer", "fixedBuild"]) ||
      !exact(value.pointer, ["projectId", "channel", "buildId", "snapshotId", "packageSha256", "version"]) ||
      value.pointer.projectId !== projectId || value.pointer.channel !== channel || !id(value.pointer.buildId) ||
      !/^[a-f0-9]{64}$/u.test(String(value.pointer.buildId)) || value.pointer.packageSha256 !== value.pointer.buildId ||
      !id(value.pointer.snapshotId) || !integer(value.pointer.version, Number.MAX_SAFE_INTEGER) || value.pointer.version < 1 ||
      !exact(value.fixedBuild, ["build", "manifestSha256", "files", "expiresAt"]) ||
      !exact(value.fixedBuild.build, ["buildId", "snapshotId", "packageSha256"]) ||
      value.fixedBuild.build.buildId !== value.pointer.buildId || value.fixedBuild.build.snapshotId !== value.pointer.snapshotId ||
      value.fixedBuild.build.packageSha256 !== value.pointer.packageSha256 ||
      typeof value.fixedBuild.manifestSha256 !== "string" || !/^[a-f0-9]{64}$/u.test(value.fixedBuild.manifestSha256) || !Array.isArray(value.fixedBuild.files) ||
      value.fixedBuild.files.length < 4 || value.fixedBuild.files.length > 4097 || typeof value.fixedBuild.expiresAt !== "string" ||
      !Number.isFinite(Date.parse(value.fixedBuild.expiresAt)) || Date.parse(value.fixedBuild.expiresAt) <= Date.now() ||
      Date.parse(value.fixedBuild.expiresAt) > Date.now() + 60 * 60_000 + 10_000) throw invalid();
  const files = value.fixedBuild.files;
  const paths = new Set<string>();
  for (const entry of files) {
    if (!exact(entry, ["file", "downloadUrl"]) || !exact(entry.file, ["path", "sha256", "mimeType", "byteLength"]) ||
        typeof entry.file.path !== "string" || !( ["manifest.json", "package.json", "report.json", "source.pptx"].includes(entry.file.path) || teamAssetPath.test(entry.file.path)) ||
        paths.has(entry.file.path) || typeof entry.file.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(entry.file.sha256) ||
        typeof entry.file.mimeType !== "string" || entry.file.mimeType.length > 128 ||
        !integer(entry.file.byteLength, 256 * 1024 * 1024) ||
        (entry.file.path !== "manifest.json" && entry.file.byteLength < 1) || typeof entry.downloadUrl !== "string") throw invalid();
    const limit = entry.file.path === "manifest.json" ? 1024 * 1024 : entry.file.path === "package.json" ? 64 * 1024 * 1024 :
      entry.file.path === "report.json" ? 2 * 1024 * 1024 : entry.file.path === "source.pptx" ? 20 * 1024 * 1024 : 256 * 1024 * 1024;
    if (entry.file.byteLength > limit) throw invalid();
    const expectedMime = entry.file.path === "source.pptx" ? "application/vnd.openxmlformats-officedocument.presentationml.presentation" :
      ["manifest.json", "package.json", "report.json"].includes(entry.file.path) ? "application/json" : null;
    if ((expectedMime && entry.file.mimeType !== expectedMime) || (!expectedMime && !/^(audio|image|video)\/[\w.+-]+$/u.test(entry.file.mimeType))) throw invalid();
    const url = new URL(entry.downloadUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !(url.hostname === "aliyuncs.com" || url.hostname.endsWith(".aliyuncs.com")) || !url.search) throw invalid();
    paths.add(entry.file.path);
  }
  if (!["manifest.json", "package.json", "report.json", "source.pptx"].every((path) => paths.has(path)) ||
      files.find((entry) => entry.file.path === "manifest.json")?.file.sha256 !== value.fixedBuild.manifestSha256 ||
      files.find((entry) => entry.file.path === "package.json")?.file.sha256 !== value.pointer.buildId ||
      files.filter((entry) => teamAssetPath.test(entry.file.path)).reduce((sum, entry) => sum + entry.file.byteLength, 0) > 256 * 1024 * 1024) throw invalid();
  return structuredClone(value) as CoursewareTeamFixedPlayback;
}

function request(input: unknown): CoursewareTtsRequest {
  if (!exact(input, ["kind", "model", "input"], ["voice"]) || input.kind !== "tts" || !id(input.model) ||
      typeof input.input !== "string" || !input.input.trim() || input.input.length > 4000 ||
      Buffer.from(input.input, "utf8").toString("utf8") !== input.input ||
      (input.voice !== undefined && input.voice !== null && (typeof input.voice !== "string" || !/^[A-Za-z0-9_-]{1,64}$/u.test(input.voice)))) {
    throw new Error("COURSEWARE_MEDIA_INVALID_REQUEST");
  }
  return { kind: "tts", model: input.model, input: input.input, ...(input.voice !== undefined ? { voice: input.voice as string | null } : {}) };
}


export type CoursewareImageReferenceMetadata = Omit<CoursewareImageReference, "bytesBase64">;
export type CoursewareImageRequestMetadata = Omit<CoursewareImageRequest, "referenceImage" | "referenceImages"> & {
  referenceImage?: CoursewareImageReferenceMetadata;
  referenceImages?: CoursewareImageReferenceMetadata[];
};

export function requestHash(input: CoursewareTtsRequest | CoursewareImageRequestMetadata): string {
  const fields = [input.kind, input.model, input.input, input.kind === "tts" ? input.voice ?? null : null];
  if (input.kind !== "tts") {
    if (input.referenceImages) fields.push("references-v1");
    const references = input.referenceImages ?? (input.referenceImage ? [input.referenceImage] : []);
    for (const reference of references) fields.push(reference.sha256, reference.mimeType, String(reference.byteLength));
    if (input.parameters) fields.push(JSON.stringify(input.parameters, Object.keys(input.parameters).sort()));
  }
  const canonical = fields.reduce<string>((text, field) => `${text}:${field === null ? -1 : field.length}:${field ?? ""}`, "courseware-media-v1");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** Main-only finite transport. Task persistence and teaching adoption belong to Host. */
export class CoursewareMediaClient extends CoursewareMediaTransport {
  private readonly local: CoursewareLocalMedia | null;
  readonly music: CoursewareMusicMediaClient;
  readonly video: CoursewareVideoMediaClient;
  readonly magicLayers: CoursewareMagicLayersMedia;
  private readonly teamPlaybackOwners = new WeakMap<object, object>();
  private readonly teamPlaybackRefreshes = new WeakMap<object, CoursewareTeamFixedPlayback>();
  constructor(options: CoursewareMediaOptions) { super(options); this.local = options.relayJournal ? new CoursewareLocalMedia(options) : null; this.music = new CoursewareMusicMediaClient(options); this.video = new CoursewareVideoMediaClient(options); this.magicLayers = new CoursewareMagicLayersMedia(options); }

  /** Read-only offer; callers still need server-verified price binding before enabling submission. */
  async getTtsQuote(model: string, voice?: string | null, signal?: AbortSignal): Promise<CoursewareTtsQuote> {
    if (!id(model)) throw new Error("COURSEWARE_MEDIA_INVALID_REQUEST");
    const query = new URLSearchParams({ kind: "tts" });
    if (model === COURSEWARE_DOUBAO_TTS_V2) {
      if (!voice || !/^[A-Za-z0-9_-]{1,64}$/u.test(voice)) throw new Error("COURSEWARE_MEDIA_INVALID_REQUEST");
      query.set("voice", voice);
    }
    const path = `/courseware/media/models/${model}/quote?${query}`;
    const value = await (this.options.imageBaseUrl && model.startsWith("tts-doubao-")
      ? this.gatewayJson(path, this.principal(), signal) : this.json(path, this.principal(), signal));
    return mediaQuote(value, model, "tts");
  }

  async getTtsModels(signal?: AbortSignal, education?: CoursewareEducationContext): Promise<{ model: string; voices: string[]; providerDefaultVoice: boolean }[]> {
    if (!this.options.imageBaseUrl) return this.models("tts", signal);
    const principal = this.principal();
    const direct = await this.models("tts", signal, true).catch((error: unknown) => ({ error }));
    this.assertPrincipal(principal);
    signal?.throwIfAborted();
    if ("error" in direct) {
      const legacy = await this.models("tts", signal).catch(() => { throw direct.error; });
      this.assertPrincipal(principal);
      signal?.throwIfAborted();
      return legacy.filter(entry => !entry.model.startsWith("tts-doubao-"));
    }
    const v2 = direct.find(entry => entry.model === COURSEWARE_DOUBAO_TTS_V2);
    if (v2) return [{ ...v2, voices: coursewareDoubaoVoices(education) }];
    // Older gateways still publish the fixed-voice aliases and use the Platform catalog.
    const legacy = await this.models("tts", signal).catch(error => { if (direct.length) return []; throw error; });
    this.assertPrincipal(principal);
    signal?.throwIfAborted();
    return [...legacy.filter(entry => !entry.model.startsWith("tts-doubao-")), ...direct];
  }

  async getImageQuote(model: string, signal?: AbortSignal, kind: CoursewareImageRequest["kind"] = "image"): Promise<CoursewareImageQuote> {
    if (!id(model)) throw new Error("COURSEWARE_MEDIA_INVALID_REQUEST");
    const headers = this.options.imageBaseUrl ? { "X-Courseware-Client": "deckwise-canvas" } : undefined;
    const value = await this.imageJson(`/courseware/media/models/${model}/quote?kind=${kind}`, this.principal(), signal, { headers });
    return mediaQuote(value, model, kind);
  }

  async getImageModels(signal?: AbortSignal, canvas = false) {
    return this.models("image", signal, false, canvas);
  }

  async resolveScenePool(kind: "image" | "image-layers", routeKey: string): Promise<string> {
    let result: unknown;
    try {
      result = await this.imageJson(`/courseware/media/models?kind=${kind}`, this.principal(), undefined,
        { headers: { "X-Courseware-Scene-Route": routeKey } });
    } catch (error) {
      if (error instanceof Error && error.message === "COURSEWARE_MEDIA_PLATFORM_46003")
        throw new Error(`请在 llm-ha 的课件媒体中给至少一个已发布的${kind === "image" ? "主图" : "分层"}模型设置场景权重。`);
      throw error;
    }
    if (!record(result) || !id(result.model)) throw new Error("当前网关未返回场景模型池成员，请检查 llm-ha 版本和课件媒体权重。");
    return result.model;
  }

  async getLayerModels(signal?: AbortSignal) {
    return this.models("image-layers", signal);
  }

  private async models(kind: "tts" | "image" | "image-layers", signal?: AbortSignal, directTts = false, canvas = false): Promise<{ model: string; voices: string[]; providerDefaultVoice: boolean; supportsReferenceImage?: boolean; displayName?: string; imageOptions?: CanvasImageOptions }[]> {
    const path = `/courseware/media/models?kind=${kind}`;
    const principal = this.principal();
    const value = await (directTts ? this.gatewayJson(path, principal, signal, { headers: { "X-Courseware-Tts-Voice": "client" } })
      : kind === "tts" ? this.json(path, principal, signal) : this.imageJson(path, principal, signal, {
          headers: canvas ? {...mediaModelDisplayHeaders, "X-Courseware-Canvas-Options": "1"} : mediaModelDisplayHeaders
        }));
    if (!Array.isArray(value) || value.length > 100 || value.some((entry) =>
      !exact(entry, ["model", "voices", "providerDefaultVoice"], canvas ? ["supportsReferenceImage", "displayName", "imageOptions"] :
        kind !== "tts" ? ["supportsReferenceImage", "displayName"] : []) || !id(entry.model) ||
      !validMediaModelDisplayName(entry.displayName) ||
      (entry.imageOptions !== undefined && !validCanvasImageOptions(entry.imageOptions)) ||
      (entry.supportsReferenceImage !== undefined && typeof entry.supportsReferenceImage !== "boolean") ||
      typeof entry.providerDefaultVoice !== "boolean" || !Array.isArray(entry.voices) || entry.voices.length > 100 ||
      (directTts && !entry.model.startsWith("tts-doubao-")) ||
      entry.voices.some((voice: unknown) => typeof voice !== "string" || !/^[A-Za-z0-9_-]{1,64}$/u.test(voice)) ||
      new Set(entry.voices).size !== entry.voices.length ||
      (kind !== "tts" && (entry.voices.length !== 0 || entry.providerDefaultVoice))) ||
      new Set(value.map((entry) => entry.model)).size !== value.length) throw invalid();
    return value;
  }

  async submitConfirmedTts(key: string, input: CoursewareTtsRequest, quote: CoursewareTtsQuote, signal?: AbortSignal, projectId?: string, check?: () => void | Promise<void>, admit?: () => Promise<string | undefined>): Promise<CoursewareTtsTask> {
    if (typeof key !== "string" || !/^[A-Za-z0-9._-]{1,96}$/u.test(key)) throw new Error("COURSEWARE_MEDIA_INVALID_KEY");
    const body = request(input);
    const confirmed = mediaQuote(quote, body.model, "tts");
    const direct = Boolean(this.options.imageBaseUrl && body.model.startsWith("tts-doubao-"));
    if (direct && !confirmed.priceVersion.startsWith("gateway-tts-micro-")) throw invalid();
    if (body.input.length > confirmed.maxChars) throw new Error("COURSEWARE_MEDIA_INVALID_REQUEST");
    const principal = this.principal(), ref = { idempotencyKey: key, requestHash: requestHash(body) };
    submissionPath(projectId, true);
    if (this.local && !direct) {
      const previous = await this.local.find(ref, body.kind, { projectId });
      this.assertPrincipal(principal);
      signal?.throwIfAborted();
      if (previous) {
        await check?.();
        this.assertPrincipal(principal);
        signal?.throwIfAborted();
        return previous;
      }
    }
    return this.generate(body.kind, principal, async () => {
      if (admit) projectId = await admit();
      this.assertPrincipal(principal);
      const path = submissionPath(projectId, true);
      if (this.local && !direct) return this.local.submit(key, body, ref.requestHash, confirmed, signal, projectId);
      const init = { method: "POST", headers: { "Idempotency-Key": key, ...(direct ? { "X-Courseware-Client": "deckwise-canvas" } : {}) },
        body: JSON.stringify({ request: body, confirmation: { priceVersion: confirmed.priceVersion, maxPoints: confirmed.maxPoints,
          quoteToken: confirmed.quoteToken, ...(direct ? { chargeOnSuccess: true } : {}) } }) };
      const result = await (direct ? this.gatewayJson(path, principal, signal, init) : this.json(path, principal, signal, init));
      const saved = task(result, { ...ref, model: body.model }, "tts");
      if (saved.reservedPoints > confirmed.maxPoints ||
          (direct && (!saved.taskId.startsWith("gw-") || saved.maxPoints !== confirmed.maxPoints))) throw invalid();
      return saved;
    }, () => direct ? this.findTask(ref, "tts", undefined, true) : this.findTts(ref, undefined, body.model),
    signal, async () => { await check?.(); mediaQuote(confirmed, body.model, "tts"); });
  }

  async submitTts(key: string, input: CoursewareTtsRequest, signal?: AbortSignal, projectId?: string, check?: () => void | Promise<void>, admit?: () => Promise<string | undefined>): Promise<CoursewareTtsTask> {
    if (typeof key !== "string" || !/^[A-Za-z0-9._-]{1,96}$/u.test(key)) throw new Error("COURSEWARE_MEDIA_INVALID_KEY");
    const body = request(input);
    if (this.local || (this.options.imageBaseUrl && body.model.startsWith("tts-doubao-"))) throw new Error("COURSEWARE_MEDIA_QUOTE_REQUIRED");
    // Match Java UTF-16 lengths and UTF-8 bytes, including bilingual text and emoji.
    const hash = requestHash(body);
    const principal = this.principal();
    submissionPath(projectId);
    return this.generate(body.kind, principal, async () => {
      if (admit) projectId = await admit();
      this.assertPrincipal(principal);
      const path = submissionPath(projectId);
      // A failed submit may already exist remotely; the owner must retain this key, never invent a retry key.
      const result = await this.json(path, principal, signal,
        { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(body) });
      return task(result, { idempotencyKey: key, requestHash: hash, model: body.model }, "tts");
    }, () => this.findTts({ idempotencyKey: key, requestHash: hash }, undefined, body.model), signal, check);
  }

  /** The local relay and gateway both journal before their first paid POST. */
  async resumeUnstartedTts(key: string, input: CoursewareTtsRequest, projectId?: string,
    check?: () => void | Promise<void>): Promise<CoursewareTtsTask | null> {
    const body = request(input), principal = this.principal();
    const direct = Boolean(this.options.imageBaseUrl && body.model.startsWith("tts-doubao-"));
    if (!this.local && !direct) return null;
    const ref = { idempotencyKey: key, requestHash: requestHash(body) };
    const previous = direct ? await this.findTask(ref, "tts", undefined, true) : await this.local?.find(ref, "tts", { projectId });
    await check?.();
    this.assertPrincipal(principal);
    if (previous) return previous;
    const quote = await this.getTtsQuote(body.model, body.voice);
    await check?.();
    this.assertPrincipal(principal);
    return this.submitConfirmedTts(key, body, quote, undefined, projectId, check);
  }

  async submitImage(key: string, input: CoursewareImageRequest, signal?: AbortSignal, projectId?: string, check?: () => void | Promise<void>, admit?: () => Promise<string | undefined>): Promise<CoursewareImageTask> {
    if (this.options.imageBaseUrl) throw new Error("COURSEWARE_MEDIA_QUOTE_REQUIRED");
    if (typeof key !== "string" || !/^[A-Za-z0-9._-]{1,96}$/u.test(key)) throw new Error("COURSEWARE_MEDIA_INVALID_KEY");
    const body = imageRequest(input);
    if (body.referenceImage || body.referenceImages) throw new Error("COURSEWARE_MEDIA_REFERENCE_CONFIRMATION_REQUIRED");
    const principal = this.principal(), ref = { idempotencyKey: key, requestHash: requestHash(body) };
    submissionPath(projectId);
    return this.generate(body.kind, principal, async () => {
      if (admit) projectId = await admit();
      this.assertPrincipal(principal);
      const path = submissionPath(projectId);
      const result = await this.json(path, principal, signal,
        { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(body) });
      return task(result, { idempotencyKey: key, requestHash: requestHash(body), model: body.model }, "image");
    }, () => this.findImage(ref), signal, check);
  }

  async submitConfirmedImage(key: string, input: CoursewareImageRequest, quote: CoursewareImageQuote, signal?: AbortSignal, projectId?: string, check?: () => void | Promise<void>, admit?: () => Promise<string | undefined>, canvasBilling = false): Promise<CoursewareImageTask> {
    if (typeof key !== "string" || !/^[A-Za-z0-9._-]{1,96}$/u.test(key)) throw new Error("COURSEWARE_MEDIA_INVALID_KEY");
    const body = imageRequest(input);
    const confirmed = mediaQuote(quote, body.model, body.kind);
    const chargeOnSuccess = canvasBilling || Boolean(this.options.imageBaseUrl);
    if (body.input.length > confirmed.maxChars) throw new Error("COURSEWARE_MEDIA_INVALID_REQUEST");
    const principal = this.principal();
    if ((body.referenceImage || body.referenceImages) && !(await (body.kind === "image-layers" ? this.getLayerModels(signal) : this.getImageModels(signal))).some(entry => entry.model === body.model && entry.supportsReferenceImage === true))
      throw new Error("COURSEWARE_MEDIA_REFERENCE_UNSUPPORTED");
    const ref = { idempotencyKey: key, requestHash: requestHash(body) };
    submissionPath(projectId, true);
    return this.generate(body.kind, principal, async () => {
      if (admit) projectId = await admit();
      this.assertPrincipal(principal);
      const path = submissionPath(projectId, true);
      const init: RequestInit = { method: "POST", headers: { "Idempotency-Key": key, ...(chargeOnSuccess ? { "X-Courseware-Client": "deckwise-canvas",
        ...(body.kind === "image" ? { "X-Courseware-Asset-Transfer": "direct" } : {}) } : {}) }, body: JSON.stringify({ request: body,
          confirmation: { priceVersion: confirmed.priceVersion, maxPoints: confirmed.maxPoints, quoteToken: confirmed.quoteToken,
            ...(chargeOnSuccess ? { chargeOnSuccess: true } : {}) } }) };
      const result = chargeOnSuccess ? await this.confirmedCanvasImage(path, principal, signal, init) :
        await this.imageJson(path, principal, signal, init);
      const saved = task(result, { idempotencyKey: key, requestHash: requestHash(body), model: body.model }, body.kind);
      if (this.options.imageBaseUrl && !saved.taskId.startsWith("gw-")) throw invalid();
      if (saved.reservedPoints > confirmed.maxPoints || (saved.maxPoints !== undefined && saved.maxPoints !== confirmed.maxPoints)) throw invalid();
      return saved;
    }, () => this.findImage(ref, undefined, body.kind), signal, async () => { await check?.(); mediaQuote(confirmed, body.model, body.kind); });
  }

  private async confirmedCanvasImage(path: string, principal: object, signal: AbortSignal | undefined, init: RequestInit) {
    const response = await this.receive(path, principal, signal, 64 * 1024, init, "application/json, audio/wav, audio/mpeg", 30_000, true, true);
    if (response.status === 422 && response.mime === "text/plain" &&
        response.bytes.toString("utf8").startsWith("Failed to deserialize the JSON body into the target type: confirmation.chargeOnSuccess: unknown field `chargeOnSuccess`,"))
      throw new Error("COURSEWARE_MEDIA_SUCCESS_BILLING_UNAVAILABLE");
    if (response.status < 200 || response.status >= 300) throw new Error(`COURSEWARE_MEDIA_HTTP_${response.status}`);
    if (response.mime !== "application/json") throw invalid();
    return envelope(response.bytes);
  }

  async get(reference: CoursewareTaskRef, signal?: AbortSignal): Promise<CoursewareTtsTask> {
    const ref = taskRef(reference);
    const path = `/courseware/media/tasks/${ref.taskId}`;
    if (this.options.imageBaseUrl && ref.taskId.startsWith("gw-")) return task(await this.gatewayJson(path, this.principal(), signal), ref, "tts");
    if (this.local) return this.local.get(ref, "tts", signal);
    return task(await this.json(path, this.principal(), signal), ref, "tts");
  }

  async findTts(reference: Pick<CoursewareTaskRef, "idempotencyKey" | "requestHash">, signal?: AbortSignal, model?: string): Promise<CoursewareTtsTask | null> {
    const principal = this.principal();
    if (this.options.imageBaseUrl && model?.startsWith("tts-doubao-")) return this.findTask(reference, "tts", signal, true);
    const existing = this.local ? await this.local.find(reference, "tts") : await this.findTask(reference, "tts", signal);
    this.assertPrincipal(principal);
    if (existing || !this.options.imageBaseUrl || model) return existing;
    return this.findTask(reference, "tts", signal, true);
  }

  async findImage(reference: Pick<CoursewareTaskRef, "idempotencyKey" | "requestHash">, signal?: AbortSignal, kind: CoursewareImageRequest["kind"] = "image"): Promise<CoursewareImageTask | null> {
    return this.findTask(reference, kind, signal);
  }

  private findTask(reference: Pick<CoursewareTaskRef, "idempotencyKey" | "requestHash">, kind: "tts", signal?: AbortSignal, directTts?: boolean): Promise<CoursewareTtsTask | null>;
  private findTask(reference: Pick<CoursewareTaskRef, "idempotencyKey" | "requestHash">, kind: "image" | "image-layers", signal?: AbortSignal): Promise<CoursewareImageTask | null>;
  private async findTask(reference: Pick<CoursewareTaskRef, "idempotencyKey" | "requestHash">, kind: "tts" | "image" | "image-layers", signal?: AbortSignal, directTts = false): Promise<CoursewareTtsTask | CoursewareImageTask | null> {
    if (!exact(reference, ["idempotencyKey", "requestHash"]) || typeof reference.idempotencyKey !== "string" ||
        !/^[A-Za-z0-9._-]{1,96}$/u.test(reference.idempotencyKey) || typeof reference.requestHash !== "string" ||
        !/^[a-f0-9]{64}$/u.test(reference.requestHash)) throw new Error("COURSEWARE_MEDIA_INVALID_TASK_REF");
    const expected = { idempotencyKey: reference.idempotencyKey, requestHash: reference.requestHash };
    const principal = this.principal();
    let result: unknown;
    let gatewayResult = false;
    try {
      const path = "/courseware/media/tasks/by-idempotency?" + new URLSearchParams({ key: expected.idempotencyKey, requestHash: expected.requestHash });
      if (directTts) { result = await this.gatewayJson(path, principal, signal); gatewayResult = true; }
      else if (kind === "tts") result = await this.json(path, principal, signal);
      else { result = await this.imageJson(path, principal, signal); gatewayResult = !!this.options.imageBaseUrl; }
    } catch (error) {
      this.assertPrincipal(principal);
      if (error instanceof Error && error.message === "COURSEWARE_MEDIA_PLATFORM_46006") return null;
      throw error;
    }
    this.assertPrincipal(principal);
    const saved = task(result, expected, kind);
    if (gatewayResult && !saved.taskId.startsWith("gw-")) throw invalid();
    return saved;
  }

  async getImage(reference: CoursewareTaskRef, signal?: AbortSignal, kind: CoursewareImageRequest["kind"] = "image"): Promise<CoursewareImageTask> {
    const ref = taskRef(reference);
    if (this.options.imageBaseUrl && !ref.taskId.startsWith("gw-"))
      throw new Error("COURSEWARE_MEDIA_LEGACY_TASK_UNAVAILABLE");
    const path = `/courseware/media/tasks/${ref.taskId}`;
    const result = await this.imageJson(path, this.principal(), signal);
    return task(result, ref, kind);
  }

  async download(reference: CoursewareTaskRef, signal?: AbortSignal): Promise<{ task: CoursewareTtsTask; bytes: Buffer }> {
    const ref = taskRef(reference);
    const direct = Boolean(this.options.imageBaseUrl && ref.taskId.startsWith("gw-"));
    if (this.local && !direct) return this.local.download(ref, "tts", signal);
    const principal = this.principal();
    const current = await this.get(ref, signal);
    this.assertPrincipal(principal);
    if (current.state !== "ready" || !current.assetRef) throw new Error("COURSEWARE_MEDIA_ASSET_NOT_READY");
    const asset = current.assetRef;
    const result = await this.receive(`/courseware/media/tasks/${current.taskId}/asset`, principal, signal, MAX_AUDIO_BYTES,
      {}, "application/json, audio/wav, audio/mpeg", 30_000, direct);
    if (result.mime === "application/json") { envelope(result.bytes); throw invalid(); }
    if (result.mime !== asset.mime || result.bytes.length !== asset.byteLength ||
        createHash("sha256").update(result.bytes).digest("hex") !== asset.sha256) throw new Error("COURSEWARE_MEDIA_ASSET_INTEGRITY_ERROR");
    return { task: current, bytes: result.bytes };
  }

  async downloadImage(reference: CoursewareTaskRef, signal?: AbortSignal, kind: CoursewareImageRequest["kind"] = "image"): Promise<{ task: CoursewareImageTask; bytes: Buffer }> {
    const principal = this.principal();
    const current = await this.getImage(reference, signal, kind);
    this.assertPrincipal(principal);
    if (current.kind === "image" && current.imageUrl) {
      const controller = AbortSignal.any([AbortSignal.timeout(60_000), ...(signal ? [signal] : [])]);
      const policy = createPublicHttpsClient({
        fetchImpl: (url, init) => this.options.fetch(url, init),
        lookupImpl: async host => (await session.defaultSession.resolveHost(host)).endpoints,
        routeImpl: url => session.defaultSession.resolveProxy(url),
      });
      const { imageUrl, ...result } = current;
      await policy.assertPublicUrl(imageUrl);
      this.assertPrincipal(principal);
      controller.throwIfAborted();
      const response = await this.options.fetch(imageUrl, { method: "GET", credentials: "omit", redirect: "error",
        cache: "no-store", signal: controller, headers: { Accept: "image/png, image/jpeg, image/webp" } });
      const reader = response.body?.getReader();
      if (!reader) throw invalid();
      const chunks: Buffer[] = [];
      let size = 0;
      try {
        if (!response.ok) throw new Error("COURSEWARE_MEDIA_IMAGE_DOWNLOAD_FAILED");
        const length = response.headers.get("content-length");
        if (length !== null && (!/^\d+$/u.test(length) || Number(length) > MAX_DIRECT_IMAGE_BYTES)) throw invalid();
        while (true) {
          const next = await reader.read();
          this.assertPrincipal(principal);
          controller.throwIfAborted();
          if (next.done) break;
          size += next.value.length;
          if (size > MAX_DIRECT_IMAGE_BYTES) throw new Error("COURSEWARE_MEDIA_RESPONSE_TOO_LARGE");
          chunks.push(Buffer.from(next.value));
        }
      } finally {
        try { await reader.cancel(); } catch { /* Keep the original transport result. */ }
        finally { reader.releaseLock(); }
      }
      const bytes = Buffer.concat(chunks, size);
      const mime = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
      const { mimeType, ...metadata } = directSceneImageMetadata(bytes, mime);
      this.assertPrincipal(principal);
      return { task: { ...result, assetRef: { ...metadata, mime: mimeType, assetId: `gw-asset-${current.taskId}`,
        downloadPath: `/courseware/media/tasks/${current.taskId}/asset` } }, bytes };
    }
    if (current.state !== "ready" || !current.assetRef) throw new Error("COURSEWARE_MEDIA_ASSET_NOT_READY");
    const asset = current.assetRef;
    const result = await this.receive(`/courseware/media/tasks/${current.taskId}/asset`, principal, signal, MAX_AUDIO_BYTES,
      {}, "application/json, image/png, image/jpeg, image/webp, application/vnd.trainwise.image-layers+json", 30_000,
      true);
    if (result.mime === "application/json") { envelope(result.bytes); throw invalid(); }
    if (result.mime !== asset.mime || result.bytes.length !== asset.byteLength ||
        createHash("sha256").update(result.bytes).digest("hex") !== asset.sha256) throw new Error("COURSEWARE_MEDIA_ASSET_INTEGRITY_ERROR");
    return { task: current, bytes: result.bytes };
  }

  /** Explicitly share an existing owned archived task; never submit or charge a provider. */
  async adoptTeamAsset(projectId: string, reference: CoursewareTaskRef, signal?: AbortSignal): Promise<CoursewareTeamAssetRef> {
    const ref = taskRef(reference);
    if (!teamProjectId.test(projectId) || !teamProjectId.test(ref.taskId)) throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_ASSET_REF");
    const principal = this.principal();
    const value = await this.json(`/courseware/team/projects/${projectId}/assets`, principal, signal,
      { method: "POST", body: JSON.stringify({ taskId: ref.taskId }) });
    this.assertPrincipal(principal);
    if (!isCoursewareTeamAssetRef(value) || value.projectId !== projectId) throw invalid();
    return structuredClone(value);
  }

  /** Read an already adopted immutable team asset; never generate, share or charge. */
  async getTeamAsset(projectId: string, assetId: string, signal?: AbortSignal): Promise<CoursewareTeamAssetRef> {
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
    if (!uuid.test(projectId) || !uuid.test(assetId)) throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_ASSET_REF");
    const value = await this.json(`/courseware/team/projects/${projectId}/assets/${assetId}`, this.principal(), signal);
    if (!isCoursewareTeamAssetRef(value) || value.projectId !== projectId || value.assetRef.assetId !== assetId) throw invalid();
    return structuredClone(value);
  }

  async getTeamProjects(signal?: AbortSignal): Promise<Array<CoursewareTeamProject & { teachingReady?: boolean }>> {
    const value = await this.json("/courseware/team/projects?includeTitle=true&includeGroups=true&includeTeachingReady=true", this.principal(), signal);
    const valid = (item: unknown) => {
      if (!record(item)) return false;
      const { teachingReady, ...project } = item;
      return (teachingReady === undefined || typeof teachingReady === "boolean") && isCoursewareTeamProject(project);
    };
    if (!boundedArray<CoursewareTeamProject & { teachingReady?: boolean }>(value, 1000, valid)) throw invalid();
    return structuredClone(value);
  }

  async coursewareGroups(input: unknown): Promise<unknown> {
    const root = "/courseware/team/groups";
    const invitePage = this.baseUrl + root + "/invite";
    const validInviteToken = (token: unknown): token is string =>
      typeof token === "string" && /^[A-Za-z0-9_-]{43}$/u.test(token);
    const invalidRequest = () => new Error("COURSEWARE_INVALID_GROUP_REQUEST");
    if (!record(input)) throw invalidRequest();
    const principal = this.principal();
    const send = async (path: string, valid: (value: unknown) => boolean, init?: RequestInit) => {
      const value = await this.json(path, principal, undefined, init);
      this.assertPrincipal(principal);
      if (!valid(value)) throw invalid();
      return value;
    };
    const write = (path: string, method: "PUT" | "POST" | "DELETE", body?: Record<string, unknown>) =>
      send(path, (value) => value === null, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    if (input.action === "list") {
      return send(root, (value) => boundedArray(value, 1000, (group) =>
        exact(group, ["groupId", "name", "role", "memberCount", "archived"]) &&
        uuid(group.groupId) && typeof group.name === "string" && groupRole(group.role) &&
        integer(group.memberCount, Number.MAX_SAFE_INTEGER) && typeof group.archived === "boolean"));
    }
    if (input.action === "create" || input.action === "rename") {
      const name = typeof input.name === "string" ? input.name.trim() : "";
      if (!name || name.length > 120) throw invalidRequest();
      if (input.action === "create") {
        return send(root, (value) => exact(value, ["groupId"]) && uuid(value.groupId),
          { method: "POST", body: JSON.stringify({ name }) });
      }
      if (!uuid(input.groupId)) throw invalidRequest();
      return write(`${root}/${input.groupId}/name`, "PUT", { name });
    }
    if (input.action === "previewInvitation" || input.action === "acceptInvitation") {
      const link = typeof input.link === "string" ? input.link.trim() : "";
      if (!link.startsWith(invitePage + "#")) throw new Error("GROUP_INVITATION_INVALID");
      const token = link.slice(invitePage.length + 1);
      if (!validInviteToken(token)) throw new Error("GROUP_INVITATION_INVALID");
      const action = input.action === "previewInvitation" ? "preview" : "accept";
      try {
        return await send(`${root}/invitations/${action}`, (value) =>
          exact(value, ["groupId", "name"]) && uuid(value.groupId) &&
          typeof value.name === "string" && value.name.length > 0 && value.name.length <= 120,
        { method: "POST", body: JSON.stringify({ token }) });
      } catch (error) {
        if (error instanceof Error && error.message === "COURSEWARE_MEDIA_PLATFORM_46109") {
          throw new Error("GROUP_INVITATION_INVALID");
        }
        throw error;
      }
    }
    if (!uuid(input.groupId)) throw invalidRequest();
    const group = `${root}/${input.groupId}`;
    switch (input.action) {
      case "members":
        return send(`${group}/members`, (value) => boundedArray(value, 1000, namedGroupMember));
      case "createInvitation": {
        const value = await send(`${group}/invitation`, (value) => exact(value, ["token"]) && validInviteToken(value.token),
          { method: "POST" }) as { token: string };
        return { link: invitePage + "#" + value.token };
      }
      case "revokeInvitation":
        return write(`${group}/invitation`, "DELETE");
      case "search": {
        const query = typeof input.query === "string" ? input.query.trim() : "";
        if (!query || query.length > 80) throw invalidRequest();
        return send(`${group}/members/search?${new URLSearchParams({ query })}`, (value) => boundedArray(value, 20, staffCandidate));
      }
      case "setMember":
        if (!positiveId(input.userId) || (input.role !== "ADMIN" && input.role !== "MEMBER")) throw invalidRequest();
        return write(`${group}/members`, "PUT", { userId: input.userId, role: input.role });
      case "removeMember":
        if (!positiveId(input.userId)) throw invalidRequest();
        return write(`${group}/members/${input.userId}`, "DELETE");
      case "leave":
        return write(`${group}/membership`, "DELETE");
      case "transfer":
        if (!positiveId(input.userId)) throw invalidRequest();
        return write(`${group}/owner`, "PUT", { userId: input.userId });
      case "archive":
        return write(`${group}/archive`, "POST");
      case "activeProjects":
        return send(`${group}/active-projects`, (value) => boundedArray(value, 1000, uuid));
      case "review": {
        if (input.projectId !== undefined && !uuid(input.projectId)) throw invalidRequest();
        const path = input.projectId === undefined ? `${group}/projects/review` : `${group}/projects/${input.projectId}/review`;
        return send(path, (value) => exact(value, ["version", "recipients", "outsideCollaborators"]) &&
          positiveId(value.version) && boundedArray(value.recipients, 1000, projectCollaborator) &&
          boundedArray(value.outsideCollaborators, 1000, projectCollaborator));
      }
      case "share":
      case "transferProject": {
        if (!uuid(input.projectId)) throw invalidRequest();
        const project = `${group}/projects/${input.projectId}`;
        if (input.action === "transferProject") {
          if (!positiveId(input.userId)) throw invalidRequest();
          return write(`${project}/owner`, "PUT", { userId: input.userId });
        }
        const { version, recipients, outsideCollaborators, keepOutsideAccess } = input;
        if (!positiveId(version) || !boundedArray(recipients, 1000, projectCollaborator) ||
          !boundedArray(outsideCollaborators, 1000, projectCollaborator) || typeof keepOutsideAccess !== "boolean") throw invalidRequest();
        return write(project, "PUT", { version, recipients, outsideCollaborators, keepOutsideAccess });
      }
      default:
        throw invalidRequest();
    }
  }

  async getTeamMembers(projectId: string, signal?: AbortSignal): Promise<CoursewareTeamMember[]> {
    if (!teamProjectId.test(projectId)) throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_PROJECT");
    const principal = this.principal();
    const value = await this.json(`/courseware/team/projects/${projectId}/members?includeNames=true`, principal, signal);
    if (!Array.isArray(value) || value.length > 1000 || !value.every(isCoursewareTeamMember)) throw invalid();
    this.assertPrincipal(principal);
    return structuredClone(value);
  }

  async searchTeamMember(projectId: string, query: string, signal?: AbortSignal): Promise<import("@pi-desktop/shared").CoursewareTeamMemberCandidate[]> {
    if (!teamProjectId.test(projectId) || !query.trim() || query.trim().length > 80) throw invalid();
    const principal = this.principal();
    const value = await this.json(`/courseware/team/projects/${projectId}/members/search?${new URLSearchParams({ query: query.trim() })}`, principal, signal);
    if (!boundedArray<import("@pi-desktop/shared").CoursewareTeamMemberCandidate>(value, 20, staffCandidate)) throw invalid();
    this.assertPrincipal(principal);
    return structuredClone(value);
  }

  async createTeamProject(title?: string, signal?: AbortSignal, localSessionId?: string): Promise<string> {
    const name = title?.trim();
    if (name !== undefined && (!name || name.length > 120)) throw new Error("COURSEWARE_MEDIA_INVALID_PROJECT_TITLE");
    if (localSessionId !== undefined && !/^[\w.-]{1,128}$/u.test(localSessionId)) throw new Error("COURSEWARE_INVALID_LOCAL_SESSION");
    const principal = this.principal();
    const value = await this.json("/courseware/team/projects", principal, signal, { method: "POST", body: JSON.stringify({ title: name, localSessionId }) });
    if (!exact(value, ["projectId"]) || !teamProjectId.test(String(value.projectId))) throw invalid();
    this.assertPrincipal(principal);
    return value.projectId as string;
  }

  async grantTeamMember(projectId: string, userId: number, role: "EDITOR" | "VIEWER", signal?: AbortSignal): Promise<void> {
    if (!teamProjectId.test(projectId) || !Number.isSafeInteger(userId) || userId <= 0 || !["EDITOR", "VIEWER"].includes(role)) {
      throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_MEMBER");
    }
    const principal = this.principal();
    const value = await this.json("/courseware/team/projects/" + projectId + "/members", principal, signal,
      { method: "PUT", body: JSON.stringify({ userId, role }) });
    if (value !== null) throw invalid();
    this.assertPrincipal(principal);
  }

  async revokeTeamMember(projectId: string, userId: number, signal?: AbortSignal): Promise<void> {
    if (!teamProjectId.test(projectId) || !Number.isSafeInteger(userId) || userId <= 0) {
      throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_MEMBER");
    }
    const principal = this.principal();
    const value = await this.json("/courseware/team/projects/" + projectId + "/members/" + userId, principal, signal,
      { method: "DELETE" });
    if (value !== null) throw invalid();
    this.assertPrincipal(principal);
  }

  async uploadAndPublishFixedBuild(projectId: string, snapshotId: string, buildId: string,
    upload: CoursewareBuildUpload, channel: "shared" | "formal" = "shared", signal?: AbortSignal, intentId?: string): Promise<void> {
    if (channel !== "shared" && channel !== "formal") throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_CHANNEL");
    if (intentId !== undefined && !teamProjectId.test(intentId)) throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_BUILD");
    if (!teamProjectId.test(projectId) || !id(snapshotId) || !/^[a-f0-9]{64}$/u.test(buildId) ||
        !/^[a-f0-9]{64}$/u.test(upload.manifestHash) || !upload.files.length || upload.files.length > 4096) throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_BUILD");
    const principal = this.principal();
    const form = new FormData();
    form.append("manifest", new Blob([Buffer.from(upload.manifestBytes)], { type: "application/json" }), "manifest.json");
    for (const file of upload.files) form.append("files", new Blob([Buffer.from(file.bytes)], { type: file.path === "source.pptx" ?
      "application/vnd.openxmlformats-officedocument.presentationml.presentation" : "application/octet-stream" }), file.path);
    const query = new URLSearchParams({ buildId, snapshotId, manifestSha256: upload.manifestHash });
    const stored = await this.json(`/courseware/team/projects/${projectId}/fixed-builds?${query}`, principal, signal,
      { method: "POST", body: form }, 10 * 60_000);
    if (!exact(stored, ["buildId", "snapshotId", "packageSha256"]) || stored.buildId !== buildId ||
        stored.snapshotId !== snapshotId || stored.packageSha256 !== buildId) throw invalid();
    const pointer = await this.json(`/courseware/team/projects/${projectId}/publish/${channel}`, principal, signal);
    if (!exact(pointer, ["projectId", "channel", "buildId", "snapshotId", "packageSha256", "version"]) ||
        pointer.projectId !== projectId || pointer.channel !== channel ||
        (pointer.buildId !== null && !/^[a-f0-9]{64}$/u.test(String(pointer.buildId))) ||
        (pointer.snapshotId !== null && !id(pointer.snapshotId)) ||
        (pointer.packageSha256 !== null && pointer.packageSha256 !== pointer.buildId) ||
        ((pointer.buildId === null) !== (pointer.snapshotId === null)) ||
        ((pointer.buildId === null) !== (pointer.packageSha256 === null)) ||
        !integer(pointer.version, Number.MAX_SAFE_INTEGER) ||
        (pointer.buildId === null ? pointer.version !== 0 : pointer.version < 1)) throw invalid();
    if (!intentId && pointer.buildId === buildId && pointer.snapshotId === snapshotId && pointer.packageSha256 === buildId) {
      this.assertPrincipal(principal);
      return;
    }
    const published = await this.json(`/courseware/team/projects/${projectId}/publish`, principal, signal,
      { method: "POST", body: JSON.stringify({ channel, buildId, expectedVersion: pointer.version, ...(intentId ? { intentId } : {}) }) });
    if (!exact(published, ["projectId", "channel", "buildId", "snapshotId", "packageSha256", "version"]) ||
        published.projectId !== projectId || published.channel !== channel || published.buildId !== buildId ||
        published.snapshotId !== snapshotId || published.packageSha256 !== buildId || published.version !== pointer.version + 1) throw invalid();
    this.assertPrincipal(principal);
  }

  async getTeamFixedPlayback(projectId: string, channel: "shared" | "formal" = "shared", signal?: AbortSignal): Promise<CoursewareTeamFixedPlayback> {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(projectId)) throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_PROJECT");
    if (channel !== "shared" && channel !== "formal") throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_CHANNEL");
    const principal = this.principal();
    const value = teamPlayback(await this.json(`/courseware/team/projects/${projectId}/publish/${channel}/fixed-playback`, principal, signal), projectId, channel);
    this.assertPrincipal(principal);
    this.teamPlaybackOwners.set(value, principal);
    return value;
  }

  /** Recovery never publishes: a receipt proves the original publication even after the channel advances. */
  async queryFixedBuildPublication(selection: CoursewareFixedShareSelection, signal?: AbortSignal, intentId?: string): Promise<void> {
    if (!exact(selection, ["projectId", "snapshotId", "buildId", "manifestSha256", "teamProjectId", "channel"]) ||
        !id(selection.projectId) || !id(selection.snapshotId) || !teamProjectId.test(selection.teamProjectId) ||
        !/^[a-f0-9]{64}$/u.test(selection.buildId) || !/^[a-f0-9]{64}$/u.test(selection.manifestSha256) ||
        !["shared", "formal"].includes(selection.channel)) throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_BUILD");
    if (intentId !== undefined && !teamProjectId.test(intentId)) throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_BUILD");
    const expected = { ...selection }, principal = this.principal();
    const fixedBuild = await this.json(`/courseware/team/projects/${expected.teamProjectId}/fixed-builds/${expected.buildId}`, principal, signal);
    const pointer = { projectId: expected.teamProjectId, channel: expected.channel, buildId: expected.buildId,
      snapshotId: expected.snapshotId, packageSha256: expected.buildId, version: 1 };
    const stored = teamPlayback({ pointer, fixedBuild }, expected.teamProjectId, expected.channel);
    if (stored.fixedBuild.manifestSha256 !== expected.manifestSha256) throw new Error("COURSEWARE_MEDIA_TEAM_SHARE_NOT_CONFIRMED");
    if (intentId) {
      const receipt = await this.json(`/courseware/team/projects/${expected.teamProjectId}/publish/receipts/${intentId}`, principal, signal);
      if (!exact(receipt, ["intentId", "expectedVersion", "pointer"]) || receipt.intentId !== intentId ||
          !integer(receipt.expectedVersion, Number.MAX_SAFE_INTEGER - 1) ||
          !exact(receipt.pointer, ["projectId", "channel", "buildId", "snapshotId", "packageSha256", "version"]) ||
          receipt.pointer.projectId !== pointer.projectId || receipt.pointer.channel !== pointer.channel ||
          receipt.pointer.buildId !== pointer.buildId || receipt.pointer.snapshotId !== pointer.snapshotId ||
          receipt.pointer.packageSha256 !== pointer.packageSha256 || receipt.pointer.version !== receipt.expectedVersion + 1)
        throw new Error("COURSEWARE_MEDIA_TEAM_SHARE_NOT_CONFIRMED");
      this.assertPrincipal(principal);
      return;
    }
    const current = await this.json(`/courseware/team/projects/${expected.teamProjectId}/publish/${expected.channel}`, principal, signal);
    if (!exact(current, ["projectId", "channel", "buildId", "snapshotId", "packageSha256", "version"]) ||
        current.projectId !== pointer.projectId || current.channel !== pointer.channel || current.buildId !== pointer.buildId ||
        current.snapshotId !== pointer.snapshotId || current.packageSha256 !== pointer.packageSha256 ||
        !integer(current.version, Number.MAX_SAFE_INTEGER) || current.version < 1)
      throw new Error("COURSEWARE_MEDIA_TEAM_SHARE_NOT_CONFIRMED");
    this.assertPrincipal(principal);
  }

  async downloadTeamFixedFile(playback: CoursewareTeamFixedPlayback, path: string, signal?: AbortSignal): Promise<Buffer> {
    if (!playback || this.teamPlaybackOwners.get(playback) !== this.options.getPrincipal()) throw new Error("COURSEWARE_MEDIA_AUTH_CHANGED");
    if (typeof path !== "string" || !/^(manifest\.json|package\.json|report\.json|source\.pptx|assets\/[a-f0-9]{64}\.[a-z0-9]{1,16})$/u.test(path)) throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_FILE");
    let selected = this.teamPlaybackRefreshes.get(playback) ?? playback;
    let renewed = false;
    const renew = async (renewalSignal?: AbortSignal) => {
      const refreshed = await this.getTeamFixedPlayback(playback.pointer.projectId,
        playback.pointer.channel === "formal" ? "formal" : "shared", renewalSignal);
      if (JSON.stringify(refreshed.pointer) !== JSON.stringify(playback.pointer) ||
          JSON.stringify(refreshed.fixedBuild.files.map(({ file }) => file)) !== JSON.stringify(playback.fixedBuild.files.map(({ file }) => file)))
        throw new Error("COURSEWARE_MEDIA_TEAM_PLAYBACK_CHANGED");
      this.teamPlaybackRefreshes.set(playback, refreshed);
      selected = refreshed;
      renewed = true;
    };
    if (Date.parse(selected.fixedBuild.expiresAt) <= Date.now() + 5_000) await renew(signal);
    let entry = selected.fixedBuild.files.find((item) => item.file.path === path);
    if (!entry || Date.parse(selected.fixedBuild.expiresAt) <= Date.now()) throw new Error("COURSEWARE_MEDIA_TEAM_PLAYBACK_EXPIRED");
    const principal = this.options.getPrincipal();
    if (!principal || this.teamPlaybackOwners.get(playback) !== principal) throw new Error("COURSEWARE_MEDIA_AUTH_CHANGED");
    const cancellation = AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]);
    cancellation.throwIfAborted();
    let response: Response;
    while (true) {
      this.assertPrincipal(principal);
      cancellation.throwIfAborted();
      try {
        response = await this.options.fetch(entry.downloadUrl, { method: "GET", headers: { Accept: entry.file.mimeType },
          cache: "no-store", credentials: "omit", redirect: "error", signal: cancellation });
      } catch {
        throw new Error(cancellation.aborted ? "COURSEWARE_MEDIA_WAIT_CANCELLED" : "COURSEWARE_MEDIA_TRANSPORT_FAILED");
      }
      if (response.ok) break;
      if (!renewed && (response.status === 401 || response.status === 403) &&
          Date.parse(selected.fixedBuild.expiresAt) <= Date.now()) {
        try { await response.body?.cancel(); } catch { /* The renewed request owns the next response. */ }
        this.assertPrincipal(principal);
        cancellation.throwIfAborted();
        await renew(cancellation);
        entry = selected.fixedBuild.files.find((item) => item.file.path === path);
        if (!entry || Date.parse(selected.fixedBuild.expiresAt) <= Date.now()) throw new Error("COURSEWARE_MEDIA_TEAM_PLAYBACK_EXPIRED");
        continue;
      }
      throw new Error(`COURSEWARE_MEDIA_HTTP_${response.status}`);
    }
    const mime = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if (mime !== entry.file.mimeType) throw new Error("COURSEWARE_MEDIA_ASSET_INTEGRITY_ERROR");
    const reader = response.body?.getReader();
    if (!reader) throw invalid();
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      const length = response.headers.get("content-length");
      if (length !== null && (!/^\d+$/u.test(length) || Number(length) !== entry.file.byteLength)) throw new Error("COURSEWARE_MEDIA_ASSET_INTEGRITY_ERROR");
      while (true) {
        const next = await reader.read();
        cancellation.throwIfAborted();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > entry.file.byteLength) throw new Error("COURSEWARE_MEDIA_RESPONSE_TOO_LARGE");
        chunks.push(Buffer.from(next.value));
      }
    } finally {
      try { await reader.cancel(); } catch { /* Keep the original read failure. */ }
      reader.releaseLock();
    }
    const bytes = Buffer.concat(chunks, size);
    if (bytes.length !== entry.file.byteLength || createHash("sha256").update(bytes).digest("hex") !== entry.file.sha256) throw new Error("COURSEWARE_MEDIA_ASSET_INTEGRITY_ERROR");
    if (this.options.getPrincipal() !== principal) throw new Error("COURSEWARE_MEDIA_AUTH_CHANGED");
    return bytes;
  }

  async downloadTeamAsset(reference: CoursewareTeamAssetRef, signal?: AbortSignal): Promise<{ reference: CoursewareTeamAssetRef; bytes: Buffer }> {
    if (!isCoursewareTeamAssetRef(reference)) throw new Error("COURSEWARE_MEDIA_INVALID_TEAM_ASSET_REF");
    const pinned = structuredClone(reference);
    const principal = this.principal();
    const path = `/courseware/team/projects/${pinned.projectId}/assets/${pinned.assetRef.assetId}`;
    const current = await this.json(path, principal, signal);
    if (!isCoursewareTeamAssetRef(current) || current.projectId !== pinned.projectId ||
        Object.keys(pinned.assetRef).some(key => current.assetRef[key as keyof typeof current.assetRef] !== pinned.assetRef[key as keyof typeof pinned.assetRef]) ||
        Object.keys(current.assetRef).length !== Object.keys(pinned.assetRef).length) throw new Error("COURSEWARE_MEDIA_ASSET_INTEGRITY_ERROR");
    const result = await this.receive(`${path}/content`, principal, signal, COURSEWARE_MAX_MEDIA_ASSET_BYTES, {}, `application/json, ${pinned.assetRef.mime}`);
    if (result.mime === "application/json") { envelope(result.bytes); throw invalid(); }
    if (result.mime !== pinned.assetRef.mime || result.bytes.length !== pinned.assetRef.byteLength ||
        createHash("sha256").update(result.bytes).digest("hex") !== pinned.assetRef.sha256) throw new Error("COURSEWARE_MEDIA_ASSET_INTEGRITY_ERROR");
    return { reference: pinned, bytes: result.bytes };
  }

}
