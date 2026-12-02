import { createMaicInteractionCanvas } from './vendor/packages/courseware-runtime/src/maic-interaction-canvas';
import type { CoursewareScenePlanSnapshot } from '@pi-desktop/shared';
import { parseMaicClassroom } from './vendor/packages/courseware-runtime/src/maic-classroom';

export const plan: CoursewareScenePlanSnapshot = {
  relativePath: 'preview/plan.json', sha256: 'preview-plan', approvedSha256: null, title: '认识分数 · 页面样例', bodyPageLimit: 8,
  visualBible: { artDirection: '清新插画，学生易读', characters: '教师与学生', setting: '三年级数学课堂' },
  pages: Array.from({ length: 8 }, (_, i) => ({ pageId: `page-${i + 1}`, sourceHash: `preview-${i}`, title: ['认识分数','平均分','分子与分母','看图读分数','比较分数','生活中的分数','练习与应用','知识总结'][i],
    visibleText: ['把一个整体平均分成若干份', `正文第 ${i + 1} 页`], visualIntent: '使用平均分的圆形图与简洁标注说明分数。', narration: '我们一起观察，整体被平均分成了几份？' })),
};
plan.pages.push({ pageId: 'quiz-1', sourceHash: 'preview-quiz', title: '课堂测验 · 独立互动页', visibleText: ['哪一个表示四分之一？'], visualIntent: '测验', narration: '选择你的答案。',
  quiz: { type: 'quiz', questions: [{ id: 'q1', type: 'single', question: '四分之一表示什么？', options: [{ value: 'A', label: '平均分成四份，取一份' }, { value: 'B', label: '平均分成一份，取四份' }], answer: ['A'] }] } });
export const task = { taskType: 'scene', imported: false, generated: false };
export const story = { schemaVersion: 1, revision: 1, sha256: 'preview-story', approvedSha256: null, educationContext: null, bound: false,
  draft: { title: '分数小侦探 · 故事样例', summary: '通过分享披萨学习平均分与分数。', setting: '课堂小组活动', objectives: ['理解四分之一'], characters: [{ name: '小侦探', description: '善于观察、喜欢提问' }],
    beats: [{ id: 'b1', title: '怎样公平分享？', event: '四位同学分享一个披萨。', objective: '理解四分之一', activity: '把圆形平均分成四份。', assessment: { kind: 'checkpoint', question: '为什么每个人都是四分之一？', referenceAnswer: '因为整体被平均分成四份，每人取一份。' } }],
    assumptions: ['本页面为隔离样例，不执行真实生成。'], bodyPageLimit: 8, durationMinutes: 15 } };
export const classroom = {
  id: 'preview-classroom', createdAt: '2026-11-07', stage: { id: 'preview-stage', name: '认识分数', createdAt: 0, updatedAt: 0 },
  scenes: [
    { id: 'quiz', stageId: 'preview-stage', type: 'quiz', title: '课堂测验', order: 1, actions: [], content: { type: 'quiz', interactionMode: 'classroom_instant_feedback', questions: plan.pages.at(-1)!.quiz!.questions } },
    { id: 'checkpoint', stageId: 'preview-stage', type: 'slide', title: '互动提问', order: 2, content: { type: 'slide', canvas: createMaicInteractionCanvas('checkpoint', '互动提问', '为什么每个人都是四分之一？') },
      metadata: { nativeQuestionElementId: 'checkpoint_question' },
      actions: [{ id: 'checkpoint-action', type: 'interaction_checkpoint', checkpointKind: 'chapter_summary', checkpointId: 'checkpoint-action', chapterId: 'fractions', chapterTitle: '认识分数',
        question: '为什么每个人都是四分之一？', referenceAnswer: { summary: '因为平均分成四份，每人取一份。', keyPoints: ['平均分', '四份取一份'] }, context: { chapterSummary: '理解四分之一', sourceSceneIds: [] } }] },
  ], mediaManifest: [],
};
export const classroomView = { projectId: 'preview-classroom', revision: 'preview-1', sourceRevision: 'preview-source-1', classroom, resourceUrls: {} };
parseMaicClassroom(classroom);
