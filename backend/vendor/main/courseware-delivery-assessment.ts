import { parseMaicClassroom, type MaicClassroom } from "@pi-desktop/courseware-runtime/node";
import type { CoursewareProject } from "@pi-desktop/shared";

/** Export authored quiz content and its existing assets. */
export function projectDeliveryAssessments(
  classroom: MaicClassroom,
  pages: CoursewareProject["pages"],
  assessments: Record<string, unknown> = {},
  assetPaths: ReadonlyMap<string, { url: string; mimeType: string }> = new Map(),
): MaicClassroom {
  const next = structuredClone(classroom);
  const scenes: MaicClassroom["scenes"] = [];
  for (const scene of next.scenes) {
    scenes.push(scene);
    const page = pages.find(page => page.pageId === scene.id);
    const checkpoints = page?.actions.filter(action => action.type === "interaction_checkpoint" && action.checkpointKind === "chapter_summary") ?? [];
    const storedQuiz = assessments[scene.id];
    if (storedQuiz !== undefined) {
      const content = parseMaicClassroom({ id: next.id, stage: next.stage, createdAt: next.createdAt,
        scenes: [{ id: scene.id, stageId: scene.stageId, title: scene.title, order: scene.order, type: "quiz", content: storedQuiz, actions: [] }] }).scenes[0].content;
      if (content.type !== "quiz") throw new Error("Invalid embedded native Quiz");
      const id = scene.id + "-quiz-" + String(checkpoints[0]?.id ?? "embedded");
      if (next.scenes.some(other => other.id === id) || scenes.some(other => other.id === id)) throw new Error("Assessment scene identity collision");
      scene.metadata = { ...scene.metadata, assessmentSceneId: id };
      scene.actions = scene.actions?.filter(action => !checkpoints.some(item => item.id === action.id));
      const imageAssets = new Map<string, { url: string; mimeType: string }>();
      for (const q of content.questions) for (const image of [q.image, ...(q.options ?? []).map(option => option.image)]) if (image) {
        const asset = assetPaths.get(image.src);
        if (!asset) throw new Error("Unarchived native assessment image");
        imageAssets.set(image.src, asset);
        image.src = asset.url;
        image.assetId = image.assetId ?? asset.url;
        image.mimeType = image.mimeType ?? asset.mimeType;
      }
      for (const [source, asset] of imageAssets) if (!next.mediaManifest?.some(entry => entry.src === asset.url)) {
        next.mediaManifest = [...(next.mediaManifest ?? []), { sceneId: id, elementId: source, assetId: source,
          assetType: "image", mimeType: asset.mimeType, src: asset.url, originalSrc: asset.url }];
      }
      scenes.push({ id, stageId: scene.stageId, type: "quiz", title: scene.title, order: 0, content, actions: [] });
      continue;
    }
  }
  next.scenes = scenes.map((scene, order) => ({ ...scene, order }));
  return parseMaicClassroom(next);
}
