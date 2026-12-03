import { createHash } from "node:crypto";
import { canonicalJson } from "@pi-desktop/courseware-runtime/node";
import { isCoursewareEnrichment, parseCoursewareScript, inspectCoursewareEnrichment,
  type CoursewareEnrichment, type CoursewareTeachingView, type PptEditorContext } from "@pi-desktop/shared";
import type { CoursewareSavedNarration } from "./courseware-saved-narration";
import type { NarrationComplete } from "./courseware-candidates";
import { hasEmbeddedTeaching, readNativeTeachingPackage } from "./courseware-native-package";
import { sceneTeachingForPage } from "./courseware-scene-object-view";
import { generationEducationContext } from "./courseware-narration-batch";
import { planNativeLesson, type NativeLessonPage } from "../agent-runtime/courseware/native-lesson-planning";

export type NativeMaterials = {
  apply: boolean;
  script?: { text: string; policy: "preserve" | "revise" | "generate-missing";
    assignments?: Array<{ segmentId: string; pageId: string }>; silentPageIds?: string[] };
  lessonPlan?: { text: string; units: NonNullable<CoursewareEnrichment["plan"]>["units"] };
};
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
type LessonPlanner = { complete: NarrationComplete; previews: Map<string, Awaited<ReturnType<typeof planNativeLesson>>> };

/** Deterministic material adoption; never calls a model or creates speech to fill gaps. */
function prepareMaterials(materials: NativeMaterials, view: Pick<CoursewareTeachingView, "project" | "enrichment">) {
  if (!materials.script && !materials.lessonPlan) throw new Error("Select a script or lesson plan");
  const enrichment: CoursewareEnrichment = structuredClone(view.enrichment ?? {
    schemaVersion: "deckwise-teaching-enrichment/1",
    originalPages: view.project.pages.map((p, index) => ({ pageId: p.pageId, pageNumber: index + 1 })),
  });
  const pages = structuredClone(view.project.pages);
  const changes = new Set<string>();
  if (materials.script) {
    const source = materials.script;
    const segments = parseCoursewareScript(source.text);
    const assignments = source.assignments ?? [];
    if (!Array.isArray(assignments)) throw new Error("script.assignments must be an array of segment-to-page mappings");
    const assigned = new Set<string>();
    for (const [index, item] of assignments.entries()) {
      const field = `script.assignments[${index}]`;
      if (!item || typeof item !== "object") throw new Error(`${field} requires segmentId and pageId`);
      if (!segments.some(s => s.id === item.segmentId)) throw new Error(`${field}.segmentId: unknown segment ${item.segmentId}; use a segment from this script preview`);
      if (assigned.has(item.segmentId)) throw new Error(`${field}.segmentId: duplicate assignment for ${item.segmentId}; keep one mapping`);
      if (!pages.some(p => p.pageId === item.pageId)) throw new Error(`${field}.pageId: page ${item.pageId} is unavailable for segment ${item.segmentId}; read current page IDs`);
      assigned.add(item.segmentId);
    }
    const digest = hash(source.text);
    for (const segment of segments) {
      const labelled = enrichment.originalPages.find(p => p.pageNumber === segment.sourcePageNumber)?.pageId;
      const explicit = assignments.find(a => a.segmentId === segment.id)?.pageId;
      if (explicit && labelled && explicit !== labelled) throw new Error(`Script assignment contradicts its original page label: segment ${segment.id} belongs to page ${labelled}, received ${explicit}`);
      const pageId = labelled ?? explicit;
      if (pageId && pages.some(p => p.pageId === pageId)) {
        segment.pageId = pageId;
        segment.actionId = `script-${hash(digest + segment.id).slice(0, 40)}`;
      }
    }
    // Explicit anchors constrain unlabelled paragraphs. A unique remaining page is deterministic.
    for (let i = 0; i < segments.length; i++) {
      if (segments[i].pageId || segments[i].sourcePageNumber !== undefined) continue;
      const before = segments.slice(0, i).findLast(s => s.pageId)?.pageId;
      const after = segments.slice(i + 1).find(s => s.pageId)?.pageId;
      const start = enrichment.originalPages.findIndex(p => p.pageId === before);
      const end = after ? enrichment.originalPages.findIndex(p => p.pageId === after) : enrichment.originalPages.length - 1;
      const candidates = enrichment.originalPages.filter((p, index) => index >= Math.max(0, start) && index <= end && pages.some(page => page.pageId === p.pageId));
      if (candidates.length === 1) {
        segments[i].pageId = candidates[0].pageId;
        segments[i].actionId = `script-${hash(digest + segments[i].id).slice(0, 40)}`;
      }
    }
    let previousPage = -1;
    for (const segment of segments.filter(s => s.pageId)) {
      const position = enrichment.originalPages.findIndex(p => p.pageId === segment.pageId);
      if (position < 0 || position < previousPage) throw new Error(`Script assignments are out of original page order at ${segment.id} (page ${segment.pageId}); correct this mapping`);
      previousPage = position;
    }
    const silentPageIds = source.silentPageIds ?? [];
    if (!Array.isArray(silentPageIds)) throw new Error("script.silentPageIds must be an array");
    for (const [i, id] of silentPageIds.entries()) {
      if (!pages.some(p => p.pageId === id)) throw new Error(`script.silentPageIds[${i}]: page ${id} is unavailable`);
      if (silentPageIds.indexOf(id) !== i || segments.some(s => s.pageId === id)) throw new Error(`script.silentPageIds[${i}]: page ${id} must be unique and have no assigned speech`);
    }
    if (!["preserve", "revise", "generate-missing"].includes(source.policy)) throw new Error("script.policy must be preserve, revise or generate-missing");
    enrichment.script = { sha256: digest, policy: source.policy, segments, silentPageIds };
    for (const page of pages) {
      const selected = segments.filter(s => s.pageId === page.pageId);
      if (!selected.length && !silentPageIds.includes(page.pageId)) continue;
      const savedSpeech = page.actions.filter(a => a.type === "speech");
      if (selected.length === savedSpeech.length && selected.every((segment, index) => segment.text === savedSpeech[index].text)) {
        selected.forEach((segment, index) => { segment.actionId = String(savedSpeech[index].id); });
        continue;
      }
      if (page.locked) throw new Error(`Script target ${page.pageId} is manually locked; inspect the saved page before applying its script`);
      const used = new Set<string>();
      const speeches = selected.map(s => {
        const matching = page.actions.filter(a => a.type === "speech" && a.text === s.text && !used.has(String(a.id)));
        const existing = matching.find(a => a.id === s.actionId) ?? (matching.length === 1 ? matching[0] : undefined);
        if (existing) { s.actionId = String(existing.id); used.add(s.actionId); }
        return existing ?? { id: s.actionId!, type: "speech", text: s.text, source: "external" };
      });
      // Preserve media, checkpoints and native animations at their original timeline positions.
      let cursor = 0;
      const oldCount = savedSpeech.length;
      const actions = page.actions.flatMap(a => {
        if (a.type !== "speech") return [a];
        const replacement = speeches[cursor++];
        const extra = cursor === oldCount ? speeches.slice(cursor) : [];
        return [...(replacement ? [replacement] : []), ...extra];
      });
      if (!oldCount) actions.unshift(...speeches);
      if (JSON.stringify(page.actions) !== JSON.stringify(actions)) { page.actions = actions; changes.add(page.pageId); }
    }
  }
  if (materials.lessonPlan) {
    const plan = materials.lessonPlan;
    if (typeof plan.text !== "string" || !plan.text.trim() || plan.text.length > 500000) throw new Error("lessonPlan.text must contain 1-500000 characters of source text");
    if (!Array.isArray(plan.units) || !plan.units.length || plan.units.length > 100) throw new Error("lessonPlan.units must contain 1-100 units");
    const unitIds = new Set<string>();
    for (const [index, unit] of plan.units.entries()) {
      const field = `lessonPlan.units[${index}]`;
      if (!unit || typeof unit.id !== "string" || !/^[\w.-]{1,128}$/u.test(unit.id) || unitIds.has(unit.id)) throw new Error(`${field}.id must be a unique unit identifier`);
      unitIds.add(unit.id);
      if (typeof unit.title !== "string" || !unit.title.trim() || unit.title.length > 200) throw new Error(`${field}.title must contain 1-200 characters`);
      if (!["teaching", "quiz", "checkpoint"].includes(unit.kind)) throw new Error(`${field}.kind must be teaching, quiz or checkpoint`);
      if (!unit || typeof unit.evidence !== "string" || !unit.evidence.trim() || !plan.text.includes(unit.evidence)) throw new Error(`${field}.evidence: quote the exact source passage for this unit`);
      if (!Array.isArray(unit.pageIds) || new Set(unit.pageIds).size !== unit.pageIds.length) throw new Error(`${field}.pageIds must be an array of unique current page IDs`);
      for (const id of unit.pageIds) if (!pages.some(p => p.pageId === id)) throw new Error(`${field}.pageIds: page ${id} is unavailable; update this unit using current page IDs`);
    }
    enrichment.plan = { sha256: hash(plan.text), units: structuredClone(plan.units) };
  }
  if (!isCoursewareEnrichment(enrichment)) throw new Error("Invalid teaching material policy or mapping");
  const unmatchedSegments = enrichment.script?.segments.filter(segment => !segment.pageId)
    .map(({ id, sourceLine }) => ({ id, sourceLine })) ?? [];
  if (materials.apply && materials.script?.policy === "generate-missing" && unmatchedSegments.length)
    throw new Error(`请先核对未匹配讲解词并确认对应页码（原稿第 ${unmatchedSegments.map(segment => segment.sourceLine).join("、")} 行）。`);
  const coverage = inspectCoursewareEnrichment(enrichment, pages);
  const edits = pages.filter(page => changes.has(page.pageId)).map(({ pageId, actions }) => ({ pageId, actions }));
  const conflicts = view.project.pages.filter(page => {
    const proposed = edits.find(edit => edit.pageId === page.pageId)?.actions.filter(action => action.type === "speech");
    return proposed && page.actions.filter(action => action.type === "speech")
      .some((action, index) => canonicalJson(action) !== canonicalJson(proposed[index] ?? null));
  }).map(page => page.pageId);
  return { enrichment, coverage, pages: edits, conflicts, unmatchedSegments };
}

async function prepareMaterialRequest(value: Record<string, unknown>, view: Pick<CoursewareTeachingView, "project" | "enrichment">,
  read: (id: string) => Promise<{ text: string }>, verifyInline: (text: string) => Promise<boolean>,
  check: () => void | Promise<void>, evidence: (pageNumber: number) => Promise<{ text: string; notes?: string; teaching?: unknown }>, plan?: LessonPlanner,
  generationEducation?: CoursewareTeachingView["project"]["educationContext"]) {
  if (Object.keys(value).some(key => !["sourceSha256", "apply", "script", "lessonPlan"].includes(key) && !(plan && key === "instruction")) ||
      typeof value.apply !== "boolean" || value.instruction !== undefined && (typeof value.instruction !== "string" || value.instruction.length > 8000))
    throw new Error("Invalid material request");
  const resolve = async (source: unknown, fields: string[]) => {
    if (source === undefined) return;
    if (!source || typeof source !== "object" || Array.isArray(source) ||
        Object.keys(source).some(key => ![...fields, "text", "sourceId"].includes(key)))
      throw new Error("Invalid material source");
    const { text, sourceId, ...input } = source as Record<string, unknown>;
    if (typeof sourceId === "string" && /^[a-f0-9]{64}$/.test(sourceId) && text === undefined) {
      return { ...input, ...(await read(sourceId)) };
    }
    if (sourceId === undefined && typeof text === "string" && text.trim() && text.length <= 500000 && await verifyInline(text))
      return { ...input, text };
    throw new Error("Use an attached source ID or quote the user-provided teaching material exactly");
  };
  const script = await resolve(value.script, ["policy", "assignments", "silentPageIds"]) as NativeMaterials["script"];
  const lessonPlan = await resolve(value.lessonPlan, ["units"]) as NativeMaterials["lessonPlan"];
  if (plan) {
    if (!lessonPlan || typeof lessonPlan.text !== "string" || !lessonPlan.text.trim() || lessonPlan.text.length > 100000 ||
        value.script !== undefined || lessonPlan.units !== undefined) throw new Error("Select one saved lesson plan source");
    if (view.enrichment?.plan) {
      return { enrichment: view.enrichment, pages: [], reused: true as const, requiresExplicitReplacement: view.enrichment.plan.sha256 !== hash(lessonPlan.text),
        applied: false, saved: true, coverage: inspectCoursewareEnrichment(view.enrichment, view.project.pages) };
    }
    const { project } = view;
    const educationContext = generationEducationContext(project.educationContext, generationEducation);
    if (!project.pages.length || project.pages.length > 100) throw new Error("Lesson planning requires 1–100 real pages");
    const pages: NativeLessonPage[] = [];
    for (const [index, page] of project.pages.entries()) {
      const pageEvidence = await evidence(index + 1);
      pages.push({ pageId: page.pageId, pageNumber: index + 1, text: pageEvidence.text, notes: pageEvidence.notes ?? "", teaching: pageEvidence.teaching,
        activities: page.actions.flatMap(a => a.type === "interaction_checkpoint" && typeof a.question === "string"
          ? [{ id: String(a.id), question: a.question }] : []) });
    }
    await check();
    const instruction = String(value.instruction ?? "");
    const key = hash(canonicalJson([project.projectId, project.source, project.teachingRevision, educationContext ?? null,
      pages.map(page => ({ ...page, teaching: page.teaching ?? null })), hash(lessonPlan.text), instruction]));
    const reviewed = plan.previews.get(key);
    if (value.apply && !reviewed) throw new Error("请先预览当前课件和教案的匹配结果，再采用。");
    const signal = AbortSignal.timeout(180000);
    lessonPlan.units = reviewed ?? await planNativeLesson({ text: lessonPlan.text, pages, instruction, educationContext,
      complete: async (system, content) => {
        await check();
        return (await plan.complete({ system, messages: [{ role: "user", content }], maxOutputTokens: 16000, signal })).text;
      } });
    await check();
    const prepared = prepareMaterials({ apply: value.apply, lessonPlan }, view);
    if (!reviewed) {
      if (plan.previews.size >= 16) plan.previews.clear();
      plan.previews.set(key, structuredClone(lessonPlan.units));
    }
    return prepared;
  }
  return prepareMaterials({ apply: value.apply, script, lessonPlan }, view);
}

export async function importSavedMaterials(saved: CoursewareSavedNarration, sessionId: string, value: Record<string, unknown>,
  verifyInline: (text: string) => Promise<boolean>, canDispatch: () => boolean, plan?: LessonPlanner) {
  return saved.withSaved(sessionId, canDispatch, async ({ project, host, check, jobId, bytes, generationEducation }) => {
    if (value.sourceSha256 !== project.source.sha256) throw new Error("Read the current saved source before importing materials");
    const embedded = project.taskType === "import" ? await readNativeTeachingPackage(bytes) : undefined;
    if (hasEmbeddedTeaching(embedded, project))
      throw new Error("请打开已导入的 PPT，再预览或采用原生课件的讲解材料");
    const scope = { sessionId, projectId: project.projectId };
    const context = await host.call<{ enrichment?: CoursewareEnrichment }>("courseware.project.context", scope);
    const prepared = await prepareMaterialRequest(value, { project, enrichment: context.enrichment },
      sourceId => host.call("courseware.material.read", { sessionId, sourceId }), verifyInline, check,
      async pageNumber => {
        const [page, notes] = await Promise.all([
          host.call<{ text: string }>("courseware.pageText", { sessionId, jobId, pageNumber }),
          host.call<{ text: string }>("courseware.pageNotes", { sessionId, jobId, pageNumber }),
        ]);
        return { text: page.text, notes: notes.text, teaching: sceneTeachingForPage(context, project, project.pages[pageNumber - 1].pageId) };
      }, plan, generationEducation);
    if ("reused" in prepared) return prepared;
    const { pages, enrichment, coverage, unmatchedSegments } = prepared;
    const conflicts = project.taskType === "import" && enrichment.script?.policy === "generate-missing" ? prepared.conflicts : [];
    await check();
    if (!value.apply) return { preview: true, applied: false, saved: false, enrichment, coverage, unmatchedSegments, conflicts };
    if (conflicts.length) throw new Error(`导入讲解与已有讲解或配音冲突（${conflicts.join(", ")}），请先核对这些页。`);
    if (!pages.length && context.enrichment && canonicalJson(enrichment) === canonicalJson(context.enrichment))
      return { applied: true, saved: true, reused: true, sourceSha256: project.source.sha256, teachingRevision: project.teachingRevision, enrichment, coverage, unmatchedSegments };
    const result = await host.call<{ project: typeof project }>("courseware.material.apply", { sessionId, input: {
      projectId: project.projectId, expectedSourceRevision: project.source.revision,
      expectedTeachingRevision: project.teachingRevision, enrichment, pages,
    } });
    await check();
    return { applied: true, saved: true, pages: pages.map(({ pageId }) => pageId), enrichment, coverage, unmatchedSegments,
      sourceSha256: result.project.source.sha256, teachingRevision: result.project.teachingRevision };
  });
}

/** Adopt materials into the document that actually owns the imported teaching. */
export async function importNativeMaterials(input: {
  value: Record<string, unknown>;
  native(operation: "narration-context" | "write", args: Record<string, unknown>, n: number): Promise<{ value: unknown } | undefined>;
  read(id: string): Promise<{ text: string }>;
  verifyInline(text: string): Promise<boolean>;
  check(): void;
  persist(): Promise<{ sha256: string }>;
  plan?: LessonPlanner;
  generationEducation?: CoursewareTeachingView["project"]["educationContext"];
}) {
  type Capture = { view: CoursewareTeachingView; editor: PptEditorContext; text: string; evidence?: { notes?: string } };
  const capture = async (n: number) => {
    input.check();
    const current = (await input.native("narration-context", {}, n))?.value as Capture | undefined;
    input.check();
    if (!current?.view?.project || !current.editor || current.editor.readOnly || current.view.readOnly ||
        current.view.enrichmentCapabilities?.version !== 1) throw new Error("当前编辑器无法保存原生讲解材料");
    return current;
  };
  const first = await capture(1);
  if (first.view.project.source.sha256 !== input.value.sourceSha256) throw new Error("课件已变化，请重新读取教学内容");
  let live = first.view.project;
  const sameOwner = (current: Capture) => (["sessionId", "projectId", "documentId"] as const).every(key => current.editor[key] === first.editor[key]);
  const sameDocument = (current: Capture) => {
    if (!sameOwner(current) || JSON.stringify(current.view.project) !== JSON.stringify(live))
      throw new Error("课件或讲解在导入过程中发生变化，请重新预览");
  };
  const prepared = await prepareMaterialRequest(input.value, first.view, input.read, input.verifyInline, input.check, async n => {
    const current = await capture(n);
    sameDocument(current);
    return { text: current.text, notes: current.evidence?.notes,
      teaching: current.view.teachingRequirements?.find(item => item.pageId === current.view.project.pages[n - 1].pageId)?.teaching };
  }, input.plan, input.generationEducation);
  if ("reused" in prepared) return prepared;
  const { enrichment, coverage, pages, conflicts, unmatchedSegments } = prepared;
  if (!input.value.apply) return { preview: true, applied: false, saved: false, enrichment, coverage, unmatchedSegments, conflicts, pages: pages.map(p => p.pageId) };
  if (conflicts.length) throw new Error(`导入讲解与已有讲解或配音冲突（${conflicts.join(", ")}），请在编辑器中确认并处理这些页。`);
  if (!pages.length && first.view.enrichment && canonicalJson(enrichment) === canonicalJson(first.view.enrichment))
    return { applied: true, saved: true, reused: true, sourceSha256: live.source.sha256, teachingRevision: live.teachingRevision, enrichment, coverage, unmatchedSegments };
  const metadataPage = live.pages.find(page => !page.locked);
  const edits = pages.length ? pages : metadataPage ? [metadataPage] : [];
  if (!edits.length) throw new Error("请解锁至少一个教学页再采用材料");
  const applied: string[] = [];
  const failures: Array<{ pageId: string; error: string }> = [];
  for (const { pageId, actions } of edits) {
    try {
      const n = live.pages.findIndex(page => page.pageId === pageId) + 1;
      const current = await capture(n);
      sameDocument(current);
      if (!applied.length && current.editor.editGeneration !== first.editor.editGeneration)
        throw new Error("PPT 在匹配材料后已编辑，请重新预览");
      let written: CoursewareTeachingView | undefined;
      try {
        written = (await input.native("write", { viewId: current.view.viewId,
          expectedTeachingRevision: live.teachingRevision, expectedEditGeneration: current.editor.editGeneration, actions, enrichment }, n))?.value as CoursewareTeachingView | undefined;
      } catch (error) {
        const reread = await capture(n);
        const expected = { ...live, pages: live.pages.map(page => page.pageId === pageId ? { ...page, actions } : page) };
        if (!sameOwner(reread) || canonicalJson(reread.view.enrichment) !== canonicalJson(enrichment) ||
            canonicalJson({ ...reread.view.project, teachingRevision: live.teachingRevision }) !== canonicalJson(expected)) throw error;
        written = reread.view;
      }
      input.check();
      if (!written || written.project.projectId !== live.projectId || written.pageId !== pageId)
        throw new Error("写入结果无法确认，请重新读取教学内容");
      live = written.project;
      applied.push(pageId);
    } catch (error) {
      if (!applied.length) throw error;
      failures.push({ pageId, error: String(error) });
      break;
    }
  }
  const receipt = await input.persist();
  return { applied: true, saved: failures.length === 0, pages: applied, failures, enrichment,
    coverage: inspectCoursewareEnrichment(enrichment, live.pages), unmatchedSegments,
    sourceSha256: receipt.sha256, teachingRevision: live.teachingRevision };
}
