import { coursewareMediaRecovery, type CoursewareCanvasMusicView } from "@pi-desktop/shared";
import { musicRequestHash, type MusicRequest } from "./courseware-music-request";
import { createHash } from "node:crypto";

// One durable successor per original makes repeated delivery of a retry idempotent.
export const coursewareRetryIntentId = (intentId: string) => `retry-${createHash("sha256").update(intentId).digest("hex")}`;

export function currentCoursewareAttempts<T extends { intentId: string }>(rows: T[]): T[] {
  const ids = new Set(rows.map(row => row.intentId));
  return rows.filter(row => !ids.has(coursewareRetryIntentId(row.intentId)));
}

type RetryReceipt = { state: string; feeState: string; actualPoints: number | null };
export function coursewareRetryable(task: RetryReceipt | null | undefined): boolean {
  return !!task && ["failed", "cancelled", "archive_failed"].includes(task.state) &&
    ["released", "settled"].includes(task.feeState) && Number.isSafeInteger(task.actualPoints) &&
    Number(task.actualPoints) >= 0 && (task.feeState !== "released" || task.actualPoints === 0);
}

export function assertCoursewareRetryable(task: RetryReceipt | null | undefined): void {
  if (!coursewareRetryable(task)) throw new Error("COURSEWARE_RETRY_REQUIRES_CONFIRMED_TERMINAL_FAILURE");
}

// A changed prompt alone never authorizes another paid generation.
export async function resolveMusicPreparation(original: CoursewareCanvasMusicView | undefined, replaceId: unknown,
  request: MusicRequest, job: { pageNumber: number; sourceSha256: string; actionId?: string }, status: (intentId: string) => Promise<CoursewareCanvasMusicView>) {
  const successor = typeof replaceId === "string" ? coursewareRetryIntentId(replaceId) : undefined;
  if (replaceId !== undefined && (!successor || !original || ![replaceId, successor].includes(original.intentId)))
    throw new Error("请使用此音乐位置当前失败订单的任务编号换词");
  if (!original) return {};
  if (original.intentId === successor && (!original.music || musicRequestHash({ kind: "music", model: original.model,
    input: original.draft.prompt, music: original.music }) !== musicRequestHash(request)))
    throw new Error("这次重试已经绑定其他歌词，请查询当前音乐订单");
  const row = original.phase === "prepared" ? original : await status(original.intentId);
  if (row.intentId === replaceId) {
    if (row.phase === "prepared" || row.phase === "rejected") throw new Error("换词需要已提交且明确失败的原订单");
    if (coursewareRetryable(row.task)) return { successor };
    return { retained: { job: { ...job, kind: "music" as const, intentId: row.intentId }, media: row, saved: false,
      waitingFor: coursewareMediaRecovery({ media: row }) === "pending" && row.task?.state !== "ready" ? "service" : null } };
  }
  return { row };
}
