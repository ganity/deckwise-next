import { createHash } from "node:crypto";
import JSON5 from "json5";

/** Model verdicts may wrap a single data object in Markdown or use unquoted keys. */
export function parseReviewJson(text: string): unknown {
  const fenced = /^```(?:json5?)?\s*\n([\s\S]*?)\n```$/iu.exec(text.trim());
  return JSON5.parse(fenced ? fenced[1] : text);
}

export function reviewedSpeechVersion(model: unknown, education: unknown, texts: string[]) {
  return createHash("sha256").update(JSON.stringify(["literal-speech-facts/1", model, education, texts])).digest("hex");
}

// Include the actual artwork and saved teaching contract when carrying a speech judgment into delivery.
export function pageSpeechVersion(input: {model: unknown; education: unknown; text: string; evidence: {
  width?: number; height?: number; notes?: string; objects?: Array<{objectId: string; kind: string; text: string; bbox: number[]; layerMetadata?: unknown}>
}; images: string[]; teaching: unknown; units: unknown; words: string[]}) {
  const {evidence, ...page} = input;
  return createHash("sha256").update(JSON.stringify(["page-speech/1", page.model, page.education, page.text,
    evidence.width, evidence.height, evidence.notes, evidence.objects?.map(o => [o.objectId,o.kind,o.text,o.bbox,o.layerMetadata]),
    page.images, page.teaching, page.units, page.words])).digest("hex");
}
