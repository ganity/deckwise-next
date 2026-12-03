import { samePptEditorBinding, type PptEditorContext, type CoursewareTeachingView } from "@pi-desktop/shared";
import type { CoursewareClassroomCoordinator } from "./courseware-classroom";
import type { CoursewareTeachingCoordinator } from "./courseware-teaching";
import type { CoursewareNativeMedia } from "./courseware-native-media";
import type { CoursewareTtsCoordinator } from "./courseware-tts";

/** Native teaching uses the same authority and validation as the outer tools. */
export function createNativeTeachingHandler(input: {
  editorImages?(operation: string, args: Record<string, unknown>, target: PptEditorContext): Promise<unknown>;
  teaching: CoursewareTeachingCoordinator;
  tts: CoursewareTtsCoordinator;
  embeddedMedia?(operation: string, args: Record<string, unknown>, context: PptEditorContext): Promise<unknown> | undefined;
  media: CoursewareNativeMedia;
  sessionId(): string | null;
  context(): Promise<PptEditorContext>;
  ensureSaved?(): Promise<void>;
  classroom?: CoursewareClassroomCoordinator;
  assessmentContext?(view: CoursewareTeachingView): Promise<{ current: boolean; embedded?: boolean }>;
}) {
  const execute = async (payload: unknown): Promise<unknown> => {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid teaching request");
    const request = payload as Record<string, unknown>;
    if (Object.keys(request).some(key => !["operation", "context", "args"].includes(key)) ||
        typeof request.operation !== "string" || !request.context || typeof request.context !== "object" ||
        !request.args || typeof request.args !== "object" || Array.isArray(request.args) ||
        JSON.stringify(request).length > (request.operation?.startsWith("classroom:") ? 24_000_000 : 2_000_000))
      throw new Error("Invalid teaching request");
    if (request.operation === "open") await input.ensureSaved?.();
    const context = await input.context();
    const expected = request.context as PptEditorContext;
    if (!samePptEditorBinding(context, expected) || context.readOnly || (request.operation !== "draft:set" && (context.page !== expected.page ||
        request.operation !== "open" && context.editGeneration !== expected.editGeneration))) throw new Error("Teaching target changed; return to the original page before saving");
    const sessionId = input.sessionId();
    if (!sessionId) throw new Error("Open a courseware conversation before editing teaching");
    const args = request.args as Record<string, unknown>;
    if (request.operation.startsWith("tts:") || ["media:list", "media:adopt"].includes(request.operation)) {
      const embedded = input.embeddedMedia?.(request.operation, args, context);
      if (embedded) return embedded;
    }
    if (request.operation.startsWith("classroom:")) {
      if (!input.classroom || Object.hasOwn(args, "sessionId")) throw new Error("Invalid assessment request");
      const payload = { ...args, sessionId };
      switch (request.operation) {
        case "classroom:open": return input.classroom.open(payload);
        case "classroom:write": return input.classroom.write(payload);
        case "classroom:image": return input.classroom.image(payload);
        case "classroom:reference": return input.classroom.reference(payload);
        case "classroom:audio:preview": return input.classroom.previewAudio(payload);
        default: throw new Error("Unsupported assessment operation");
      }
    }
    switch (request.operation) {
      case "open": {
        const view = await input.teaching.open(sessionId);
        const assessment = await input.assessmentContext?.(view);
        if (!assessment) return view;
        return { ...view, ...(input.classroom && assessment.current
            ? { assessment: await input.classroom.openNative(sessionId, view) }
            : { nativeDraft: await input.teaching.draft({ viewId: view.viewId }, false),
                ...(input.classroom && assessment.embedded ? { embeddedAssessment: await input.classroom.openNative(sessionId, view) } : {}) }) };
      }
      case "write": return input.teaching.update(args, false);
      case "draft:get": return input.teaching.draft(args, false);
      case "draft:set": return input.teaching.draft(args, true);
      case "tts:models": return input.tts.models(args);
      case "tts:list": return input.tts.list(args);
      case "tts:prepare": return input.tts.prepare(args);
      case "tts:quote": return input.tts.quote(args);
      case "tts:submit": return input.tts.submitConfirmed(args);
      case "tts:status": return input.tts.status(args);
      case "media:list": return input.media.list(args);
      case "media:adopt": return input.media.adopt(args);
      case "media:preview": return input.media.preview(args);
      case "tts:preview": return input.tts.preview(args);
      case "tts:archive": return input.tts.archive(args);
      case "tts:adopt": return input.tts.adopt(args);
      default: throw new Error("Unsupported native teaching operation");
    }
  };
  // A media read waits for earlier saves without holding up the next page or draft.
  const independentReads = new Set(["tts:models", "tts:list", "tts:preview", "media:list", "media:preview"]);
  const activeReads = new Set<Promise<void>>();
  let reads = 0;
  let queue: Promise<unknown> = Promise.resolve();
  return (payload: unknown): Promise<unknown> => {
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      const { operation, context, args } = payload as Record<string, unknown>;
      if (typeof operation === "string" && independentReads.has(operation)) {
        if (reads >= 32) return Promise.reject(new Error("COURSEWARE_TEACHING_READ_BUSY: retry after pending reads finish"));
        reads++;
        return queue.then(async () => {
          while (activeReads.size >= 4) await Promise.race(activeReads);
          const result = execute(payload);
          const settled = result.then(() => {}, () => {});
          activeReads.add(settled);
          try { return await result; }
          finally { activeReads.delete(settled); }
        }).finally(() => { reads--; });
      }
      if (input.editorImages && typeof operation === "string" && operation.startsWith("editor-image:")) {
        if (!context || typeof context !== "object" || Array.isArray(context) || !args ||
            typeof args !== "object" || Array.isArray(args) || Object.keys(payload).length !== 3)
          return Promise.reject(new Error("Invalid image request"));
        return input.editorImages(operation, args as Record<string, unknown>, context as PptEditorContext);
      }
    }
    const result = queue.then(() => execute(payload));
    queue = result.catch(() => {});
    return result;
  };
}
