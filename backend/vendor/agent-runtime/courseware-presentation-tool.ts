import { isDeepStrictEqual } from "node:util";
import { Type } from "typebox";

const text = (maxLength: number) => Type.String({ minLength: 1, maxLength });
const reference = Type.Object({ summary: text(4000), keyPoints: Type.Array(text(500), { maxItems: 20 }) }, { additionalProperties: false });
const response = Type.Object({ kind: Type.Union(["short_answer", "discussion", "practice", "pbl"].map(value => Type.Literal(value))),
  options: Type.Array(text(500), { maxItems: 0 }), answerIndices: Type.Array(Type.Integer({ minimum: 0 }), { maxItems: 0 }) }, { additionalProperties: false });
const media = Type.Object({ purpose: text(500), prompt: text(4000) }, { additionalProperties: false });
const question = Type.Object({ text: text(160), response, referenceAnswer: Type.Optional(reference), constraintPrompt: Type.Optional(text(4000)) }, { additionalProperties: false });
const teaching = {
  phase: Type.Union(["opening", "explore", "practice", "review"].map(value => Type.Literal(value))),
  objective: text(1000), durationSeconds: Type.Integer({ minimum: 5, maximum: 1800 }),
  requiredObjects: Type.Array(text(200), { maxItems: 30, uniqueItems: true }),
  requiredEffects: Type.Optional(Type.Array(Type.Union(["highlight", "spotlight", "animation"].map(value => Type.Literal(value))), { maxItems: 3, uniqueItems: true })),
  music: Type.Optional(media), video: Type.Optional(media),
};
const quiz = Type.Object({ type: Type.Literal("quiz"), questions: Type.Array(Type.Object({
  id: text(128), type: Type.Union(["single", "multiple", "judge", "short_answer"].map(value => Type.Literal(value))), question: text(4000),
  options: Type.Optional(Type.Array(Type.Object({ value: Type.Union(["A", "B", "C", "D", "T", "F"].map(value => Type.Literal(value))), label: text(500) }, { additionalProperties: false }), { maxItems: 4 })),
  answer: Type.Optional(Type.Array(text(500), { maxItems: 4 })), analysis: Type.Optional(text(4000)),
  referenceAnswer: Type.Optional(text(4000)), keyPoints: Type.Optional(Type.Array(text(500), { maxItems: 20 })),
}, { additionalProperties: false }), { minItems: 1, maxItems: 1 }),
  interactionMode: Type.Optional(Type.Union([Type.Literal("assessment_review"), Type.Literal("classroom_instant_feedback")])),
}, { additionalProperties: false });

const pageNumber = Type.Integer({ minimum: 1, maximum: 100 });
const { music: _music, video: _video, ...assessmentFields } = teaching;
const assessmentTeaching = { ...assessmentFields, requiredObjects: Type.Array(text(200), { maxItems: 0 }),
  requiredEffects: Type.Optional(Type.Array(Type.Literal("highlight"), { maxItems: 0 })) };
const pages = Type.Array(Type.Union([
  Type.Object({ pageNumber, teaching: Type.Object({ ...teaching, pageType: Type.Literal("slide") }, { additionalProperties: false }) }, { additionalProperties: false }),
  Type.Object({ pageNumber, teaching: Type.Object({ ...assessmentTeaching, pageType: Type.Literal("quiz") }, { additionalProperties: false }), quiz }, { additionalProperties: false }),
  Type.Object({ pageNumber, teaching: Type.Object({ ...assessmentTeaching, pageType: Type.Union([Type.Literal("interactive"), Type.Literal("pbl")]), question }, { additionalProperties: false }) }, { additionalProperties: false }),
]), { minItems: 1, maxItems: 100 });
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
export function normalizePresentationArguments(input: unknown) {
  if (!object(input)) return input;
  let pages = input.pages;
  if (typeof pages === "string" && pages.trimStart().startsWith("[")) {
    try { pages = JSON.parse(pages); } catch { return input; }
  }
  if (!Array.isArray(pages)) return input;
  return { ...input, pages: pages.map((page, index) => {
    if (!object(page) || !object(page.teaching)) return page;
    const fields = Object.keys(page).filter(key => key === "pageType" || Object.hasOwn(teaching, key) || key === "question");
    if (!fields.length) return page;
    const canonical = { ...page.teaching }, entry = { ...page, teaching: canonical };
    for (const key of fields) {
      if (Object.hasOwn(canonical, key) && !isDeepStrictEqual(canonical[key], page[key]))
        throw new Error(`pages[${index}].teaching.${key} conflicts with pages[${index}].${key}; keep the intended value inside teaching.`);
      canonical[key] = page[key];
      delete (entry as Record<string, unknown>)[key];
    }
    return entry;
  }) };
}

export const coursewarePresentationPrepareDefinition = {
  name: "courseware_presentation_prepare", label: "Prepare courseware pages",
  parameters: Type.Object({ projectPath: text(4096), pages, profile: Type.Optional(Type.Literal("quick")),
    canvas: Type.Object({ width: Type.Integer({ minimum: 100, maximum: 4096 }), height: Type.Integer({ minimum: 100, maximum: 4096 }) }, { additionalProperties: false }),
  }, { additionalProperties: false }),
  description: "Save the complete ordered teaching plan before authoring. For the PPT Master Quick route set profile to quick. Submit all physical pages and the locked canvas. Use slide for body pages, quiz for a single structured question in the sibling quiz field, and interactive/pbl with teaching.question for teacher-led activities. The tool generates fixed editable assessment templates. Author only the returned generated:false SVGs and keep the generated files unchanged. Existing files are preserved on conflicts.",
};
export const coursewarePresentationDefinition = {
  name: "courseware_presentation_adopt", label: "Save exported PPTX",
  parameters: Type.Object({ path: text(4096), sourceSha256: Type.String({ pattern: "^[a-f0-9]{64}$" }),
    pages: Type.Optional(pages),
    continueTeaching: Type.Optional(Type.Boolean({ description: "Defaults to false. Pass true for a requested playable course or requested follow-on teaching work." })),
  }, { additionalProperties: false }),
  description: "Adopt the verified official PPTX using its actual path and SHA-256. Use the saved page plan when available. For editable PPTX delivery, report the saved file and finish. Use continueTeaching:true for requested follow-on teaching work and honor its scope.",
};
