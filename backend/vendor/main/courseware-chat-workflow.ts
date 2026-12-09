import { contentReviewKey } from "./courseware-saved-review";
import { chatSettingAttachments, materializePptSettings, resolveChatSettingImages } from "./courseware-visual-settings";
import { coursewareMediaRecovery } from "@pi-desktop/shared";
import { setTimeout as delay } from "node:timers/promises";
import { isLocatedCoursewareIssue, sceneAssetBlockers, type CoursewareEducationContext, type CoursewareSceneImageView, type CoursewareWorkflowView } from "@pi-desktop/shared";
import { sceneCoverCandidate } from "../../courseware-scene-cover";
import type { DesktopAuthSession } from "./auth-session";
import { readSceneCourseDraft } from "./courseware-scene-draft";
import { CoursewareSceneImages } from "./courseware-scene-images";
import { runSceneImagePipeline } from "./courseware-scene-image-pipeline";
import { CoursewareSceneGeneration, type SceneCourseGenerationServices } from "./courseware-scene-generation";
import { preparePresentation } from "./courseware-presentation-prepare";
import { adoptPresentation } from "./courseware-presentation";

type Host = { progress?: import("../../courseware-progress.mjs").CoursewareProgress; call<T>(method: string, params: unknown): Promise<T> };
type Task = { scriptPages?: import("@pi-desktop/shared").CoursewareScriptPage[]; storyFirst?: boolean; taskType: "plain" | "scene" | "import"; educationContext?: CoursewareEducationContext;
  importPath?: string; generatedPath?: string; canonicalProjectId?: string; creation?: NonNullable<CoursewareWorkflowView["task"]>["creation"] };
export function hasSavedCourseware(task?: Pick<Task, "importPath" | "generatedPath" | "canonicalProjectId"> | null): boolean {
  return !!(task?.importPath || task?.generatedPath || task?.canonicalProjectId);
}
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function assertWorkflowScope(host: Host | null, currentHost: Host | null, sessionId: string, viewingSession: string | null, canDispatch?: () => boolean) {
  if (!host || currentHost !== host) throw new Error("Courseware runtime changed; read saved workflow before continuing");
  if (!canDispatch && viewingSession !== sessionId) throw new Error("Courseware conversation changed; return to this Chat and read saved workflow");
  if (canDispatch && !canDispatch()) throw new Error("Courseware Chat turn ended or was cancelled; read saved workflow in a new turn");
}

/** Main Chat and panel reuse the same durable jobs; image generation keeps billing internal and preserves first-page style review. */
export class CoursewareChatWorkflow {
  syncAnimations?: (args: Record<string, unknown>, active: () => boolean) => Promise<unknown>;
  pageTeaching?: (args: Record<string, unknown>, canDispatch: () => boolean) => Promise<unknown>;
  questionAudio?: (saved: import("./courseware-classroom").ClassroomView | undefined, repair: boolean, check: () => void, retryTaskId?: string) =>
    ReturnType<typeof import("./courseware-question-audio").classroomQuestionAudio>;
  confirmImageReplacement?: (image: CoursewareSceneImageView, pageNumber: number,
    quote: Awaited<ReturnType<CoursewareSceneImages["quote"]>>, check: () => void) => Promise<void>;
  pageProgress?: (document?: string) => CoursewareWorkflowView["pageProgress"];
  private compiling = false;
  private readonly imagePipelines = new Set<string>();
  private compilation?: { sessionId: string } & NonNullable<CoursewareWorkflowView["compilation"]>;
  narration?: { execute(sessionId: string, name: string, args: unknown, canDispatch: () => boolean): Promise<unknown> };
  generateNativeNarration?: (input: Record<string, unknown>, canDispatch: () => boolean) => Promise<unknown> | undefined;
  media?: { execute(sessionId: string, name: string, args: unknown, canDispatch: () => boolean): Promise<unknown> };
  checkPresentationCounts?: (types: string[], prompts: { pageNumber: number; question: string }[]) => Promise<void>;
  insertActivity?: (input: Record<string, unknown>, canDispatch: () => boolean) => Promise<unknown>;
  importMaterials?: (input: Record<string, unknown>, canDispatch: () => boolean, plan: boolean) => Promise<unknown>;
  classroomRevision?: (projectId: string) => Promise<string | null>;
  audioReview?: (pageNumber:number, active:()=>boolean, voiceRequest?:Record<string,unknown>)=>Promise<Record<string,unknown>>;
  contentReview?: (args: Record<string, unknown>, canDispatch: () => boolean) => Promise<Record<string, unknown>>;
  constructor(private getHost: () => Host | null, private getViewingSession: () => string | null,
    private auth: Pick<DesktopAuthSession, "getCoursewarePrincipal" | "coursewareMedia">,
    private generation: SceneCourseGenerationServices, private dataDir?: string) {}

  private async teachingStart(pageNumber:number, active:()=>boolean, suppliedScript = false, education?: import("@pi-desktop/shared").CoursewareEducationContext) {
    if (!this.pageTeaching || !this.auth?.coursewareMedia?.getTtsModels) return {};
    try {
      const first=await this.pageTeaching({pageNumber},active);
      if (!record(first)) return {};
      const pages=[first];
      if (Number(first.pageCount)>pageNumber) {
        const second=await this.pageTeaching({pageNumber:pageNumber+1},active);
        if (record(second) && second.sourceSha256===first.sourceSha256 && second.teachingRevision===first.teachingRevision) pages.push(second);
      }
      const models=await this.auth.coursewareMedia.getTtsModels(undefined, education);
      if (!active()) throw Error("Teaching turn ended");
      return {teachingStart:{pages,models,next:suppliedScript ? "Use the existing script speech IDs to generate requested audio and attach synchronized cues. Preserve the supplied words." : "Write the requested speech now using these objects and voices. For two consecutive blank pages use one voiced draft with followingPage."}};
    } catch (error) {
      if (!active()) throw error;
      const teachingStartError = String(error);
      return teachingStartError.includes("COURSEWARE_EDITOR_UNAVAILABLE:")
        ? {teachingStartError}
        : {teachingStartError,next:"Read the first missing page and the current voice catalog."};
    }
  }

  // Main supplies a turn guard for Agent work; panel reads retain foreground ownership.
  async read(sessionId: string, canDispatch?: () => boolean): Promise<CoursewareWorkflowView> {
    const host = this.getHost();
    const check = () => assertWorkflowScope(host, this.getHost(), sessionId, this.getViewingSession(), canDispatch);
    if (!/^[A-Za-z0-9_-]{1,128}$/u.test(sessionId)) throw new Error("Invalid courseware session");
    check();
    if (!host) throw new Error("Host is unavailable");
    const { session } = await host.call<{ session?: { projectPath?: string; mode?: string } }>("session.get", { id: sessionId, messageLimit: 1 });
    check();
    if (!session?.projectPath) throw new Error("Courseware requires a saved workspace");
    const { task } = await host.call<{ task: Task | null }>("courseware.task.get", { sessionId });
    check();
    const { story } = task?.storyFirst
      ? await host.call<{ story: CoursewareWorkflowView["story"] }>("courseware.story.get", { sessionId }) : { story: null };
    check();
    const storyPending = !!story && (!story.sha256 || story.sha256 !== story.approvedSha256);
    const { plan } = !storyPending && task?.taskType === "scene" && !task.generatedPath && !task.canonicalProjectId
      ? await readSceneCourseDraft(host, { sessionId }) : { plan: null };
    check();
    const compilation = this.compilation?.sessionId === sessionId && this.compilation.planSha256 === plan?.sha256
      ? { planSha256: this.compilation.planSha256, state: this.compilation.state, ...(this.compilation.message ? { message: this.compilation.message } : {}) } : undefined;
    const pageProgress = this.pageProgress?.(task?.generatedPath ?? task?.importPath)?.filter(row => row.kind === "image"
      ? !!plan && plan.sha256 === row.project : !!(task?.generatedPath || task?.importPath || task?.canonicalProjectId));
    // A paused review can coexist with a later manual save in the same document.
    for (const projectId of new Set(pageProgress?.filter(row => row.kind === "narration" && row.draftHash &&
        ["paused", "rejected"].includes(row.state)).map(row => row.project))) {
      const {project} = await host.call<{project: import("@pi-desktop/shared").CoursewareProject | null}>("courseware.project.get", {sessionId, projectId});
      check();
      for (const row of pageProgress ?? []) {
        if (row.project !== projectId || row.kind !== "narration") continue;
        const page = project?.pages.find(p => p.pageId === row.page);
        if (page && project?.source.sha256 === row.source)
          row.hasSavedSpeech = page.actions.some(a => a.type === "speech" && typeof a.text === "string" && !!a.text.trim());
      }
    }
    return { ...(pageProgress?.length ? { pageProgress } : {}), ...(task?.storyFirst ? { story } : {}), ...(compilation ? { compilation } : {}), task: task ? { taskType: task.taskType, ...(task.scriptPages ? { scriptPages: task.scriptPages } : {}), ...(task.storyFirst ? { storyFirst: true } : {}), ...(task.educationContext ? { educationContext: task.educationContext } : {}),
      ...(!canDispatch && task.creation ? { creation: task.creation } : {}),
      imported: !!task.importPath, generated: !!task.generatedPath || !!task.canonicalProjectId,
      ...(task.canonicalProjectId ? { canonicalProjectId: task.canonicalProjectId } : {}),
      ...((task.generatedPath ?? task.importPath) ? { sourcePath: task.generatedPath ?? task.importPath } : {}) } : null, plan };
  }

  async execute(sessionId: string, name: string, args: unknown, canDispatch: () => boolean): Promise<unknown> {
    if (!record(args)) throw new Error("Invalid courseware workflow arguments");
    let input = structuredClone(args); const host = this.getHost();
    const check = () => assertWorkflowScope(host, this.getHost(), sessionId, this.getViewingSession(), canDispatch);
    const view = await this.read(sessionId, canDispatch);
    check();
    let submittedReview: Record<string, unknown> | undefined;
    let reusedReview: { reviewReused: true; complete: true; next: unknown } | undefined;
    if (!host) throw new Error("Host is unavailable");
    const { session } = await host.call<{ session?: { mode?: string; projectPath?: string } }>("session.get", { id: sessionId, messageLimit: 1 });
    check();
    if (session?.mode !== "agent") throw new Error("Courseware workflow tools require Agent mode");
    if (name === "courseware_story_begin" || name === "courseware_story_save") {
      const method = name === "courseware_story_begin" ? "courseware.story.begin" : "courseware.story.save";
      if (Object.hasOwn(input, "sessionId")) throw new Error("Story session is Host-owned");
      const result = await host.call(method, { ...input, sessionId }); check(); return result;
    }
    if (!view.task?.generated && !view.task?.imported && view.story && (!view.story.sha256 || view.story.sha256 !== view.story.approvedSha256) &&
        !["courseware_workflow_get", "courseware_requirements_update"].includes(name))
      throw new Error("Review and confirm the teaching story before courseware generation");
    if (name === "courseware_workflow_get" && Object.keys(input).length) {
      if (!this.dataDir || !view.task || !["plain", "scene"].includes(view.task.taskType))
        throw new Error("Visual settings are available while preparing new course artwork");
      if (Object.keys(input).length !== 1) throw new Error("Choose either listing chat image IDs or resolving selected images");
      if (input.listSettingImages === true) {
        const rows = await chatSettingAttachments(host, sessionId, undefined, check);
        return { images: [...rows].map(([id, image]) => ({ id, name: image.name })) };
      }
      if (view.task.taskType !== "plain" || view.task.generated || view.task.imported || !Array.isArray(input.visualSettingIds) || !input.visualSettingIds.length)
        throw new Error("Supply the selected chat image IDs for PPT illustration generation");
      const images = await resolveChatSettingImages(this.dataDir, host, sessionId, input.visualSettingIds, check);
      const references = await materializePptSettings(this.dataDir, sessionId, images);
      check();
      return { references, instruction: "Use the relevant returned paths in each generated illustration item's reference_images field." };
    }
    if (name === "courseware_scene_plan_submit") {
      if (Object.keys(input).length || view.task?.taskType !== "scene" || view.task.generated || !view.plan)
        throw new Error("Write a valid scene plan for this ungenerated Chat before submitting it");
      if (!view.plan.approvedSha256 && view.plan.textMode === "native")
        throw new Error("New scene plans must omit textMode so visibleText is rendered in image layers; update the draft before review");
      await this.checkPresentationCounts?.(view.plan.pages.map(page =>
        page.quiz ? "quiz" : (page.teaching?.pageType ?? "slide")), []);
      check();
      const ids = [...new Set(view.plan.pages.flatMap(page => page.visualSettingIds ?? []))];
      if (ids.length) await chatSettingAttachments(host, sessionId, ids, check);
      return { validated: true, awaitingPlanApproval: view.plan.approvedSha256 !== view.plan.sha256, ...view };
    }
    if (name === "courseware_presentation_prepare" || name === "courseware_presentation_adopt") {
      if (view.task?.taskType !== "plain" || !session.projectPath) throw new Error("Presentation teaching requires an ordinary PPT Master task");
      if (name === "courseware_presentation_adopt") {
        const result=await adoptPresentation({ host, workspace: session.projectPath, sessionId, args: input, check });
        return input.continueTeaching===true ? {...result,...await this.teachingStart(1,canDispatch,!!view.task?.scriptPages,view.task?.educationContext)} : result;
      }
      if (view.task.generated || view.task.imported) throw new Error("Edit the saved presentation in Office");
      return preparePresentation({ workspace: session.projectPath, args: input, bodyPageLimit: view.task.educationContext?.bodyPageLimit, scriptBodyPageCount: view.task.scriptPages?.length,
        checkCounts: this.checkPresentationCounts, check });
    }
    if (name === "courseware_playback_sync") {
      if (!this.syncAnimations || typeof input.sourceSha256 !== "string" || !/^[0-9a-f]{64}$/.test(input.sourceSha256) ||
          !Array.isArray(input.pageNumbers) || !input.pageNumbers.length || input.pageNumbers.some(n=>!Number.isSafeInteger(n)||n<1||n>100))
        throw new Error("请提供当前课件版本和目标页码");
      return this.syncAnimations(input,canDispatch);
    }
    if (name === "courseware_page_teaching_edit" || name === "courseware_page_teaching_get") {
      if (!this.pageTeaching || (name === "courseware_page_teaching_edit") !== !!input.kind) throw new Error("Invalid teaching edit request");
      const {tts,followingPage,...edit} = input;
      if (followingPage!==undefined && (edit.kind!=="draft" || !record(tts) || !record(followingPage) ||
          followingPage.pageNumber!==Number(edit.pageNumber)+1 || typeof followingPage.draftContextHash!=="string" || !Array.isArray(followingPage.segments)))
        throw Error("Use followingPage for the next consecutive voiced draft only");
      if (tts !== undefined && ((edit.kind!=="draft" && edit.kind!=="sentence") || !this.media || !record(tts) || typeof tts.model!=="string" ||
          Object.keys(tts).some(key=>key!=="model" && key!=="voice") || (tts.voice!==undefined && typeof tts.voice!=="string"))) {
        throw new Error("Use a catalog TTS model and voice with a page draft");
      }
      const result = await this.pageTeaching(edit,canDispatch);
      if (!record(tts) || !record(result) || result.saved!==true) return result;
      check();
      if (!Array.isArray(result.actionIds) || !result.actionIds.length) return {...result,next:"Read saved action IDs and use courseware_media_prepare"};
      if (this.audioReview) {
        const next="Review the saved words before TTS. Call courseware_content_review with phase:evidence for the drafted pages.";
        if (typeof result.projectId!=="string" || typeof result.pageId!=="string" || !host.progress) throw Error("Missing saved page identity");
        const words=edit.kind==="draft" && Array.isArray(edit.segments) ? edit.segments.map(segment=>typeof segment==="string"?segment:segment.text) : [edit.text];
        host.progress.saveVoiceRequests(sessionId,result.projectId,result.pageId,result.actionIds,words,tts);
        if (typeof result.nextDraftPage!=="number") return {...result,audioPending:true,next};
        const nextPage=await this.pageTeaching({pageNumber:result.nextDraftPage},canDispatch);
        if (!record(followingPage) || !record(nextPage) || nextPage.draftContextHash!==followingPage.draftContextHash)
          return {...result,audioPending:true,nextPage,next:"Draft the next requested page, then review the saved words before TTS."};
        const followingResult=await this.execute(sessionId,name,{kind:"draft",pageNumber:followingPage.pageNumber,operationId:String(nextPage.pageToken),
          pageToken:nextPage.pageToken,segments:followingPage.segments,tts},canDispatch);
        return {...result,audioPending:true,followingResult,next};
      }
      let audio: unknown;
      try {
        audio=await this.media!.execute(sessionId,"courseware_media_prepare",{kind:"tts",sourceSha256:result.sourceSha256,
          pageNumber:edit.pageNumber,actionIds:result.actionIds,...tts},canDispatch);
        check();
      } catch (error) {
        check();
        return {...result,audio:{saved:false,error:error instanceof Error?error.message:String(error)},next:"Draft saved. Recover current TTS jobs with courseware_media_refresh before submitting missing audio."};
      }
      if (!record(audio) || audio.saved !== true) return {...result,audio,next:"Check original TTS jobs in courseware_media_context"};
      if (typeof result.nextDraftPage === "number") {
        try {
          const nextPage = await this.pageTeaching({pageNumber:result.nextDraftPage},canDispatch);
          check();
          if (record(followingPage) && record(nextPage) && nextPage.draftContextHash===followingPage.draftContextHash) {
            const followingResult=await this.execute(sessionId,name,{kind:"draft",pageNumber:followingPage.pageNumber,
              operationId:String(nextPage.pageToken),pageToken:nextPage.pageToken,segments:followingPage.segments,tts},canDispatch);
            return {...result,audio,followingResult,next:"Check both saved audio receipts before content review."};
          }
          return {...result,audio,nextPage,next:"For a requested whole course draft the next missing page using this fresh nextPage.pageToken and its objects."};
        } catch (error) {
          check();
          return {...result,audio,next:"Audio saved. Read the next requested page with courseware_page_teaching_get.",nextPageError:String(error)};
        }
      }
      return {...result,audio,next:"Audio saved. For a finished set of pages call courseware_content_review(phase:evidence) directly. Repair only concrete findings."};
    }
    const reviewing = name === "courseware_content_review";
    const resuming = name === "courseware_teaching_resume";
    const preparingQuestions = name === "courseware_question_audio_prepare";
    const retryQuestion = preparingQuestions && typeof input.retryTaskId === "string" ? input.retryTaskId : undefined;
    if (reviewing) {
      if (!this.contentReview) throw new Error("Pi-owned content review service unavailable");
      let review = await this.contentReview(input, canDispatch);
      if (record(review.correctionEdit)) {
        const edit=review.correctionEdit;
        let repair;
        try {
          repair=await this.execute(sessionId,"courseware_page_teaching_edit",edit,canDispatch);
        } catch (error) {
          check();
          return {phase:"repair",savedVerdict:review.contentReview,error:String(error),next:"Inspect the saved sentence and media before retrying a correction."};
        }
        if (!record(repair) || !repair.saved || (edit.tts && !repair.audioPending && (!record(repair.audio) || !repair.audio.saved))) {
          return {phase:"repair",repair,next:"Check the saved sentence and recover its original voice job before review."};
        }
        review=await this.contentReview({phase:"evidence",pageNumbers:review.reviewedPages},canDispatch);
      }
      if (review.phase === "evidence") return review;
      if (review.phase !== "submitted") throw new Error("Invalid Pi content review receipt");
      if (review.complete !== true) return review;
      if (!record(review.contentReview)) throw new Error("Missing complete Pi content review receipt");
      if (Array.isArray(review.voiceRequests) && review.voiceRequests.length && this.audioReview && this.media) {
        const failures: { pageNumber: number; error?: string; evidence?: unknown; audio?: unknown }[] = [];
        let firstFailure: Record<string, unknown> | undefined;
        for (const request of review.voiceRequests) {
          const {pageId,...voice}=request;
          try {
            const gate=await this.audioReview(voice.pageNumber,canDispatch);
            check();
            if (gate.phase==="evidence" || gate.ready!==true || gate.pageId!==pageId) {
              failures.push({pageNumber:voice.pageNumber,evidence:gate});
              firstFailure ??= {...gate,next:"Resolve changed page before TTS."};
              continue;
            }
            const audio=await this.media.execute(sessionId,"courseware_media_prepare",{...voice,kind:"tts",sourceSha256:gate.sourceSha256,expectedTeachingRevision:gate.teachingRevision,expectedPageVoiceKey:gate.pageVoiceKey},canDispatch);
            check();
            if (!record(audio) || audio.saved!==true) {
              failures.push({pageNumber:voice.pageNumber,audio});
              firstFailure ??= {phase:"audio",pageNumber:voice.pageNumber,audio,next:"Recover the original TTS jobs before retrying."};
            }
          } catch (error) {
            check();
            failures.push({pageNumber:voice.pageNumber,error:String(error)});
            firstFailure ??= {phase:"audio",pageNumber:voice.pageNumber,error:String(error),next:"Recover the original TTS jobs before retrying."};
          }
        }
        if (firstFailure) return {...firstFailure,failures};
        // Audio/timing saves can advance global revisions. Reuse unchanged factual verdicts.
        const pageCount=Number(review.pageCount);
        for (let first=1;first<=pageCount;first+=5) {
          review=await this.contentReview({phase:"evidence",pageNumbers:Array.from({length:Math.min(5,pageCount-first+1)},(_,i)=>first+i)},canDispatch);
          if (review.phase==="evidence") return review;
        }
        if (!record(review.contentReview)) return review;
      }
      submittedReview = review.contentReview;
      if (review.reviewReused === true && review.complete === true) {
        reusedReview = { reviewReused: true, complete: true, next: review.next };
      }
      input = {};
      name = "courseware_media_context";
    } else if (preparingQuestions || name === "courseware_teaching_resume") {
      if (Object.keys(input).length && (!retryQuestion || !/^[\w.-]{1,128}$/u.test(retryQuestion) || Object.keys(input).length !== 1))
        throw new Error("Use the current course or provide one failed question audio task ID");
      input = {};
      name = "courseware_media_context";
    }
    if (["courseware_media_context", "courseware_media_prepare", "courseware_media_refresh"].includes(name)) {
      if (name === "courseware_media_context" && view.task?.canonicalProjectId) {
        const projectId = view.task.canonicalProjectId;
        const saved = await host.call<import("./courseware-classroom").ClassroomView>("courseware.classroom.get", { sessionId, projectId });
        check();
        if (saved.projectId !== projectId || !saved.revision || !saved.classroom) throw new Error("Saved classroom unavailable");
        const sourceSha256 = saved.sourceRevision.replace(/^sha256:/u, "");
        if (!this.questionAudio) throw new Error("Question audio service unavailable");
        const questionAudio = await this.questionAudio(saved, preparingQuestions, check, retryQuestion);
        const activitiesOnly = saved.classroom.scenes.length > 0 && saved.classroom.scenes.every(scene => scene.content.type === "quiz" || scene.metadata?.independentAssessment);
        const ready = activitiesOnly && !questionAudio.missing.length;
        return { canonicalOnly: true, projectId, sourceSha256, questionAudio, teachingRevision: questionAudio.revision, pages: [], jobs: [],
          narrationReady: ready, audioReady: ready, teachingReady: ready, completion: { ready, issues: questionAudio.missing, ...(!activitiesOnly ? { verificationPending: true, message: "正文讲解和配音待核验，请打开可编辑课件。" } : {}) } };
      }
      if (!this.media) throw new Error("Saved courseware media is unavailable");
      if (reviewing && !this.contentReview) throw new Error("Content review service unavailable");
      if (input.reviewContent === true) throw new Error("Use courseware_content_review to request a review");
      const { reviewContent, ...mediaInput } = input;
      if (name==="courseware_media_prepare" && mediaInput.kind==="tts" && this.audioReview) {
        const verdict=await this.audioReview(Number(mediaInput.pageNumber),canDispatch,mediaInput);
        if (verdict.ready!==true) return {...verdict,next:"Inspect the returned evidence or correct the saved findings before voicing this page."};
        mediaInput.expectedTeachingRevision=verdict.teachingRevision;
        mediaInput.expectedPageVoiceKey=verdict.pageVoiceKey;
        if (verdict.sourceSha256!==mediaInput.sourceSha256) throw Error("Saved source changed before TTS; read the current page");
      }
      const result: unknown = await this.media.execute(sessionId, name, mediaInput, canDispatch);
      if (name === "courseware_media_context" && record(result)) {
        const scope = sessionId, projectId = String(result.projectId);
        let receipt: string | undefined;
        if(!submittedReview&&this.contentReview&&host.progress?.readReviewed&&typeof result.projectId==="string"&&
          typeof result.sourceSha256==="string"&&typeof result.teachingRevision==="string"){
          const context=await host.call<{mapping:{revision:string}}>("courseware.project.context",{sessionId,projectId});check();
          if(typeof context.mapping?.revision!=="string"||!context.mapping.revision)throw new Error("Saved object mapping revision unavailable");
          receipt=host.progress?.readReviewed?.(scope,projectId,"","course",contentReviewKey(view.task?.taskType,await this.classroomRevision?.(projectId),context.mapping.revision,result.sourceSha256,result.teachingRevision));
        }
        let contentReview = submittedReview;
        if (typeof receipt === "string") {
          const issues: unknown = JSON.parse(receipt);
          if (!contentReview && Array.isArray(issues)) contentReview = { ready: issues.length === 0, applied: false, issues,
            sourceSha256: String(result.sourceSha256), teachingRevision: String(result.teachingRevision) };
        }
        if (contentReview && (result.sourceSha256 !== contentReview.sourceSha256 || result.teachingRevision !== contentReview.teachingRevision))
          throw new Error("Saved teaching changed after content review");
        if (contentReview && contentReview.classroomRevision !== undefined && contentReview.classroomRevision !== await this.classroomRevision?.(projectId))
          throw new Error("Saved classroom changed after content review");
        const completion = record(result.completion) ? result.completion : undefined;
        const playback = record(result.playbackPreflight) ? result.playbackPreflight : undefined;
        const pages = Array.isArray(result.pages) ? result.pages.filter(record) : [];
        const hasQuestions = pages.some(page => page.independentAssessment === true || Array.isArray(page.actions) &&
          page.actions.some(action => record(action) && action.type === "interaction_checkpoint"));
        const questionAudio = hasQuestions && this.questionAudio ? await this.questionAudio(undefined, preparingQuestions, check, retryQuestion) : undefined;
        const missingQuestions = [...(questionAudio?.missing ?? []), ...pages.flatMap(page =>
          page.independentAssessment === true && questionAudio && !questionAudio.pageNumbers.includes(Number(page.pageNumber))
            ? [{ pageNumber: Number(page.pageNumber), code: "QUESTION_MISSING", repair: "source", repairable: false,
              message: "独立互动页缺少可朗读的题干，请恢复该页的课堂互动。" }] : [])];
        for (const page of pages) if (missingQuestions.some(issue => issue.pageNumber === page.pageNumber)) {
          page.audioReady = false; page.teachingReady = false;
        }
        const audioReady = !missingQuestions.length && result.audioReady === true && pages.every(page => page.audioReady === true);
        const playbackReady = result.narrationReady === true && audioReady && result.teachingReady === true &&
          result.videoReady !== false && playback?.ready === true;
        const reviewPending = !!this.contentReview && !contentReview && (playbackReady && completion?.ready === true || !!this.audioReview && result.narrationReady===true && audioReady===false && Array.isArray(result.jobs) && !result.jobs.length);
        const teachingReady = playbackReady && !reviewPending && (contentReview?.ready ?? true);
        const playbackIssues = Array.isArray(playback?.issues) ? playback.issues.filter(record).map(issue => {
          const page = pages.find(page => page.pageNumber === issue.pageNumber);
          const repairable = !!page && !page.locked && result.embeddedEditorRequired !== true &&
            ["NATIVE_CUE_REPAIR_REQUIRED", "EFFECT_BINDING_MISMATCH", "EFFECT_TARGET_UNSUPPORTED", "ATTENTION_BEFORE_ENTRANCE", "ANIMATION_TARGET_CONFLICT", "NATIVE_SPEECH_ANIMATION_MISSING"].includes(String(issue.code));
          return { ...issue, pageId: page?.pageId ?? issue.pageId, repair: repairable ? "narration" : "source", repairable };
        }) : [];
        const issues = [...(Array.isArray(completion?.issues) ? completion.issues : []), ...(contentReview?.issues ?? []), ...playbackIssues, ...missingQuestions].filter(isLocatedCoursewareIssue);
        if (reviewPending) issues.push({ code: "CONTENT_REVIEW_PENDING", repair: "review", repairable: true, message: playbackReady ? "已通过播放预检，当前保存版本仍需内容审核。" : "当前保存的讲解仍需在配音前审核。" });
        if (completion && (!teachingReady || completion.ready !== true) && !issues.length) {
          const jobs = Array.isArray(result.jobs) && result.jobs.length > 0;
          const originals = Array.isArray(result.unresolvedOriginals) && result.unresolvedOriginals.length > 0;
          if (originals || jobs) issues.push({ code: originals ? "ORIGINAL_MEDIA_UNRESOLVED" : "MEDIA_JOB_PENDING",
            repair: "source", repairable: false, message: originals ? "核对原媒体订单的绑定。" : "继续查询已保存的媒体订单。" });
        }
        const missing=resuming && pages.find(page=>page.independentAssessment!==true && Array.isArray(page.actions) &&
          !page.actions.some(action=>record(action) && action.type==="speech"));
        const start=missing && Number.isSafeInteger(missing.pageNumber) ? await this.teachingStart(Number(missing.pageNumber),canDispatch,!!view.task?.scriptPages,view.task?.educationContext) : {};
        return { ...result, ...start, ...(questionAudio ? { questionAudio } : {}), pages, audioReady, contentReviewAvailable: !!this.contentReview, reviewPending,
          ...reusedReview,
          ...(contentReview ? { contentReview } : {}),
          teachingReady,
          ...(completion ? { completion: { ...completion, ready: completion.ready === true && teachingReady,
            ...((completion.ready !== true || !teachingReady) && !issues.length ? { verificationPending: true } : {}), issues } } : {}) };
      }
      return result;
    }
    if (name === "courseware_activity_insert") {
      if (!this.insertActivity) throw new Error("Saved activity insertion is unavailable");
      return this.insertActivity(input, canDispatch);
    }
    if (["courseware_narration_import", "courseware_narration_plan"].includes(name)) {
      if (!this.importMaterials) throw new Error("Saved teaching materials are unavailable");
      return this.importMaterials(input, canDispatch, name === "courseware_narration_plan");
    }
    if (["courseware_narration_context", "courseware_narration_propose"].includes(name)) {
      if (input.replaceExistingSpeech !== undefined && (name !== "courseware_narration_propose" ||
          typeof input.replaceExistingSpeech !== "boolean" || input.repairRequiredTeaching))
        throw new Error("Invalid existing speech replacement request");
      if (name === "courseware_narration_propose") {
        const native = await this.generateNativeNarration?.(input, canDispatch);
        if (native !== undefined) return native;
        if (input.repairObjectsOnly === true) throw new Error("Open a ready native PPTX editor before repairing object semantics");
      }
      if (!this.narration) throw new Error("Saved courseware narration is unavailable");
      const { repairObjectsOnly, ...narration } = input;
      if (repairObjectsOnly !== undefined && (name !== "courseware_narration_propose" || repairObjectsOnly !== false))
        throw new Error("Invalid object-only repair mode");
      return this.narration.execute(sessionId, name, narration, canDispatch);
    }
    if (name === "courseware_requirements_update") {
      if (!view.task || Object.keys(input).sort().join(",") !== "educationContext,expectedEducationContext")
        throw new Error("Invalid teaching requirements update");
      await host.call("courseware.task.updateEducation", { ...input, sessionId }); check();
      return this.read(sessionId, canDispatch);
    }
    const images = new CoursewareSceneImages(() => this.getHost(),
      () => { check(); return sessionId; }, () => !canDispatch(), this.auth, this.generation?.planVisualMaster, this.generation?.layerFallback,
      this.generation?.reviewMaster, this.dataDir);
    if (name === "courseware_workflow_get") {
      if (Object.keys(input).length) throw new Error("Unexpected workflow read arguments");
      if (!view.plan || view.plan.approvedSha256 !== view.plan.sha256) return { ...view, images: [], models: [], blockers: [] };
      const rows = await images.list({ sessionId }); check();
      const models = await images.models({ sessionId }); check();
      const firstVisualPage = view.plan.pages.find(page => !page.quiz && !page.teaching?.question);
      const cover = sceneCoverCandidate(view.plan, rows);
      return { ...view, images: rows, models, blockers: sceneAssetBlockers(view.plan, rows),
        styleConfirmed: !firstVisualPage || !!(cover?.selected && cover.asset), requiresHumanSelection: !!cover?.asset && !cover.selected };
    }
    if (view.task?.taskType !== "scene" || view.task.generated || !view.plan || view.plan.sha256 !== view.plan.approvedSha256)
      throw new Error("Review and approve the current scene plan in Chat before preparing assets or compiling");
    const rows = await images.list({ sessionId }); check();
    const firstPage = view.plan.pages.find(page => !page.quiz && !page.teaching?.question)?.pageId;
    const styleConfirmed = !firstPage || rows.some(row => row.current && row.planSha256 === view.plan!.sha256 &&
      row.pageId === firstPage && row.target.kind === "visualMaster" && row.selected && row.asset);
    const canGenerate = (pageId: unknown, target: unknown) => {
      if (!styleConfirmed && (pageId !== firstPage || !record(target) || target.kind !== "visualMaster"))
        throw new Error("Preview and confirm the first page visual master style before generating other pages or layers");
    };
    const waitForImage = async (image: CoursewareSceneImageView) => {
      for (let attempt = 0; attempt < 10 && !image.asset &&
          image.current && image.planSha256 === view.plan!.sha256 && !image.task?.errorCode &&
          ["queued", "submitting", "submitted", "archiving"].includes(image.task?.state ?? image.phase); attempt++) {
        await delay(3000); check();
        image = await images.status({ intentId: image.intentId, sessionId }); check();
      }
      return image;
    };
    const submitImage = async (image: CoursewareSceneImageView) => {
      const args = { sessionId, intentId: image.intentId };
      if (!image.manualSelection || !this.confirmImageReplacement) return images.generate(args);
      const quote = await images.quote(args);
      check();
      await this.confirmImageReplacement(image, view.plan!.pages.findIndex(page => page.pageId === image.pageId)+1, quote, check);
      check();
      return images.submitConfirmed({ ...args, quoteId: quote.quoteId });
    };
    const finishImage = async (initial: CoursewareSceneImageView) => {
      let image = initial;
      check();
      if (!image.current || image.planSha256 !== view.plan!.sha256) throw new Error("Scene plan changed; read the current workflow");
      if (!image.asset && image.decomposition && image.task?.state === "failed") {
        canGenerate(image.pageId, image.target);
        image = await images.fallback({ sessionId, intentId: image.intentId }); check();
      }
      if (!image.asset && image.task?.state === "ready") {
        image = (await images.archive({ sessionId, intentId: image.intentId })).image; check();
      }
      if (!image.asset) return { image, styleConfirmed, requiresHumanSelection: false, requiresGeneration: image.phase === "prepared",
        recovery: coursewareMediaRecovery({ image }), waitingFor: coursewareMediaRecovery({ image }) === "pending" ? "service" : null };
      if (image.selected && !image.decomposition) return { image, styleConfirmed, requiresHumanSelection: false,
        ...(image.pageId === firstPage && image.target.kind === "visualMaster" ? {
          nextForAuthorizedWholeCourse: { tool: "courseware_scene_generate_remaining", arguments: {} },
        } : {}) };
      if (image.manualSelection && !image.selected) {
        if (!image.masterReviewed) return { image, styleConfirmed, requiresHumanSelection: true };
        if (image.pageId !== firstPage)
          return { image, styleConfirmed, requiresHumanSelection: false, nextTool: "courseware_scene_image_prepare",
            nextArgs: { planSha256: image.planSha256, pageId: image.pageId, target: { kind: "cleanPlate" }, referenceIntentId: image.intentId } };
      }
      if (image.pageId === firstPage && image.target.kind === "visualMaster") {
        if (!styleConfirmed) {
          const currentCover = sceneCoverCandidate(view.plan!, await images.list({ sessionId })); check();
          if (currentCover?.intentId !== image.intentId)
            throw new Error("Newer cover image exists; refresh the current cover from courseware_workflow_get");
        }
        return { image, styleConfirmed: false, requiresHumanSelection: true };
      }
      if (!styleConfirmed) return { image, styleConfirmed: false, requiresHumanSelection: false, waitingFor: "coverStyle" };
      const peers = (await images.list({ sessionId })).filter(row => row.current && row.planSha256 === image.planSha256 &&
        row.pageId === image.pageId); check();
      const master = peers.find(row => row.selected && row.target.kind === "visualMaster");
      if (image.decomposition && image.target.kind === "layer") {
        const parent = peers.find(row => row.target.kind === "cleanPlate" && image.intentId.startsWith(`${row.intentId}-layer-`));
        if (!parent) throw new Error("Saved decomposition not found; read the current workflow");
        return { image, styleConfirmed, nextTool: "courseware_scene_image_advance", nextArgs: { intentId: parent.intentId } };
      }
      const target = image.target;
      const sameTarget = peers.filter(row => row.target.kind === target.kind &&
        (target.kind !== "layer" || row.target.kind === "layer" && row.target.name === target.name));
      const previous = sameTarget.find(row => row.selected);
      const group = image.decomposition ? peers.filter(row => row.target.kind === "layer" &&
        (row.selected || row.intentId.startsWith(`${image.intentId}-layer-`))) : [];
      const decompositionNeedsRepair = image.decomposition && (master?.intentId !== image.referenceImage?.intentId ||
        !group.length || group.some(row => !row.selected || !row.intentId.startsWith(`${image.intentId}-layer-`)));
      if (previous?.intentId !== image.intentId || decompositionNeedsRepair) {
        const latest = sameTarget.filter(row => !image.decomposition || row.referenceImage?.intentId === image.referenceImage?.intentId).at(-1);
        if (previous?.intentId !== image.intentId && latest?.intentId !== image.intentId)
          throw new Error(`Newer scene asset exists; advance the latest saved intent ${latest?.intentId ?? ""}`);
        if (image.decomposition && !master) throw new Error("Select the page master before adopting its layers");
        const selected = await images.adopt({ sessionId, intentId: image.intentId, expectedSelectedIntentId: previous?.intentId ?? null,
          ...(image.decomposition && master ? { expectedMasterIntentId: master.intentId } : {}) }, canDispatch); check();
        image = selected.find(row => row.intentId === image.intentId) ?? image;
      }
      if (image.target.kind === "visualMaster" && image.masterReviewed && !image.selected)
        return { image, styleConfirmed, requiresHumanSelection: false, nextTool: "courseware_scene_image_prepare",
          nextArgs: { planSha256: image.planSha256, pageId: image.pageId, target: { kind: "cleanPlate" }, referenceIntentId: image.intentId } };
      return { image, styleConfirmed, requiresHumanSelection: false };
    };
    if (name === "courseware_scene_image_prepare") {
      canGenerate(input.pageId, input.target);
      if (record(input.target) && ["cleanPlate", "layer"].includes(String(input.target.kind)) && input.referenceIntentId === undefined) {
        const master = rows.filter(row => row.current && (row.selected || row.masterReviewed) && row.asset && row.planSha256 === input.planSha256 &&
          row.pageId === input.pageId && row.target.kind === "visualMaster").at(-1);
        if (!master) throw new Error("COURSEWARE_SCENE_IMAGE_REFERENCE_CHANGED: review the page master before preparing layers");
        input.referenceIntentId = master.intentId;
      }
      const image = await images.prepare({ ...input, sessionId }); check();
      const submitted = image.phase === "prepared" ? await submitImage(image) :
        await images.status({ sessionId, intentId: image.intentId });
      check();
      return finishImage(submitted);
    }
    if (name === "courseware_scene_generate_remaining") {
      if (Object.keys(input).length) throw new Error("Use the currently selected cover");
      const selected = (await images.list({ sessionId })).filter(image => image.current && image.selected &&
        image.planSha256 === view.plan!.sha256 && image.pageId === firstPage && image.target.kind === "visualMaster");
      check();
      if (selected.length !== 1) throw new Error("Confirm the current first-page visual master before generating all scene images");
      return this.execute(sessionId, "courseware_scene_image_advance", { intentId: selected[0].intentId, generateRemaining: true }, canDispatch);
    }
    if (name === "courseware_scene_image_refresh" || name === "courseware_scene_image_advance") {
      if (input.intentId === undefined && !input.generatePrepared && !input.retryFailed) {
        const current = rows.filter(row => row.current && row.planSha256 === view.plan!.sha256);
        const candidates = input.generateRemaining === true ? current.filter(row => row.selected && row.asset &&
          row.pageId === firstPage && row.target.kind === "visualMaster") : current;
        if (candidates.length !== 1) throw new Error(input.generateRemaining === true
          ? "COURSEWARE_INVALID_REFRESH: Confirm one current first-page cover in the image preview before continuing the whole course."
          : "COURSEWARE_INVALID_REFRESH: Specify the original intentId from courseware_workflow_get; no unique current image matches.");
        input.intentId = candidates[0].intentId;
      }
      if (typeof input.intentId !== "string" || !input.intentId.trim() || Object.keys(input).some(key => !["intentId", "generatePrepared", "waitForUpdate", "retryFailed", "generateRemaining", "model"].includes(key)) ||
          [input.generatePrepared, input.waitForUpdate, input.retryFailed, input.generateRemaining].some(value => value !== undefined && typeof value !== "boolean") ||
          input.retryFailed === true && input.generatePrepared === true ||
          input.model !== undefined && (input.retryFailed !== true || typeof input.model !== "string" || !/^[\w.-]{1,128}$/u.test(input.model)) ||
          input.generateRemaining === true && [input.retryFailed, input.generatePrepared, input.waitForUpdate].some(value => value === true)) throw new Error("COURSEWARE_INVALID_REFRESH: Invalid image refresh arguments. generateRemaining:true requires intentId alone; generatePrepared and retryFailed cannot both be true");
      if (name === "courseware_scene_image_refresh") {
        if (Object.keys(input).some(key => key !== "intentId" && key !== "waitForUpdate")) throw new Error("Use courseware_scene_image_advance to advance this image");
        let image = rows.find(row => row.current && row.intentId === input.intentId);
        if (!image) throw new Error("No current saved image matches the intent; use the full intentId returned by courseware_workflow_get");
        if (input.waitForUpdate === true && !image.asset && image.phase !== "prepared") {
          image = await images.status({sessionId,intentId:image.intentId}); check();
          image = await waitForImage(image);
          if (!image.current || image.planSha256 !== view.plan.sha256) throw new Error("Scene plan changed; read the current workflow");
        }
        if (!styleConfirmed && image.asset && image.pageId === firstPage && image.target.kind === "visualMaster" &&
            sceneCoverCandidate(view.plan, rows)?.intentId !== image.intentId) throw new Error("Newer cover image exists; refresh the current cover");
        return { image, styleConfirmed, ...(image.task?.state === "ready" && !image.asset ? {nextTool:"courseware_scene_image_advance",nextArgs:{intentId:image.intentId}} : {}), requiresGeneration: image.phase === "prepared", requiresHumanSelection: !!image.asset && !image.selected && (image.manualSelection && !image.masterReviewed || !styleConfirmed && image.pageId === firstPage),
          pageProgress: view.pageProgress ?? [] };
      }
      if (!rows.some(row => row.current && row.intentId === input.intentId))
        throw new Error("No current saved image matches the intent; use the full intentId returned by courseware_workflow_get");
      let image = await images.status({ intentId: input.intentId, sessionId }); check();
      if (input.generateRemaining === true) {
        if (!styleConfirmed || !image.current || !image.selected || !image.asset || image.planSha256 !== view.plan.sha256 ||
            image.pageId !== firstPage || image.target.kind !== "visualMaster")
          throw new Error("Confirm the current first-page visual master before generating all scene images");
        if (this.imagePipelines.has(sessionId)) throw new Error("Scene image pipeline is already running for this Chat");
        this.imagePipelines.add(sessionId);
        const coverIntentId = image.intentId, coverSha256 = image.asset.sha256;
        try {
          const currentImages = async () => {
            const latest = await this.read(sessionId, canDispatch); check();
            if (latest.plan?.sha256 !== view.plan!.sha256 || latest.plan.approvedSha256 !== view.plan!.sha256 || latest.task?.generated)
              throw new Error("Scene plan changed; read the current workflow");
            const current = await images.list({ sessionId }); check();
            if (!current.some(row => row.intentId === coverIntentId && row.current && row.selected && row.asset?.sha256 === coverSha256))
              throw new Error("First-page style selection changed; read the current workflow");
            return current;
          };
          const pipeline = await runSceneImagePipeline(view.plan, {
            check, images: currentImages,
            execute: async (operation, parameters) => {
              await currentImages();
              return await this.execute(sessionId, operation, parameters, canDispatch) as { image: CoursewareSceneImageView };
            },
          });
          return { image, styleConfirmed: true, requiresHumanSelection: false, pipeline };
        } finally { this.imagePipelines.delete(sessionId); }
      }
      if (input.retryFailed === true && !image.asset && image.task?.state !== "ready") {
        if (!image.current || image.planSha256 !== view.plan.sha256) throw new Error("Scene plan changed; read the current workflow");
        canGenerate(image.pageId, image.target);
        image = await images.retry({ intentId: input.intentId, sessionId, ...(input.model === undefined ? {} : { model: input.model }) }); check();
        image = image.phase === "prepared" ? await submitImage(image) :
          await images.status({ sessionId, intentId: image.intentId });
        check();
      }
      if (input.waitForUpdate === true) image = await waitForImage(image);
      if (!image.current || image.planSha256 !== view.plan.sha256) throw new Error("Scene plan changed; read the current workflow");
      if (input.generatePrepared === true && image.phase === "prepared") {
        canGenerate(image.pageId, image.target);
        image = await submitImage(image); check();
      }
      return finishImage(image);
    }
    if (name === "courseware_scene_compile") {
      if (Object.keys(input).some(key => !["planSha256", "continueTeaching"].includes(key)) || input.planSha256 !== view.plan.sha256 ||
          input.continueTeaching !== undefined && typeof input.continueTeaching !== "boolean")
        throw new Error("Scene plan changed; read the current workflow");
      if (this.compiling) throw new Error("Courseware compilation is already running");
      this.compiling = true;
      this.compilation = { sessionId, planSha256: view.plan.sha256, state: "running" };
      try {
        const result = await new CoursewareSceneGeneration(images, this.generation).generate({ planSha256: input.planSha256, sessionId });
        check();
        if (!result.path) {
          const saved = await this.read(sessionId, canDispatch);
          check();
          if (!saved.task?.canonicalProjectId || !saved.task.generated) throw new Error("Compilation returned no saved editable courseware");
          return { generated: true, openClassroomRequired: true, canonicalProjectId: saved.task.canonicalProjectId };
        }
        return { generated: true, path: result.path, sourceSha256: result.sha256, openEditorRequired: false, ...(input.continueTeaching!==false ? await this.teachingStart(1,canDispatch,!!view.task?.scriptPages,view.task?.educationContext) : {}) };
      } catch (error) {
        this.compilation = { sessionId, planSha256: view.plan.sha256,
          state: !canDispatch() || /CANCELLED|cancelled|turn ended/.test(String(error)) ? "stopped" : "failed", message: String(error) };
        throw error;
      } finally { this.compiling = false; if (this.compilation?.state === "running") this.compilation = undefined; }
    }
    throw new Error("Unsupported courseware workflow tool");
  }
}
