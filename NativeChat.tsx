import {PlanCard,QuestionCard,type Proposal,type QuestionRequest} from './native/ChatApprovals';
import {PermissionCard} from './native/PermissionCard';
import {handlePluginResult} from './native/PluginLauncher';
import {Text,Input} from './native/Typography';
import { cleanup, computed, effect, keymap, List, openUrl, signal, View, type InputRef, type ListRef, type ScrollEvent, type ViewRef, type ViewToken } from "nsh";
import { ChatMessage, type ChatEntry } from "./ChatMessage";
import { Action, For } from "./native/ui";
import {Button} from 'nsh/base';
import {OriginalIcon} from './DeckWiseIcon';
import { host, request, rpc } from "./native/api";

import {QueuedPrompts,type QueuedPrompt} from './native/QueuedPrompts';
import {Composer,modeCommand,replacePastedSelection,insertComposerAttachments,type Attachment,type PasteSelection} from './native/Composer';
import {applyOptimisticSessionConfiguration} from './native/origin/session-thinking';
import {HomeHero} from './native/HomeHero';
import type { Store } from './native/Desktop';
import {buildChatTranscript,type ChatRow,type ChatTurn} from './native/chat-transcript.mjs';
import {AssistantTurn,type TurnDisclosure} from './native/AssistantTurn';
import {candidateReceipts} from './native/candidate-receipts.mjs';
import {contextInspector} from './native/context-inspector.mjs';
import {chatLinkTarget} from './native/chat-link-target.mjs';
import {savedNarrationKey,savedNarrationPages} from './native/saved-narration.mjs';
import {CoursewareImportStart,type ImportedTask} from './native/CoursewareImportStart';
import {CoursewareChatContinue,interruptedCourseware,type CoursewareRunFailure} from './native/CoursewareChatContinue';
import {reduceTranscriptScroll,TRANSCRIPT_REPIN_THRESHOLD_PX} from './renderer/vendor/apps/desktop/src/lib/transcript-scroll';

const followLatest = { autoscrollToBottomThreshold: TRANSCRIPT_REPIN_THRESHOLD_PX };
const keepReadingPosition = {};
const HISTORY_LOAD_THRESHOLD_PX = 64;
const rowContainsEntry=(row:ChatRow,id:string)=>row.kind==='message'
  ? row.entry.id===id
  : row.responses.some(entry=>entry.id===id)||row.process.some(step=>step.entry.id===id);
const anchorEntry=(row:ChatRow)=>row.kind==='message'
  ? row.entry.id
  : row.responses.find(entry=>entry.id!=='live-answer')?.id??row.process[0]?.entry.id;
function sameChatValue(left:unknown,right:unknown):boolean {
  if(left===right)return true;
  if(!left||!right||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false;
  const a=left as Record<string,unknown>,b=right as Record<string,unknown>,keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameChatValue(a[key],b[key]));
}
const liveReply=(entries:ChatEntry[])=>entries.at(-1)?.id==='live-answer'?entries.at(-1):undefined;
const visibleEntry=(entry:ChatEntry)=>entry.role==='toolResult'||entry.text||entry.thinking||entry.calls?.length||entry.error||entry.attachments?.length;
const coursewareToolPhases = new Map([
  ['courseware_chat_materials','读取聊天素材'],
  ['courseware_chat_start','采用聊天素材制作课件'],
  ['skill_run_script','运行 Skill 脚本'],
  ['skill_send_material','发送已确认的附件'],
  ['courseware_scene_use_background','采用或撤销场景原图背景'],
  ['courseware_scene_restyle_remaining','生成整套换风格候选'],
  ['courseware_chat_replace_image','更换或恢复指定页图片'],
  ['courseware_chat_redraw_image','准备或采用图片候选'],
  ['courseware_chat_apply_narration','采用或恢复指定页讲解词'],
  ['courseware_workflow_get','读取课件进度'],
  ['courseware_scene_plan_submit','校验场景规划'],
  ['courseware_scene_image_prepare','准备场景图'],
  ['courseware_scene_generate_remaining','生成场景图'],
  ['courseware_scene_image_refresh','检查场景图'],
  ['courseware_scene_compile','构建可编辑课件'],
  ['courseware_presentation_prepare','准备课件页面'],
  ['courseware_presentation_preview','检查课件预览'],
  ['courseware_presentation_adopt','验收并导入课件'],
  ['courseware_narration_context','读取课件讲解'],
  ['courseware_activity_insert','准备互动页'],
  ['courseware_media_refresh','检查媒体生成结果'],
]);

function runningCoursewarePhase(entries: ChatEntry[]) {
  const phases = new Set<string>();
  for (const entry of entries) {
    for (const call of entry.calls ?? []) {
      if (call.status !== 'running') continue;
      let phase = coursewareToolPhases.get(call.name);
      if (call.name === 'courseware_narration_propose') {
        phase = call.arguments?.repairObjectsOnly ? '核对教学对象'
          : call.arguments?.repairRequiredTeaching ? '修复教学效果' : '生成讲解';
      } else if (call.name === 'courseware_media_context') {
        phase = call.arguments?.reviewContent === true ? '审核课件内容' : '检查课件媒体';
      } else if (call.name === 'courseware_media_prepare') {
        phase = call.arguments?.kind === 'tts' ? '生成配音' : '准备课件媒体';
      }
      if (phase) phases.add(phase);
    }
  }
  return phases.size ? '正在' + [...phases].join(' · ') + '…' : '';
}

export type TranscriptPosition={conversation?:number;following:boolean;offset:number;before:number|null;anchor?:{rowId:string;entryId?:string;inset:number}};
type HostState = {
  confirmedSaveId?:string;
  browserPreview?:{url:string;requestId:string};
  presentationPreview?:{path:string;requestId:string};
  workflowReview?:{key:string;label:string};
  stages?:{pageNumber:number;label:string;elapsedSeconds:number}[];
  usage?: {input:number;output:number;total:number;previousEntries?:ChatEntry[]}; session?:any; persistenceError?:string;
  queued?:QueuedPrompt[];runId?:number|null;entries?:ChatEntry[];entriesVersion?:string;liveEntry?:ChatEntry;busy:boolean;failure?:CoursewareRunFailure|null;taskType?:string;
  planning?:{plans:Proposal[]};question?:QuestionRequest;permissions?: any[];before?:number|null;revisions?:any;
  model: { mode: string; modelId: string; providerId?:string; ready?:boolean; webSearchSupported?:boolean };
  editor: { ready: boolean; connected: boolean; failure: string };
};

export function NativeChat(props: { sessionId: string; s?:Store; enterToSend?: boolean; onStop?: () => void }) {
  const applyPastedFiles=(files:Attachment[],selection?:PasteSelection)=>{
    if(!stopped){draft.set(replacePastedSelection(draft(),selection));attachments.set([...attachments(),...files]);}
    else {const saved=props.s?.drafts.get(props.sessionId);props.s?.drafts.set(props.sessionId,{text:replacePastedSelection(saved?.text??draft(),selection),attachments:[...(saved?.attachments??attachments()),...files],webSearchEnabled:saved?.webSearchEnabled??webSearch()});}
  };
  const attachAtCaret=(files:Attachment[],selection?:PasteSelection)=>{
    const current={text:draft(),attachments:attachments(),webSearchEnabled:webSearch()};
    if(stopped){const saved=props.s?.drafts.get(props.sessionId)??current;props.s?.drafts.set(props.sessionId,insertComposerAttachments(saved,files,selection));return;}
    const next=insertComposerAttachments(current,files,selection);
    draft.set(next.text);attachments.set(next.attachments);
  };
  props.s?.draftImporters.set(props.sessionId,attachAtCaret);
  const entries = signal<ChatEntry[]>([]),queued=signal<QueuedPrompt[]>([]),runId=signal<number|null>(null),queuePending=signal(false),editingMessage=signal('');
  const disclosures=new Map<string,{thinking:boolean;result:boolean;calls:string[]}>();
  const turnDisclosures=new Map<string,TurnDisclosure>();
  const savedDraft=props.s?.drafts.get(props.sessionId);
  let pendingPosition=props.s?.transcriptPositions.get(props.sessionId);
  const attachments=signal<(Attachment|string)[]>(savedDraft?.attachments??[]),session=signal<any>({mode:'agent'}),usage=signal<any>(null),search=signal(''),searchOpen=signal(false),followingLatest=signal(pendingPosition?.following??true);let searchGeneration=0;
  const unbindSearch=keymap.bind('mod+f',()=>searchOpen.set(true),{when:'always'});
  effect(()=>{if(!searchOpen())return;return keymap.bind('escape',()=>{clearLocation();searchOpen.set(false);},{when:'always'});});
  const draft = signal(savedDraft?.text??""),webSearch=signal(savedDraft?.webSearchEnabled??false),attaching=signal(false);let composerInput:InputRef|undefined;
  const clearCompletedDraft=(text:string)=>{if(draft().trim()===text)draft.set('');};props.s?.draftClearers.set(props.sessionId,clearCompletedDraft);
  const permissions = signal<any[]>([]),plans=signal<Proposal[]>([]),questions=signal<QuestionRequest[]>([]);
  const approvalPending=()=>plans().length>0||questions().length>0;
  const busy = signal(false),confirmedSaveId=signal<string|undefined>(undefined);
  const transcript=computed<ChatRow[]>(previous=>{
    const rows=buildChatTranscript(entries(),{busy:busy(),confirmedSaveId:confirmedSaveId(),thinkingDisplayMode:props.s?.boot().settings?.thinkingDisplayMode});
    if(!previous?.length)return rows;
    const previousById=new Map(previous.map(row=>[row.id,row]));
    const shared=rows.map(row=>{
      const old=previousById.get(row.id);
      return old&&sameChatValue(old,row)?old:row;
    });
    return shared.length===previous.length&&shared.every((row,index)=>row===previous[index])?previous:shared;
  });
  const candidates=computed(()=>candidateReceipts(entries()).filter(candidate=>!props.s?.resolvedCandidates()[props.sessionId]?.includes(candidate.candidateId)));
  const candidateStatusKey=computed(()=>JSON.stringify(candidateReceipts(entries()).map(({candidateId,projectId})=>({candidateId,projectId}))));
  effect(()=>{const key=candidateStatusKey();if(!props.s||key==='[]')return;let canceled=false,retry:ReturnType<typeof setTimeout>|undefined;
    const check=async()=>{try{const candidates=JSON.parse(key);for(let i=0;i<candidates.length;i+=100){
      const result=await request('/api/chat/candidate-status',{sessionId:props.sessionId,candidates:candidates.slice(i,i+100)});
      if(canceled)return;if(!Array.isArray(result.candidates))throw Error('候选状态无效');
      const done=result.candidates.filter((item:any)=>['adopted','rejected'].includes(item.status)).map((item:any)=>item.candidateId);
      if(done.length){const current=props.s!.resolvedCandidates();props.s!.resolvedCandidates.set({...current,[props.sessionId]:[...new Set([...(current[props.sessionId]??[]),...done])]});}
    }}catch{if(!canceled)retry=setTimeout(()=>void check(),5000);}};
    void check();return()=>{canceled=true;if(retry)clearTimeout(retry);};
  });
  const earlier=signal<number|null>(null),historyLoading=signal(false),searchTruncated=signal(false),searchCursor=signal(""),searchMorePending=signal(false),hits=signal<{id:string;text:string}[]>([]),hitIndex=signal(-1),located=signal(''),branches=signal<any>({families:{}});
  const loadingOlderMessages=signal(false);
  const reveal=signal<{id:string;request:number}|null>(null);let revealRequest=0;
  const clearLocation=()=>{searchGeneration++;located.set('');reveal.set(null);};
  let list:ListRef|undefined,initialized=false;
  let previousScroll:ScrollEvent|undefined, restoreTimer:ReturnType<typeof setTimeout>|undefined;
  let firstVisible:ViewToken<ChatRow>|undefined;
  let measuredAnchor:{rowId:string;top:number;offset:number}|undefined;
  const rowRefs=new Map<string,ViewRef>();
  const measureAnchor=()=>{
    const id=firstVisible?.key;
    if(!id||measuredAnchor?.rowId===id)return;
    const row=rowRefs.get(id),viewport=list,offset=previousScroll?.offset.y??0;
    if(!row||!viewport)return;
    void Promise.all([row.measure(),viewport.measure()]).then(([frame,window])=>{
      if(!stopped&&rowRefs.get(id)===row&&firstVisible?.key===id&&frame&&window){
        measuredAnchor={rowId:id,top:frame.pagePosition.y-window.pagePosition.y,offset};
      }
    }).catch(()=>{});
  };
  const trackVisible=({viewableItems}:{viewableItems:ViewToken<ChatRow>[]})=>{
    firstVisible=viewableItems.reduce<ViewToken<ChatRow>|undefined>((best,item)=>!best||item.index<best.index?item:best,undefined);
    measureAnchor();
  };
  const onTranscriptScroll=(event:ScrollEvent)=>{
    const previous=previousScroll;
    previousScroll=event;
    measureAnchor();
    if(pendingPosition){
      if(!previous||previous.contentSize.height!==event.contentSize.height||previous.size.height!==event.size.height||previous.offset.y===event.offset.y)return;
      pendingPosition=undefined;
    }
    if(!previous){
      if(event.contentSize.height-event.size.height-event.offset.y>TRANSCRIPT_REPIN_THRESHOLD_PX)followingLatest.set(false);
      return;
    }
    // NSH reports layout corrections through onScroll too. Match direction only within the same geometry.
    if(previous.contentSize.height!==event.contentSize.height||previous.size.height!==event.size.height)return;
    const {pinned}=reduceTranscriptScroll({
      previousScrollTop:previous.offset.y,
      scrollTop:event.offset.y,
      scrollHeight:event.contentSize.height,
      clientHeight:event.size.height,
      wasPinned:followingLatest(),
    });
    followingLatest.set(pinned);
    if(event.offset.y<=HISTORY_LOAD_THRESHOLD_PX&&event.offset.y<previous.offset.y)void loadOlderMessages();
  };
  const pauseTranscriptFollow=()=>{
    pendingPosition=undefined;
    followingLatest.set(false);
  };
  const jumpToLatest=(animated:boolean)=>{
    pendingPosition=undefined;
    clearLocation();
    followingLatest.set(true);
    list?.scrollToEnd({animated});
  };
  const setTranscriptList=(ref:ListRef|undefined)=>{
    if(list!==ref)previousScroll=undefined;
    list=ref;
  };
  let recentEntries:ChatEntry[]=[],entriesVersion:string|undefined,checkedNarrationEntries:ChatEntry[]|undefined;
  const mergeSnapshot=(incoming:ChatEntry[]|undefined,live:ChatEntry|undefined)=>{
    const current=entries(),previousLive=liveReply(current);
    const liveChanged=!sameChatValue(previousLive,live);
    if(!incoming&&!liveChanged)return;
    if(!liveChanged)live=previousLive;
    const settled=previousLive?current.slice(0,-1):current;
    if(!incoming){entries.set(live?[...settled,live]:settled);return;}
    const combined=new Map(settled.map(entry=>[entry.id,entry]));
    let changed=liveChanged;
    recentEntries=incoming.map(entry=>{
      const existing=combined.get(entry.id);
      if(existing&&sameChatValue(existing,entry))return existing;
      combined.set(entry.id,entry);changed=true;return entry;
    });
    if(!changed)return;
    const next=[...combined.values()].sort((a,b)=>Number(a.id.split(':')[0])-Number(b.id.split(':')[0])||Number(a.id.split(':')[1])-Number(b.id.split(':')[1]));
    if(live)next.push(live);
    entries.set(next);
  };
  const loadEarlier=async(isCurrent=()=>true,preserveReading=false)=>{
    const before=earlier();
    if(before===null)return;
    const startedRevision=revision,active=branches().active;
    const result=await request('/api/chat/history?id='+props.sessionId+'&before='+before);
    const viewport=preserveReading&&!followingLatest()&&isCurrent()&&result.entries.length?list:undefined;
    const position=viewport?await viewport.measureScrollPosition().catch(()=>null):null;
    if(stopped||!isCurrent())return;
    if(startedRevision!==revision||active!==branches().active)throw Error('历史版本已改变，请重新操作');
    if(before!==earlier())return;
    const current=entries(),known=new Set(current.map(entry=>entry.id));
    const older=(result.entries as ChatEntry[]).filter(entry=>!known.has(entry.id));
    if(older.length){
      const row=position&&transcript()[position.index];
      entries.set([...older,...current]);
      if(row&&position&&viewport===list&&!followingLatest()){
        const entry=anchorEntry(row);
        const index=transcript().findIndex(next=>entry?rowContainsEntry(next,entry):next.id===row.id);
        if(index>=0){
          // At offset zero the native list can stay at the newly prepended first row.
          previousScroll=undefined;
          viewport?.scrollToIndex({index,viewOffset:-position.offset,animated:false});
        }
      }
    }
    earlier.set(result.before??null);
  };
  const loadOlderMessages=async()=>{
    if(stopped||!initialized||pendingPosition||earlier()===null||historyLoading()||queuePending())return;
    const startedRevision=revision;
    const current=()=>!stopped&&revision===startedRevision;
    followingLatest.set(false);
    historyLoading.set(true);
    loadingOlderMessages.set(true);
    try{await loadEarlier(current,true);}
    catch(cause){if(current())error.set(cause instanceof Error?cause.message:String(cause));}
    finally{
      historyLoading.set(false);
      loadingOlderMessages.set(false);
    }
  };
  const restorePosition=async(position:TranscriptPosition)=>{
    const startedRevision=revision;
    const current=()=>!stopped&&pendingPosition===position&&revision===startedRevision;
    if(position.conversation!==branches().active){pendingPosition=undefined;followingLatest.set(true);return;}
    const anchorIndex=()=>{
      const anchor=position.anchor;
      if(!anchor)return -1;
      return transcript().findIndex(row=>anchor.entryId?rowContainsEntry(row,anchor.entryId):row.id===anchor.rowId);
    };
    try{
      while(current()&&!position.following&&earlier()!==null&&anchorIndex()<0){
        const before=earlier()!;
        if(position.before!==null&&before<=position.before)break;
        await loadEarlier(current);
        if(earlier()===before)break;
      }
    }catch(cause){
      if(current())error.set(cause instanceof Error?cause.message:String(cause));
    }
    if(!current())return;
    restoreTimer=setTimeout(()=>{
      if(!current())return;
      pendingPosition=undefined;
      if(position.following)list?.scrollToEnd({animated:false});
      else{
        const index=anchorIndex();
        if(index>=0)list?.scrollToIndex({index,viewOffset:position.anchor?.inset,animated:false});
        else list?.scrollToOffset({offset:position.offset,animated:false});
      }
    },80);
  };
  const locate=async(id:string,generation=searchGeneration)=>{
    pendingPosition=undefined;
    if(historyLoading())return;historyLoading.set(true);error.set('');
    try{
      while(!stopped&&generation===searchGeneration&&!entries().some(entry=>entry.id===id)&&earlier()!==null)await loadEarlier();
      if(stopped||generation!==searchGeneration)return;
      const index=transcript().findIndex(row=>rowContainsEntry(row,id));
      if(index<0)throw Error('消息未找到，可能属于另一修订版本');
      followingLatest.set(false);located.set(id);reveal.set({id,request:++revealRequest});
      setTimeout(()=>{
        if(stopped||generation!==searchGeneration)return;
        previousScroll=undefined;
        list?.scrollToIndex({index,viewPosition:0.25,animated:false});
      },80);
    }catch(cause){if(!stopped&&generation===searchGeneration)error.set(cause instanceof Error?cause.message:String(cause));}finally{if(!stopped)historyLoading.set(false);}
  };
  const find=async()=>{const generation=++searchGeneration,startedRevision=revision;try{const result=await request('/api/chat/history?id='+props.sessionId+'&query='+encodeURIComponent(search()));if(stopped||generation!==searchGeneration||startedRevision!==revision)return;hits.set(result.hits);searchTruncated.set(result.truncated===true);searchCursor.set(result.searchBefore??"");hitIndex.set(result.hits.length?0:-1);if(result.hits[0])await locate(result.hits[0].id,generation);else error.set('没有匹配的历史消息');}catch(cause){if(!stopped&&generation===searchGeneration&&startedRevision===revision)error.set(cause instanceof Error?cause.message:String(cause));}};
  const loadMoreHits=async()=>{const cursor=searchCursor(),generation=searchGeneration,startedRevision=revision;if(!cursor||searchMorePending())return;searchMorePending.set(true);try{const result=await request('/api/chat/history?id='+props.sessionId+'&query='+encodeURIComponent(search())+'&searchBefore='+encodeURIComponent(cursor));if(stopped||generation!==searchGeneration||startedRevision!==revision)return;hits.set([...result.hits,...hits()]);hitIndex.set(hitIndex()+result.hits.length);searchTruncated.set(result.truncated===true);searchCursor.set(result.searchBefore??'');}catch(cause){if(!stopped&&generation===searchGeneration&&startedRevision===revision)error.set(cause instanceof Error?cause.message:String(cause));}finally{if(!stopped)searchMorePending.set(false);}};
  const stepHit=async(direction:number)=>{const index=(hitIndex()+direction+hits().length)%hits().length;hitIndex.set(index);await locate(hits()[index].id);};
  const revise=async(input:any)=>{
    if(busy()||sending()||compacting()||queuePending()||historyLoading())throw Error('请先等待当前操作结束');
    revision++;searchGeneration++;queuePending.set(true);
    try{await request('/api/chat/revise',{sessionId:props.sessionId,...input});revision++;entries.set([]);initialized=false;earlier.set(null);hits.set([]);searchTruncated.set(false);searchCursor.set("");clearLocation();}
    finally{queuePending.set(false);}
  };
  const editMessage=(entry:ChatEntry,text:string,requestId:string)=>revise({entryId:entry.id,text,requestId});
  let retryRequest:{entryId:string;text:string;requestId:string}|undefined;
  const retryResponse=async(id:string)=>{
    if(busy()||sending()||queuePending()||historyLoading())return;
    historyLoading.set(true);error.set('');
    let root:ChatEntry|undefined;
    try{
      while(!stopped){
        const current=entries(),index=current.findIndex(entry=>entry.id===id);
        if(index<0)throw Error('回复已不存在');
        root=current.slice(0,index).reverse().find(entry=>entry.role==='user'&&(entry.text.trim()||entry.attachments?.length));
        if(root||earlier()===null)break;
        await loadEarlier();
      }
      if(stopped)return;
      if(!root)throw Error('找不到对应的用户消息');
    }finally{historyLoading.set(false);}
    if(!retryRequest||retryRequest.entryId!==root.id||retryRequest.text!==root.text)retryRequest={entryId:root.id,text:root.text,requestId:crypto.randomUUID()};
    await revise(retryRequest);retryRequest=undefined;
  };
  const sending = signal(false);
  const localCompaction=signal(0),compacting=computed(()=>props.s?.compactions()[props.sessionId]??localCompaction());
  const setCompaction=(taskId:number)=>{if(props.s)props.s.setCompaction(props.sessionId,taskId);else localCompaction.set(taskId);};
  const error = signal("");
  const failure = signal<CoursewareRunFailure|null>(null);
  const coursewareTaskType=signal<string|undefined>(undefined);
  const coursewarePhase=signal('');
  const workflowReview=signal<HostState['workflowReview']>(undefined);
  const connected = signal(false);
  const reviewingCover=()=>props.s?.reviewingCovers().includes(props.sessionId);
  const composerStatus = computed(() => reviewingCover() ? '已收到画风选择，正在核对封面…' : compacting() ? '正在压缩上下文…' : sending() ? '正在发送…'
    : connected() && busy() && !approvalPending() && !permissions().length ? coursewarePhase() : '');
  const status = signal("连接中");
  const modelReady=signal<boolean|undefined>(undefined),webSearchSupported=signal<boolean|undefined>(undefined);
  const modelLabel = signal("正在连接模型");
  let pending: { text: string; attachments:(Attachment|string)[]; webSearchEnabled:boolean;mode:'followUp'|'steer';expectedRunId?:number; requestId: string } | undefined;
  let stopped = false;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout>;
  let compactTimer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();

  const checkCompaction=async(taskId:number)=>{
    try{
      const result=await request('/api/chat/compact/status',{sessionId:props.sessionId,taskId});
      if(stopped)return;
      if(result.status==='running'){compactTimer=setTimeout(()=>void checkCompaction(taskId),1000);return;}
      setCompaction(0);
      if(result.status==='completed'){error.set('');props.s?.notice.set(result.compacted?'上下文压缩完成':'当前上下文无需压缩');}
      else error.set('上下文压缩未完成：'+(result.error??result.status));
    }catch(cause){
      if(!stopped){error.set('无法获取上下文压缩状态，正在重试：'+(cause instanceof Error?cause.message:String(cause)));compactTimer=setTimeout(()=>void checkCompaction(taskId),5000);}
    }
  };

  const refresh = async () => {
    const startedAt = revision;
    const version=initialized?entriesVersion:undefined;
    try {
      const response = await fetch(`${host}/api/chat/state?id=${props.sessionId}${version?'&entriesVersion='+encodeURIComponent(version):''}`, { signal: controller.signal });
      if (!response.ok) {const failure=await response.json();throw new Error(failure.error??`Host returned ${response.status}`);}
      const state = (await response.json()) as HostState;
      if (stopped || startedAt !== revision || queuePending() || (editingMessage()&&initialized&&state.revisions?.active!==undefined&&branches().active!==state.revisions.active)) return;
      const switched=initialized&&branches().active!==undefined&&state.revisions?.active!==undefined&&branches().active!==state.revisions.active;
      if(!state.entries&&(!version||state.entriesVersion!==version||switched)){
        entriesVersion=undefined;
        return;
      }
      entriesVersion=state.entriesVersion;
      const savedSession=state.session??session();
      const nextUsage=!state.entries&&state.usage&&usage()?.previousEntries?{...state.usage,previousEntries:usage().previousEntries}:state.usage;
      if(!sameChatValue(usage(),nextUsage))usage.set(nextUsage);
      const nextSession=savedSession&&!savedSession.providerId&&state.model.providerId==='deckwise-managed'
        ? {...savedSession,providerId:state.model.providerId,modelId:state.model.modelId}
        : savedSession;
      if(!sameChatValue(session(),nextSession))session.set(nextSession);
      confirmedSaveId.set(state.confirmedSaveId);
      if(props.s&&!sameChatValue(props.s.editorStatus(),state.editor))props.s.editorStatus.set(state.editor);
      const nextQueue=state.queued??[],nextEntries=state.entries?.filter(visibleEntry);
      if(!sameChatValue(queued(),nextQueue))queued.set(nextQueue);
      if(switched){revision++;searchGeneration++;entries.set([]);initialized=false;hits.set([]);searchTruncated.set(false);searchCursor.set("");clearLocation();}
      const firstState=!initialized;
      const live=nextEntries?liveReply(nextEntries):state.liveEntry;
      runId.set(state.runId??null);mergeSnapshot(live&&nextEntries?nextEntries.slice(0,-1):nextEntries,live);
      const nextBranches=state.revisions??{families:{}};if(!sameChatValue(branches(),nextBranches))branches.set(nextBranches);
      if(firstState){earlier.set(state.before??null);initialized=true;}
      if(props.s&&entries()!==checkedNarrationEntries){
        checkedNarrationEntries=entries();
        const savedKey=savedNarrationKey(checkedNarrationEntries);
        if(savedKey&&props.s.teachingRefresh()[props.sessionId]!==savedKey)props.s.teachingRefresh.set({...props.s.teachingRefresh(),[props.sessionId]:savedKey});
      }
      modelReady.set(state.model.ready);webSearchSupported.set(state.model.webSearchSupported);
      modelLabel.set(state.model.mode === "managed" ? `DeckWise AI · ${state.model.modelId}` : state.model.mode === "custom" ? state.model.modelId : "模拟模型");
      const nextPermissions=state.permissions??[];if(!sameChatValue(permissions(),nextPermissions))permissions.set(nextPermissions);
      const nextPlans=state.planning?.plans??[];if(!sameChatValue(plans(),nextPlans))plans.set(nextPlans);
      const question=state.question;if(question?.requestId!==questions()[0]?.requestId)questions.set(question?[question]:[]);if(state.persistenceError)error.set("搜索索引未同步："+state.persistenceError);
      const preview=state.presentationPreview,store=props.s;
      if(preview?.requestId&&store&&store.sessionId()===props.sessionId&&!store.openedPresentationRequests.has(preview.requestId)){
        store.openedPresentationRequests.add(preview.requestId);
        void store.run(()=>store.openPanel('workspace','auto'));
      }
      const review=state.workflowReview;
      if(workflowReview()?.key!==review?.key)workflowReview.set(review);
      const reviewKey=review&&`${props.sessionId}:${review.key}`;
      if(reviewKey&&store&&store.sessionId()===props.sessionId&&!store.openedWorkflowReviews.has(reviewKey)){
        store.openedWorkflowReviews.add(reviewKey);
        if(!store.panel().open)void store.run(()=>store.openPanel('workspace','auto'));
      }
      const browser=state.browserPreview;
      if(browser?.requestId&&store&&store.sessionId()===props.sessionId&&!store.openedBrowserRequests.has(browser.requestId)){
        store.openedBrowserRequests.add(browser.requestId);
        void store.run(()=>store.openBrowser(browser.url,props.sessionId));
      }
      connected.set(true);
      const stages=state.stages?.map(row=>`${row.pageNumber?'第 '+row.pageNumber+' 页 ':''}${row.label} · ${row.elapsedSeconds} 秒`);
      coursewarePhase.set(state.busy && state.taskType ? stages?.length ? stages.join('　') : runningCoursewarePhase(live?[...recentEntries,live]:recentEntries) : '');
      busy.set(state.busy);
      if(firstState&&pendingPosition)void restorePosition(pendingPosition);
      if(props.s&&props.s.runningSessions()[props.sessionId]!==state.busy)props.s.runningSessions.set({...props.s.runningSessions(),[props.sessionId]:state.busy});
      const nextFailure=state.failure??null;if(!sameChatValue(failure(),nextFailure))failure.set(nextFailure);
      coursewareTaskType.set(state.taskType);
      status.set(state.busy ? "处理中" : state.failure ? "任务中断" : "就绪");
    } catch (cause) {
      if (!stopped) {
        connected.set(false);
        status.set(cause instanceof Error?cause.message:"连接已断开，正在重连");
      }
    } finally {
      if (!stopped) timer = setTimeout(() => void refresh(), 400);
    }
  };

  const submit = async (mode:'followUp'|'steer'='followUp') => {
    let text = draft().trim();const originalText=text;
    if ((!text&&!attachments().length) || attaching() || sending() || compacting() || queuePending() || reviewingCover() || approvalPending() || !connected()) return;
    if(mode==='followUp'&&text==='/new'&&!attachments().length&&props.s){
      sending.set(true);error.set('');draft.set('');
      try{await props.s.newSession();}catch(cause){if(!stopped){draft.set(originalText);error.set(cause instanceof Error?cause.message:String(cause));}}
      finally{if(!stopped)sending.set(false);}return;
    }
    if(mode==='followUp'&&text==='/compact'&&!attachments().length){
      if(busy()){error.set('请先等待当前回复完成，再压缩上下文');return;}
      sending.set(true);setCompaction(-1);error.set('');
      try{const result=await request('/api/chat/compact',{sessionId:props.sessionId});if(!Number.isSafeInteger(result.taskId)||result.taskId<=0)throw Error('压缩任务编号无效');setCompaction(result.taskId);if(!stopped){if(draft().trim()===text)draft.set('');}else{const saved=props.s?.drafts.get(props.sessionId);if(saved?.text.trim()===text)props.s?.drafts.set(props.sessionId,{...saved,text:''});}}
      catch(cause){setCompaction(0);if(!stopped)error.set(cause instanceof Error?cause.message:String(cause));else if(props.s)props.s.error.set(cause instanceof Error?cause.message:String(cause));}
      finally{if(!stopped)sending.set(false);}return;
    }
    const switchMode=mode==='followUp'?modeCommand.exec(text):null;
    if(switchMode){
      const nextMode=switchMode[1];
      if(busy()){error.set('请先等待当前回复完成，再切换模式');return;}
      sending.set(true);error.set('');
      try{const result=await rpc('session.configure',{...session(),id:props.sessionId,mode:nextMode});session.set({...session(),...result?.session,mode:nextMode});await props.s?.reload();}
      catch(cause){if(!stopped)error.set(cause instanceof Error?cause.message:String(cause));return;}
      finally{if(!stopped)sending.set(false);}
      text=text.slice(switchMode[0].length).trim();
      if(!text&&!attachments().length){if(!stopped&&draft().trim()===originalText)draft.set('');return;}
    }
    if(modelReady()===false){error.set('请先配置可用模型');return;}
    if(webSearch()&&webSearchSupported()===false){error.set('当前模型接口不支持联网搜索，请关闭搜索或切换模型');return;}
    const retry=pending?.mode===mode&&pending.text===text&&JSON.stringify(pending.attachments)===JSON.stringify(attachments())&&pending.webSearchEnabled===webSearch();
    if(mode==='steer'&&!retry&&(!busy()||!runId())){error.set('原回复已经结束，未执行转向；草稿已保留');return;}
    if (!retry) pending = { text,mode,...(mode==='steer'?{expectedRunId:runId()!}:{}),webSearchEnabled:webSearch(), attachments:[...attachments()], requestId: crypto.randomUUID() };
    revision++;
    sending.set(true);
    error.set("");
    try {
      const response = await fetch(host+'/api/chat/input', {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...pending, sessionId: props.sessionId }),
        signal: controller.signal,
      });
      const result = (await response.json()) as { error?: string };
      if (stopped) return;
      if (!response.ok) throw new Error(result.error ?? `Host returned ${response.status}`);
      const accepted=pending;pending = undefined;attachments.set(attachments().filter(file=>!accepted!.attachments.some(sent=>JSON.stringify(file)===JSON.stringify(sent))));
      if (draft().trim() === originalText) draft.set("");
      busy.set(true);
      if(props.s)props.s.runningSessions.set({...props.s.runningSessions(),[props.sessionId]:true});
      status.set("处理中");
    } catch (cause) {
      if (!stopped) error.set(cause instanceof Error ? cause.message : "发送失败，请重试");
    } finally {
      if (!stopped) sending.set(false);
    }
  };

  const queueAction=async(item:QueuedPrompt,action:'up'|'down'|'edit'|'remove'|'now')=>{
    if(queuePending()||sending())return;
    if(action==='edit'&&(draft().trim()||attachments().length)){error.set('请先清空输入框，再编辑这条待发送消息');return;}
    const version=JSON.stringify({text:draft(),attachments:attachments()});queuePending.set(true);error.set('');revision++;
    try{
      const result=await request('/api/chat/queue',{sessionId:props.sessionId,submissionId:item.id,action});
      if(action==='edit'&&result.draft){
        const restored=result.draft;
        if(stopped){const saved=props.s?.drafts.get(props.sessionId);props.s?.drafts.set(props.sessionId,{text:[saved?.text,restored.text].filter(Boolean).join('\n'),attachments:[...(saved?.attachments??[]),...(restored.attachments??[])],webSearchEnabled:saved?.webSearchEnabled??restored.webSearchEnabled});}
        else if(version===JSON.stringify({text:draft(),attachments:attachments()})){draft.set(restored.text);attachments.set(restored.attachments??[]);webSearch.set(restored.webSearchEnabled===true);}
        else {draft.set([draft(),restored.text].filter(Boolean).join('\n'));attachments.set([...attachments(),...(restored.attachments??[])]);webSearch.set(restored.webSearchEnabled===true);error.set('已合并待发内容，请确认联网搜索设置后发送');}
      }
      if(!stopped){if(action==='edit'||action==='remove')queued.set(queued().filter(entry=>entry.id!==item.id));}
    }catch(cause){if(!stopped)error.set(cause instanceof Error?cause.message:String(cause));}
    finally{if(!stopped)queuePending.set(false);}
  };

  effect(()=>{const target=props.s?.jumpTarget();if(target?.sessionId===props.sessionId){props.s?.jumpTarget.set(null);void (async()=>{while(!initialized&&!stopped)await new Promise(resolve=>setTimeout(resolve,25));if(!stopped)await locate(target.id.replace(/^durable-/,''));})();}});
  const stop=()=>void (props.s?props.s.stopSession(props.sessionId):request('/api/chat/stop',{sessionId:props.sessionId})).catch(cause=>error.set(cause.message));
  const importTask=signal<ImportedTask|null>(null);
  const awaitingFirstTurn=computed(()=>!entries().some(entry=>entry.role==='user'||entry.role==='toolResult')&&earlier()===null);
  const narrationSavedPages=computed(()=>{
    const messages=entries();
    const saved=savedNarrationPages(messages.slice(messages.findLastIndex(entry=>entry.role==='user')+1));
    return [...new Set(saved.map(page=>page.pageNumber))];
  });
  const coursewareBlocked=()=>!connected()||busy()||sending()||!!compacting()||queuePending()||permissions().length>0||approvalPending();
  const resumeCourseware=computed(()=>interruptedCourseware(entries(),failure(),coursewareTaskType()));
  let resumeRequest:{key:string;id:string}|undefined;
  effect(()=>{
    if(!props.s||!connected()||!awaitingFirstTurn())return;
    props.s.teachingRefresh()[props.sessionId];
    let canceled=false;
    void request('/api/workflow?id='+encodeURIComponent(props.sessionId)).then(({task})=>{
      if(!canceled)importTask.set(task?.taskType==='import'?task:null);
    }).catch(()=>{});
    return ()=>{canceled=true;};
  });
  const sendCourseware=async(text:string,attachments:Attachment[],requestId:string)=>{
    if(stopped||coursewareBlocked()||session()?.mode==='chat')throw Error('请在当前任务空闲时继续');
    revision++;
    sending.set(true);
    try{
      await request('/api/chat/input',{sessionId:props.sessionId,text,attachments,requestId});
      if(!stopped){busy.set(true);status.set('处理中');}
    }finally{if(!stopped)sending.set(false);}
  };
  const unbindStop=props.s?undefined:keymap.bind('mod+.',()=>{if(busy())stop();},{when:'always'});
  void refresh();
  effect(()=>{const taskId=compacting();if(taskId>0)void checkCompaction(taskId);return()=>{if(compactTimer)clearTimeout(compactTimer);};});
  cleanup(() => {
    unbindSearch();
    unbindStop?.();
    props.s?.setComposer();
    if(props.s?.draftImporters.get(props.sessionId)===attachAtCaret)props.s.draftImporters.delete(props.sessionId);
    if(props.s?.draftClearers.get(props.sessionId)===clearCompletedDraft)props.s.draftClearers.delete(props.sessionId);
    props.s?.drafts.set(props.sessionId,{text:draft(),attachments:[...attachments()],webSearchEnabled:webSearch()});
    if(initialized&&entries().length&&!pendingPosition){
      const offset=previousScroll?.offset.y??0;
      let anchor:TranscriptPosition['anchor'];
      if(firstVisible){
        const row=firstVisible.item;
        const entryId=anchorEntry(row);
        const inset=measuredAnchor?.rowId===firstVisible.key?measuredAnchor.top+measuredAnchor.offset-offset:0;
        anchor={rowId:firstVisible.key,entryId:entryId==='live-answer'?undefined:entryId,inset};
      }
      props.s?.transcriptPositions.set(props.sessionId,{conversation:branches().active,following:followingLatest(),offset,before:earlier(),anchor});
    }
    stopped = true;
    clearTimeout(timer);
    clearTimeout(restoreTimer);
    if(compactTimer)clearTimeout(compactTimer);
    controller.abort();
  });

  const openChatLink = (url:string) => {
    const store=props.s;
    const target=chatLinkTarget(url,session()?.projectPath);
    if(target?.kind==='url'){
      if(!store||store.boot().settings.linkOpenTarget==='external')void openUrl(target.url);
      else void store.run(()=>store.openBrowser(target.url,props.sessionId));
    }else if(target?.kind==='file'&&store)void store.run(()=>store.openChatFileRef(target,props.sessionId));
  };

  return <View testID="chat-surface" class="flex-1 flex-col min-w-0 min-h-0 bg-white dark:bg-[#181818]">
                  <If when={!entries().length&&!importTask()}><View class="flex-1 justify-center pb-8"><HomeHero s={props.s} onChoose={prompt=>{draft.set(prompt);setTimeout(()=>{if(!stopped){composerInput?.focus();composerInput?.setSelection(prompt.length);}},0);}}/></View></If>
                  <If when={!!props.s&&!!importTask()?.sourcePath&&awaitingFirstTurn()}><CoursewareImportStart s={props.s!} id={props.sessionId} task={importTask()!} blocked={coursewareBlocked()} readOnly={session()?.mode==='chat'} onSend={sendCourseware}/></If>
                  <If when={entries().length > 0&&(!importTask()||!awaitingFirstTurn())}>
                    <If when={searchOpen()}><View class="px-6 py-1 flex-row gap-2 items-center"><Input autoFocus accessibilityLabel="查找当前对话" placeholder="查找全部历史消息…" value={search()} onChange={event=>{searchGeneration++;search.set(event.value);clearLocation();hits.set([]);searchTruncated.set(false);searchCursor.set("");hitIndex.set(-1);}} onSubmit={()=>void find()} class="h-7 flex-1 text-xs text-muted-foreground"/><Action label="查找历史" disabled={historyLoading()||!search().trim()} onPress={()=>void find()}/><If when={hits().length>0}><Text class="text-xs text-muted-foreground">{hitIndex()+1} / {hits().length}{searchTruncated()?"（仅显示最近匹配）":""}</Text><Action label="上个匹配" disabled={historyLoading()} onPress={()=>void stepHit(-1)}/><Action label="下个匹配" disabled={historyLoading()} onPress={()=>void stepHit(1)}/></If><If when={!!searchCursor()}><Action label="加载更早匹配" disabled={searchMorePending()} onPress={()=>void loadMoreHits()}/></If><Action label="回到最新" onPress={()=>jumpToLatest(false)}/><Button accessibilityLabel="关闭当前对话搜索" onPress={()=>{clearLocation();searchOpen.set(false);}} class="h-7 w-7 items-center justify-center"><OriginalIcon name="IconClose" size={14}/></Button></View></If>
                    <View selectable onSelectionChange={event=>{if(event.text&&busy()&&followingLatest())pauseTranscriptFollow();}}
                      onWheel={event=>{if(event.delta.y<0&&!event.modifiers.control&&(previousScroll?.offset.y??0)<=0)void loadOlderMessages();}}
                      class="flex-1 min-h-0">
                      <If when={loadingOlderMessages()}><View style={{position:'absolute',top:4,zIndex:1,pointerEvents:'none'}} class="self-center rounded-md bg-background px-3 py-1">
                        <Text accessibilityLiveRegion="polite" class="text-xs text-muted-foreground">加载历史中…</Text>
                      </View></If>
                      <List testID="transcript-list" onScroll={onTranscriptScroll} onViewableItemsChange={trackVisible} ref={setTranscriptList} each={transcript()} keyExtractor={(row) => row.id} estimatedItemSize={100} maintainVisibleContentPosition={followingLatest()?followLatest:keepReadingPosition} class="flex-1 min-h-0 py-4">
                      {(row) => <View ref={ref=>{if(ref)rowRefs.set(row().id,ref);else rowRefs.delete(row().id);}} class={located()&&rowContainsEntry(row(),located())?'bg-secondary/60 rounded-lg':''}><If when={row().kind==='assistant-turn'}><AssistantTurn workspacePath={session()?.projectPath} onLinkPress={openChatLink} onManualDisclosure={pauseTranscriptFollow} turn={()=>row() as ChatTurn} disclosures={turnDisclosures} reveal={()=>reveal()} onFork={props.s?id=>void props.s!.run(async()=>{const result=await request('/api/chat/fork',{sessionId:props.sessionId,entryId:id});await props.s!.reload();await props.s!.select(result.session.id);}):undefined} onRetry={id=>void retryResponse(id).catch(cause=>error.set(cause instanceof Error?cause.message:String(cause)))} retryDisabled={busy()||sending()||!!compacting()||queuePending()||historyLoading()}/></If><If when={row().kind==='message'}><ChatMessage entry={()=>(row() as {entry:ChatEntry}).entry} sessionId={props.sessionId} workspacePath={session()?.projectPath} onLinkPress={openChatLink} onRevise={props.s?editMessage:undefined} onEditingChange={active=>editingMessage.set(active?(row() as {entry:ChatEntry}).entry.id:'')} revisions={branches().families?.[(row() as {entry:ChatEntry}).entry.id]??[]} activeConversation={branches().active} activeRevision={branches().activeVersions?.[(row() as {entry:ChatEntry}).entry.id]} revisionDisabled={busy()||sending()||!!compacting()||queuePending()||(!!editingMessage()&&editingMessage()!==(row() as {entry:ChatEntry}).entry.id)} onActivateRevision={index=>void props.s?.run(()=>revise({action:'activate',entryId:(row() as {entry:ChatEntry}).entry.id,index}))} onOpenFileRef={props.s?file=>void props.s!.run(()=>props.s!.openChatFileRef(file,props.sessionId)):undefined} onOpenAttachment={props.s?file=>void props.s!.run(()=>props.s!.openAttachment(file,props.sessionId)):undefined} located={located()===(row() as {entry:ChatEntry}).entry.id} disclosures={disclosures}/></If></View>}
                    </List><If when={!followingLatest()}><Button accessibilityLabel="回到最新消息" onPress={()=>jumpToLatest(true)} style={{position:'absolute',right:24,bottom:12}} class="h-8 w-8 items-center justify-center rounded-full border border-border bg-background"><OriginalIcon name="IconArrowDown" size={14}/></Button></If></View>
                  </If>
                  <View class="w-full max-w-[816px] self-center px-6 pb-4 pt-2 gap-2">
                    <If when={!!props.s&&!!workflowReview()&&(!props.s?.panel().open||props.s.panel().active!=='workspace'||props.s.panel().workspaceView==='ppt')}>
                      <View class="items-start"><Action label={workflowReview()?.label??''} onPress={()=>void props.s?.run(()=>props.s!.openPanel('workspace','auto'))}/></View>
                    </If>
                    <If when={!!props.s&&!resumeCourseware()}><CoursewareChatContinue id={props.sessionId} entries={entries()} blocked={coursewareBlocked()||session()?.mode==='chat'||!!props.s?.editorStatus().dirty||!!props.s?.editorStatus().saving} isCurrent={()=>!stopped&&props.s?.sessionId()===props.sessionId} onSend={sendCourseware}/></If>
                    <If when={!!props.s&&narrationSavedPages().length>0}><Text class="text-xs text-muted-foreground">{`本轮已保存第 ${narrationSavedPages().join('、')} 页讲解`}</Text></If>
                    <If when={!!props.s&&!!resumeCourseware()&&!coursewareBlocked()&&session()?.mode!=='chat'}><View class="items-start"><Action label="继续当前课件任务" primary onPress={()=>{
                      const prompt=resumeCourseware();if(!prompt)return;
                      const key=JSON.stringify([entries().at(-1)?.id,prompt]);
                      if(resumeRequest?.key!==key)resumeRequest={key,id:crypto.randomUUID()};
                      void sendCourseware(prompt,[],resumeRequest.id).catch(cause=>{if(!stopped)error.set(String(cause));});
                    }}/></View></If>
                    <For each={candidates()}>{candidate=><Action label={candidate.kind==='page-fade'?'审阅页面渐隐候选':'审阅课件候选'} disabled={busy()||!props.s} onPress={()=>void props.s?.run(async()=>{await props.s!.openPanel('workspace','ppt');props.s!.candidateTarget.set({sessionId:props.sessionId,candidateId:candidate.candidateId});})}/>}</For>
                    <If when={queued().length>0}><QueuedPrompts items={queued()} pending={queuePending()||sending()} approvalPending={permissions().length>0||approvalPending()} onAction={(item,action)=>void queueAction(item,action)}/></If>
                    <Each of={plans()} key={plan=>plan.id}>{proposal=><PlanCard sessionId={props.sessionId} proposal={proposal} busy={busy()} onSettled={()=>{plans.set([]);void props.s?.reload();}} onError={error.set}/>}</Each>
                    <Each of={questions()} key={question=>question.requestId}>{question=><QuestionCard sessionId={props.sessionId} item={question()} onSettled={()=>questions.set([])} onError={error.set}/>}</Each>
                    <Each of={permissions().slice(0,1)} key={permission=>permission.requestId}>{permission=><PermissionCard sessionId={props.sessionId} permission={permission()} queued={Math.max(0,permissions().length-1)} workspace={session()?.projectPath} onError={message=>error.set(message)}/>}</Each>
                    <If when={!!composerStatus()}><Text class="text-xs text-muted-foreground">{composerStatus()}</Text></If>
                    <If when={failure()}><Text class="text-sm text-destructive">本次任务已中断，请查看最后的工具结果后再继续。</Text></If>
                    <If when={error()}><Text class="text-sm text-destructive">{error()}</Text></If>
                    <If when={!connected()}><Text class="text-xs text-muted-foreground">{status()}</Text></If>
                    <Composer placeholderIndex={props.s?.placeholderIndex()} workspacePath={session()?.projectPath} directories={props.s?.directoryDrops()[props.sessionId]??[]} onDirectories={value=>props.s?.setDirectoryDrop(props.sessionId,value)} onOpenDirectory={props.s?.openProject} draft={{text:draft(),attachments:attachments(),webSearchEnabled:webSearch()}} onChange={value=>{draft.set(value.text);attachments.set(value.attachments);webSearch.set(value.webSearchEnabled===true);}} sessionId={props.sessionId} configuration={session()} providers={props.s?.boot().providers??[]} modelLabel={modelLabel()} modelReady={modelReady()} webSearchSupported={webSearchSupported()} managedSignedOut={props.s?.boot().auth?.status==="signedOut"} onConfigure={async patch=>{const result=await rpc('session.configure',{...session(),id:props.sessionId,...patch});session.set({...applyOptimisticSessionConfiguration(session(),patch),...result?.session});await props.s?.reload();}} onAttach={async selection=>{
                      attaching.set(true);try{const selected=await request('/api/composer/pick',{});if(selected.canceled||!selected.token)return;const imported=await request('/api/composer/import',{sessionId:props.sessionId,token:selected.token});attachAtCaret(imported.files,selection);}finally{if(!stopped)attaching.set(false);}
                    }} onVisualSettings={(files,_id,selection)=>attachAtCaret(files,selection)} onDropFiles={async (uris,selection)=>{const imported=await request('/api/composer/drop',{sessionId:props.sessionId,uris});applyPastedFiles(imported.files,selection);}} onPasteFiles={async (files,selection)=>{const imported=await request('/api/composer/paste',{sessionId:props.sessionId,files});applyPastedFiles(imported.files,selection);}} onOpenAttachment={props.s?file=>void props.s!.run(()=>props.s!.openAttachment(file,props.sessionId)):undefined} onSubmit={()=>submit()} onPluginResult={result=>{if(props.s)handlePluginResult(props.s,result);}} onPluginComplete={text=>{if(stopped)props.s?.clearCompletedDraft(props.sessionId,text);}} onPluginError={message=>props.s?.error.set(message)} onSteer={()=>submit(busy()||(pending?.mode==='steer'&&pending.text===draft().trim()&&JSON.stringify(pending.attachments)===JSON.stringify(attachments())&&pending.webSearchEnabled===webSearch())?'steer':'followUp')} onStop={stop} submissionBlocked={reviewingCover()||approvalPending()||((session()?.mode==='plan'||session()?.mode==='goal')&&busy())} busy={busy()||sending()} disabled={!connected()||sending()||!!compacting()||queuePending()} enterToSend={props.enterToSend} largePasteThreshold={props.s?.boot().settings.largePasteThreshold} setRef={ref=>{composerInput=ref;props.s?.setComposer(ref);}} usage={contextInspector(usage(),transcript(),entries())} contextUsageDisplay={props.s?.boot().settings?.contextUsageDisplay} onError={message=>error.set(message)}/>

                  </View>
  </View>;
}
