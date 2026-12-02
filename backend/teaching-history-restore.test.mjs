import test from 'node:test';
import assert from 'node:assert/strict';
import {restoreTeachingHistory} from './teaching-history-restore.mjs';

test('restores deleted-page teaching without overwriting current content or audio',()=>{
 const audio={id:'audio',type:'audio_clip'},checkpoint={id:'q',type:'interaction_checkpoint',checkpointKind:'chapter_summary',chapterId:'old',context:{chapterSummary:'summary',sourceSceneIds:['old']}};
 const project={pages:[{pageId:'new',locked:false,actions:[audio]}]},history={entries:[{pageId:'old',teachingRevision:'v1',actions:[{id:'speech',type:'speech',text:'内容'},checkpoint]}]};
 const restored=restoreTeachingHistory(project,history,'new','old','v1');
 assert.deepEqual(restored.map(action=>action.id),['speech','q','audio']);assert.equal(restored[1].chapterId,'new');assert.deepEqual(restored[1].context.sourceSceneIds,['new']);assert.equal(checkpoint.chapterId,'old');
 assert.throws(()=>restoreTeachingHistory({pages:[{...project.pages[0],actions:[{id:'s',type:'speech',text:'existing'}]}]},history,'new','old','v1'),/已有教学内容/);
 assert.throws(()=>restoreTeachingHistory({pages:[project.pages[0],{pageId:'old'}]},history,'new','old','v1'),/历史页面已变化/);
 assert.throws(()=>restoreTeachingHistory(project,history,'new','old','v2'),/历史页面已变化/);
});
