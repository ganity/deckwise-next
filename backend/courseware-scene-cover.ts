import type { CoursewareSceneImageView, CoursewareScenePlanSnapshot } from "../renderer/vendor/packages/shared/src/courseware-scene-plan";

/** The journal lists attempts oldest first. An adopted cover remains authoritative. */
export function sceneCoverCandidate(plan: CoursewareScenePlanSnapshot, images: readonly CoursewareSceneImageView[]) {
  const pageId = plan.pages.find(page => !page.quiz && !page.teaching?.question)?.pageId;
  const covers = images.filter(row => row.current && row.planSha256 === plan.sha256 &&
    row.pageId === pageId && row.target.kind === "visualMaster");
  return covers.find(row => row.selected && row.asset) ?? covers.at(-1);
}
