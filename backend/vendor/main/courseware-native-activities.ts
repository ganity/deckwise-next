import { createHash } from "node:crypto";
import { isCoursewareQuestionResponse, isCoursewareInteractionCheckpoint, type CoursewareQuestionResponse, type CoursewareTeachingView } from "@pi-desktop/shared";
import { parseMaicClassroom } from "@pi-desktop/courseware-runtime/node";
import { coursewareAuthoringUrl } from "./courseware-runtime";
import type { CoursewareTeachingCoordinator } from "./courseware-teaching";

export function mappedQuiz(kind: "quiz" | "checkpoint", id: string, question: string,
  response: CoursewareQuestionResponse, referenceAnswer: { summary: string; keyPoints: string[] }) {
  const objective = ["single", "multiple", "judge"].includes(response.kind);
  if (kind === "checkpoint") {
    if (objective) throw new Error("Objective questions require an independent Quiz page");
    return undefined;
  }
  if (!objective && response.kind !== "short_answer") throw new Error("Teacher-led activities require a checkpoint page");
  if (response.options.length > 4) throw new Error("Quiz supports at most four answer options");
  const keys = response.kind === "judge" ? ["T", "F"] : ["A", "B", "C", "D"];
  return { type: "quiz" as const, interactionMode: "classroom_instant_feedback" as const,
    questions: [{ id, type: response.kind, question, options: response.options.map((label, index) => ({ value: keys[index], label })),
      answer: response.kind === "short_answer" ? [referenceAnswer.summary] : response.answerIndices.map(index => keys[index]),
      analysis: referenceAnswer.summary, referenceAnswer: referenceAnswer.summary, keyPoints: referenceAnswer.keyPoints }] };
}

/** Reconcile an explicitly mapped plan activity through existing assessment projection/history. */
export async function insertNativeActivity(input: {
  teaching: Pick<CoursewareTeachingCoordinator, "native">; view: CoursewareTeachingView; args: Record<string, unknown>; check(): void; review?(data: unknown): Promise<void>;
}) {
  const { view, args } = input;
  const plan = view.enrichment?.plan;
  const unit = plan?.units.find(u => u.id === args.unitId);
  if (!unit || unit.kind === "teaching" || !view.enrichment || view.enrichmentCapabilities?.version !== 1 ||
      typeof args.apply !== "boolean" || typeof args.afterPageId !== "string") throw new Error("Bind a real lesson-plan activity before inserting its page. Read enrichment.plan.units in courseware_narration_context and use its exact Quiz/checkpoint unitId. If no plan exists, map the user's explicitly supplied activity requirements as inline lessonPlan.text/units with courseware_narration_import (preview then apply), or use courseware_narration_plan for an actual attachment. A separate attachment is not required for user-supplied inline requirements. Preserve the requested response.kind and current pages; never invent source text");
  const matches = view.project.pages.flatMap(p => p.actions.filter(a => a.id === unit.activityId).map(action => ({ page: p, action })));
  if (matches.length === 1 && unit.pageIds.includes(matches[0].page.pageId))
    return { applied: args.apply, saved: args.apply, reused: true, pageId: matches[0].page.pageId, activityId: unit.activityId };
  if (matches.length || unit.activityId) throw new Error("Existing activity binding is ambiguous or missing; reconcile it explicitly before inserting another page");
  const after = view.project.pages.findIndex(p => p.pageId === args.afterPageId);
  if (after < 0 || view.project.pages[after].locked || view.project.pages.length >= 100 || view.readOnly) throw new Error("Activity insertion target is unavailable");
  input.check();
  const capture = (await input.teaching.native("narration-context", {}, after + 1))?.value as {
    view: CoursewareTeachingView; editor: { editGeneration: number }; text: string; evidence: { width: number; height: number };
  } | undefined;
  input.check();
  if (!capture || JSON.stringify(capture.view.project) !== JSON.stringify(view.project)) throw new Error("Native activity target changed");
  const sourceIds = unit.pageIds.length ? unit.pageIds : [args.afterPageId];
  const sourceText: string[] = [], savedNarration: unknown[] = [];
  for (const pageId of sourceIds) {
    const index = view.project.pages.findIndex(page => page.pageId === pageId);
    if (index < 0) throw new Error("Mapped activity source page is unavailable");
    const source = index === after ? capture :
      (await input.teaching.native("narration-context", {}, index + 1))?.value as typeof capture;
    input.check();
    if (!source || JSON.stringify(source.view.project) !== JSON.stringify(view.project)) throw new Error("Native activity source changed");
    sourceText.push(source.text);
    savedNarration.push(...view.project.pages[index].actions.filter(action => action.type === "speech").map(action => action.text));
  }
  if (typeof args.question !== "string" || !args.question.trim() || args.question.length > 160) throw new Error("question must be 1-160 characters; retain the requested response.kind");
  if (!isCoursewareQuestionResponse(args.response)) throw new Error("Invalid response: short_answer/discussion/practice/pbl require options:[] and answerIndices:[]; never change the requested kind to repair these fields");
  const referenceEvidence = args.referenceEvidence === undefined ? unit.evidence : args.referenceEvidence;
  if (typeof referenceEvidence !== "string" || !referenceEvidence.trim() || referenceEvidence.length > 4000 ||
      ![...sourceText, ...savedNarration.filter((text): text is string => typeof text === "string"), unit.evidence].some(text => text.includes(referenceEvidence)))
    throw new Error(`referenceEvidence must be one exact source quote, not concatenated or paraphrased text. Accepted unit evidence: ${unit.evidence}. Keep response.kind unchanged`);
  const suppliedAnswer = args.referenceAnswer;
  if (suppliedAnswer !== undefined && (!suppliedAnswer || typeof suppliedAnswer !== "object" || Array.isArray(suppliedAnswer) ||
      typeof Reflect.get(suppliedAnswer, "summary") !== "string" || !Reflect.get(suppliedAnswer, "summary").trim() || Reflect.get(suppliedAnswer, "summary").length > 4000 ||
      !Array.isArray(Reflect.get(suppliedAnswer, "keyPoints")) || Reflect.get(suppliedAnswer, "keyPoints").length > 20 ||
      Reflect.get(suppliedAnswer, "keyPoints").some((v: unknown) => typeof v !== "string" || !v.trim() || v.length > 1000))) throw new Error("Invalid referenceAnswer summary/keyPoints");
  const normalize = (text: string) => text.replace(/[\s\p{P}]/gu, "").toLocaleLowerCase();
  const assessmentIds = new Set(plan!.units.filter(u => u.kind !== "teaching" && u.activityId).flatMap(u => u.pageIds));
  const duplicates = view.project.pages.filter(page => assessmentIds.has(page.pageId)).flatMap(page => page.actions.flatMap(action =>
    action.type === "interaction_checkpoint" && typeof action.question === "string" && normalize(action.question) === normalize(String(args.question))
      ? [{ pageId: page.pageId, activityId: String(action.id), question: action.question }] : []));
  if (duplicates.length) return { applied: false, saved: false, requiresMapping: true, duplicateCandidates: duplicates };
  const response = args.response;
  if (["short_answer", "discussion", "practice", "pbl"].includes(args.response.kind) && suppliedAnswer === undefined)
    throw new Error("Supply referenceAnswer:{summary,keyPoints} answering the actual activity question, including the requested example. referenceEvidence proves the source; it is not the answer. Keep response.kind unchanged");
  const selectedAnswers = response.answerIndices.map(index => response.options[index]);
  const referenceAnswer = suppliedAnswer as { summary: string; keyPoints: string[] } | undefined ?? { summary: selectedAnswers.join("; "), keyPoints: selectedAnswers };
  const identity = createHash("sha256").update(plan!.sha256 + ":" + unit.id).digest("hex").slice(0, 40);
  const pageId = `activity-${identity}`, activityId = `question-${identity}`;
  const quiz = mappedQuiz(unit.kind, activityId, args.question, response, referenceAnswer);
  if (!input.review) for (const i of response.answerIndices) if (!referenceEvidence.toLocaleLowerCase().includes(response.options[i].toLocaleLowerCase()))
    throw new Error("The selected answer is not backed by the supplied exact evidence");
  await input.review?.({ activityTitle: unit.title, question: args.question, response, referenceAnswer, referenceEvidence,
    activityPage: { independent: true, visibleText: [args.question, ...response.options] },
    pageText: sourceText.join("\n"), savedNarration,
    planEvidence: unit.evidence });
  input.check();
  const checkpoint = { id: activityId, type: "interaction_checkpoint", checkpointId: activityId, checkpointKind: "chapter_summary",
    chapterId: pageId, chapterTitle: args.question, question: args.question, response,
    referenceAnswer,
    context: { chapterSummary: unit.title, sourceSceneIds: [args.afterPageId] } };
  if (!isCoursewareInteractionCheckpoint(checkpoint)) throw new Error("Invalid checkpoint content");
  const width = capture.evidence.width, height = capture.evidence.height;
  if (![width, height].every(n => Number.isFinite(n) && n > 0)) throw new Error("Native canvas dimensions are unavailable");
  const canvas = { width: 1000, height: height / width * 1000 };
  const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const { response: _localResponse, ...maicCheckpoint } = checkpoint;
  const classroom = parseMaicClassroom({ id: view.project.projectId, createdAt: new Date(0).toISOString(),
    stage: { id: view.project.projectId, name: view.project.title, createdAt: 0, updatedAt: 0 },
    scenes: [{ id: pageId, stageId: view.project.projectId, order: 0, title: args.question, type: quiz ? "quiz" : "slide",
      content: quiz ?? { type: "slide", canvas: { id: pageId, viewportSize: canvas.width, viewportRatio: canvas.height / canvas.width,
        theme: { backgroundColor: "#FFFFFF", themeColors: ["#3B82F6"], fontColor: "#111827", fontName: "Noto Sans SC" }, elements: [{ id: `${pageId}_question`, type: "text",
        left: 80, top: canvas.height * .2, width: 840, height: canvas.height * .5, content: `<p style="font-size:32px">${escape(args.question)}</p>`,
        defaultFontName: "Noto Sans SC", defaultColor: "#111827" }] } }, actions: quiz ? [] : [maicCheckpoint] }] });
  const url = coursewareAuthoringUrl();
  if (!url) throw new Error("Assessment authoring module is unavailable");
  const authoring = await import(/* @vite-ignore */ url) as typeof import("@pi-desktop/courseware-runtime/authoring");
  const projection = authoring.assessmentPptxScene(classroom.scenes[0], `sha256:${view.project.source.sha256}`, canvas);
  const enrichment = structuredClone(view.enrichment);
  const mapped = enrichment.plan!.units.find(u => u.id === unit.id)!;
  mapped.pageIds = [pageId]; mapped.activityId = activityId;
  const actions = [checkpoint];
  if (!args.apply) return { applied: false, saved: false, preview: true, pageId, activityId, afterPageId: args.afterPageId, question: args.question, response, referenceAnswer };
  input.check();
  const latest = (await input.teaching.native("open", {}, after + 1))?.value as CoursewareTeachingView | undefined;
  if (!latest || JSON.stringify(latest.project) !== JSON.stringify(view.project) || JSON.stringify(latest.enrichment) !== JSON.stringify(view.enrichment)) throw new Error("Activity mapping changed during preparation");
  const result = await input.teaching.native("assessment-insert", { viewId: capture.view.viewId,
    expectedTeachingRevision: view.project.teachingRevision, expectedEditGeneration: capture.editor.editGeneration,
    pageId, actions, enrichment, projection, ...(quiz ? { quiz } : {}) }, after + 1);
  input.check();
  const inserted = result?.value as CoursewareTeachingView | undefined;
  if (inserted?.pageId !== pageId || !inserted.project.pages[after + 1]?.actions.some(action => action.id === activityId))
    throw new Error("Activity insertion outcome unavailable; reread context before retrying");
  return { applied: true, saved: false, pageId, activityId };
}
