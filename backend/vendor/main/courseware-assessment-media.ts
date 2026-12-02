import type { ClassroomView } from "./courseware-classroom";
import { prepareMaicAssessmentSpeech, type MaicClassroom } from "@pi-desktop/courseware-runtime/node";
import { coursewareTeachingProgress, type CoursewareProject } from "@pi-desktop/shared";

function assessmentSpeech(scene: MaicClassroom["scenes"][number], manifest: MaicClassroom["audioManifest"]) {
  const ids = Object.values(scene.metadata?.assessmentSpeechIds ?? {});
  const missing = (scene.actions ?? []).filter(action => action.type === "speech" && ids.includes(action.id) &&
    !(action.audioId && manifest?.some(entry => entry.sceneId === scene.id && entry.actionId === action.id && entry.audioId === action.audioId)));
  return { required: ids.length > 0, missing };
}

export function savedTeachingProgress(project: CoursewareProject, view?: ClassroomView) {
  const classroom = view?.classroom;
  if (!view || !classroom || view.projectId !== project.projectId || view.sourceRevision !== project.source.revision ||
      classroom.scenes.length !== project.pages.length || classroom.scenes.some((scene, index) =>
        scene.metadata?.nativePageId !== project.pages[index].pageId || scene.metadata?.nativeTeachingRevision !== project.teachingRevision))
    return coursewareTeachingProgress(project);
  const prepared = prepareMaicAssessmentSpeech(classroom);
  const progress = { total: project.pages.length, audio: 0, ready: 0 };
  for (const [index, page] of project.pages.entries()) {
    const scene = prepared.scenes[index];
    const assessment = assessmentSpeech(scene, prepared.audioManifest);
    const native = coursewareTeachingProgress({ ...project, pages: [page] });
    const nativeSpeech = page.actions.some(action => action.type === "speech");
    if ((assessment.required || nativeSpeech) && !assessment.missing.length && (!nativeSpeech || native.audio))
      progress.audio++;
    if (!assessment.missing.length && !scene.metadata?.nativeTeachingSyncPending &&
        (scene.content.type === "quiz" || scene.metadata?.independentAssessment || native.ready)) progress.ready++;
  }
  return progress;
}

