import { createHash } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { managedAccessToken } from "./model.mjs";

export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Same canonical request hash as DeckWise's courseware-media.ts, limited to image and TTS.
export function requestHash(body) {
  const fields = [body.kind, body.model, body.input, body.kind === "tts" ? body.voice ?? null : null];
  const canonical = fields.reduce((text, field) => `${text}:${field === null ? -1 : field.length}:${field ?? ""}`, "courseware-media-v1");
  return digest(Buffer.from(canonical));
}

export function createMediaProbe({ directory, imageBase = "https://trainwise.efrobot.com/llm-ha/v1", ttsBase = "https://trainwise.efrobot.com/api/backend", live = false }) {
  for (const base of [imageBase, ttsBase]) {
    const url = new URL(base);
    if (url.username || url.password || url.search || url.hash ||
        !(live ? ["https://trainwise.efrobot.com/llm-ha/v1", "https://trainwise.efrobot.com/api/backend"].includes(base) : url.protocol === "http:" && url.hostname === "127.0.0.1")) throw new Error("Unapproved media endpoint");
  }
  async function receive(kind, path, { body, key, signal, binary = false } = {}) {
    const headers = { ...(live ? { Authorization: `Bearer ${await managedAccessToken()}` } : {}),
      ...(key ? { "Idempotency-Key": key } : {}), ...(body ? { "content-type": "application/json" } : {}) };
    const response = await fetch(`${kind === "image" ? imageBase : ttsBase}${path}`, {
      method: body ? "POST" : "GET", headers, ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "error", signal: AbortSignal.any([AbortSignal.timeout(200_000), ...(signal ? [signal] : [])]),
    });
    if (!response.ok) throw new Error(`MEDIA_HTTP_${response.status}`);
    const chunks = []; let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > 24 * 1024 * 1024) throw new Error("Media response exceeds limit");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (binary) return bytes;
    const value = JSON.parse(bytes.toString("utf8"));
    if (value.code !== 200) throw new Error(`MEDIA_PLATFORM_${Number(value.code)}`);
    return value.data;
  }
  function checked(task, input) {
    if (!task || task.kind !== input.body.kind || task.model !== input.body.model ||
        task.idempotencyKey !== input.key || task.requestHash !== requestHash(input.body) ||
        typeof task.taskId !== "string" || !/^[A-Za-z0-9._-]+$/.test(task.taskId) ||
        !["queued", "submitting", "submission_unknown", "submitted", "archiving", "archive_failed", "ready", "failed", "cancelled"].includes(task.state) ||
        !["reserved", "settled", "released"].includes(task.feeState) ||
        !Number.isSafeInteger(task.reservedPoints) || task.reservedPoints > input.maxPoints ||
        task.feeState === "settled" && (!Number.isSafeInteger(task.actualPoints) || task.actualPoints < 0 || task.actualPoints > task.reservedPoints || !task.receiptId)) throw new Error("Media task mismatch");
    return task;
  }
  function ttsTask(result, input) {
    if (result.kind !== "tts" || result.mime !== "audio/mpeg" || typeof result.bytesBase64 !== "string" ||
        !Number.isSafeInteger(result.actualPoints) || result.actualPoints < 0 || result.actualPoints > input.maxPoints ||
        typeof result.billingReceipt !== "string") throw new Error("Invalid TTS result");
    const bytes = Buffer.from(result.bytesBase64, "base64");
    if (bytes.toString("base64") !== result.bytesBase64 || bytes.length < 100) throw new Error("Invalid TTS bytes");
    return { kind: "tts", model: input.body.model, taskId: `local-${input.key}`, idempotencyKey: input.key,
      requestHash: requestHash(input.body), state: "ready", feeState: "settled", reservedPoints: input.maxPoints,
      actualPoints: result.actualPoints, receiptId: result.billingReceipt,
      assetRef: { sha256: digest(bytes), byteLength: bytes.length, mime: "audio/mpeg" }, bytesBase64: result.bytesBase64 };
  }
  return {
    async quote(input, signal) {
      const q = await receive(input.body.kind, `/courseware/media/models/${encodeURIComponent(input.body.model)}/quote?kind=${input.body.kind}`, { signal });
      if (q.kind !== input.body.kind || q.model !== input.body.model || !Number.isSafeInteger(q.maxPoints) || q.maxPoints < 1 || q.maxPoints > input.maxPoints || Date.parse(q.expiresAt) <= Date.now() || input.body.input.length > q.maxChars || typeof q.quoteToken !== "string") throw new Error("Quote exceeds probe budget or expired");
      return q;
    },
    async submit(input, quote, signal) {
      const kind = input.body.kind;
      const result = await receive(kind, kind === "tts" ? "/courseware/media/relay" : "/courseware/media/tasks/confirmed", {
        body: { request: input.body, confirmation: { priceVersion: quote.priceVersion, maxPoints: quote.maxPoints, quoteToken: quote.quoteToken } }, key: input.key, signal,
      });
      return kind === "tts" ? ttsTask(result, input) : checked(result, input);
    },
    async find(input, signal) {
      const kind = input.body.kind;
      try {
        const result = await receive(kind, kind === "tts" ? `/courseware/media/relay/recover?${new URLSearchParams({ key: input.key })}` : `/courseware/media/tasks/by-idempotency?${new URLSearchParams({ key: input.key, requestHash: requestHash(input.body) })}`, { signal });
        return kind === "tts" ? ttsTask(result, input) : checked(result, input);
      } catch (error) {
        if (["MEDIA_PLATFORM_46006", "MEDIA_PLATFORM_46016"].includes(error.message)) return null;
        throw error;
      }
    },
    async refresh(input, task, signal) {
      if (input.body.kind === "tts") return this.find(input, signal);
      return checked(await receive("image", `/courseware/media/tasks/${task.taskId}`, { signal }), input);
    },
    async archive(input, task, signal) {
      if (task.state !== "ready" || task.feeState !== "settled" || !task.assetRef) throw new Error("Asset is not settled and ready");
      const asset = task.assetRef;
      const bytes = input.body.kind === "tts" ? Buffer.from(task.bytesBase64, "base64") : await receive("image", `/courseware/media/tasks/${task.taskId}/asset`, { binary: true, signal });
      if (bytes.length !== asset.byteLength || digest(bytes) !== asset.sha256) throw new Error("Media asset integrity mismatch");
      const ext = input.body.kind === "tts" ? "mp3" : ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" })[asset.mime];
      if (!ext || !/^[A-Za-z0-9._-]{1,96}$/.test(input.key)) throw new Error("Invalid media artifact");
      await mkdir(directory, { recursive: true });
      const file = resolve(directory, `${input.key}.${ext}`);
      await writeFile(`${file}.tmp`, bytes);
      await rename(`${file}.tmp`, file);
      return { file, sha256: asset.sha256, bytes: bytes.length, mime: asset.mime, actualPoints: task.actualPoints };
    },
  };
}
