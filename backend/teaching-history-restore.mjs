export function restoreTeachingHistory(project,history,pageId,historyPageId,historyRevision) {
  const page=project.pages.find(item=>item.pageId===pageId);
  if(!page||page.locked||page.actions.some(action=>action.type!=='audio_clip'))throw Error('当前页面已有教学内容或已锁定，不能恢复历史');
  const entry=history.entries.find(item=>item.pageId===historyPageId&&item.teachingRevision===historyRevision);
  if(!entry||project.pages.some(item=>item.pageId===entry.pageId))throw Error('历史页面已变化，请重新读取');
  const restored=entry.actions.map(action=>action.checkpointKind==='chapter_summary'?{...action,chapterId:page.pageId,context:{...action.context,sourceSceneIds:[page.pageId]}}:action);
  return [...restored,...page.actions];
}
