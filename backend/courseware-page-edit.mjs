import { isDeepStrictEqual } from 'node:util';
import { progressHash } from './courseware-progress.mjs';
import { isCoursewareAttentionIntent, replaceNarrationText } from './domain.mjs';

// Operate on one verified page. The writer owns the revision check and the transaction.
function speechId(operationId,index) {
  return 'speech-'+progressHash([operationId,index]).slice(0,32);
}

export function editTeachingPage(page, objects, edit, music) {
  const actions = structuredClone(page.actions);
  if (page.locked) throw Error('页面已锁定');
  if (edit.kind === 'musicSlot') {
    if (!music) throw Error('当前页的已批准教学要求没有音乐');
    if (actions.some(action => ['music_slot', 'audio_clip'].includes(action.type))) return actions;
    const firstSpeech = actions.findIndex(action => action.type === 'speech');
    actions.splice(firstSpeech < 0 ? actions.length : firstSpeech + 1, 0, {
      id: 'music-'+progressHash(page.pageId).slice(0,32), type: 'music_slot',
      title: music.purpose.trim().slice(0,100).replace(/[\uD800-\uDBFF]$/u,''), prompt: music.prompt,
    });
    return actions;
  }
  if (edit.kind === 'adoptScript') {
    if (!Array.isArray(edit.segments)||!edit.segments.length||edit.segments.length>1000||
        edit.segments.some(text=>typeof text!=='string'||!text.trim()||text.length>4000||text.includes('\0')))
      throw Error('讲解词分页不符合要求');
    let index=0,insertAt=actions.length;
    const next=[];
    for(const action of actions){
      if(action.type!=='speech')next.push(action);
      else {
        const text=edit.segments[index++];
        if(text!==undefined)next.push(replaceNarrationText(action,text));
        insertAt=next.length;
      }
    }
    next.splice(insertAt,0,...edit.segments.slice(index).map((text,offset)=>({
      id:speechId(edit.operationId,index+offset),type:'speech',source:'external',text,
    })));
    return next;
  }
  if (edit.kind === 'draft') {
    if (!Array.isArray(edit.segments) || !edit.segments.length) throw Error('缺少可配音的正文');
    if (actions.some(a => a.type === 'speech')) throw Error('本页已有讲稿，请读取已保存的内容');
    const targets = new Set(objects.map(object => object.objectId));
    for (const [index, segment] of edit.segments.entries()) {
      const text = typeof segment === 'string' ? segment : segment?.text;
      const attention = segment?.attention;
      if (typeof text !== 'string' || !text.trim() || text.length > 4000) throw Error('缺少可配音的正文');
      if (attention !== undefined && (!isCoursewareAttentionIntent(attention) || !attention.objectIds.every(id => targets.has(id)))) {
        throw Error(`第 ${index + 1} 段的教学效果或对象无效，请从本页 objects 中选择`);
      }
      actions.push({id:speechId(edit.operationId,index),type:'speech',source:'generated',text,
        ...(attention && {attention})});
    }
    return actions;
  }
  const index = actions.findIndex(a => a.id === edit.actionId && a.type === 'speech');
  if (index < 0) throw Error('讲解片段已改变');
  const speech = actions[index];
  if (edit.kind === 'sentence') {
    if (!edit.text?.trim()) throw Error('缺少替换讲稿');
    if (speech.text === edit.text && (!edit.attention || isDeepStrictEqual(speech.attention,edit.attention))) return actions;
    if (speech.text !== edit.originalText) throw Error(`原讲解词已改变。目标句 ${edit.actionId} 当前为「${speech.text}」`);
    if (edit.attention && (!isCoursewareAttentionIntent(edit.attention) ||
        !edit.attention.objectIds.every(id => objects.some(object => object.objectId === id)))) {
      throw Error('请选择本页已核验的教学对象');
    }
    actions[index] = replaceNarrationText(speech,edit.text);
    if (edit.attention && speech.text !== edit.text) {
      delete actions[index].visualCues;
      actions[index].attention = edit.attention;
    }
    return actions;
  }
  const destination = actions.find(a => a.type === 'speech' && a.id === (edit.destinationActionId ?? edit.actionId));
  let cue = speech.visualCues?.find(c => c.id === edit.cueId);
  if (edit.kind === 'addCue') {
    if (cue || !['spotlight','highlight','element_animation'].includes(edit.effectType) || !edit.objectId) throw Error('请选择新的效果编号及有效对象');
    cue = {id:edit.cueId,effect:{type:edit.effectType}};
    if (edit.effectType === 'element_animation') cue.effect.effect = edit.animation ?? 'fadeIn';
    (speech.visualCues ??= []).push(cue);
  }
  if (!cue || !destination) throw Error('请读取当前讲解和效果编号');
  if (!Number.isSafeInteger(edit.atMs) || !Number.isSafeInteger(edit.endMs) || edit.atMs < 0 ||
      edit.atMs >= edit.endMs || !(destination.durationMs >= edit.endMs)) throw Error('效果超出了对应语音的播放时间');
  if (edit.kind === 'cue' && edit.objectId === undefined && cue.effect.type !== 'element_animation') throw Error('效果调整必须指定核验过的对象');
  if (edit.objectId !== undefined) {
    if (!objects.some(o => o.objectId === edit.objectId)) throw Error('当前页没有该对象');
    if (cue.effect.type === 'highlight') {
      cue.effect.elementIds = [edit.objectId];
      delete cue.effect.elementId;
    } else {
      cue.effect.elementId = edit.objectId;
      delete cue.effect.elementIds;
    }
  }
  cue.atMs = edit.atMs;
  cue.endMs = edit.endMs;
  if (cue.effect.type==="element_animation" && !(destination.durationMs >= edit.endMs)) throw Error("动画超出了当前讲解时长");
  if (cue.effect.type!=="element_animation" && cue.effect.type!=="spotlight" && cue.effect.type!=="highlight") throw Error("效果类型不可局部修改");
  if (destination !== speech) {
    if (destination.visualCues?.some(c => c.id === cue.id)) throw Error('目标讲解已有同名效果');
    speech.visualCues = speech.visualCues.filter(c => c.id !== cue.id);
    (destination.visualCues ??= []).push(cue);
  }
  destination.visualCues.sort((a,b)=>a.atMs-b.atMs);
  return actions;
}

const objectBindings = objects => objects.map(o => [o.objectId, o.importElementId]);

function tokenForPage(project, page, objects) {
  return progressHash([project.projectId, page.pageId, project.source.sha256, page.actions, objectBindings(objects)]);
}

export async function applyTeachingEdit(args, current, write, journal) {
  const {project,page,objects} = current;
  const binding = {projectId:project.projectId,pageId:page.pageId,sourceSha256:project.source.sha256,teachingRevision:project.teachingRevision};
  const pageToken = tokenForPage(project,page,objects);
  if (!args.kind) {
    current.progress?.saveReviewed(current.sessionId,project.projectId,pageToken,'edit-page',page.pageId,binding.sourceSha256);
    const facts = {projectId:project.projectId,pageId:page.pageId,text:current.text,notes:current.notes,width:current.width,height:current.height,actions:page.actions,objects};
    return {...facts,...binding,pageToken,pageCount:project.pages?.length,pageNumber:args.pageNumber,draftContextHash:progressHash(facts)};
  }
  const receipt = {saved:true,projectId:project.projectId,operationId:args.operationId,pageId:binding.pageId,pageNumber:args.pageNumber};
  const verifyMusicSlot = savedPage => {
    if (args.kind !== 'musicSlot') return;
    const slot = savedPage?.actions.find(action => action.type === 'music_slot');
    if (slot) receipt.musicSlot = slot;
    else if (!savedPage?.actions.some(action => action.type === 'audio_clip')) throw Error('保存后未找到目标页的音乐位置');
  };
  const cueEdit = args.kind === 'cue' || args.kind === 'addCue';
  const cueContinuation = token => !cueEdit ? {} : token
    ? {pageToken:token,next:'For another effect on this page, use this returned pageToken and a new operationId. Wait for each save before submitting the next edit.'}
    : {next:'Read this page again before making another effect edit.'};
  if (args.kind === 'sentence') receipt.actionIds = [args.actionId];
  if (args.kind === 'draft' && Array.isArray(args.segments)) {
    const next = project.pages?.[args.pageNumber];
    if (next && !next.locked && !next.actions.some(action => action.type === 'speech')) receipt.nextDraftPage = args.pageNumber + 1;
    receipt.actionIds = args.segments.map((_,index)=>speechId(args.operationId,index));
    receipt.next = 'Draft saved. For requested audio use these actionIds together in courseware_media_prepare(kind:tts) with the returned sourceSha256. Existing attention is timed automatically.';
  }
  if (args.pageToken === undefined && (args.projectId !== binding.projectId || args.pageId !== binding.pageId)) throw Error('课件或页面已改变');
  const key = progressHash(Object.entries(args).sort(([a],[b])=>a.localeCompare(b)));
  const prior = journal?.read(key);
  if (prior?.result) return prior.result;
  if (prior?.actionsHash === progressHash(page.actions)) {
    verifyMusicSlot(page);
    const result={...receipt,...binding,...cueContinuation(pageToken)};
    journal.finish(key,result);
    return result;
  }
  // A sentence has its own compare-and-set (actionId + originalText). Keep its original page binding.
  const tokenSource = args.kind === 'sentence' && args.pageToken !== undefined
    ? current.progress?.readReviewed(current.sessionId,project.projectId,args.pageToken,'edit-page',page.pageId)
    : undefined;
  const sentenceBound = args.kind === 'sentence' && (args.pageToken === undefined
    ? args.sourceSha256 === binding.sourceSha256
    : tokenSource !== undefined && (!args.attention || tokenSource === binding.sourceSha256));
  const currentVersion = args.pageToken !== undefined ? args.pageToken === pageToken :
    args.sourceSha256 === binding.sourceSha256 && args.teachingRevision === binding.teachingRevision;
  if (!currentVersion && !sentenceBound) {
    throw Error('课件或讲稿版本已改变，请读取目标页。确认对象和语音时长后再提交一次，若再次冲突则报告受影响的页和效果。');
  }
  const undo = current.progress && args.kind==='undoScript' && current.progress.readReviewed(
    current.sessionId,project.projectId,page.pageId,'adopted-chat-script',progressHash(page.actions));
  if(args.kind==='undoScript'&&!undo)throw Error('讲稿已改变或没有可撤销的采用记录');
  const actions = undo ? JSON.parse(undo) : editTeachingPage(page,objects,args,current.music);
  journal?.prepare(key,progressHash(actions),args.kind === 'sentence' ? prior?.actionsHash : undefined);
  const changed = !isDeepStrictEqual(actions,page.actions);
  if(changed&&args.kind==='adoptScript')current.progress?.saveReviewed(current.sessionId,project.projectId,page.pageId,
    'adopted-chat-script',progressHash(actions),JSON.stringify(page.actions));
  const saved = changed ? await write(actions) : {project,objects};
  const savedProject = saved.project;
  const savedPage = changed ? savedProject.pages?.[args.pageNumber-1] : page;
  verifyMusicSlot(savedPage);
  const savedToken = cueEdit && savedProject.projectId === project.projectId && savedPage?.pageId === page.pageId &&
    isDeepStrictEqual(savedPage.actions,actions) && isDeepStrictEqual(objectBindings(saved.objects),objectBindings(objects))
    ? tokenForPage(savedProject,savedPage,saved.objects) : undefined;
  if(args.kind==='adoptScript') {
    receipt.audioNeedsUpdate=actions.some(action=>action.type==='speech'&&!action.audioUrl&&!action.audioAssetId);
    receipt.canUndo=changed;
  }
  const result = {...receipt,sourceSha256:savedProject.source.sha256,teachingRevision:savedProject.teachingRevision,...cueContinuation(savedToken)};
  journal?.finish(key,result);
  return result;
}
