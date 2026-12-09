import { contentReviewCodes, contentReviewRule } from "../../courseware-content-policy";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type, type TObject, type TSchema } from "typebox";
import { Check } from "typebox/value";
import { isLocatedCoursewareIssue, isCoursewareStory, coursewareStorySchema } from "@pi-desktop/shared";
import { CoursewareWorkflowError } from "./courseware-workflow-recovery.js";
import { coursewarePresentationDefinition, coursewarePresentationPrepareDefinition, normalizePresentationArguments } from "./courseware-presentation-tool";

type Host = { call<T>(method: string, params: unknown): Promise<T> };
const id = Type.String({ minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9._-]+$" });
const hash = Type.String({ pattern: "^[a-f0-9]{64}$" });
const documentHash = Type.String({ pattern: "^[a-f0-9]{64}$", description: "Current saved PPTX sourceSha256 from narration/media context. Not a material sourceId or planSha256. Reread context after a save." });
const shortText = () => Type.Optional(Type.String({ maxLength: 500 }));
const education = Type.Object({ schoolStage: shortText(), grade: shortText(), subject: shortText(),
  customSubjectName: shortText(), textbookVersion: shortText(), chapter: shortText(), lessonType: shortText(), visualStyle: shortText(),
  fullEnglishTeaching: Type.Optional(Type.Boolean()), bodyPageLimit: Type.Optional(Type.Integer({ minimum: 1, maximum: 30 })) }, { additionalProperties: false });
const pageNumbers = Type.Array(Type.Integer({ minimum: 1, maximum: 100 }), { minItems: 1, maxItems: 100, uniqueItems: true });
// Some providers discover arguments at the root, while validation still checks the exact branch.
function mediaParameters(branches: TObject[]) {
  const alternatives = new Map<string, Map<string, TSchema>>();
  for (const branch of branches) {
    for (const [name, schema] of Object.entries(branch.properties)) {
      const variants = alternatives.get(name) ?? new Map<string, TSchema>();
      variants.set(JSON.stringify(schema), schema);
      alternatives.set(name, variants);
    }
  }
  const properties = Object.fromEntries(Array.from(alternatives, ([name, variants]) => [
    name, variants.size === 1 ? [...variants.values()][0] : Type.Union([...variants.values()]),
  ]));
  const required = (branches[0].required ?? []).filter(name => branches.every(branch => branch.required?.includes(name)));
  return Type.Union(branches, { type: "object", properties, required });
}

const editPage = Type.Integer({minimum:1,maximum:100});
const editBinding = {operationId:id,pageNumber:editPage,pageId:id,projectId:id,sourceSha256:documentHash,teachingRevision:id};
const words = Type.String({minLength:1,maxLength:4000});
const attention = Type.Optional(Type.Object({
  type:Type.Union([Type.Literal("spotlight"),Type.Literal("highlight")]),
  objectIds:Type.Array(Type.String({minLength:1,maxLength:200}),{minItems:1,maxItems:200,uniqueItems:true}),
  animation:Type.Optional(Type.Union(["fadeIn","fadeOut","pulse","zoomIn","slideInLeft","slideInRight","gentleRotate"].map(effect=>Type.Literal(effect))))
},{additionalProperties:false}));
const draftSegment = Type.Union([words, Type.Object({text:words,attention},{additionalProperties:false})]);
const draftAudio = Type.Optional(Type.Object({model:id,voice:Type.Optional(Type.String({pattern:"^[A-Za-z0-9_-]{1,64}$"}))},{additionalProperties:false}));
const draftSegments = Type.Array(draftSegment,{minItems:1,maxItems:100});
export const definitions = [
  coursewarePresentationPrepareDefinition,
  coursewarePresentationDefinition,
  { name: "courseware_story_begin", label: "Start teaching story", parameters: Type.Object({ requestEvidence: Type.Optional(Type.String({ minLength: 1, maxLength: 8000 })) }, { additionalProperties: false }),
    description: "Only when the user explicitly asks to design a teaching story before making new courseware, enable the saved story stage for this Chat. Unless storyFirst is already enabled, requestEvidence must quote that exact user request. Do not use for imports, existing courseware or a request to generate pages directly. Then read courseware_workflow_get and save a complete story. This does not generate or approve courseware." },
  { name: "courseware_story_save", label: "Save teaching story draft", parameters: Type.Object({ expectedRevision: Type.Integer({ minimum: 0 }), story: coursewareStorySchema }, { additionalProperties: false }),
    description: "Save a complete teaching story for human review. Read current saved revision first. Infer teaching objectives, characters, connected events, learning activities from the user's topic and saved education settings; ask only for essential missing audience/topic. Each beat objective must exactly match one entry in objectives; beat ids are unique. Preserve user constraints and explicitly list inferred assumptions. Beats are not PPT pages. Revise only requested content. This saves a draft, never human approval. Stop for review after saving. On lost replies reread saved state before retrying. Once production is bound, retain the existing course and propose a new task for story redesign." },
  { name: "courseware_workflow_get", label: "Read courseware workflow", parameters: Type.Object({ listSettingImages: Type.Optional(Type.Literal(true)), visualSettingIds: Type.Optional(Type.Array(Type.String({ pattern: "^[a-f0-9]{64}$" }), { minItems: 1, maxItems: 20 })) }, { additionalProperties: false }),
    description: "Use listSettingImages:true to find attached image IDs or visualSettingIds to resolve PPT Master reference_images. Use {} to read the exact workspace.root, workspace.projectsDirectory and workspace.scenePlanPath. When plan is null, write the first draft directly to workspace.scenePlanPath. Read this Chat's saved task, teaching settings, current scene plan, approval, image models, jobs and exact missing assets. Read before continuing. styleConfirmed is the saved first-page style decision; pending decomposition never revokes it. requiresHumanSelection refers only to an unselected cover master. Unapproved plans require human review in the main Chat. After style approval, refresh the latest later-page replacement intent: verified results automatically replace that page's old selection and clear stale layer selections. Do not ask for another per-page confirmation. Handle image failures through saved workflow tools and report exact errors; do not inspect internal databases or application source unless the user explicitly requests application debugging. Never claim an operation completed from prose." },
  { name: "courseware_scene_plan_submit", label: "Validate scene plan for review", parameters: Type.Object({}, { additionalProperties: false }),
    description: "After writing this Chat's scene plan.json, submit it through the real plan validator. Resolve exact validation errors before claiming the draft is ready. JSON parsing or a file-write receipt is insufficient. Check every explicit user requirement, including exact song names and page placement, against the complete draft before submission. Read awaitingPlanApproval: true means human plan review is required; false means the current bytes are already approved. This tool never approves, compiles or purchases media. For a cover-only rendering correction, keep the approved plan unchanged and use courseware_scene_image_prepare instructions instead." },
  { name: "courseware_requirements_update", label: "Save courseware requirements", parameters: Type.Object({
    expectedEducationContext: education, educationContext: education,
  }, { additionalProperties: false }),
    description: "Save confirmed body-page count in bodyPageLimit (1–30, excluding additional checkpoints) and audience/grade/subject/language answers for this task before plan approval or source attachment. Read the saved educationContext first (use {} if absent), preserve fields not requested to change, including bodyPageLimit, and pass the complete replacement. Only an explicit user revision changes that count. Cannot change task type. Refuses stale answers, approved plans or attached PPTX; these require an explicit later revision workflow." },
  { name: "courseware_scene_image_prepare", label: "Prepare courseware image", parameters: Type.Object({
    planSha256: hash, pageId: Type.String({ pattern: "^scene-[0-9]{3}$" }), model: Type.Optional(id),
    target: Type.Union([Type.Object({ kind: Type.Union([Type.Literal("visualMaster"), Type.Literal("cleanPlate")]) }, { additionalProperties: false }),
      Type.Object({ kind: Type.Literal("layer"), name: Type.String({ minLength: 1, maxLength: 80 }) }, { additionalProperties: false })]),
    instructions: Type.Optional(Type.String({ maxLength: 1200 })), referenceIntentId: Type.Optional(id),
    replacementImageIds: Type.Optional(Type.Array(hash,{minItems:1,maxItems:4})),
  }, { additionalProperties: false }),
    description: "Submit a missing visual for the approved plan and return its current state without polling. When the user asks to redraw a particular page using newly attached images, use replacementImageIds from courseware_workflow_get(listSettingImages:true) and instructions, preserve the approved plan, then stop for user adoption once the candidate is ready. For an explicit cover-only rendering correction before style confirmation, preserve plan.json and its approval hash; prepare the same first-page visualMaster with the user's correction in instructions (for example, exclude unrequested human figures). Retain approved text, teaching and art direction; review the new cover, not the unchanged plan. Changing the actual plan requires renewed human plan approval. After style confirmation, continue independent missing assets while jobs are pending, including when another submission is unknown. When only pending work remains, refresh original jobs with waitForUpdate:true until ready or an actual error; keep the turn active without asking the user to continue. A submission_unknown outcome or errorCode is an actual error: report it and stop automatic waiting on that intent. An explicit new-attempt request for a confirmed failure uses courseware_scene_image_advance with retryFailed:true. Omit model unless the user explicitly names one. Visual masters use the desktop’s configured scene master model (default scene-master); other targets use the eligible server catalog. The desktop resolves every image reference. The first visualMaster may use the page’s approved visualSettingIds. Generate only that master, then pause for human style selection in the right image preview. After style selection, Host automatically uses that selected first-page image as the style and recurring-character reference for later visual masters. Preserve the approved visualBible and page-required subjects. For an authorized whole-course generation after style approval, call courseware_scene_generate_remaining with {}. Main generates missing masters and immediately decomposes each verified selected master, including the first page, using independent image/decomposition queues of five. No all-masters barrier or per-page model calls are needed. For a scoped single-page request, use cleanPlate decomposition. For a replacement master, follow nextTool and nextArgs to prepare its cleanPlate with the returned referenceIntentId. The page switches to the replacement only when its base and foregrounds are ready. One decomposition supplies its foreground layers. Reuse existing requests; refresh pending jobs rather than preparing duplicates. Never fall back to generic image tools." },
  { name: "courseware_scene_generate_remaining", label: "Generate remaining approved scene images", parameters: Type.Object({}, { additionalProperties: false }),
    description: "For an authorized whole course after the user selected the cover, continue the existing approved image and decomposition jobs. Call with {}. Main resolves the selected cover. Never use for status, cover-only or single-page work." },
  { name: "courseware_scene_image_refresh", label: "Read saved courseware image", parameters:
    Type.Object({ intentId: Type.Optional(id), waitForUpdate: Type.Optional(Type.Boolean()) }, {additionalProperties:false}),
    description: "Read the original saved image job. With waitForUpdate:true poll the original remote order; when nextTool is returned, call it to archive the ready result. Reading never starts review or generation. Use courseware_scene_image_advance to advance an authorized page." },
  { name: "courseware_scene_image_advance", label: "Advance courseware image", parameters: Type.Union([
    Type.Object({ waitForUpdate: Type.Optional(Type.Boolean()) }, { additionalProperties: false }),
    Type.Object({ intentId: Type.Optional(id), generateRemaining: Type.Literal(true), generatePrepared: Type.Optional(Type.Literal(false)),
      retryFailed: Type.Optional(Type.Literal(false)), waitForUpdate: Type.Optional(Type.Literal(false)) }, { additionalProperties: false }),
    Type.Object({ intentId: id, generateRemaining: Type.Optional(Type.Literal(false)), generatePrepared: Type.Optional(Type.Boolean()),
      retryFailed: Type.Optional(Type.Literal(false)), waitForUpdate: Type.Optional(Type.Boolean()) }, { additionalProperties: false }),
    Type.Object({ intentId: id, generateRemaining: Type.Optional(Type.Literal(false)), generatePrepared: Type.Optional(Type.Literal(false)),
      retryFailed: Type.Literal(true), model: Type.Optional(id), waitForUpdate: Type.Optional(Type.Boolean()) }, { additionalProperties: false }),
  ], { type: "object", properties: { intentId: id, generateRemaining: Type.Boolean(), generatePrepared: Type.Boolean(),
    retryFailed: Type.Boolean(), model: id, waitForUpdate: Type.Boolean() } }),
    description: "Query the original image job with the full saved intentId returned by courseware_workflow_get. An empty object queries the unique current receipt. For authorized whole-course generation use {generateRemaining:true}; Main resolves the selected cover. For authorized generation of all remaining scene images after human style confirmation, pass the current selected first-page master intentId with generateRemaining:true, alone. Main reuses saved requests and runs masters and per-page decomposition concurrently through the existing limits (five each), verifies/archives/selects each result, and reports pipeline.ready, blockers and per-page failures. It never retries failed/unknown paid jobs or compiles. Continue compilation only when ready; report actual failures. Stop prevents new submissions; resume with the same flag and current selected cover to recover original jobs. Never use this flag for status-only, cover-only, a scoped retry, or single-page work. Set waitForUpdate:true when only pending work remains: poll at three-second intervals for up to 30 seconds, returning sooner when ready or failed. If still waitingFor:service, continue querying original jobs in the active turn without user confirmation. After style confirmation, independent jobs may proceed even if another submission is unknown. Service uncertainty never revokes styleConfirmed. Advance the original job, archive ready assets and review them for adoption. For a pure read use courseware_scene_image_refresh. For a saved prepared request that was never submitted, set generatePrepared:true to submit that same intent using the current model catalog; style approval still gates later pages/layers. submitting means the native provider call is running. submission_unknown means its outcome was lost; report its errorCode and stop polling that intent. Normal refresh keeps submitted requests query-only. When the latest user request explicitly asks to retry a failed page/image/layer split or create a new request, set retryFailed:true with the failed intentId. This is sufficient authorization for those targets even after an earlier stop or no-new-requests instruction; do not require the user to repeat it in special wording. Main verifies a terminal failure and finalized accounting, preserves the original, and creates/reuses one new attempt for the same source and target. A visual master or decomposition retry uses the current desktop model or pool unless the user explicitly selects an eligible model (pass model). Decompositions use the built-in MAIC prompt. Never set this flag during automatic continuation, for unknown/running jobs, or for unrelated pages. Do not change prompts to evade deduplication. requiresGeneration:true means no image exists yet; generate or report the actual error. Ask for first-page style confirmation only when requiresHumanSelection:true and image.asset exists. Follow any returned nextTool and nextArgs. A visual review timeout retains the archived image. Advance that exact saved intent again to retry its review." },
  { name: "courseware_scene_compile", label: "Build editable courseware", parameters: Type.Object({ planSha256: hash, continueTeaching: Type.Optional(Type.Boolean()) }, { additionalProperties: false }),
    description: "Compile the approved scene plan and selected verified assets into editable PPTX. Continue the authorized teaching course by default through missing body narration and slide narration audio. Pass continueTeaching:false only for an explicit PPTX-only request. Existing payment authorization still applies. Independent Quiz and oral activity pages only read their question, with no lecture, focus or animation. Read workflow readiness first. Does not approve a plan, publish or overwrite Office edits. Never retry uncertain compilation automatically." },
  { name: "courseware_narration_context", label: "Read saved courseware pages", parameters: Type.Object({ pageNumbers: Type.Optional(pageNumbers) }, { additionalProperties: false }),
    description: "Read saved courseware page numbers, logical IDs, teaching policy, locks and text without opening an editor. Specify pageNumbers to inspect just the pages needing work; omitting it returns a compact full-deck status summary. Exact actions are returned only for explicitly selected pages. During TTS generation, read the next page instead of repeatedly reading the whole deck. Human preview and current selection are irrelevant." },
  { name: "courseware_narration_plan", label: "Map a lesson plan to the saved PPT", parameters: Type.Object({
    sourceSha256: documentHash, apply: Type.Boolean(), instruction: Type.Optional(Type.String({ maxLength: 8000 })), lessonPlan: Type.Union([
      Type.Object({ sourceId: hash }, { additionalProperties: false }),
      Type.Object({ text: Type.String({ minLength: 1, maxLength: 100000 }) }, { additionalProperties: false }),
    ]),
  }, { additionalProperties: false }), description: "Map a user-supplied lesson plan by immutable sourceId or exact inline text to actual PPT pages. Pass the user's mapping requirements as instruction. The selected model must quote the plan and each mapped page or its notes. Preview with apply:false, then use apply:true with the same source and instruction to adopt exactly that mapping. After a source change or restart, preview again. Keeps unmatched units visible, reuses exact existing classroom activities, and preserves saved narration and audio. No slides or audio are generated." },
  { name: "courseware_narration_import", label: "Match teaching materials", parameters: Type.Object({
    sourceSha256: documentHash, apply: Type.Boolean(),
    script: Type.Optional(Type.Object({ text: Type.Optional(Type.String({ minLength: 1, maxLength: 500000 })), sourceId: Type.Optional(hash),
      policy: Type.Union([Type.Literal("preserve"), Type.Literal("revise"), Type.Literal("generate-missing")]),
      assignments: Type.Optional(Type.Array(Type.Object({ segmentId: id, pageId: id }, { additionalProperties: false }), { maxItems: 1000 })),
      silentPageIds: Type.Optional(Type.Array(id, { maxItems: 100, uniqueItems: true })),
    }, { additionalProperties: false })),
    lessonPlan: Type.Optional(Type.Object({ text: Type.Optional(Type.String({ minLength: 1, maxLength: 500000 })), sourceId: Type.Optional(hash),
      units: Type.Array(Type.Object({ id, title: Type.String({ minLength: 1, maxLength: 200 }), evidence: Type.String({ minLength: 1, maxLength: 8000 }),
        pageIds: Type.Array(id, { maxItems: 100, uniqueItems: true }), kind: Type.Union([Type.Literal("teaching"), Type.Literal("quiz"), Type.Literal("checkpoint")]),
        activityId: Type.Optional(Type.String({ minLength: 1, maxLength: 128, description: "Only an existing interaction_checkpoint action ID read from the live PPT. Omit for a missing activity that still needs insertion; a lesson-plan unit ID is not an activity ID." })),
      }, { additionalProperties: false }), { minItems: 1, maxItems: 100 }),
    }, { additionalProperties: false })),
  }, { additionalProperties: false }), description: "Preview or apply user-supplied teaching materials to the current saved PPTX. For an attachment use a sourceId from courseware_narration_context. Inline text must be quoted from this Chat. Use apply:false to see original labels and unmapped segments, then apply:true with any explicit assignments. Use generate-missing for a partial script when missing pages should receive new narration. Preserve exact spoken words, and set silentPageIds only for pages the user asked to leave silent. This saves the supplied script and lesson plan without creating images or ordering media." },
  { name: "courseware_activity_insert", label: "Add a mapped activity page", parameters: Type.Object({ sourceSha256: documentHash, apply: Type.Boolean(),
    unitId: id, afterPageId: id, question: Type.String({ minLength: 1, maxLength: 160 }),
    referenceEvidence: Type.Optional(Type.String({ minLength: 1, maxLength: 4000, description: "Omit to use the accepted unit evidence verbatim; provide only an exact source quote when a different quote is needed." })), referenceAnswer: Type.Optional(Type.Object({ summary: Type.String({ minLength: 1, maxLength: 4000 }), keyPoints: Type.Array(Type.String({ minLength: 1, maxLength: 1000 }), { maxItems: 20 }) }, { additionalProperties: false })), response: Type.Object({
      kind: Type.Union([Type.Literal("single"), Type.Literal("multiple"), Type.Literal("judge"), Type.Literal("short_answer"), Type.Literal("discussion"), Type.Literal("practice"), Type.Literal("pbl")]),
      options: Type.Array(Type.String({ minLength: 1, maxLength: 500 }), { maxItems: 4 }),
      answerIndices: Type.Array(Type.Integer({ minimum: 0, maximum: 3 }), { maxItems: 4, uniqueItems: true }),
    }, { additionalProperties: false }),
  }, { additionalProperties: false }), description: "Insert one missing activity from an accepted lesson-plan unit into a separate native page after a real page ID. If no attachment/plan exists, first preview and apply the user's explicit inline activity requirements as lessonPlan.text/units with courseware_narration_import; a separate attachment is not required. Use an exact accepted Quiz/checkpoint unitId, never invent one. Keep original body pages and their narration intact. A visible question on a body slide does not authorize conversion; use a new page. Read teaching context and existing questions first. Reuse an existing activity by mapping its actual ID; never add a second question because wording differs. apply:false previews without editing. apply:true commits visible question, teacher guidance and source-unit identity with the saved PPT. Use a Quiz for objective choices and a checkpoint for teacher-led discussion, practice or PBL. A true/false Quiz lists true first and false second. Never change a requested response.kind after validation fails. For short_answer/discussion/practice/pbl supply referenceAnswer:{summary,keyPoints} that actually answers the question and retains requested examples; source evidence alone is not an answer. Prefer omitting referenceEvidence so the program reads the accepted unit quote. If supplied, use exact referenceEvidence from the mapped page, its narration or this unit of the accepted plan.  On review failure, revise only the named fields, preserve the other fields and the requested kind, and never resubmit an unchanged rejected proposal. No guessed answers, no student assessment claims. Repeating an acknowledged insertion reuses its saved activity ID. After lost replies reread context before retrying. Original lecture/script anchors do not shift. No media is purchased by insertion.." },
  { name: "courseware_narration_propose", label: "Generate saved page narration", parameters: Type.Object({ pageNumbers: Type.Array(Type.Integer({ minimum: 1, maximum: 100 }), { minItems: 1, maxItems: 5, uniqueItems: true }), sourceSha256: documentHash, instruction: Type.String({ minLength: 1, maxLength: 8000 }), speechCount: Type.Optional(Type.Integer({ minimum: 1, maximum: 100, description: "Exact speech segments per requested page, when the user specifies a count." })), rewriteEvidence: Type.Optional(Type.String({ minLength: 1, maxLength: 8000, description: "Exact quote from the current user request explicitly asking to replace saved speech." })), speechCountEvidence: Type.Optional(Type.String({ minLength: 1, maxLength: 1000, description: "Quote the user statement that specifies this exact count." })), repairRequiredTeaching: Type.Optional(Type.Boolean()), repairObjectsOnly: Type.Optional(Type.Boolean({ description: "Only verifies object identities for OBJECT_REQUIREMENT_UNRESOLVED. Preserves every existing action and visual cue unchanged; cannot add, remove, or retarget spotlight/highlight/animation. For effect corrections omit this flag and set repairRequiredTeaching:true." })) }, { additionalProperties: false }),
    description: "Legacy Host generation entry retained for compatibility. Pi must not call it because it starts nested model workflows. Write missing speech directly with courseware_page_teaching_get and courseware_page_teaching_edit(kind:draft); use sentence edits for requested wording and courseware_playback_sync for saved cues. Use media tools for TTS. This tool returns a migration error." },
  { name: "courseware_playback_sync", label: "同步已保存的播放动画",parameters: Type.Object({sourceSha256:documentHash,pageNumbers},{additionalProperties:false}),
    description:"Write native PPT timing from the selected pages' saved audio and animation cues after NATIVE_SPEECH_ANIMATION_MISSING. Uses no model." },
  { name: "courseware_page_teaching_get", label: "读取目标页讲解与对象", parameters: Type.Object({pageNumber:editPage},{additionalProperties:false}),
    description: "Read page text, notes, mapped objects with geometry, saved actions and pageToken. Use these directly for narration. Only inspect additional visuals if the relevant object cannot be identified." },
  { name: "courseware_page_teaching_edit", label: "保存目标页局部修改", parameters: mediaParameters([{operationId:id,pageNumber:editPage,pageToken:hash},editBinding].flatMap(binding=>[
    Type.Object({...binding,kind:Type.Literal("draft"),segments:draftSegments,tts:draftAudio,followingPage:Type.Optional(Type.Object({pageNumber:editPage,draftContextHash:hash,segments:draftSegments},{additionalProperties:false}))},{additionalProperties:false}),
    Type.Object({...binding,kind:Type.Literal("sentence"),actionId:id,originalText:words,text:words,attention,tts:draftAudio},{additionalProperties:false}),
    Type.Object({...binding,kind:Type.Literal("musicSlot")},{additionalProperties:false}),
    Type.Object({...binding,kind:Type.Literal("addCue"),actionId:id,cueId:id,objectId:id,effectType:Type.Union(["spotlight","highlight","element_animation"].map(x=>Type.Literal(x))),animation:Type.Optional(Type.Union(["fadeIn","pulse"].map(x=>Type.Literal(x)))),atMs:Type.Integer({minimum:0}),endMs:Type.Integer({minimum:1})},{additionalProperties:false}),
    Type.Object({...binding,kind:Type.Literal("cue"),actionId:id,cueId:id,destinationActionId:Type.Optional(id),objectId:Type.Optional(id),atMs:Type.Integer({minimum:0}),endMs:Type.Integer({minimum:1})},{additionalProperties:false})])),
    description: "Save Pi-authored changes. For a sentence, reuse its pageToken and actionId while its originalText still matches. For a playable course, read the TTS catalog alongside page context. Supply tts:{model,voice} from that catalog with the page draft to queue its segments for synthesis after factual review. For writing only omit tts. Use pageNumber, pageToken from get, operationId, kind:draft and segments. Write speech and cues together. When an object has an entrance, schedule its spotlight or highlight after it becomes visible. For example {text:'看叶尖。',attention:{type:'spotlight',objectIds:['id-from-page'],animation:'pulse'}}. attention.type accepts only spotlight or highlight; animation is a separate optional field. Write concise speakable explanations grounded in the source. Describe visible comparisons directly; use precise quantities or positions only when the lesson needs them and evidence supports them. Host times attention automatically on TTS. Use the supplied teachingStart pages and models directly. For two consecutive missing pages include followingPage with its pageNumber, draftContextHash and segments in the first voiced draft. After each voiced draft, use the latest nextPage object and token from its receipt. Once drafted, call content review evidence directly. For a factual sentence correction include its new text, intended attention target if needed, and tts to revoice and time that segment in one call. addCue inserts one timed spotlight, highlight or animation after TTS. Cue moves or retargets one existing spotlight or animation and preserves all audio. Use kind:musicSlot when the approved plan includes music and the saved page has no playback slot. Host saves the approved prompt and returns the slot ID. Reuse the same operationId and parameters after an uncertain result." },
  { name: "courseware_content_review", label: "读取课件审核证据或提交 Pi 审核结论", parameters: Type.Object({
      phase: Type.Union([Type.Literal("evidence"),Type.Literal("submit")]), pageNumbers: Type.Optional(Type.Array(Type.Integer({minimum:1,maximum:100}),{minItems:1,maxItems:5,uniqueItems:true})),
      sourceSha256: Type.Optional(documentHash), teachingRevision: Type.Optional(id), classroomRevision: Type.Optional(id),mappingRevision:Type.Optional(id),reviewKey:Type.Optional(hash),evidenceToken:Type.Optional(id),
      correction: Type.Optional(Type.Object({pageNumber:editPage,actionId:id,text:words,tts:draftAudio},{additionalProperties:false})),
      findings: Type.Optional(Type.Array(Type.Object({pageNumber:editPage,code:Type.Union(contentReviewCodes.map(code=>Type.Literal(code))),message:Type.String({minLength:1,maxLength:1000}),
        repair:Type.Union(["assessment","source","review","narration"].map(x=>Type.Literal(x))),repairable:Type.Boolean(),
        actionId:Type.Optional(id),quote:Type.String({minLength:1,maxLength:1000})},{additionalProperties:false}),{maxItems:100}))
    },{additionalProperties:false}),
    description: contentReviewRule + " For final review, group up to five finished pages in one evidence call. Host reads/renders the saved images, text, objects, questions and speech. If reviewReused is true, those verdicts are already recorded. Follow next and do not submit that batch. Only a returned phase:evidence needs submission. Inspect each attached page image and submit findings for the returned pageNumbers, which may be a subset of the request. Host supplies the receipt internally and validates the versions and action IDs. Submit [] only after reviewing every page in the returned batch. Retry a lost response with the same findings and correction. For an authorized sentence repair, include correction:{pageNumber,actionId,text,tts} alongside its narration finding. Supply the complete corrected segment and selected voice. Submit the exact final replacement verified against the current image; unchanged pages and this exact corrected sentence reuse your verdict." },
  { name: "courseware_question_audio_prepare", label: "补齐互动题干朗读", parameters: Type.Object({
    retryTaskId: Type.Optional(id),
  }, { additionalProperties: false }),
    description: "Use {} to prepare or recover missing question readings and report each unresolved taskId. When the user explicitly asks to retry a confirmed failed reading, pass its returned retryTaskId. Retry only that order with the current TTS catalog selection. Pending and unknown orders are query-only. Do not pass retryTaskId during automatic continuation." },
  { name: "courseware_teaching_resume", label: "续做整课", parameters: Type.Object({}, { additionalProperties: false }),
    description: "Bind the Pi continuation to the current saved course for an authorized full lesson. Reconcile saved teaching before scheduling work." },
  { name: "courseware_media_context", label: "读取课件媒体状态", parameters: Type.Object({ kind: Type.Optional(Type.Union([Type.Literal("tts"), Type.Literal("music"), Type.Literal("video")])) }, { additionalProperties: false }),
    description: "Read saved page, audio and playback status. Use courseware_content_review to review, courseware_question_audio_prepare for missing question readings, and courseware_teaching_resume to continue a complete course." },
  { name: "courseware_media_prepare", label: "Generate saved courseware media", parameters: mediaParameters([
    Type.Object({ kind: Type.Literal("video"), sourceSha256: documentHash, pageNumber: Type.Integer({ minimum: 1, maximum: 100 }), actionId: id, model: id }, { additionalProperties: false }),
    Type.Object({ kind: Type.Literal("tts"), sourceSha256: documentHash, pageNumber: Type.Integer({ minimum: 1, maximum: 100 }),
      actionId: id, model: id, voice: Type.Optional(Type.Union([Type.String({ pattern: "^[A-Za-z0-9_-]{1,64}$" }), Type.Null()])) }, { additionalProperties: false }),
    Type.Object({ kind: Type.Literal("tts"), sourceSha256: documentHash, pageNumber: Type.Integer({ minimum: 1, maximum: 100 }),
      actionIds: Type.Array(id, { minItems: 1, maxItems: 100, uniqueItems: true }), model: id,
      voice: Type.Optional(Type.Union([Type.String({ pattern: "^[A-Za-z0-9_-]{1,64}$" }), Type.Null()])) }, { additionalProperties: false }),
    Type.Object({ kind: Type.Literal("music"), sourceSha256: documentHash, pageNumber: Type.Integer({ minimum: 1, maximum: 100 }), model: id,
      actionId: Type.Optional(id), replaceFailedIntentId: Type.Optional(id), prompt: Type.String({ maxLength: 4000 }), music: Type.Object({ title: Type.String({ minLength: 1, maxLength: 100 }),
        tags: Type.Optional(Type.String({ maxLength: 1000 })), negativeTags: Type.Optional(Type.String({ maxLength: 1000 })),
        instrumental: Type.Optional(Type.Boolean()) }, { additionalProperties: false }) }, { additionalProperties: false }),
  ]), description: "Start authorized TTS, music or video for this saved source/page through server quotes and durable idempotent jobs. Reuses the same original request on recovery, never resubmits an unknown job. Use actual source hash, speech ID, models and voices from media context. For multiple TTS speeches on one page, prefer actionIds (up to 100 real speech IDs) instead of separate actionId calls: synthesis and verified archives run in parallel batches of at most ten, with revision-safe adoption. Inspect per-action results, failures and original pending jobs; retry only missing audio, never unknown paid submissions. Full-course narration/TTS and planned media need no per-page confirmation. Video requires a saved video_slot action ID; use a video block in narration to plan it, then quote and submit a configured video model. Music is generated only where requested by the lesson/user. Use the saved music_slot actionId to replace that slot at its exact timeline position; provide real lyrics or an instrumental prompt. When the user requests revised lyrics or an instrumental replacement for a confirmed failed song, pass replaceFailedIntentId from the latest failed generation, the same actionId, the revised prompt and music options. This saves the revised slot and buys one replacement only after accounting is final. Omit replaceFailedIntentId during automatic continuation. Completed music is automatically exported, verified and attached as a separate playable clip, preserving speech. Returns actual saved readiness or a pending job; keep the Chat turn active until original jobs finish." },
  { name: "courseware_media_refresh", label: "Check saved courseware media", parameters: mediaParameters([Type.Object({
    kind: Type.Union([Type.Literal("tts"), Type.Literal("music"), Type.Literal("video")]), sourceSha256: documentHash,
    pageNumber: Type.Integer({ minimum: 1, maximum: 100 }), intentId: id, waitForUpdate: Type.Optional(Type.Boolean()), retryFailed: Type.Optional(Type.Literal(false)),
  }, { additionalProperties: false }), Type.Object({
    kind: Type.Union([Type.Literal("music"), Type.Literal("video")]), sourceSha256: documentHash,
    pageNumber: Type.Integer({ minimum: 1, maximum: 100 }), intentId: id, waitForUpdate: Type.Optional(Type.Boolean()), retryFailed: Type.Literal(true),
    model: Type.Optional(id),
  }, { additionalProperties: false }), Type.Object({
    kind: Type.Literal("tts"), sourceSha256: documentHash,
    pageNumber: Type.Integer({ minimum: 1, maximum: 100 }), intentId: id, waitForUpdate: Type.Optional(Type.Boolean()), retryFailed: Type.Literal(true),
    model: Type.Optional(id), voice: Type.Optional(Type.Union([Type.String({ pattern: "^[A-Za-z0-9_-]{1,64}$" }), Type.Null()])),
  }, { additionalProperties: false }), Type.Object({ kind: Type.Literal("tts"), sourceSha256: documentHash,
    pageNumber: Type.Integer({ minimum: 1, maximum: 100 }), intentIds: Type.Array(id, { minItems: 1, maxItems: 100, uniqueItems: true }),
    waitForUpdate: Type.Optional(Type.Boolean()),
  }, { additionalProperties: false }), Type.Object({
    kind: Type.Literal("tts"), sourceSha256: documentHash, recover: Type.Literal(true),
    pageNumbers: Type.Optional(Type.Array(Type.Integer({ minimum: 1, maximum: 100 }), { minItems: 1, maxItems: 100, uniqueItems: true })),
    actionIds: Type.Optional(Type.Array(id, { minItems: 1, maxItems: 100, uniqueItems: true })),
    model: Type.Optional(id), voice: Type.Optional(Type.Union([id, Type.Null()])),
  }, { additionalProperties: false })]), description: "Check original saved media jobs. For TTS without known intent IDs, set recover:true with the saved source and optional pageNumbers/actionIds to look up original jobs and adopt available audio without submitting new work; otherwise prefer intentIds from one page to refresh, download, decode and archive at most ten concurrently, with revision-safe adoption. Single intentId remains supported. Optionally poll every three seconds for up to 30 seconds per job. Verify, archive and adopt settled real output automatically. Music generation also completes its original export job. Prefer job.intentId for refresh; music also accepts media.intentId from an export result and resolves its original generation job. Returned job.intentId stays the generation ID. Unknown submissions remain query-only. When the latest user explicitly requests a retry/new request for a failed TTS/music/video job, set retryFailed:true with its single original intentId. Main verifies terminal failure and finalized accounting, preserves original receipts and content, and creates/reuses one fresh attempt. This scoped request is sufficient after a previous stop/no-new-requests instruction. For an explicitly requested model change, pass model from the relevant catalog; TTS accepts a compatible voice, including null for the provider default. Music-export failures retry the export, retaining successful music. If selecting a replacement export model, use the export catalog. Automatic continuation never sets retryFailed; it does not authorize unrelated work or replacement of unknown/running/successful jobs. Continue querying in the active Chat while waitingFor:service. Inspect batch results and failures. saved:true means bytes and adoption succeeded; terminal failures must be reported, never described as awaiting user confirmation." },
];

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

// DeepSeek can append serialized tool parameters to the saved document hash.
function restoreCoursewareArguments(schema: TSchema, args: unknown) {
  if (!record(args) || typeof args.sourceSha256 !== "string") return args;
  const hash = /^([a-f0-9]{64})<\/sourceSha256>\s*/u.exec(args.sourceSha256);
  if (!hash) return args;
  const restored: Record<string, unknown> = { ...args, sourceSha256: hash[1] };
  let tail = args.sourceSha256.slice(hash[0].length);
  if (!tail) return args;
  while (tail) {
    const item = /^<｜｜DSML｜｜ parameter name="(apply|lessonPlan|speechCount|repairObjectsOnly|voice|waitForUpdate)" string="(false|true)">([^<]+)(?:<\/(?:parameter|\1)>)?\s*/u.exec(tail);
    if (!item) return args;
    const [, key, string, serialized] = item;
    let value: unknown;
    try { value = string === "true" ? serialized : JSON.parse(serialized); } catch { return args; }
    if (key === "apply" && value !== false) return args;
    if (Object.hasOwn(restored, key) && JSON.stringify(restored[key]) !== JSON.stringify(value)) return args;
    restored[key] = value;
    tail = tail.slice(item[0].length);
  }
  return Check(schema, restored) ? restored : args;
}

export function coursewareArgumentPreparation(definition: { name: string; parameters: TSchema }) {
  if ([coursewarePresentationPrepareDefinition.name, coursewarePresentationDefinition.name].includes(definition.name))
    return normalizePresentationArguments;
  if (["courseware_narration_plan", "courseware_narration_propose", "courseware_media_prepare", "courseware_media_refresh"].includes(definition.name))
    return (args: unknown) => restoreCoursewareArguments(definition.parameters, args);
}

/** Model text carries the requested scope; internal recovery retains full receipts. */
export function coursewareStatusSummary(value: Record<string, unknown>, detailed = false): Record<string, unknown> {
  const { approvedPlan, pages, completion, quality, ...summary } = value;
  const pageNumbers = new Set(Array.isArray(pages) ? pages.filter(record).map(page => page.pageNumber) : []);
  const report = (value: unknown) => {
    if (!record(value)) return value;
    const { issues, ...status } = value;
    if (!Array.isArray(issues)) return status;
    const scoped = issues.filter(issue => isLocatedCoursewareIssue(issue) && (!detailed || pageNumbers.has(issue.pageNumber) ||
      issue.repair === "materials" && issue.pageNumber === 0));
    const grouped = new Map<string, Record<string, unknown>>();
    for (const issue of scoped) {
      if (!record(issue)) continue;
      const { pageId, pageNumber, code, repair, repairable, message, actionId, sourceId, requiredEffect, observedEffects } = issue;
      grouped.set(JSON.stringify([pageId, pageNumber, code, repair === "materials" ? sourceId : undefined, requiredEffect, actionId, message]), { pageId, pageNumber, code, repair, repairable,
        ...(repair === "materials" && typeof sourceId === "string" ? { sourceId } : {}),
        ...(typeof actionId === "string" ? { actionId } : {}),
        ...(typeof requiredEffect === "string" ? { requiredEffect, observedEffects } : {}),
        ...(typeof message === "string"
          ? { message: message.slice(0, 300) } : {}) });
    }
    return { ...status, issues: detailed ? scoped : [...grouped.values()] };
  };
  return { ...summary, ...(completion ? { completion: report(completion) } : {}), ...(quality ? { quality: report(quality) } : {}),
    ...(Array.isArray(pages) ? { pages: pages.map(page => {
      if (!record(page)) return page;
      const { actions, speeches, ...status } = page;
      return { ...status, ...(detailed ? { actions } : {}), ...(Array.isArray(speeches) ? { speeches: speeches.map(speech => {
        if (!record(speech)) return speech;
        const { text, ...identity } = speech;
        return identity;
      }) } : {}) };
    }) } : {}) };
}

export function createCoursewareWorkflowTools(host: Host, sessionId: string, getTurnId: () => string | undefined): AgentTool[] {
  return definitions.map(definition => ({ ...definition, executionMode: "sequential",
    prepareArguments: coursewareArgumentPreparation(definition),
    async execute(toolCallId, input, signal) {
      if (!Check(definition.parameters, input)) throw new Error("Invalid courseware workflow input");
      if (definition.name === "courseware_story_save" && (!input || typeof input !== "object" || !isCoursewareStory(Reflect.get(input, "story")))) throw new Error("Invalid teaching story references or size");
      const turnId = getTurnId();
      if (!turnId) throw new Error("Courseware tools require an active Chat turn");
      signal?.throwIfAborted();
      const abort = () => { void host.call("tools.abort", { sessionId, toolCallId }).catch(() => undefined); };
      signal?.addEventListener("abort", abort, { once: true });
      try {
        const result = await host.call<{ ok: boolean; content: unknown; errorCode?: string }>("tools.execute", {
          sessionId, turnId, toolCallId, toolName: definition.name, mode: "agent", args: structuredClone(input),
          ...(["courseware_scene_image_prepare", "courseware_scene_image_advance", "courseware_scene_compile", "courseware_narration_context", "courseware_narration_propose", "courseware_media_prepare", "courseware_media_refresh", "courseware_media_context", "courseware_question_audio_prepare"].includes(definition.name) ? { timeoutMs: 16 * 60_000 } : {}),
        });
        signal?.throwIfAborted();
        if (getTurnId() !== turnId) throw new Error("Courseware Chat turn changed; read saved workflow before continuing");
        if (!result || result.ok !== true) {
          const nested = result?.content && typeof result.content === "object" && "error" in result.content ? result.content.error : undefined;
          const code = typeof nested === "string" ? /^([A-Z][A-Z0-9_]+)(?::|$)/u.exec(nested)?.[1] : undefined;
          throw new CoursewareWorkflowError(code ?? result?.errorCode ?? "COURSEWARE_WORKFLOW_FAILED", `${result?.errorCode ?? "COURSEWARE_WORKFLOW_FAILED"}: ${JSON.stringify(result?.content)}`);
        }
        return { content: [{ type: "text", text: JSON.stringify(["courseware_media_context", "courseware_narration_context"].includes(definition.name) && record(result.content) ? coursewareStatusSummary(result.content, definition.name === "courseware_narration_context" && Array.isArray(Reflect.get(input as object, "pageNumbers"))) : result.content) }], details: result.content };
      } finally { signal?.removeEventListener("abort", abort); }
    },
  }));
}
