import { setTimeout as delay } from "node:timers/promises";
import { coursewareMediaRecovery, type CoursewareTeachingView } from "@pi-desktop/shared";
import type { CoursewareNativeAudio } from "./courseware-native-audio";
import { currentCoursewareAttempts } from "./courseware-retry";

type Receipt = { intentId: string; pageId: string; actionId: string; model: string; voice: string | null;
  phase: string; current: boolean; task: { state: string; feeState: string; errorCode?: string | null } | null };
type Job = { kind: "tts"; actionId?: string; intentId: string; pageNumber: number; sourceSha256: string };
type Result = { pageNumber: number; actionId?: string; intentId?: string; job?: Job; media?: Receipt;
  saved: boolean; audioReady: boolean; state?: string; waitingFor?: string | null };
type Failure = { pageNumber: number; actionId?: string; intentId?: string; candidates?: string[]; error: string };
export type NativeChatAudioContext = { jobs: Job[]; unresolvedOriginals: Array<Job & { error: string }>; models?: unknown };
const actionIds = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.length <= 100 &&
  new Set(value).size === value.length && value.every(id => typeof id === "string" && /^[\w.-]{1,128}$/u.test(id) && ![".", ".."].includes(id));

export async function nativeChatAudio(name: string, input: Record<string, unknown>, binding: { sourceSha256: string }, deps: {
  open(page: number): Promise<CoursewareTeachingView>;
  execute: CoursewareNativeAudio["execute"];
  persist(page: number): Promise<CoursewareTeachingView>;
  check(): void;
}): Promise<unknown> {
  const root = await deps.open(1);
  let sha = binding.sourceSha256, teachingRevision = root.project.teachingRevision;
  const validate = (view: CoursewareTeachingView, page: number, hash: string, revision?: string) => {
    deps.check();
    if (view.readOnly || view.project.projectId !== root.project.projectId || view.project.source.sha256 !== hash ||
        view.pageId !== root.project.pages[page - 1]?.pageId || revision !== undefined && view.project.teachingRevision !== revision)
      throw new Error("Native media target changed; read the saved teaching again");
    return view;
  };
  validate(root, 1, sha);
  const open = async (page: number) => validate(await deps.open(page), page, sha, teachingRevision);
  const run = async <T>(operation: string, args: Record<string, unknown>, view: CoursewareTeachingView) =>
    await deps.execute(operation, { ...args, viewId: view.viewId, expectedTeachingRevision: view.project.teachingRevision }, view.pageNumber, view) as T;
  const receipts = async (view: CoursewareTeachingView) =>
    currentCoursewareAttempts(await run<Receipt[]>("tts:list", {}, view)).filter(row => row.current && row.phase !== "prepared");
  const speeches = (view: CoursewareTeachingView) => view.project.pages[view.pageNumber - 1].actions.filter(a => a.type === "speech");
  const makeJob = (pageNumber: number, intentId: string, actionId?: string): Job =>
    ({ kind: "tts", ...(actionId ? { actionId } : {}), intentId, pageNumber, sourceSha256: sha });

  if (name === "courseware_media_context") {
    const jobs: Job[] = [], unresolvedOriginals: NativeChatAudioContext["unresolvedOriginals"] = [];
    for (const [index, page] of root.project.pages.entries()) {
      if (!page.actions.some(a => a.type === "speech" && !a.audioAssetId)) continue;
      const view = await open(index + 1), rows = await receipts(view);
      for (const action of speeches(view).filter(a => !a.audioAssetId)) {
        const matching = rows.filter(row => row.actionId === action.id);
        if (matching.length === 1) jobs.push(makeJob(view.pageNumber, matching[0].intentId, String(action.id)));
        else for (const row of matching) unresolvedOriginals.push({ ...makeJob(view.pageNumber, row.intentId, String(action.id)),
          error: "Multiple matching speech tasks; select an original intent explicitly" });
      }
    }
    const models = input.kind === "tts" ? await run("tts:models", {}, root) : undefined;
    return { jobs, unresolvedOriginals, ...(models ? { models } : {}) };
  }

  const prepare = name === "courseware_media_prepare", recover = input.recover === true;
  const results: Result[] = [], failures: Failure[] = [];
  const savedPage = async (page: number) => {
    const view = await deps.persist(page);
    validate(view, page, view.project.source.sha256);
    sha = view.project.source.sha256;
    teachingRevision = view.project.teachingRevision;
    return view;
  };
  const submit = async (view: CoursewareTeachingView, row: Receipt) => {
    if (row.phase !== "prepared") return row;
    const args = { intentId: row.intentId };
    const quote = await run<{ quoteId: string }>("tts:quote", args, view);
    try { return await run<Receipt>("tts:submit", { ...args, quoteId: quote.quoteId }, view); }
    catch (error) {
      if (!(error instanceof Error) || error.message !== "COURSEWARE_MEDIA_TRANSPORT_FAILED") throw error;
      return run<Receipt>("tts:status", args, view);
    }
  };
  const settle = async (view: CoursewareTeachingView, initial: Receipt): Promise<Result> => {
    let media = initial;
    const { intentId, actionId } = media, pageNumber = view.pageNumber, scope = { pageNumber, actionId, intentId };
    if (!media.current) throw new Error("Original speech changed; read saved narration");
    const speech = speeches(view).find(a => a.id === actionId);
    if (speech?.audioAssetId) return { ...scope, saved: true, audioReady: true, state: "retained" };
    const pending = () => coursewareMediaRecovery({ media }) === "pending";
    const adoptable = () => media.task?.state === "ready";
    for (let attempt = 0; input.waitForUpdate === true && attempt < 10 && pending() && !adoptable(); attempt++) {
      await delay(3000); deps.check();
      media = await run<Receipt>("tts:status", { intentId }, view);
    }
    if (adoptable()) {
      await run("tts:adopt", { intentId }, view);
      const saved = await savedPage(pageNumber);
      if (!speeches(saved).some(action => action.id === actionId && action.text === speech?.text && action.audioAssetId))
        throw new Error("Saved speech was not verified after adoption");
      return { ...scope, job: makeJob(pageNumber, intentId, actionId), saved: true, audioReady: true, state: "adopted" };
    }
    return { ...scope, job: makeJob(pageNumber, intentId, actionId), media, saved: false, audioReady: false,
      state: media.task?.state ?? media.phase, waitingFor: pending() ? "service" : null };
  };
  const within = (page: number) => Number.isSafeInteger(page) && page >= 1 && page <= root.project.pages.length;
  if (recover) {
    const numbers = (input.pageNumbers as number[] | undefined) ?? root.project.pages.map((_, index) => index + 1);
    if (!numbers.every(within)) throw new Error("Native speech recovery page missing");
    const selectedActions = input.actionIds as string[] | undefined;
    if (selectedActions?.some(id => !numbers.some(number => root.project.pages[number - 1].actions.some(a => a.id === id && a.type === "speech"))))
      throw new Error("Native speech recovery action missing");
    for (const pageNumber of numbers) {
      const page = root.project.pages[pageNumber - 1];
      const selected = page.actions.filter(action => action.type === "speech" && (!selectedActions || selectedActions.includes(String(action.id))));
      if (!selected.length && !page.actions.some(a => a.type === "speech") && !root.enrichment?.script?.silentPageIds.includes(page.pageId))
        results.push({ pageNumber, saved: false, audioReady: false, state: "missing_narration" });
      for (const speech of selected) {
        const actionId = String(speech.id), scope = { pageNumber, actionId };
        let intentId: string | undefined;
        try {
          const view = await open(pageNumber), action = speeches(view).find(a => a.id === actionId && a.text === speech.text);
          if (!action) throw new Error("Narration changed during audio recovery");
          if (action.audioAssetId) {
            if (action.attention !== undefined) {
              await run("write", { actions: view.project.pages[pageNumber - 1].actions }, view);
              const repaired = speeches(await savedPage(pageNumber)).find(a => a.id === action.id);
              if (!repaired || repaired.text !== action.text || repaired.audioAssetId !== action.audioAssetId || repaired.attention !== undefined)
                throw new Error("Saved audio attention was not resolved");
            }
            results.push({ ...scope, saved: true, audioReady: true, state: action.attention === undefined ? "retained" : "retained_effects_repaired" });
            continue;
          }
          const matching = (await receipts(view)).filter(row => row.actionId === actionId &&
            (input.model === undefined || row.model === input.model) && (input.voice === undefined || row.voice === input.voice));
          if (matching.length > 1) {
            failures.push({ ...scope, candidates: matching.map(row => row.intentId), error: "Multiple matching speech tasks; select an explicit intent ID" });
            continue;
          }
          if (!matching.length) { results.push({ ...scope, saved: false, audioReady: false, state: "missing" }); continue; }
          intentId = matching[0].intentId;
          results.push(await settle(view, await run<Receipt>("tts:status", { intentId }, view)));
        } catch (error) { deps.check(); failures.push({ ...scope, intentId, error: String(error) }); }
      }
    }
  } else {
    const pageNumber = Number(input.pageNumber), list = prepare ? input.actionIds : input.intentIds;
    const scalar = prepare ? input.actionId : input.intentId, ids = list ?? [scalar];
    if (!within(pageNumber) || !actionIds(ids) || list !== undefined && scalar !== undefined) throw new Error("Invalid native speech selection");
    if (prepare && ids.some(id => !root.project.pages[pageNumber - 1].actions.some(a => a.id === id && a.type === "speech" &&
        typeof a.text === "string" && a.text.trim() && a.text.length <= 4000))) throw new Error("Native speech action unavailable");
    for (const id of ids) {
      const scope = prepare ? { pageNumber, actionId: id } : { pageNumber, intentId: id };
      try {
        let view = await open(pageNumber), row: Receipt;
        if (prepare) {
          if (speeches(view).some(a => a.id === id && a.audioAssetId)) {
            results.push({ ...scope, saved: true, audioReady: true, state: "retained" }); continue;
          }
          row = await run<Receipt>("tts:prepare", { actionId: id, model: input.model, voice: input.voice ?? null, reuseExisting: true }, view);
          row = row.phase === "prepared" ? await submit(view, row) : await run<Receipt>("tts:status", { intentId: row.intentId }, view);
        } else {
          let intentId = id;
          try { row = await run<Receipt>("tts:status", { intentId }, view); }
          catch (error) {
            if (!(error instanceof Error) || !("code" in error) || error.code !== "COURSEWARE_TTS_RECEIPT_NOT_FOUND") throw error;
            const matches = await run<Receipt[]>("tts:lookup", { intentId }, view);
            if (matches.length !== 1) {
              failures.push({ ...scope, candidates: matches.map(match => match.intentId), error: matches.length ?
                "Multiple matching speech tasks; select an explicit intent ID" : "No original speech receipt found in this course" });
              continue;
            }
            const target = root.project.pages.findIndex(page => page.pageId === matches[0].pageId) + 1;
            if (!within(target)) throw new Error("Original speech page was removed");
            view = await open(target);
            intentId = matches[0].intentId;
            row = await run<Receipt>("tts:status", { intentId }, view);
          }
          if (input.retryFailed === true && !speeches(view).some(action => action.id === row.actionId && action.audioAssetId)) {
            const model = input.model ?? row.model;
            const voice = input.voice !== undefined ? input.voice : model === row.model ? row.voice : null;
            const retry = await run<Receipt>("tts:prepare", { actionId: row.actionId, model, voice, retryOf: intentId }, view);
            row = retry.phase === "prepared" ? await submit(view, retry) : await run<Receipt>("tts:status", { intentId: retry.intentId }, view);
          }
        }
        results.push(await settle(view, row));
      } catch (error) { deps.check(); failures.push({ ...scope, error: String(error) }); }
    }
  }
  const jobs = results.flatMap(result => result.job && !result.saved ? [{ ...result.job, sourceSha256: sha }] : []);
  const single = !failures.length && results.length === 1 ? results[0] : undefined;
  const saved = failures.length === 0 && results.every(row => row.saved);
  return { ...single, job: single?.job && { ...single.job, sourceSha256: sha }, results, failures, jobs, saved, audioReady: saved,
    sourceSha256: sha, teachingRevision, waitingFor: !failures.length && results.some(result => result.waitingFor === "service") ? "service" : null };
}
