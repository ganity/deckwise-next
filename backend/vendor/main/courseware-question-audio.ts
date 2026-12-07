import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { prepareMaicAssessmentSpeech } from "@pi-desktop/courseware-runtime/node";
import { COURSEWARE_DOUBAO_TTS_V2, coursewareDoubaoVoices, type CoursewareEducationContext } from "@pi-desktop/shared";
import type { ClassroomView } from "./courseware-classroom";
import type { DesktopAuthSession } from "./auth-session";
import { readClassroomAsset } from "./courseware-classroom-assets";
import { requestHash, type CoursewareTtsRequest } from "./courseware-media";
import { coursewareMediaSubmissionProject } from "./courseware-media-scope";
import { resolveRealPathForCreateWithinRoot } from "./fs-panel";

type Host = { call<T>(method: string, params: unknown): Promise<T> };
export async function classroomQuestionAudio(saved: ClassroomView, input: {
  sessionId: string; workspace: string; host: Host; repair: boolean; check(): void;
  auth: Pick<DesktopAuthSession, "getCoursewarePrincipal" | "coursewareMedia">;
  education?: CoursewareEducationContext;
  decode(bytes: Buffer): Promise<number>;
}) {
  if (!saved.classroom || !saved.revision) throw new Error("Saved classroom questions unavailable");
  const classroom = prepareMaicAssessmentSpeech(saved.classroom);
  const targets = classroom.scenes.flatMap((scene,index) => {
    const ids = Object.values(scene.metadata?.assessmentSpeechIds ?? {});
    return (scene.actions ?? []).flatMap(action => action.type === "speech" && ids.includes(action.id)
      ? [{ sceneId: scene.id, speech: action, pageNumber: index + 1 }] : []);
  });
  const missing = [];
  for (const target of targets) {
    const entry = classroom.audioManifest?.find(a => a.sceneId === target.sceneId && a.actionId === target.speech.id && a.audioId === target.speech.audioId);
    if (entry && ["audio/mpeg","audio/wav"].includes(entry.mimeType)) {
      try { await readClassroomAsset(input.workspace, entry); continue; } catch { /* recover the original asset */ }
    }
    missing.push(target);
  }
  let revision = saved.revision;
  if (input.repair && missing.length) {
    const media = input.auth.coursewareMedia, principal = input.auth.getCoursewarePrincipal();
    const check = () => { input.check(); principal.assertCurrent(); };
    const model = (await media.getTtsModels(undefined, input.education)).find(m => m.voices.length || m.providerDefaultVoice);
    if (!model) throw new Error("没有可用的题干配音模型或音色");
    for (const { sceneId, speech } of missing) {
      check();
      const scope = { sessionId: input.sessionId, projectId: saved.projectId, expectedRevision: revision, expectedSourceRevision: saved.sourceRevision };
      const request: CoursewareTtsRequest = { kind: "tts", model: model.model, voice: model.voices[0] ?? null, input: speech.text };
      const reference = (candidate: CoursewareTtsRequest) => {
        const hash = requestHash(candidate);
        const key = "maic-" + createHash("sha256").update(JSON.stringify([principal.key, saved.projectId, sceneId, speech.id, hash])).digest("hex");
        return { idempotencyKey: key, requestHash: hash };
      };
      let order = reference(request);
      let original = await media.findTts(order, undefined, request.model);
      if (!original && request.model === COURSEWARE_DOUBAO_TTS_V2) {
        // Previous automatic readings may have been charged before their audio was saved to the classroom.
        const [tiancai, tina] = coursewareDoubaoVoices();
        const legacySelections = [
          ["doubao-tts", tina],
          ["doubao-tts", tiancai],
          ["doubao-tts", "zh_female_vv_uranus_bigtts"],
          ["tts-doubao-tiancai", tiancai],
          ["tts-doubao-tina", tina],
        ];
        for (const [legacyModel, voice] of legacySelections) {
          check();
          const previous = reference({ ...request, model: legacyModel, voice });
          original = await media.findTts(previous, undefined, legacyModel);
          if (original) {
            order = previous;
            break;
          }
        }
      }
      check();
      let task = original ?? await media.submitConfirmedTts(order.idempotencyKey, request, await media.getTtsQuote(request.model, request.voice), undefined, undefined, check, async () => {
        check(); return coursewareMediaSubmissionProject(await input.host.call("courseware.classroom.mediaScope", scope), input.sessionId);
      });
      const ref = { ...order, taskId: task.taskId };
      const deadline = Date.now() + 120_000;
      while (["queued","submitting","submitted","archiving"].includes(task.state) && Date.now() < deadline) {
        check(); await delay(1000); check(); task = await media.get(ref);
      }
      if (task.state !== "ready") throw new Error(`题干配音原订单 ${task.taskId} 当前状态 ${task.state}`);
      check();
      const { task: archived, bytes } = await media.download(ref), asset = archived.assetRef;
      if (!asset || !["audio/wav","audio/mpeg"].includes(asset.mime) || !bytes.length || bytes.length > 16 * 1024 * 1024 ||
          createHash("sha256").update(bytes).digest("hex") !== asset.sha256) throw new Error("题干音频文件校验失败");
      const duration = await input.decode(bytes);
      if (!Number.isFinite(duration) || duration <= 0) throw new Error("题干音频无法解码");
      const url = `.deckwise-ppt/classroom-assets/${asset.sha256}.${asset.mime === "audio/wav" ? "wav" : "mp3"}`;
      const path = await resolveRealPathForCreateWithinRoot(input.workspace, url);
      if (!path) throw new Error("Invalid question audio path");
      await mkdir(dirname(path), { recursive: true });
      if (await resolveRealPathForCreateWithinRoot(input.workspace, url) !== path) throw new Error("Question audio directory changed");
      try { await writeFile(path, bytes, { flag: "wx", mode: 0o600 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      const audioId = "tts-" + asset.sha256;
      const entry = { sceneId, actionId: speech.id, assetId: audioId, audioId, mimeType: asset.mime, url, originalUrl: url };
      await readClassroomAsset(input.workspace, entry);
      speech.audioId = audioId; speech.audioUrl = url;
      classroom.audioManifest = [...(classroom.audioManifest ?? []).filter(a => a.sceneId !== sceneId || a.actionId !== speech.id), entry];
      check();
      const update = await input.host.call<ClassroomView>("courseware.classroom.write", { ...scope, classroom });
      const retained = update.classroom?.audioManifest?.some(a => a.sceneId === sceneId && a.actionId === speech.id && a.audioId === audioId);
      if (!update.revision || !retained) throw new Error("课堂保存后未绑定题干音频，请重新读取原订单");

      revision = update.revision;
    }
  }
  input.check();
  return { required: targets.length, pageNumbers: [...new Set(targets.map(target => target.pageNumber))], revision, missing: input.repair ? [] : missing.map(t => ({
    code: "QUESTION_AUDIO_MISSING", pageNumber: t.pageNumber, actionId: t.speech.id, repairable: true, repair: "questionAudio",
    message: "课堂题干朗读尚未保存可用音频。完整课件任务请调用 courseware_media_context({continueTeaching:true}) 补齐题干配音。" })) };
}
