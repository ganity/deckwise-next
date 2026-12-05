import {readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {resolveChatReference} from './composer.mjs';
import {projectChat} from './chat-projection.mjs';
import {sourceHash,parseGenerationScript, isGenerationScript} from './domain.mjs';
import {coursewareScriptPageLabel} from '../renderer/vendor/packages/shared/src/courseware-enrichment.ts';

export async function coursewareMessages(state, {ids, limit = 24, usersOnly = false} = {}) {
  const conversation = state.conversation;
  const wanted = ids && new Set(ids);
  const messages = [], overrides = {}, revisions = new Map();
  let cursor;
  do {
    const page = await conversation.entries({order:'descending'}, 40, cursor, context);
    if(state.conversation!==conversation)throw Error('聊天版本已改变，请重新选择素材');
    for (const entry of page.items) {
      if (entry.kind==='deckwise.revision' && !Object.hasOwn(overrides, entry.data.target)) {
        overrides[entry.data.target]=entry.data.text;
        revisions.set(entry.data.target,entry.data);
      }
    }
    const entries = projectChat({entries:page.items.slice().reverse(), docs:{}, answersOnly:true, overrides, attachmentRefs:state.attachmentRefs}).entries;
    const rawById=new Map(page.items.map(item=>[String(item.id),item]));
    for (const entry of entries.flatMap(entry=>{
      const raw=rawById.get(entry.id.split(':')[0]);
      if(raw?.kind==='deckwise.answer')return {...entry,answer:true};
      if(raw?.kind==='deckwise.user'){
        const data=revisions.get(raw.id)??raw.data;
        const user={...entry,skillSelection:data?.skillSelection};
        return [user,...(usersOnly?[]:data?.textMaterials??[]).map((file,index)=>({
          role:'attachment',id:entry.id+':'+index,name:file.name,text:file.preview,textRef:file.ref,
        }))];
      }
      if(entry.role!=='toolResult'||entry.toolName!=='skill_run_script'||entry.isError)return entry;
      let receipt;
      try{receipt=JSON.parse(entry.text);}catch{return [];}
      if(!receipt?.completed||!Array.isArray(receipt.artifacts))return [];
      return [{name:'标准输出',text:receipt.stdoutTruncated?'':receipt.stdout},...receipt.artifacts].map((file,index)=>({
        id:entry.id+':'+index,role:'skill',text:file.text,name:file.name,
        ...(!file.text&&/\.(?:md|markdown|txt)$/iu.test(file.name)&&file.ref?.startsWith('skill-runs/')&&file.sha256?
          {archivedText:file.ref,sha256:file.sha256}:{}),
        ...(file.ref?{attachments:[{name:file.name,ref:file.ref,kind:file.imageId?'image':'file',sha256:file.sha256}]}:{}),
      }));
    }).reverse()) {
      if (usersOnly && entry.role!=='user') continue;
      if (!['user','assistant','skill','attachment'].includes(entry.role) || entry.error || (!entry.text && !entry.attachments?.length)) continue;
      if(wanted&&!wanted.delete(entry.id))continue;
      if(wanted&&entry.textRef){
        if(!/^attachments\/[a-f0-9]{64}$/u.test(entry.textRef))throw Error('附件原文引用无效');
        const bytes=await readFile(join(state.directory,entry.textRef));
        if('attachments/'+sourceHash(bytes)!==entry.textRef)throw Error('已保存的附件原文已改变');
        entry.text=bytes.toString('utf8');
      }
      if(wanted&&entry.archivedText){
        const file=await resolveChatReference(state.directory,state.session,entry.archivedText);
        if((await stat(file.path)).size>2*1024*1024)throw Error('请选择 2 MiB 内的文字产物');
        const bytes=await readFile(file.path);
        if(sourceHash(bytes)!==entry.sha256)throw Error('Skill 产物已改变，请重新选择');
        entry.text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
      }
      messages.push(entry);
      if (wanted ? !wanted.size : messages.length === limit) break;
    }
    cursor = page.next;
  } while (cursor && (wanted ? wanted.size : messages.length < limit));
  if (wanted?.size) throw Error('找不到选中的聊天消息，请重新选择');
  return messages;
}

const pathWords = {
  plain: /(?:普通|常规)\s*(?:PPT|课件|模式)|PPT Master|^(?:普通|常规)$/iu,
  scene: /场景(?:式)?\s*(?:PPT|课件|模式)|^(?:选|选择|用)?场景$/iu,
  import: /导入|已有\s*PPT|(?:这份|刚(?:才)?生成的(?:这份)?)\s*PPT/iu,
};
const buildWords = /(?:做(?:一套|一个|个|成|出)?|制作|生成)\s*.{0,10}(?:课件|PPT)|导入|(?:加|补|配).{0,8}(?:讲解|配音|互动)|开始做/iu;
const clauses=text=>text.split(/[，,。；;！!？?\n]/u).map(part=>part.trim()).filter(Boolean);
const negative=/(?:不要|不用|不想|不做|(?<!分|特|类|鉴|识)别|暂不|先不|停止|取消|排除)/u;
const previewOnly=/(?:先|只|仅)(?:给我|让(?:我|老师))?\s*(?:看|预览)|能否|能不能|可否|可不可以|是否|(?:可以|能).{0,24}吗/u;
const stopCreation=text=>/(?:不要|不用|先不|暂不|不想|别|停止|取消)\s*(?:再|继续)?\s*(?:做|制作|生成|导入)(?:成|一套|个)?\s*(?:课件|PPTX?|了|$)/iu.test(text) ||
  /^(?:先|只|仅|暂时).{0,6}(?:写|看看?|设计).{0,22}(?:讲稿|讲解词|故事)/u.test(text);
const positiveRoutes=text=>Object.keys(pathWords).filter(path=>clauses(text).some(part=>!negative.test(part)&&pathWords[path].test(part)));
const delegated=text=>clauses(text).some(part=>!negative.test(part)&&/你.{0,6}(?:来定|决定|选择|挑)|任选|由你|听你的|帮我选/u.test(part));

export function assertChatCreation(messages, evidence, taskType) {
  const users = messages.filter(message => message.role === 'user');
  const latest = users[0]?.text ?? '';
  if (!evidence?.trim() || !latest.includes(evidence.trim())) throw Error('请引用老师最新的制作要求或路径选择');
  const build=text=>clauses(text).some(part=>!negative.test(part)&&buildWords.test(part));
  let requested=false;
  for(const message of users){
    const text=message.text??'';
    if(stopCreation(text)||previewOnly.test(text))break;
    if(build(text)&&!/导入.{0,6}(?:skill|技能包)/iu.test(text)){requested=true;break;}
    if(!message.answer&&!positiveRoutes(text).length&&!delegated(text)&&!/^(?:选|选择|用)?\s*[^，。！？\n]+\.pptx$/iu.test(text))break;
  }
  if(!requested)throw Error('请等老师明确要求制作课件');
  for(const {text=''} of users){
    if(stopCreation(text))break;
    if(clauses(text).some(part=>negative.test(part)&&pathWords[taskType].test(part.replace(negative,''))))break;
    const options=positiveRoutes(text);
    if(options.length===1&&options[0]===taskType)return;
    if(delegated(text)&&(!options.length||options.includes(taskType)))return;
    if(options.length)break;
  }
  throw Error('老师尚未选择此制作路径，请确认普通 PPT、场景课件或导入 PPTX');
}

// The evidence locates a request. Consent comes from the complete teacher message.
export function authorizesChatEdit(text,evidence,action) {
  if(!evidence?.trim()||!text?.includes(evidence)||!action.test(evidence)||previewOnly.test(text))return false;
  const parts=clauses(text);
  if(parts.some(part=>negative.test(part)&&(action.test(part)||/写入|动课件|修改课件|动原图|改原图/u.test(part))))return false;
  return parts.some(part=>!negative.test(part)&&action.test(part));
}

export function assertChatPage(text,pageNumber,requireTarget=false) {
  const targets=new Set(), excluded=new Set();
  for(const part of clauses(text)){
    for(const match of part.matchAll(/第\s*[零〇一二两三四五六七八九十百0-9０-９]+\s*页|封面|\bP[0-9]+\b/giu)){
      const prefix=part.slice(0,match.index);
      const number=match[0]==='封面'?1:coursewareScriptPageLabel(match[0])?.number;
      if(/(?:参考|参照|按照|仿照)\s*$/u.test(prefix))continue;
      if(negative.test(prefix)||/^(?:不动|不改|保持原样)/u.test(part.slice(match.index+match[0].length)))excluded.add(number);
      else targets.add(number);
    }
  }
  if(requireTarget&&!targets.size)throw Error('请明确要修改的目标页或封面');
  if(excluded.has(pageNumber)||targets.size&&(targets.size!==1||!targets.has(pageNumber)))throw Error('目标页和老师指定的页码不一致，请确认本次修改的页面');
}

export function skillChoice(text,skills) {
  if(/(?:不要|不用|禁止|别|先不|暂不|停止|取消)\s*(?:再|继续)?\s*(?:运行|执行|跑)(?:.{0,10}脚本|\s*[，,。；;！!]|\s*$)/u.test(text))return {id:null};
  const command=text.match(/^\/([^\s]+)/u);
  if(command)return {id:command[1]};
  if(!/(?:用|运行|调用|跑一下|停|取消)/u.test(text))return;
  const parts=clauses(text);
  const named=(part,name)=>{
    if(!name)return false;
    const index=part.indexOf(name),after=part.slice(index+name.length);
    return index>=0 && !(/^[\w-]/u.test(after)&&/[\w-]$/u.test(name)) &&
      /(?:使用|调用|运行|启用|用|跑一下)\s*(?:(?:我的|这个|名为|叫作|叫做|叫|一下|一下我的|Skill|技能)\s*)*["“「《]?$/iu.test(part.slice(0,index));
  };
  if(parts.some(part=>negative.test(part)&&(/skill|技能|用它|运行它/iu.test(part)||
      skills.some(item=>[item.name,item.id].some(name=>name&&part.includes(name))))))return {id:null};
  if(previewOnly.test(text)||/[吗？?]/u.test(text))return;
  const names=skills.filter(item=>parts.some(part=>[item.name,item.id].some(name=>named(part,name))));
  if(names.length)return {id:names.length===1?names[0].id:null};
}

export function assertAttachedImages(message,ids) {
  const attached=(message?.attachments??[]).filter(file=>file.kind==='image');
  if(!attached.length)return;
  const named=attached.filter(file=>file.name&&message.text?.includes(file.name));
  const selected=named.length?named:attached;
  const allowed=new Set(selected.map(file=>file.ref));
  if(allowed.size!==ids.length||ids.some(id=>!allowed.has('attachments/'+id)))
    throw Error('请确认本次上传的参考图片及名称');
}

export function selectChatPptx(messages,ref) {
  const users=messages.filter(item=>item.role==='user');
  const all=messages.filter(item=>item.role==='user'||item.role==='skill').flatMap(item=>item.attachments??[])
    .filter(file=>file.kind==='file'&&/\.pptx$/iu.test(file.name));
  const latest=users[0],requests=latest?.answer?[latest.text,users[1]?.text??'']:[latest?.text??''];
  const byReference=all.filter(file=>requests.some(text=>text.includes(file.ref)));
  const mentioned=byReference.length?byReference:all.filter(file=>requests.some(text=>text.includes(file.name)));
  const attached=(latest?.attachments??[]).filter(file=>file.kind==='file'&&/\.pptx$/iu.test(file.name));
  const pool=mentioned.length?mentioned:attached.length?attached:all;
  const choices=new Map(pool.map(file=>[file.ref,file]));
  if(choices.size===1){
    const [file]=choices.values();
    if([file.name,file.ref,file.path].includes(ref))return file;
  }
  if(!choices.size&&requests.some(text=>text.includes(ref))&&/\.pptx$/iu.test(ref))return {ref};
  throw Error('请明确选择本次要导入的 PPTX 文件');
}

export function exactChatExcerpt(messages,{messageId,excerpt}) {
  const text = messages.find(message => message.id === messageId)?.text;
  if (!text?.trim() || (excerpt !== undefined && (!excerpt.trim() || !text.includes(excerpt))))
    throw Error('所选片段必须逐字来自聊天消息');
  return excerpt ?? text;
}

function singleScriptPage(text,pageNumber) {
  const firstLine=text.split(/\r?\n/u,1)[0],label=coursewareScriptPageLabel(firstLine);
  if(label&&label.number!==pageNumber)throw Error('替换讲稿页码与目标页不一致');
  const body=label?text.slice(label.end):text;
  if(body.split(/\r?\n/u).some(coursewareScriptPageLabel))throw Error('每条局部替换只可采用一页讲稿');
  const [page]=parseGenerationScript('P1\n'+body);
  return {...page,pageNumber};
}

export function narrationFromMessage(messages,selection,targetPage,scriptPage) {
  const text=exactChatExcerpt(messages,selection);
  const labels=text.split(/\r?\n/u).map(coursewareScriptPageLabel).filter(Boolean);
  if(labels.length<=1)return singleScriptPage(text,scriptPage??targetPage).segments;
  if(!scriptPage)throw Error('请明确要采用的讲稿页');
  const page=parseGenerationScript(text).find(page=>page.pageNumber===scriptPage);
  if(!page)throw Error('找不到指定讲稿页');
  return page.segments;
}

export function scriptFromMessages(messages, selection) {
  const source = reference => exactChatExcerpt(messages,reference);
  const original = source(selection);
  let pages;
  try {
    pages = parseGenerationScript(original);
  } catch (error) {
    // An explicitly paginated draft must be corrected by the author, rather than silently reflowed.
    if (original.split(/\r?\n/u).some(line=>coursewareScriptPageLabel(line))) throw error;
    const paragraphs = original.split(/\r?\n\s*\r?\n/u).filter(value => value.trim());
    const count = selection.pageCount ?? paragraphs.length;
    if (!Number.isInteger(count) || count < 1 || count > 30) throw Error('正文页数范围为 1–30');
    const units = count <= paragraphs.length ? paragraphs :
      Array.from(new Intl.Segmenter('zh',{granularity:'sentence'}).segment(original),part=>part.segment).filter(value=>value.trim());
    if (units.length < count) throw Error('讲稿的自然段和句子不足以分成指定页数，请调整页数');
    pages = parseGenerationScript(Array.from({length:count}, (_,index) => {
      const start = Math.floor(index*units.length/count), end = Math.floor((index+1)*units.length/count);
      return 'P'+(index+1)+'\n'+units.slice(start,end).join(count <= paragraphs.length ? '\n\n' : '');
    }).join('\n'));
  }
  if (selection.pageCount !== undefined && pages.length !== selection.pageCount) throw Error('指定页数与讲稿分页冲突，请和老师确认');
  const changed = new Set();
  for (const change of selection.replacements ?? []) {
    const {pageNumber} = change;
    if (!pages[pageNumber-1] || changed.has(pageNumber)) throw Error('讲稿替换页码无效或重复');
    changed.add(pageNumber);
    pages[pageNumber-1] = singleScriptPage(source(change),pageNumber);
  }
  if (!isGenerationScript(pages)) throw Error('讲稿分页不符合要求');
  return pages;
}
