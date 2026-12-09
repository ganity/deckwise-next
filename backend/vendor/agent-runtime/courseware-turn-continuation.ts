import { coursewareMediaRecovery, isLocatedCoursewareIssue } from "@pi-desktop/shared";
import type { AgentToolResult, AgentTurnContext } from "@earendil-works/pi-agent-core";
import { createHash } from "node:crypto";
import type { CoursewareWorkflowCheckpoint } from "@pi-desktop/shared";
import { CoursewareWorkflowError, coursewareFailureRecovery, coursewareInputHint, coursewareOperationHint } from "./courseware-workflow-recovery.js";
import { coursewareStatusSummary } from "./courseware-workflow-tools.js";
import { delayWithAbort } from "./provider-retry.js";

class LocalRequestError extends Error {
  constructor(phase: "context-validation" | "request-preparation", options?: ErrorOptions) {
    super(`Courseware continuation failed during ${phase}`, options);
  }
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
function hasMissingBodyNarration(snapshot: unknown): boolean {
  return record(snapshot) && record(snapshot.completion) && Array.isArray(snapshot.completion.issues) &&
    snapshot.completion.issues.some(issue => record(issue) && issue.code === "NARRATION_MISSING" && issue.repairable === true);
}
const scenePlanPath = (value: unknown): boolean => typeof value === "string" &&
  /(?:^|[\\/])\.deckwise-ppt[\\/]scenes[\\/][A-Za-z0-9_-]+[\\/]plan\.json$/u.test(value);
const browserTool = (name: string): boolean => name === "Browser" || /^plugin_.+_Browser$/u.test(name);
const pending = (image: Record<string, unknown>) => image.current === true && !image.selected &&
  !["prepared", "rejected"].includes(String(image.phase));
const waitingForProvider = (job: Record<string, unknown>) => {
  if (coursewareMediaRecovery(job) === "pending") return true;
  const task = record(job.task) ? job.task : job;
  return ["pending", "waiting", "queued", "submitting", "submitted", "processing", "running", "archiving", "generating", "in_progress", "finalizing"].includes(
    String(task.state ?? task.phase ?? ""),
  );
};

type Checkpoints = {
  read(projectId: string): Promise<{ checkpoint: CoursewareWorkflowCheckpoint | null; completion: unknown; nativeSourceLineage?: string[] }>;
  write(checkpoint: CoursewareWorkflowCheckpoint, expectedRevision: number): Promise<void>;
};
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const progressKey = (value: unknown) => digest(JSON.parse(JSON.stringify(value, (key, field) =>
  ["teachingRevision", "revision", "timestamp", "updatedAt", "lastRepairFailure"].includes(key) ? undefined : field)));

/** Saved scene jobs, rather than a model's closing prose, own completion. */
export class CoursewareTurnContinuation {
  private active = false;
  private planning = false;
  private generated = false;
  private submittedPlan?: AgentToolResult<unknown>;
  private planValidationFailures = 0;
  private lastPlanWrite?: string;
  private planRepeatedFailures = 0;
  private planRepairPending = false;
  private planSha256?: string;
  private lastResume?: string;
  private savedGoal?: "course" | "jobs";
  private sourceSha256?: string;
  private qualityRepairs = new Map<string, number>();
  private restored = false;
  private blockedJobs = new Map<string, Record<string, unknown>>();
  private progress?: string;
  private progressedAt = 0;
  private stopped = false;
  unfinishedSnapshot?: Record<string, unknown>;
  private reportRetryUsed = false;
  private imageRetries = new Set<string>();
  private requestedImages = new Set<string>();
  private wholeImagePipeline = false;
  private mediaRetries = new Set<string>();
  private requestedMedia = new Set<string>();
  private questionsChecked = false;
  private rejectedActivityProposals = new Map<string, Set<string>>();
  private terminalPages = new Map<number, string>();
  private coursewareTask = false;
  private previewReads = new Map<string, number>();
  private previewBlocked = false;
  private previewStalled = false;

  private inputCorrections = new Map<string, number>();

  private rememberNarrationFailures(result: Record<string, unknown>, source: unknown): void {
    if (typeof source !== "string" || !Array.isArray(result.failures)) return;
    for (const failure of result.failures) {
      if (record(failure) && failure.retriable === false && typeof failure.pageNumber === "number")
        this.terminalPages.set(failure.pageNumber, source);
    }
  }

  recoverInput(error: unknown): string | undefined {
    const hint = coursewareInputHint(error);
    if (!hint || !(error instanceof CoursewareWorkflowError) || !error.operation || this.stopped || coursewareFailureRecovery(error) === "blocked") return;
    const key = error.operation;
    const used = this.inputCorrections.get(key) ?? 0;
    if (used >= 2) return;
    this.inputCorrections.set(key, used + 1);
    return `The operation ${error.operation} did not complete. ${hint} Continue from the current saved state and preserve successful media.`;
  }

  get reportOnly(): boolean { return this.stopped; }

  toolArguments(name: string, args: Record<string, unknown>): Record<string, unknown> {
    return args;
  }

  draftWriteError(name: string, args: Record<string, unknown>): string | undefined {
    if (name === "courseware_narration_propose" && typeof args.sourceSha256 === "string" && Array.isArray(args.pageNumbers)) {
      const blocked = args.pageNumbers.filter(n => typeof n === "number" && this.terminalPages.get(n) === args.sourceSha256);
      if (blocked.length) return `The current PPT source already has terminal narration failures on pages ${blocked.join(", ")}. Preserve those results and process only independent unfinished pages or orders.`;
    }
    if (this.generated && (name === "courseware_scene_plan_submit" ||
        ["Write", "Edit"].includes(name) && scenePlanPath(args.path ?? args.file_path)))
      return "This scene is already generated. Preserve its approved plan and repair saved teaching through narration/media tools; do not rewrite or resubmit the pre-generation plan.";
    if (this.active && this.savedGoal === "course" && browserTool(name) && args.action === "navigate" &&
        typeof args.url === "string" && /^https?:\/\/(?:127\.0\.0\.1|localhost):(?:8795|8792)\/?(?:[?#].*)?$/iu.test(args.url))
      return "The saved course is in its teaching stage. Read courseware_media_context for the affected pages, speech, effects and playback issues. The desktop home page cannot report these.";
    if (browserTool(name) && args.action === "screenshot" && typeof args.path === "string" &&
        /(?:^|[\\/])\.deckwise-ppt[\\/]projects[\\/].*[\\/]svg_output[\\/][^\\/]+\.svg$/iu.test(args.path))
      return "Use courseware_presentation_preview to review the authored SVG in the built-in preview. If it reports a defect, fix the SVG and rerun the quality checks and the same preview.";
    if (this.previewBlocked && browserTool(name) && ["screenshot", "snapshot", "console"].includes(String(args.action)))
      return "Repeated unchanged preview reads are blocked. Use an actual page click/navigation, repair the existing SVG, or continue finalize/export from the saved project. A URL hash alone may not change the displayed slide. After five identical previews, fix the existing source before another visual read. Do not create another project.";
    if (!scenePlanPath(args.path ?? args.file_path)) return;
    if (name === "Edit" && this.planRepairPending)
      return "The scene draft failed validation. Read the current draft and use one complete Write with corrected JSON, preserving all required fields and user requirements. Partial Edit repairs are disabled until validation succeeds.";
    if (name === "Write" && typeof args.content === "string") {
      try { JSON.parse(args.content); }
      catch (error) { return `Scene plan was not written: invalid JSON. Use one complete Write with valid JSON. ${String(error)}`; }
    }
  }

  private stop(): void { this.active = false; this.stopped = true; }

  private repairBudget<T>(issues: T[], kind: "required" | "advisory" | "music", consume = false): T[] {
    const legacy = digest(issues.map(issue => record(issue) ? [issue.pageId, issue.code, issue.repair] : null));
    const previous = kind === "music" ? 0 : this.qualityRepairs.get(legacy) ?? 0;
    const selected = new Map<string, number>();
    let tracked = this.qualityRepairs.size;
    const eligible = issues.filter(issue => {
      const identity = record(issue) ? [kind, issue.pageId ?? issue.pageNumber, issue.code, issue.repair] : undefined;
      const pageKey = identity ? digest(identity) : legacy;
      const key = identity && record(issue) && typeof issue.actionId === "string" ? digest([...identity, issue.actionId]) : pageKey;
      if (selected.has(key)) return true;
      const count = Math.max(previous, this.qualityRepairs.get(key) ?? this.qualityRepairs.get(pageKey) ?? 0);
      if (count >= 2 || !this.qualityRepairs.has(key) && tracked >= 100) return false;
      if (!this.qualityRepairs.has(key)) tracked++;
      selected.set(key, count + 1);
      return true;
    });
    if (consume) for (const [key, count] of selected) this.qualityRepairs.set(key, count);
    return eligible;
  }

  reset(): void {
    this.active = false;
    this.inputCorrections.clear();
    this.planning = false;
    this.generated = false;
    this.submittedPlan = undefined;
    this.planValidationFailures = 0;
    this.lastPlanWrite = undefined;
    this.planRepeatedFailures = 0;
    this.planRepairPending = false;
    this.planSha256 = undefined;
    this.lastResume = undefined;
    this.savedGoal = undefined;
    this.sourceSha256 = undefined;
    this.qualityRepairs.clear();
    this.restored = false;
    this.blockedJobs.clear();
    this.progress = undefined;
    this.progressedAt = 0;
    this.stopped = false;
    this.unfinishedSnapshot = undefined;
    this.reportRetryUsed = false;
    this.imageRetries.clear();
    this.requestedImages.clear();
    this.wholeImagePipeline = false;
    this.mediaRetries.clear();
    this.requestedMedia.clear();
    this.questionsChecked = false;
    this.terminalPages.clear();
    this.rejectedActivityProposals.clear();
    this.coursewareTask = false;
    this.previewReads.clear();
    this.previewBlocked = false;
    this.previewStalled = false;
  }

  private matchesPlan(snapshot: Record<string, unknown>): boolean {
    const { task, plan } = snapshot;
    return record(task) && task.taskType === "scene" && !task.generated && record(plan) &&
      plan.sha256 === this.planSha256 && plan.approvedSha256 === plan.sha256;
  }

  observe(turn: AgentTurnContext): void {
    for (const result of turn.toolResults) {
      const review = result.details;
      if (result.toolName === "courseware_activity_insert" && record(review) && review.code === "ACTIVITY_REVIEW_REJECTED" &&
          typeof review.proposalKey === "string" && typeof review.sourceSha256 === "string" && typeof review.unitId === "string") {
        const unit = digest([review.sourceSha256, review.unitId]);
        const rejected = this.rejectedActivityProposals.get(unit) ?? new Set<string>();
        rejected.add(review.proposalKey);
        this.rejectedActivityProposals.set(unit, rejected);
      }
      const write = turn.message.content.find(block => block.type === "toolCall" && block.id === result.toolCallId);
      if (!result.isError && result.toolName === "courseware_workflow_get" && record(result.details) && record(result.details.task)) this.coursewareTask = true;
      if (this.coursewareTask && !result.isError) {
        if (["Write", "Edit"].includes(result.toolName)) { this.previewReads.clear(); this.previewBlocked = false; }
        if (browserTool(result.toolName) && write?.type === "toolCall") {
          if (["navigate", "click", "fill", "evaluate", "cdp"].includes(String(write.arguments.action)) &&
              ![...this.previewReads.values()].some(count => count >= 5)) this.previewBlocked = false;
          if (write.arguments.action === "screenshot") {
            const images = result.content.filter(block => block.type === "image");
            const key = progressKey(images.length ? images : record(result.details) ? result.details.images ?? result.details : result.content);
            const count = (this.previewReads.get(key) ?? 0) + 1;
            if (this.previewReads.size >= 32 && !this.previewReads.has(key)) this.previewReads.delete(this.previewReads.keys().next().value!);
            this.previewReads.set(key, count);
            if (count >= 3) { this.previewBlocked = true; this.previewStalled = true; }
          }
        }
      }
      const path = write?.type === "toolCall" ? write.arguments.path ?? write.arguments.file_path : undefined;
      // Shell arguments can merely read a reference plan; explicit submission covers shell-authored drafts.
      if (!this.generated && !result.isError && ["Write", "Edit"].includes(result.toolName) && scenePlanPath(path)) {
        const version = digest(write?.type === "toolCall" ? write.arguments : {});
        if (version !== this.lastPlanWrite) {
          if (this.planRepairPending) this.planValidationFailures++;
          this.lastPlanWrite = version;
          this.planRepeatedFailures = 0;
        }
        this.planning = true;
        this.submittedPlan = undefined;
      }
      if (!result.toolName.startsWith("courseware_")) continue;
      if (!this.generated && result.toolName === "courseware_scene_plan_submit" && result.isError) {
        this.planning = true;
        this.submittedPlan = undefined;
      }
      // A failed call does not erase the authorized goal or successful saved jobs.
      if (result.isError) continue;
      const value: unknown = result.details;
      if (!record(value)) continue;
      const call = turn.message.content.find(block => block.type === "toolCall" && block.id === result.toolCallId);
      if (result.toolName === "courseware_narration_propose" && call?.type === "toolCall")
        this.rememberNarrationFailures(value, value.sourceSha256 ?? call.arguments.sourceSha256 ?? this.sourceSha256);
      if (result.toolName === "courseware_scene_plan_submit" && value.validated === true) {
        this.submittedPlan = result;
        this.planning = value.awaitingPlanApproval === true;
      }
      if (["courseware_scene_compile", "courseware_presentation_adopt"].includes(result.toolName) && value.generated === true) {
        const continueTeaching = call?.type === "toolCall" && (result.toolName === "courseware_presentation_adopt"
          ? call.arguments.continueTeaching === true : call.arguments.continueTeaching !== false);
        if (!continueTeaching) { this.reset(); this.generated = true; continue; }
        this.generated = true;
        this.planning = false;
        this.active = true;
        this.savedGoal = "course";
        if (typeof value.sourceSha256 === "string") this.sourceSha256 = value.sourceSha256;
      }
      if (result.toolName === "courseware_teaching_resume") {
        this.active = true;
        this.savedGoal = "course";
        this.sourceSha256 = String(value.sourceSha256);
      }
      if ((result.toolName === "courseware_media_prepare" || result.toolName === "courseware_media_refresh" &&
          call?.type === "toolCall" && (call.arguments.waitForUpdate === true || call.arguments.retryFailed === true)) && (record(value.job) || Array.isArray(value.jobs))) {
        this.active = true;
        this.savedGoal ??= "jobs";
        this.sourceSha256 = String(record(value.job) ? value.job.sourceSha256 : value.sourceSha256);
        const jobs = record(value.job) ? [value.job] : Array.isArray(value.jobs) ? value.jobs : [];
        for (const job of jobs) if (record(job) && typeof job.intentId === "string") this.requestedMedia.add(job.intentId);
        if (call?.type === "toolCall" && call.arguments.retryFailed === true && record(value.job)) this.mediaRetries.add(String(value.job.intentId));
      }
      if (result.toolName === "courseware_workflow_get") {
        const { task, plan } = value;
        if (record(task) && task.generated === true) this.generated = true;
        if (record(task) && (task.generated === true || task.taskType !== "scene")) this.planning = false;
        // A status-only request must not start generation or compilation.
        this.active = this.active && record(task) && (this.savedGoal ? task.generated === true || task.imported === true :
          task.taskType === "scene" && !task.generated && record(plan) && plan.sha256 === this.planSha256 && plan.approvedSha256 === plan.sha256);
      }
      const requested = ["courseware_scene_image_prepare", "courseware_scene_generate_remaining"].includes(result.toolName) ||
        call?.type === "toolCall" && (call.arguments.waitForUpdate === true || call.arguments.generatePrepared === true || call.arguments.retryFailed === true || call.arguments.generateRemaining === true);
      if ((this.active || requested) &&
          ["courseware_scene_image_prepare", "courseware_scene_image_advance", "courseware_scene_image_refresh", "courseware_scene_generate_remaining"].includes(result.toolName) && record(value.image)) {
        this.active = value.requiresHumanSelection !== true &&
          (value.styleConfirmed === true || value.waitingFor === "service");
        this.planSha256 = String(value.image.planSha256);
        if (result.toolName === "courseware_scene_generate_remaining" || call?.type === "toolCall" && call.arguments.generateRemaining === true)
          this.wholeImagePipeline = true;
        if (result.toolName === "courseware_scene_image_prepare" && typeof value.image.intentId === "string")
          this.requestedImages.add(value.image.intentId);
        if (call?.type === "toolCall" && call.arguments.retryFailed === true) this.imageRetries.add(String(value.image.intentId));
      }
    }
  }

  async finish(turn: AgentTurnContext, controls: {
    execute: (name: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<AgentToolResult<unknown>>;
    canWait: () => boolean;
    checkpoints?: Checkpoints;
  }, signal?: AbortSignal): Promise<string | undefined> {
    if (this.stopped) {
      if (!this.reportRetryUsed && turn.message.stopReason !== "error" && turn.message.stopReason !== "aborted" &&
          controls.canWait() && turn.message.content.some(block => block.type === "toolCall")) {
        this.reportRetryUsed = true;
        return "The attempted tools in the final reporting pass were blocked; they performed no work and did not undo saved results. Now provide only a plain-language final answer using the latest saved workflow snapshot and its exact acceptance or error. Treat completion.ready as authoritative for saved-state checks: report missing media only when the latest snapshot lists it, and keep non-blocking quality diagnostics separate. They do not prove that a fixed build played through every page or that all audio ended naturally. Do not claim playback acceptance unless an actual playback result is available. Do not infer unfinished generation or request another user message merely because a reporting tool was blocked. No tool calls, tool markup, new submissions or claims of unverified completion. This is the final reporting correction.";
      }
      return;
    }
    this.observe(turn);
    const editorUnavailable = turn.toolResults.some(result => {
      if (result.isError)
        return result.content?.some(block => block.type === "text" && block.text.includes("COURSEWARE_EDITOR_UNAVAILABLE:"));
      return record(result.details) && typeof result.details.teachingStartError === "string" &&
        result.details.teachingStartError.includes("COURSEWARE_EDITOR_UNAVAILABLE:");
    });
    if (editorUnavailable && controls.canWait()) {
      this.stop();
      return "COURSEWARE_EDITOR_UNAVAILABLE: 后台课件编辑器无法启动。向用户说明课件已保存、哪些编辑或教学操作尚未完成，以及可以连接当前课件的 WiseOffice 编辑器后继续。结束本轮，不再调用工具或重新生成。";
    }
    const repeatedActivity = turn.toolResults.find(result => result.toolName === "courseware_activity_insert" && record(result.details) &&
      result.details.saved === false && (result.details.code === "ACTIVITY_REVIEW_UNCHANGED" ||
      result.details.code === "ACTIVITY_REVIEW_REJECTED" &&
      (this.rejectedActivityProposals.get(digest([result.details.sourceSha256, result.details.unitId]))?.size ?? 0) >= 3));
    if (repeatedActivity && record(repeatedActivity.details) && controls.canWait()) {
      this.stop();
      return "Activity insertion remains unfinished. Report the affected unit and the review correction, preserving saved pages and media. " +
        JSON.stringify({unitId: repeatedActivity.details.unitId, reason: repeatedActivity.details.reason});
    }

    if (this.previewStalled && controls.canWait() && turn.message.stopReason !== "error" && turn.message.stopReason !== "aborted") {
      this.previewStalled = false;
      return "Three identical courseware previews show no visual progress. Use the built-in SVG review or scene image preview. If the page is wrong, repair the current source. If it is correct, continue the same project's finalize/export. Preserve all saved assets and do not restart generation.";
    }
    if (this.planning && controls.canWait() && turn.message.stopReason !== "error" && turn.message.stopReason !== "aborted" &&
        (!turn.message.content.some(block => block.type === "toolCall") || turn.toolResults.some(result =>
          result.toolName === "courseware_scene_plan_submit" || !result.isError && ["Write", "Edit"].includes(result.toolName)))) {
      try {
        const result = [...turn.toolResults].reverse().find(result => result.toolName === "courseware_scene_plan_submit") ?? this.submittedPlan ??
          await controls.execute("courseware_scene_plan_submit", {}, signal);
        if (result.isError || !record(result.details) || result.details.validated !== true)
          throw new Error(JSON.stringify(result.content));
        this.submittedPlan = result;
        this.planRepairPending = false;
        this.planValidationFailures = 0;
        this.planRepeatedFailures = 0;
        if (result.details.awaitingPlanApproval === false) { this.planning = false; return; }
        // Keep tools through post-submit status reads; close on the model's final response without another tool-less pass.
        if (turn.message.content.some(block => block.type === "toolCall")) return;
        this.planning = false;
        this.stop();
        return;
      } catch (error) {
        signal?.throwIfAborted();
        if (!controls.canWait()) return;
        if (this.planValidationFailures >= 2 || ++this.planRepeatedFailures >= 3) {
          this.stop();
          return "Scene planning is unfinished: " + (this.planValidationFailures >= 2 ? "validation still fails after two corrections." : "repeated submission has not corrected the saved draft.") + " Explain the actual error to the user in plain language. Do not output tool calls, tool markup or repair code; no further repair runs in this pass. Do not claim completion or request approval of an invalid draft.\n" + String(error);
        }
        this.planRepairPending = true;
        return "The scene draft is not ready for review. Read this Chat's current plan.json and repair this exact product validation error using one complete Write with valid JSON, preserving all required fields and the user's explicit requirements, then submit again with courseware_scene_plan_submit. Do not resubmit unchanged bytes or use partial Edit repairs. Recheck every constraint, including the saved body-page budget and the user's total-page limit; opening, cover, activity setup and review consume body pages. Merge setup into existing body pages rather than adding a slide to fix an assessment. A file write or JSON parse is not completion.\n" + String(error);
      }
    }
    const readyResult = this.savedGoal ? [...turn.toolResults].reverse().find(result =>
      !result.isError && ["courseware_media_context","courseware_teaching_resume","courseware_content_review","courseware_question_audio_prepare"].includes(result.toolName) && record(result.details) &&
      Array.isArray(result.details.jobs) && !result.details.jobs.length &&
      record(result.details.completion) && result.details.completion.ready === true) : undefined;
    if (!this.active || turn.message.stopReason === "error" || turn.message.stopReason === "aborted" || !controls.canWait()) return;
    const execute = async (name: string, args: Record<string, unknown>) => {
      signal?.throwIfAborted();
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await controls.execute(name, args, signal);
          signal?.throwIfAborted();
          if (!record(result.details)) throw new LocalRequestError("context-validation");
          return result.details;
        } catch (cause) {
          signal?.throwIfAborted();
          // These calls only reconcile original jobs; prepare/compile are never replayed here.
          if (attempt < 2 && controls.canWait() && ["courseware_workflow_get", "courseware_media_context", "courseware_scene_image_refresh", "courseware_media_refresh"].includes(name) && coursewareFailureRecovery(cause) === "retry-read") {
            await delayWithAbort(1000 * 2 ** attempt, signal);
            if (!controls.canWait()) throw new LocalRequestError("request-preparation", { cause });
            continue;
          }
          if (cause instanceof CoursewareWorkflowError && ["PPT_EDITOR_NOT_READY", "PPT_EDITOR_SAVE_IN_PROGRESS"].includes(cause.code))
            throw new CoursewareWorkflowError(cause.code, "PPT editor is still opening or saving; this task is preserved and can continue when the editor is ready.", name, { cause });
          if (cause instanceof CoursewareWorkflowError)
            throw new CoursewareWorkflowError(cause.code, "Courseware automatic continuation failed.", name, { cause });
          if (record(cause) && ["PPT_EDITOR_NOT_READY", "PPT_EDITOR_SAVE_IN_PROGRESS"].includes(String(cause.code)))
            throw new CoursewareWorkflowError(String(cause.code), "PPT editor is still opening or saving; this task is preserved and can continue when the editor is ready.", name, { cause });
          throw new LocalRequestError("request-preparation", { cause });
        }
      }
    };
    const latestMedia = [...turn.toolResults].reverse().find(r => ["courseware_media_context","courseware_teaching_resume"].includes(r.toolName));
    if (this.savedGoal === "course" && !this.questionsChecked && latestMedia && !latestMedia.isError && record(latestMedia.details) &&
        record(latestMedia.details.questionAudio) && Array.isArray(latestMedia.details.questionAudio.missing) &&
        latestMedia.details.questionAudio.missing.length) {
      this.questionsChecked = true;
      const refreshed = await execute("courseware_question_audio_prepare", {});
      if (record(refreshed.completion))
        return this.finishSaved(execute, controls.canWait, signal, controls.checkpoints, refreshed);
      return "The Host reconciled the saved classroom question readings. Report their unresolved order states and continue independent requirements only. Retry a failed reading only when explicitly requested.\n" + JSON.stringify(coursewareStatusSummary(refreshed));
    }
    if (this.savedGoal === "jobs" && readyResult && record(readyResult.details)) {
      // A successful final read can close authorized media work without broadening it into course repair.
      this.stop();
      return "Saved courseware checks are complete; report the saved result and any non-blocking diagnostics; full playback acceptance remains unverified unless actual playback evidence is available. Do not call more tools, ask about optional cosmetics, or start new generation.\n" + JSON.stringify(coursewareStatusSummary(readyResult.details));
    }
    const pendingMedia = this.savedGoal && turn.toolResults.some(result => !result.isError &&
      ["courseware_media_prepare", "courseware_media_refresh"].includes(result.toolName) &&
      record(result.details) && result.details.waitingFor === "service");
    const terminalNarration = turn.toolResults.some(result => result.toolName === "courseware_narration_propose" &&
      record(result.details) && Array.isArray(result.details.failures) && result.details.failures.some(failure => record(failure) && failure.retriable === false));
    if (turn.message.content.some(block => block.type === "toolCall") && !readyResult && !pendingMedia && !terminalNarration) {
      if (turn.toolResults.some(result => !result.isError && result.toolName === "courseware_content_review" &&
          record(result.details) && ["evidence","submitted"].includes(String(result.details.phase)) && result.details.complete !== true)) return;
      // Native-save transactions can only advance lineage for an already persisted checkpoint.
      const courseStarted = turn.toolResults.some(result => !result.isError &&
        ["courseware_scene_compile", "courseware_presentation_adopt"].includes(result.toolName) &&
        record(result.details) && result.details.generated === true);
      const missingSpeech = latestMedia && !latestMedia.isError && hasMissingBodyNarration(latestMedia.details);
      if (this.savedGoal === "course" && (courseStarted || missingSpeech || !this.restored && controls.checkpoints))
        return this.finishSaved(execute, controls.canWait, signal, controls.checkpoints,
          missingSpeech ? latestMedia.details as Record<string, unknown> : undefined, true);
      return;
    }
    if (this.savedGoal) return this.finishSaved(execute, controls.canWait, signal, this.savedGoal === "course" ? controls.checkpoints : undefined, readyResult?.details as Record<string, unknown> | undefined);
    let snapshot = await execute("courseware_workflow_get", {});
    while (controls.canWait()) {
      if (!this.matchesPlan(snapshot)) { this.reset(); return; }
      if (!Array.isArray(snapshot.images)) throw new LocalRequestError("context-validation");
      const scope = this.imageRetries.size ? this.imageRetries : this.wholeImagePipeline ? undefined : this.requestedImages;
      const originals = snapshot.images.filter((image): image is Record<string, unknown> => record(image) &&
        image.planSha256 === this.planSha256 && pending(image) && (!scope?.size || scope.has(String(image.intentId))));
      const images = originals.filter(image => !this.blockedJobs.has(String(image.intentId)));
      if (snapshot.requiresHumanSelection === true) { this.reset(); return this.resume(snapshot); }
      snapshot.blockedJobs = [...this.blockedJobs.values()];
      if (!images.length) {
        if (this.imageRetries.size) {
          this.stop();
          return "The explicitly requested image retries have been reconciled. Report only their saved results or remaining failures. A later explicit retry request can authorize another attempt on a confirmed failed job.\n" + JSON.stringify(coursewareStatusSummary({ ...snapshot,
            images: snapshot.images.filter(image => record(image) && this.imageRetries.has(String(image.intentId))) }));
        }
        if (this.blockedJobs.size) {
          const blockers = Array.isArray(snapshot.blockers) ? snapshot.blockers : [];
          const independent = snapshot.styleConfirmed === true && blockers.some(blocker => record(blocker) &&
            ![...this.blockedJobs.values()].some(value => record(value.image) && value.image.pageId === blocker.pageId &&
              record(value.image.target) && value.image.target.kind === blocker.kind));
          if (independent) return this.resume(snapshot);
          this.stop();
          return "The courseware job cannot advance: original image results are unknown or failed. Independent images have been reconciled. Report the actual blockers and preserve original requests. Another attempt on a confirmed failure requires a later explicit user retry request.\n" + JSON.stringify(coursewareStatusSummary(snapshot));
        }
        if (snapshot.styleConfirmed !== true) { this.reset(); return; }
        return this.resume(snapshot);
      }
      if (this.progress !== undefined && Date.now() - this.progressedAt >= 10 * 60_000) {
        this.stop();
        return "The authorized courseware request is unfinished: no progress for ten minutes. Preserve original image requests and report pending work.\n" + JSON.stringify(coursewareStatusSummary(snapshot));
      }
      const states: unknown[] = [];
      let progressed = false;
      for (const image of images) {
        if (!controls.canWait()) return;
        let value: Record<string, unknown>;
        try { value = await execute("courseware_scene_image_advance", { intentId: image.intentId }); }
        catch (cause) {
          if (signal?.aborted || !controls.canWait()) throw cause;
          if (coursewareFailureRecovery(cause) === "cancelled") throw cause;
          this.blockedJobs.set(String(image.intentId), { image, error: coursewareInputHint(cause) ?? coursewareOperationHint("courseware_scene_image_refresh"),
            ...(cause instanceof CoursewareWorkflowError && coursewareInputHint(cause) ? { code: cause.code } : {}) });
          continue;
        }
        if (!controls.canWait()) return;
        if (!record(value.image)) throw new LocalRequestError("context-validation");
        if (value.requiresHumanSelection === true) { this.reset(); return this.resume(value); }
        const recovery = coursewareMediaRecovery(value);
        states.push({ intentId: image.intentId, recovery, phase: value.image.phase, asset: value.image.asset,
          selected: value.image.selected, task: record(value.image.task) ? { state: value.image.task.state, feeState: value.image.task.feeState } : null });
        if (["unknown", "failed", "prepared"].includes(recovery)) this.blockedJobs.set(String(image.intentId), value);
        else if (value.image.asset) progressed = true;
      }
      const key = progressKey(states);
      if (key !== this.progress) { this.progress = key; this.progressedAt = Date.now(); }
      snapshot = await execute("courseware_workflow_get", {});
      if (!controls.canWait()) return;
      if (!this.matchesPlan(snapshot)) { this.reset(); return; }
      if (progressed) { if (this.imageRetries.size) continue; snapshot.blockedJobs = [...this.blockedJobs.values()]; return this.resume(snapshot); }
      if (images.every(image => this.blockedJobs.has(String(image.intentId)))) continue;
      await delayWithAbort(3000, signal);
    }
  }

  private async finishSaved(execute: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
    canWait: () => boolean, signal?: AbortSignal, checkpoints?: Checkpoints, initial?: Record<string, unknown>, initializeOnly = false): Promise<string | undefined> {
    let snapshot: Record<string, unknown> | undefined;
    let checkpoint: CoursewareWorkflowCheckpoint | null = null;
    let lastSavedRefresh: string | undefined;
    const nativeRefreshFailures = new Set<string>();
    const save = async (status: CoursewareWorkflowCheckpoint["status"]) => {
      if (status === "blocked") this.unfinishedSnapshot = snapshot;
      if (!checkpoints || !snapshot || snapshot.canonicalOnly === true || snapshot.nativeTeaching === true || !canWait()) return;
      const next: CoursewareWorkflowCheckpoint = { revision: (checkpoint?.revision ?? 0) + 1,
        projectId: String(snapshot.projectId), sourceSha256: String(snapshot.sourceSha256), status,
        repairAttempts: Object.fromEntries([...this.qualityRepairs].sort(([a], [b]) => a.localeCompare(b))), lastResume: this.lastResume ?? null };
      if (checkpoint && JSON.stringify({ ...checkpoint, revision: next.revision }) === JSON.stringify(next)) return;
      await checkpoints.write(next, checkpoint?.revision ?? 0);
      checkpoint = next;
    };
    try {
      while (canWait()) {
        snapshot = { ...(initial ?? await execute("courseware_media_context", {})) };
        initial = undefined;
        if (!canWait()) return;
        if (typeof snapshot.sourceSha256 !== "string" || !Array.isArray(snapshot.jobs)) throw new LocalRequestError("context-validation");
        let verifiedSourceChange = false;
        const scope = this.savedGoal === "jobs" ? this.requestedMedia : this.mediaRetries;
        const jobs = scope.size ? snapshot.jobs.filter(job => record(job) && scope.has(String(job.intentId))) : snapshot.jobs;
        if (checkpoints && snapshot.canonicalOnly !== true && snapshot.nativeTeaching !== true) {
          if (typeof snapshot.projectId !== "string") throw new LocalRequestError("context-validation");
          const durable = await checkpoints.read(snapshot.projectId);
          if (!canWait()) return;
          checkpoint = durable.checkpoint;
          verifiedSourceChange = !!this.sourceSha256 && durable.nativeSourceLineage?.includes(this.sourceSha256) === true;
          if (checkpoint && (checkpoint.projectId !== snapshot.projectId || !Number.isSafeInteger(checkpoint.revision) ||
              checkpoint.revision < 1 || !record(checkpoint.repairAttempts))) throw new LocalRequestError("context-validation");
          if (!record(durable.completion) || durable.completion.sourceSha256 !== snapshot.sourceSha256 ||
              durable.completion.teachingRevision !== snapshot.teachingRevision) throw new LocalRequestError("context-validation");
          const completion = snapshot.completion ?? durable.completion;
          if (!record(completion) || completion.sourceSha256 !== snapshot.sourceSha256 ||
              completion.teachingRevision !== snapshot.teachingRevision) throw new LocalRequestError("context-validation");
          snapshot.completion = completion;
          if (!this.restored) {
            this.qualityRepairs = new Map(Object.entries(checkpoint?.repairAttempts ?? {}));
            this.lastResume ??= checkpoint?.lastResume ?? undefined;
            this.restored = true;
          }
        }
        if (snapshot.nativeTeaching !== true && (checkpoint && checkpoint.sourceSha256 !== snapshot.sourceSha256 ||
            this.sourceSha256 && snapshot.sourceSha256 !== this.sourceSha256 && checkpoint?.sourceSha256 !== snapshot.sourceSha256 && !verifiedSourceChange)) {
          this.stop();
          return "COURSEWARE_CONFLICT: source changed without verified native-save continuation. The course remains unfinished. Preserve saved teaching and original media; read the current source and reconcile its bindings before resuming.\n" + JSON.stringify(coursewareStatusSummary(snapshot));
        }
        this.sourceSha256 = snapshot.sourceSha256;
        const key = progressKey(snapshot), changed = key !== this.progress;
        if (changed) { this.progress = key; this.progressedAt = Date.now(); }
        // A provider job can legitimately spend longer than ten minutes without changing
        // the saved snapshot. Do not turn that normal pending state into a business failure.
        const waitingForRemoteWork = jobs.some(job => record(job) && (pending(job) || waitingForProvider(job)));
        if (Date.now() - this.progressedAt >= 10 * 60_000 && !waitingForRemoteWork) {
          await save("blocked"); this.stop();
          return "The authorized courseware request is unfinished: no progress for ten minutes. Preserve the original jobs and saved assets; report the pending work instead of polling indefinitely or submitting replacements.\n" + JSON.stringify(coursewareStatusSummary(snapshot));
        }
        await save("running");
        if (initializeOnly) {
          if (jobs.length || !hasMissingBodyNarration(snapshot)) return;
          // Reading the page and voice catalog precedes the first write and consumes no repair attempt.
          return "Use teachingStart pages and models directly when supplied, otherwise use courseware_page_teaching_get for the first missing page and courseware_page_teaching_edit(kind:draft) with its pageToken, speech, attention and requested tts. Use nextPage from the receipt for the next draft. " + JSON.stringify(coursewareStatusSummary(snapshot));
        }
        if (!jobs.length) {
          if (this.savedGoal === "jobs") { this.reset(); return; }
          const completion = record(snapshot.completion) ? snapshot.completion : undefined;
          if (!this.questionsChecked && record(snapshot.questionAudio) && Array.isArray(snapshot.questionAudio.missing) && snapshot.questionAudio.missing.length) {
            this.questionsChecked = true;
            initial = await execute("courseware_question_audio_prepare", {});
            if (!record(initial.questionAudio) || !Array.isArray(initial.questionAudio.missing)) throw new LocalRequestError("context-validation");
            continue;
          }
          if (Array.isArray(snapshot.unresolvedOriginals) && snapshot.unresolvedOriginals.length) {
            const unresolved = snapshot.unresolvedOriginals.filter(record);
            const independent = Array.isArray(completion?.issues) && completion.issues.some(issue => record(issue) &&
              issue.repairable === true && issue.repair !== "questionAudio" && !unresolved.some(order => order.kind === issue.repair &&
                (order.pageNumber === undefined || order.pageNumber === issue.pageNumber) &&
                (order.actionId === undefined || order.actionId === issue.actionId)));
            if (independent || hasMissingBodyNarration(snapshot)) return this.resume(snapshot);
            await save("blocked"); this.stop();
            return "Saved media contains unresolved legacy originals. Report their identifiers and binding issue. Preserve those orders.\n" + JSON.stringify(coursewareStatusSummary(snapshot));
          }
          if (snapshot.contentReviewAvailable === true &&
              (snapshot.reviewPending === true || snapshot.teachingReady === true && completion?.ready === true) && !record(snapshot.contentReview))
            return "Saved courseware needs its final content review. Call courseware_content_review with phase:evidence for up to five page numbers. If the result says reviewReused:true, follow next without submitting that batch. Only if the result has phase:evidence, inspect every returned page image and its factual claims in speech/questions, and use phase:submit for the returned pageNumbers with findings limited to missing referenced objects or direct factual contradictions. Continue with pendingPageNumbers if present. Report saved acceptance when the final review result says completion.ready:true. Do not ask the user to review.\n" + JSON.stringify(coursewareStatusSummary(snapshot));
          if (completion && completion.ready !== true) {
            const located = Array.isArray(completion.issues) ? completion.issues.filter(isLocatedCoursewareIssue) : [];
            const allIssues = this.questionsChecked ? located.filter(issue => issue.repair !== "questionAudio") : located;
            if (!allIssues.length && located.length) {
              await save("blocked"); this.stop();
              return "The course still has unresolved question audio. Report its orders and states as unfinished. Retry confirmed failures only when the user requests it.\n" + JSON.stringify(coursewareStatusSummary(snapshot));
            }
            if (!allIssues.length) {
              this.unfinishedSnapshot = { ...snapshot, completion: { ...completion, issues: [], verificationPending: true } };
              this.stop();
              return "The saved courseware check has not verified readiness and identified no specific defect. Report verification as pending. Do not start repairs or new media jobs.";
            }
            const musicIssues = allIssues.filter(issue => issue.code === "MUSIC_MISSING" && issue.repairable === true &&
              typeof issue.pageNumber === "number");
            const [music] = this.repairBudget(musicIssues, "music");
            if (music && !hasMissingBodyNarration(snapshot)) {
              const page = await execute("courseware_page_teaching_get", { pageNumber: music.pageNumber });
              const displayed = Array.isArray(snapshot.pages) ? snapshot.pages.find(row => record(row) &&
                row.pageNumber === music.pageNumber && row.pageId === music.pageId) : undefined;
              if (typeof page.pageToken !== "string" || page.sourceSha256 !== snapshot.sourceSha256 ||
                  (page.pageId !== music.pageId && (!record(displayed) || typeof displayed.nativePageId !== "string" ||
                    page.pageId !== displayed.nativePageId))) throw new LocalRequestError("context-validation");
              this.repairBudget([music], "music", true);
              await save("running");
              const saved = await execute("courseware_page_teaching_edit", { kind: "musicSlot", pageNumber: music.pageNumber,
                pageToken: page.pageToken, operationId: "music-slot-" + page.pageToken });
              if (saved.saved !== true) throw new LocalRequestError("context-validation");
              if (!record(saved.musicSlot)) return "The saved page already has its audio clip. Recheck courseware_media_context for remaining requirements.";
              return "The approved music slot is now saved. Read courseware_media_context(kind:music) for the configured models and original jobs. Use courseware_media_prepare with the saved slot id and exact prompt, then verify the adopted audio. Preserve existing speech and effects.\n" +
                JSON.stringify({ pageNumber: music.pageNumber, sourceSha256: saved.sourceSha256, musicSlot: saved.musicSlot });
            }
            // Resolve object evidence separately so an alias repair never rewrites speech or audio.
            const blocked = allIssues.filter(issue => issue.repairable !== true);
            const candidates = blocked.every(issue => Number.isInteger(issue.pageNumber) && issue.pageNumber > 0)
              ? allIssues.filter(issue => issue.repairable === true && !blocked.some(b => b.pageNumber === issue.pageNumber)) : [];
            const sourceSha256 = snapshot.sourceSha256;
            const remaining = candidates.filter(issue => !musicIssues.includes(issue) && !(record(issue) && (issue.repair === "narration" || issue.code === "NARRATION_MISSING") &&
              typeof issue.pageNumber === "number" && this.terminalPages.get(issue.pageNumber) === sourceSha256));
            const eligible = this.repairBudget(remaining, "required");
            const missingNarration = eligible.filter(issue => record(issue) && issue.code === "NARRATION_MISSING");
            const interruptedRepair = eligible.some(issue => record(issue) && issue.code === "NARRATION_REPAIR_UNRESOLVED");
            const objectsOnly = !missingNarration.length && !interruptedRepair && eligible.some(issue => record(issue) && issue.code === "OBJECT_REQUIREMENT_UNRESOLVED");
            const missingMotion = (issue: unknown) => record(issue) && issue.code === "NATIVE_SPEECH_ANIMATION_MISSING";
            const motionOnly = snapshot.nativeTeaching === true ? eligible.filter(issue => record(issue) && missingMotion(issue) &&
              eligible.every(other => !record(other) || other.pageNumber !== issue.pageNumber || missingMotion(other))) : [];
            const repairIssues = missingNarration.length ? missingNarration
              : objectsOnly ? eligible.filter(issue => record(issue) && issue.code === "OBJECT_REQUIREMENT_UNRESOLVED")
              : motionOnly.length ? motionOnly : eligible;
            const batchPages = new Set([...new Set(repairIssues.filter(record).map(issue => issue.pageNumber).filter(Number.isInteger))].slice(0, 5));
            const issues = this.repairBudget(repairIssues.filter(issue => !record(issue) || !Number.isInteger(issue.pageNumber) || batchPages.has(issue.pageNumber)), "required", true);
            if (!issues.length) {
              await save("blocked"); this.stop();
              const reason = remaining.length || musicIssues.length && !music ? "Required teaching repair budget is exhausted." : "Required teaching cannot be repaired automatically.";
              return `The authorized courseware request is unfinished. ${reason} Report the remaining requirements and affected pages. Preserve saved content and paid assets.\n` + JSON.stringify(coursewareStatusSummary(snapshot));
            }
            await save("running");
            if (issues.every(issue=>record(issue) && issue.code==="NATIVE_SPEECH_ANIMATION_MISSING"))
              return "Call courseware_playback_sync with the current source and these page numbers, then read playback status. " + JSON.stringify(issues);
            if (issues.every(issue => record(issue) && (issue.repair === "narration" || issue.code === "NARRATION_MISSING"))) {
              return "Pi must read courseware_page_teaching_get for the affected page, then use courseware_page_teaching_edit. Write the full spoken segments for a missing body page. For an existing cue or incorrect sentence submit only the local change. Use current narration context for lesson requirements. Preserve other pages and audio. " + JSON.stringify(issues);
            }
            const instruction = this.resume({ ...snapshot, completion: { ...completion, issues } }, true);
            await save(this.reportOnly ? "blocked" : "running");
            return instruction;
          }
          const quality = record(snapshot.quality) ? snapshot.quality : undefined;
          const allIssues = this.repairBudget(quality && Array.isArray(quality.issues) ? quality.issues.filter(issue => record(issue) && issue.repairable === true) : [], "advisory");
          const batchPages = new Set([...new Set(allIssues.filter(record).map(issue => issue.pageNumber).filter(Number.isInteger))].slice(0, 5));
          const issues = allIssues.filter(issue => !record(issue) || !Number.isInteger(issue.pageNumber) || batchPages.has(issue.pageNumber));
          if (snapshot.narrationReady === true && snapshot.audioReady === true && snapshot.teachingReady === true && snapshot.videoReady !== false) {
            if (issues.length && !(record(snapshot.contentReview) && snapshot.contentReview.ready === true)) {
              const repairs = this.repairBudget(issues, "advisory", true);
              if (repairs.length) {
                await save("running");
                return "The saved course is technically playable, with non-blocking teaching diagnostics. Repair only the listed unlocked pages using courseware_page_teaching_get and courseware_page_teaching_edit, preserving existing assets and manual changes. Never regenerate adopted speech/audio to repair an advisory; if the available tool cannot preserve it, report that diagnostic. Re-read diagnostics after the repair; never regenerate successful media as a blanket retry. At most two attempts are allowed for unchanged diagnostics. Do not request per-page approval.\n" + JSON.stringify(coursewareStatusSummary({ ...snapshot, quality: { ...quality, issues: repairs } }));
              }
            }
            await save("completed"); this.stop();
            if (quality && Array.isArray(quality.issues) && quality.issues.length)
              return "The course remains playable. " +
                "Stop automatic repairs and report the saved acceptance, unresolved teaching diagnostics and affected pages honestly; do not claim full teaching quality, ask for approval, or regenerate successful media.\n" + JSON.stringify(coursewareStatusSummary(snapshot));
            return "Saved courseware content, media and teaching checks are complete. Report those checks as complete, but state that full playback acceptance remains unverified unless this snapshot contains actual playback evidence for every page and natural audio completion. Do not call more tools. " +
              (snapshot.nativeTeaching === true ? "Saved spotlight/highlight cues are synchronized teaching overlays, distinct from native PowerPoint animation actions. Do not invent unsupported-capability claims or demand another approval for effects that already pass saved acceptance. Missing optional images excluded by the user are not unfinished generation. " : "") +
              "\n" + JSON.stringify(coursewareStatusSummary(snapshot));
          }
          const instruction = this.resume(snapshot);
          await save(this.reportOnly ? "blocked" : "running");
          return instruction;
        }
        let progressed = false;
        const refreshes: Record<string, unknown>[] = [];
        for (const job of jobs) {
          if (!record(job) || !["tts", "music", "video"].includes(String(job.kind)) || job.sourceSha256 !== this.sourceSha256)
            throw new LocalRequestError("context-validation");
          if (this.blockedJobs.has(String(job.intentId))) continue;
          if (job.kind !== "tts") { const { actionId, ...request } = job; refreshes.push(request); continue; }
          const batch = refreshes.find(value => value.kind === "tts" && value.pageNumber === job.pageNumber &&
            Array.isArray(value.intentIds) && value.intentIds.length < 100);
          if (batch && Array.isArray(batch.intentIds)) batch.intentIds.push(job.intentId);
          else refreshes.push({ kind: "tts", sourceSha256: this.sourceSha256, pageNumber: job.pageNumber, intentIds: [job.intentId] });
        }
        for (const refresh of refreshes) {
          const { intentIds, ...single } = refresh;
          const job = Array.isArray(intentIds) && intentIds.length === 1 ? { ...single, intentId: intentIds[0] } : refresh;
          if (!canWait()) return;
          let result: Record<string, unknown>;
          try { result = await execute("courseware_media_refresh", job); }
          catch (cause) {
            if (signal?.aborted || !canWait()) throw cause;
            const ids = Array.isArray(intentIds) ? intentIds : [job.intentId];
            // A native save can invalidate the captured version after adoption.
            // Reread once and query the same originals; this never buys a replacement.
            if (snapshot.nativeTeaching === true && ids.every(id => !nativeRefreshFailures.has(String(id)))) {
              for (const id of ids) nativeRefreshFailures.add(String(id));
              break;
            }
            for (const intentId of ids) {
              const original = jobs.find(value => record(value) && value.intentId === intentId);
              this.blockedJobs.set(String(intentId), { job: original ?? job, error: coursewareInputHint(cause) ?? coursewareOperationHint("courseware_media_refresh") });
            }
            continue;
          }
          if (!canWait()) return;
          const results = Array.isArray(result.results) ? result.results : [{ ...result, job }];
          for (const value of results) {
            if (!record(value) || !record(value.job) || value.saved === true) continue;
            if (["unknown", "failed", "prepared"].includes(coursewareMediaRecovery(value))) {
              const intentId = value.job.intentId;
              const original = jobs.find(job => record(job) && job.intentId === intentId);
              this.blockedJobs.set(String(intentId), { ...value, job: original ?? value.job });
            }
          }
          for (const failure of Array.isArray(result.failures) ? result.failures : []) {
            if (!record(failure) || typeof failure.intentId !== "string") continue;
            const original = jobs.find(value => record(value) && value.intentId === failure.intentId);
            if (record(original)) this.blockedJobs.set(failure.intentId, { ...failure, job: original });
          }
          if (result.saved === true || Array.isArray(result.results) && result.results.some(value => record(value) && value.saved === true)) {
            progressed = true;
            if (snapshot.nativeTeaching === true) break;
          }
        }
        if (!refreshes.length && this.blockedJobs.size) {
          const blocked = [...this.blockedJobs.values()];
          snapshot.blockedJobs = blocked;
          const completion = record(snapshot.completion) ? snapshot.completion : undefined;
          const missingRequirement = completion && Array.isArray(completion.issues) && completion.issues.some(issue => record(issue) && issue.repairable === true &&
            !blocked.some(value => record(value.job) && value.job.pageNumber === issue.pageNumber && value.job.kind === issue.repair &&
              (typeof issue.actionId !== "string" || value.job.actionId === issue.actionId || record(value.media) && value.media.actionId === issue.actionId)));
          const missingPage = Array.isArray(snapshot.pages) && snapshot.pages.some(page => {
            if (!record(page) || page.locked === true) return false;
            if (page.narrationReady === false) return true;
            return Array.isArray(page.speeches) && page.speeches.some(speech => record(speech) && speech.audioReady === false &&
              !blocked.some(value => record(value.job) && value.job.pageNumber === page.pageNumber &&
                (value.job.actionId === speech.actionId || record(value.media) && value.media.actionId === speech.actionId))) ||
              Array.isArray(page.actions) && page.actions.some(action => record(action) && ["music_slot", "video_slot"].includes(String(action.type)) &&
                !jobs.some(job => record(job) && job.pageNumber === page.pageNumber && job.kind === (action.type === "music_slot" ? "music" : "video") &&
                  (job.actionId === undefined || job.actionId === action.id)));
          });
          if ((missingRequirement || missingPage) && this.savedGoal === "course") {
            const instruction = this.resume(snapshot); await save(this.reportOnly ? "blocked" : "running"); return instruction;
          }
          await save("blocked"); this.stop();
          return "The authorized courseware request is unfinished. Original media results are unknown or failed and independent pending jobs have been reconciled. Stop automatic polling, report the affected original intents and actual errors, and preserve their accounting and assets. A local query or adoption exception does not confirm provider generation failure: distinguish these stages, and never advise purchasing a replacement without a terminal provider failure receipt. Report this run as unfinished. Another attempt on a confirmed failure requires a later explicit user retry request.\n" + JSON.stringify(coursewareStatusSummary(snapshot));
        }
        if (progressed && lastSavedRefresh !== key) { lastSavedRefresh = key; continue; }
        await delayWithAbort(3000, signal);
      }
    } catch (cause) {
      if (canWait() && !signal?.aborted && (!checkpoint || checkpoint.sourceSha256 === snapshot?.sourceSha256)) await save("blocked");
      throw cause;
    }
  }

  private resume(snapshot: Record<string, unknown>, scopedRepair = false): string {
    const state = JSON.stringify(coursewareStatusSummary(snapshot));
    if (progressKey(snapshot) === this.lastResume) {
      this.unfinishedSnapshot = snapshot;
      this.stop();
      return "The authorized courseware request is unfinished: the previous continuation made no saved progress. End automatic continuation and report the actual blockers once. Preserve original jobs and paid assets; never claim completion.\n" + state;
    }
    this.lastResume = progressKey(snapshot);
    if (!this.savedGoal && snapshot.requiresHumanSelection === true)
      return "The unselected first-page style is ready for review in the app. End this turn and wait for the user's selection.\n" + state;
    if (!this.savedGoal)
      return "Continue the approved scene plan from the saved image jobs. Respect cover-style selection. Generate missing assets, decompose selected masters, then compile the PPTX when the plan is ready. Preserve original orders and report blocked jobs.\n" + state;
    if (this.savedGoal === "jobs")
      return "Reconcile only the requested original media jobs. Preserve adopted assets and report pending or blocked orders.\n" + state;
    return "The authorized courseware request is unfinished. Continue the shared deckwise/ppt-edit workflow on the saved PPTX. " +
      (scopedRepair ? "Repair only the requirements listed in completion.issues for this pass. " : "") +
      "Write missing body narration with courseware_page_teaching_get and courseware_page_teaching_edit(kind:draft). Read the first missing page only, then use nextPage from each voiced draft receipt. Use its pageToken; draft words and required object-bound attention together before TTS. " +
      "Assessment pages already own their question reading: never regenerate their body narration. For body pages, create missing speech audio with courseware_media_prepare using the real catalog and speech IDs. Prefer one TTS call per page with actionIds for bounded parallel synthesis and archive; preserve existing narration/audio. " +
      "Every supported school stage needs its planned teaching actions, interaction, animation, highlight and spotlight, synchronized with actual audio and mapped objects. " +
      "Complete video or music only when required by the course plan. " +
      "For required video or music, use saved video_slot or music_slot actions with courseware_media_context and courseware_media_prepare. If approved music is missing its slot, use courseware_page_teaching_get then courseware_page_teaching_edit(kind:musicSlot). Report the exact page if a required video slot is absent. Use courseware_media_context to check actual actions and teachingReady, videoReady and audioReady. Finish required media, archive and mount its real output before reporting completion. Return the editable PPTX and teaching data; do not capture a publication snapshot or build PPTist until the user publishes. " +
      "Report the exact Host completion.counts and quality.counts; use saved speechRepair.changedSpeech, replacedAudio and pendingAudio for correction totals. Do not recalculate totals from memory or waive missing audio as usable completion. Saved-state completion requires completion.ready:true from Host acceptance of retained page requirements; missing required questions or music cannot be waived as advice. This is not playback acceptance: do not say the deck passed end-to-end playback without actual fixed-player evidence that every page was reached and each audio ended naturally. Read target pages with courseware_page_teaching_get and use courseware_page_teaching_edit for local speech/effect repairs; use the question-audio tool for existing quiz questions. Preserve successful media and exact current speech outside the requested edit. Report missing page slots and locked or exhausted requirements as unfinished. " +
      "Report quality.issues as advice. Apply local repairs to blocking facts or explicit user requests. After drafting, review the saved text before TTS; Host voices the accepted text with the requested voice. A music_slot is an exact sequential playback position: generate music with its actionId and replace it in place; never append planned music to the end of the page. Report unresolved diagnostics without hiding the playable result. " +
      "Query original pending intents; do not create replacements for unknown submissions. Leave blockedJobs, unresolvedOriginals, and failed question orders unchanged during automatic continuation. Complete only independent missing work.\n" + state;
  }
}
