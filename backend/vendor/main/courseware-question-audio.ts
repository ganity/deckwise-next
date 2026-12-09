import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { prepareMaicAssessmentSpeech } from "@pi-desktop/courseware-runtime/node";
import { COURSEWARE_DOUBAO_TTS_V2, coursewareDoubaoVoices, type CoursewareEducationContext } from "@pi-desktop/shared";
import type { ClassroomView } from "./courseware-classroom";
import type { DesktopAuthSession } from "./auth-session";
import { readClassroomAsset } from "./courseware-classroom-assets";
import { requestHash, type CoursewareTtsRequest, type CoursewareTtsTask } from "./courseware-media";
import { coursewareRetryable, coursewareRetryIntentId } from "./courseware-retry";
import { coursewareMediaSubmissionProject, isCoursewareMediaPermissionRefusal } from "./courseware-media-scope";
import { resolveRealPathForCreateWithinRoot } from "./fs-panel";
import { COURSEWARE_GENERATION_LIMITS } from "./courseware-generation-queue";

type Host = { call<T>(method: string, params: unknown): Promise<T> };
export async function classroomQuestionAudio(saved: ClassroomView, input: {
  sessionId: string; workspace: string; host: Host; repair: boolean; retryTaskId?: string; check(): void;
  auth: Pick<DesktopAuthSession, "getCoursewarePrincipal" | "coursewareMedia">;
  education?: CoursewareEducationContext;
  decode(bytes: Buffer): Promise<number>;
}) {
  if (!saved.classroom || !saved.revision) throw new Error("Saved classroom questions unavailable");
  let classroom = prepareMaicAssessmentSpeech(saved.classroom);
  const targets = classroom.scenes.flatMap((scene,index) => {
    const ids = Object.values(scene.metadata?.assessmentSpeechIds ?? {});
    return (scene.actions ?? []).flatMap(action => action.type === "speech" && ids.includes(action.id)
      ? [{ sceneId: scene.id, speech: action, pageNumber: index + 1 }] : []);
  });
  const missing = [];
  const issue = (pageNumber: number, actionId: string, task?: CoursewareTtsTask, unknown = false) => ({
    code: "QUESTION_AUDIO_MISSING", pageNumber, actionId, repairable: true, repair: "questionAudio",
    ...(task ? { taskId: task.taskId } : {}),
    ...(unknown || task ? { state: unknown ? "submission_unknown" : task?.state } : {}),
    message: unknown ? "题干配音订单提交结果不明，等待原订单回执。" : task ? `题干配音订单 ${task.taskId} 当前状态 ${task.state}`
      : "课堂题干朗读尚未保存可用音频。",
  });
  for (const target of targets) {
    const entry = classroom.audioManifest?.find(a => a.sceneId === target.sceneId && a.actionId === target.speech.id && a.audioId === target.speech.audioId);
    if (entry && ["audio/mpeg","audio/wav"].includes(entry.mimeType)) {
      try { await readClassroomAsset(input.workspace, entry); continue; } catch { /* recover the original asset */ }
    }
    missing.push(target);
  }
  let revision = saved.revision;
  const issues: Array<ReturnType<typeof issue> | undefined> = [];
  if (input.repair && missing.length) {
    const media = input.auth.coursewareMedia, principal = input.auth.getCoursewarePrincipal();
    let sourceChanged = false;
    const check = () => {
      input.check();
      principal.assertCurrent();
      if (sourceChanged) throw new Error("题干配音的课件源版本已改变");
    };
    const project = { sessionId: input.sessionId, projectId: saved.projectId };
    const scope = () => ({ ...project, expectedRevision: revision, expectedSourceRevision: saved.sourceRevision });
    // One document revision covers all questions. Serialize admission and local saves.
    let classroomQueue = Promise.resolve();
    const withClassroom = <T>(operation: () => Promise<T>) => {
      const result = classroomQueue.then(operation);
      classroomQueue = result.then(() => {}, () => {});
      return result;
    };
    const updateClassroom = (current: ClassroomView) => {
      if (current.projectId !== saved.projectId || current.sourceRevision !== saved.sourceRevision) {
        sourceChanged = true;
        check();
      }
      if (!current.classroom || !current.revision) throw new Error("Saved classroom questions unavailable");
      classroom = prepareMaicAssessmentSpeech(current.classroom);
      revision = current.revision;
    };
    const readClassroom = async () => updateClassroom(await input.host.call<ClassroomView>("courseware.classroom.get", project));
    let catalog: ReturnType<typeof media.getTtsModels> | undefined;
    const requestFor = async (text: string): Promise<CoursewareTtsRequest> => {
      const model = (await (catalog ??= media.getTtsModels(undefined, input.education))).find(m => m.voices.length || m.providerDefaultVoice);
      if (!model) throw new Error("没有可用的题干配音模型或音色");
      return { kind: "tts", model: model.model, voice: model.voices[0] ?? null, input: text };
    };
    const repairQuestion = async ({ sceneId, speech, pageNumber }: typeof missing[number]) => {
      let task: CoursewareTtsTask | null | undefined;
      let stage = "查询订单";
      const currentSpeech = (document: typeof classroom) => document.scenes.find(scene => scene.id === sceneId)?.actions?.find(
        action => action.type === "speech" && action.id === speech.id);
      const assertSpeech = (document: typeof classroom) => {
        const action = currentSpeech(document);
        if (action?.type !== "speech" || action.text !== speech.text) throw new Error("题干已改变，请重新读取该页");
        return action;
      };
      try {
        check();
        const reference = (candidate: CoursewareTtsRequest) => {
          const hash = requestHash(candidate);
          const key = "maic-" + createHash("sha256").update(JSON.stringify([principal.key, saved.projectId, sceneId, speech.id, hash])).digest("hex");
          return { idempotencyKey: key, requestHash: hash };
        };
        type Order = ReturnType<typeof reference> & { model: string };
        type Dispatch = { original?: Order; successors: Record<string, Order> };
        const journalKey = "task:question-" + createHash("sha256")
          .update(JSON.stringify([saved.projectId, sceneId, speech.id, speech.text])).digest("hex");
        const journalScope = { principalKey: principal.key, key: journalKey };
        const journal = await input.host.call<{ revision: number; value: Dispatch } | null>("courseware.mediaRelay.read", journalScope);
        const orderFor = (candidate: CoursewareTtsRequest): Order => ({ ...reference(candidate), model: candidate.model });
        let order = journal?.value.original;
        let initialRequest: CoursewareTtsRequest | undefined;
        if (!order) {
          initialRequest = await requestFor(speech.text);
          order = orderFor(initialRequest);
        }
        const lookup = ({ idempotencyKey, requestHash, model }: Order) =>
          media.findTts({ idempotencyKey, requestHash }, undefined, model);
        task = await lookup(order);
        if (!task && initialRequest?.model === COURSEWARE_DOUBAO_TTS_V2) {
          // Legacy reads may have been charged before their audio was saved to the classroom.
          const [tiancai, tina] = coursewareDoubaoVoices();
          for (const [model, voice] of [
            ["doubao-tts", tina], ["doubao-tts", tiancai], ["doubao-tts", "zh_female_vv_uranus_bigtts"],
            ["tts-doubao-tiancai", tiancai], ["tts-doubao-tina", tina],
          ]) {
            check();
            const previous = orderFor({ ...initialRequest, model, voice });
            task = await lookup(previous);
            if (task) { order = previous; break; }
          }
        }
        const original = order;
        const successors = journal?.value.successors ?? {};
        const submit = async (candidate: Order, request: CoursewareTtsRequest, previous?: Order) => {
          check();
          stage = "提交订单";
          const quote = await media.getTtsQuote(request.model, request.voice);
          let targetProjectId: string | undefined;
          let dispatchedRevision: number | undefined;
          try {
            return await media.submitConfirmedTts(candidate.idempotencyKey, request, quote, undefined, undefined, check, async () => {
              check();
              targetProjectId = await withClassroom(async () => {
                check();
                assertSpeech(classroom);
                let admitted;
                try { admitted = await input.host.call("courseware.classroom.mediaScope", scope()); }
                catch (error) {
                  if (!(error instanceof Error) || Reflect.get(error, "errorCode") !== "COURSEWARE_CONFLICT") throw error;
                  await readClassroom();
                  check();
                  assertSpeech(classroom);
                  admitted = await input.host.call("courseware.classroom.mediaScope", scope());
                }
                return coursewareMediaSubmissionProject(admitted, input.sessionId);
              });
              check();
              const savedDispatch = await input.host.call<{ revision: number }>("courseware.mediaRelay.write", {
                ...journalScope, expectedRevision: journal?.revision ?? 0,
                value: { original, successors: previous ? { ...successors, [previous.idempotencyKey]: candidate } : successors } });
              dispatchedRevision = savedDispatch.revision;
              return targetProjectId;
            });
          } catch (error) {
            check();
            if (dispatchedRevision !== undefined && isCoursewareMediaPermissionRefusal(error, targetProjectId)) {
              await input.host.call("courseware.mediaRelay.write", { ...journalScope, expectedRevision: dispatchedRevision,
                value: journal?.value ?? { successors: {} } });
            }
            if (!(error instanceof Error) || !["COURSEWARE_MEDIA_TRANSPORT_FAILED", "COURSEWARE_MEDIA_WAIT_CANCELLED"].includes(error.message))
              throw error;
            return lookup(candidate);
          }
        };
        let matchedRetry = false, dispatchUnknown = !!journal?.value.original && !task;
        for (let attempt = 0; task && ["failed", "cancelled", "archive_failed"].includes(task.state); attempt++) {
          if (attempt >= 1000) throw new Error("Too many question audio attempts");
          check();
          const child = successors[order.idempotencyKey];
          const matches = input.retryTaskId === task.taskId;
          matchedRetry ||= matches;
          if (child) {
            order = child;
            task = await lookup(order);
            dispatchUnknown = !task;
          } else {
            if (!matches || !coursewareRetryable(task)) break;
            const previous = order;
            const request = initialRequest ?? await requestFor(speech.text);
            order = { ...orderFor(request), idempotencyKey: coursewareRetryIntentId(order.idempotencyKey) };
            task = await submit(order, request, previous);
            dispatchUnknown = !task;
            break;
          }
        }
        if (!dispatchUnknown && !input.retryTaskId && !task && initialRequest) {
          task = await submit(order, initialRequest);
          dispatchUnknown = !task;
        }
        if (!task || input.retryTaskId && !matchedRetry) return issue(pageNumber, speech.id, task ?? undefined, dispatchUnknown);
        stage = "查询订单";
        const ref = { idempotencyKey: order.idempotencyKey, requestHash: order.requestHash, taskId: task.taskId };
        const deadline = Date.now() + 120_000;
        while (["queued","submitting","submitted","archiving"].includes(task.state) && Date.now() < deadline) {
          check(); await delay(1000); check(); task = await media.get(ref);
        }
        if (task.state !== "ready") return issue(pageNumber, speech.id, task);
        check();
        stage = "下载或校验音频";
        const { task: archived, bytes } = await media.download(ref), asset = archived.assetRef;
        if (!asset || !["audio/wav","audio/mpeg"].includes(asset.mime) || !bytes.length || bytes.length > 16 * 1024 * 1024 ||
            createHash("sha256").update(bytes).digest("hex") !== asset.sha256) throw new Error("题干音频文件校验失败");
        const duration = await input.decode(bytes);
        if (!Number.isFinite(duration) || duration <= 0) throw new Error("题干音频无法解码");
        const mimeType = asset.mime;
        stage = "保存题干音频";
        await withClassroom(async () => {
          check();
          const previousAudio = assertSpeech(classroom);
          const url = `.deckwise-ppt/classroom-assets/${asset.sha256}.${mimeType === "audio/wav" ? "wav" : "mp3"}`;
          const path = await resolveRealPathForCreateWithinRoot(input.workspace, url);
          if (!path) throw new Error("Invalid question audio path");
          await mkdir(dirname(path), { recursive: true });
          if (await resolveRealPathForCreateWithinRoot(input.workspace, url) !== path) throw new Error("Question audio directory changed");
          try { await writeFile(path, bytes, { flag: "wx", mode: 0o600 }); }
          catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
          const audioId = "tts-" + asset.sha256;
          const entry = { sceneId, actionId: speech.id, assetId: audioId, audioId, mimeType, url, originalUrl: url };
          await readClassroomAsset(input.workspace, entry);
          const retained = () => {
            const action = assertSpeech(classroom);
            return action.audioId === audioId && action.audioUrl === url &&
              classroom.audioManifest?.some(item => item.sceneId === sceneId && item.actionId === speech.id && item.audioId === audioId && item.url === url);
          };
          const write = async () => {
            const updated = structuredClone(classroom);
            const action = assertSpeech(updated);
            if (action.audioId !== previousAudio.audioId || action.audioUrl !== previousAudio.audioUrl)
              throw new Error("题干的配音已改变，请重新读取该页");
            action.audioId = audioId;
            action.audioUrl = url;
            updated.audioManifest = [...(updated.audioManifest ?? []).filter(item => item.sceneId !== sceneId || item.actionId !== speech.id), entry];
            check();
            updateClassroom(await input.host.call<ClassroomView>("courseware.classroom.write", { ...scope(), classroom: updated }));
          };
          if (retained()) return;
          const previousRevision = revision;
          try { await write(); }
          catch (error) {
            check();
            // A lost write reply may already have committed this binding.
            await readClassroom();
            check();
            if (retained()) return;
            if (revision === previousRevision) throw error;
            await write();
          }
          if (!retained()) throw new Error("课堂保存后未绑定题干音频，请重新读取原订单");
        });
      } catch (error) {
        check();
        const result = issue(pageNumber, speech.id, task ?? undefined);
        return { ...result, message: `题干配音${stage}失败：${error instanceof Error ? error.message : String(error)}` };
      }
    };
    let next = 0;
    const workers = Array.from({ length: Math.min(missing.length, COURSEWARE_GENERATION_LIMITS.tts) }, async () => {
      while (next < missing.length) {
        check();
        const index = next++;
        issues[index] = await repairQuestion(missing[index]);
      }
    });
    const results = await Promise.allSettled(workers);
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }
  input.check();
  return { required: targets.length, pageNumbers: [...new Set(targets.map(target => target.pageNumber))], revision, missing: input.repair ? issues.filter(value => value !== undefined) : missing.map(t => issue(t.pageNumber, t.speech.id)) };
}
