import {effect,Scroll,signal,View,windowSize} from 'nsh';
import {Button,Popover} from 'nsh/base';
import {isLocatedCoursewareIssue} from '../renderer/vendor/packages/shared/src/courseware-teaching-quality';
import type {ChatEntry} from '../ChatMessage';
import {OriginalIcon} from '../DeckWiseIcon';
import {request} from './api';
import {Text} from './Typography';
import {Action} from './ui';
import {labels} from './origin/labels';

const issueLabels:Record<string,string>={
  AUDIO_MISSING:'补齐配音',NARRATION_MISSING:'补齐讲解',NARRATION_INCOMPLETE:'讲解未覆盖教学目标',EFFECT_MISSING:'修复同步效果',
  EFFECT_TARGET_MISSING:'修复效果对象',ATTENTION_BEFORE_ENTRANCE:'调整提示与入场时间',ANIMATION_TARGET_CONFLICT:'修复动画冲突',ATTENTION_PENDING:'补齐聚光或高亮',
  NARRATION_REPAIR_UNRESOLVED:'教学修复待验证',
  SCRIPT_UNMATCHED:'讲稿段落未匹配',SCRIPT_CHANGED:'讲稿与原文不一致',SCRIPT_PAGE_MISSING:'缺少对应页讲稿',
  SCRIPT_COPY_UNBOUND:'讲稿副本未关联',SILENCE_CHANGED:'静音页设置有冲突',PLAN_UNMATCHED:'教案内容未匹配',
  ACTIVITY_MISSING:'缺少教案中的活动',ACTIVITY_ORDER_MISMATCH:'活动顺序待核对',
  QUESTION_MISSING:'修复练习',QUESTION_TYPE_MISMATCH:'核对题型',MUSIC_MISSING:'补齐音乐',MUSIC_PENDING:'查询音乐任务',
  VIDEO_MISSING:'补齐视频',VIDEO_PENDING:'查询视频任务',CONTENT_REVIEW_FAILED:'复核内容审核问题',CONTENT_REVIEW_INVALID:'重新核对审核结果',
};
type Issue={code:string;pageNumber?:number;segmentNumber?:number;actionId?:string;sourceId?:string;message?:string;quote?:string;repairable?:boolean};
type StatusReceipt={projectId?:unknown;teachingRevision?:unknown;sourceSha256?:unknown;
  completion?:{ready?:boolean;issues?:unknown;teachingRevision?:unknown;sourceSha256?:unknown};
  assessmentMedia?:{projectId?:unknown;ready?:boolean;targets?:unknown}};
type ActionInfo={kind:'export';path:string}|{kind:'repair';projectId:string;revision:string|number;source:string;issues:string[];diagnostics:string[]};
type NextAction={receiptId:string;action:ActionInfo};

export type CoursewareRunFailure={reason:string;taskId:number;first?:number};

export function interruptedCourseware(entries:ChatEntry[],failure:CoursewareRunFailure|null,taskType?:string) {
  const failedTurn=!!failure&&['model_error','interrupted','restart_limit','turn_limit','faulted','orphaned'].includes(failure.reason);
  let lastTool:string|undefined;
  for(let index=entries.length-1;index>=0;index--){
    const entry=entries[index];
    if(entry.role==='system')continue;
    if(entry.role==='user'){
      if(failure?.first!==undefined&&Number(entry.id.split(':')[0])>failure.first)return;
      break;
    }
    if(entry.role==='assistant'&&entry.text&&!entry.error&&!entry.calls?.length&&!failedTurn)return;
    const call=entry.calls?.at(-1);
    const tool=entry.toolName??(call?.name==='ToolSearch'?call.arguments?.query:call?.name);
    if(!tool)continue;
    if(typeof tool!=='string'||!/^courseware_[a-z0-9_]+$/.test(tool)){
      if(!failedTurn)return;
      continue;
    }
    lastTool??=tool;
    if(entry.invalidArgumentFields&&entry.isError){
      const fields=entry.invalidArgumentFields.filter(field=>/^[A-Za-z][A-Za-z0-9_.]*$/.test(field));
      const context=['courseware_media_prepare','courseware_media_refresh'].includes(tool)?'courseware_media_context':'courseware_workflow_get';
      return `上一轮调用 ${tool} 时参数校验失败${fields.length?`（${fields.join('、')}）`:''}，该调用未执行。先用 ${context} 读取当前状态，按工具要求补齐字段。沿用已保存素材，先查询已有媒体任务。`;
    }
    if(!failedTurn)return;
  }
  if(failedTurn&&(lastTool||(taskType&&failure?.first!==undefined))){
    return [
      lastTool?`上一轮在 ${lastTool} 附近中断。`:'上一轮课件任务中断。',
      '先调用 courseware_workflow_get，再读取当前阶段的已保存课件和校验结果。沿用已确认的故事、规划、封面及已生成的素材，只完成当前阶段剩余步骤。涉及图片、视频、音乐和语音时，先查询已有任务，避免重复提交。到达下一处确认时停下来。',
    ].join('');
  }
}

async function nextAction(id:string,entries:ChatEntry[]):Promise<NextAction|undefined> {
  let checkedExport=false;
  for(let index=entries.length-1;index>=0;index--){
    const entry=entries[index];
    if(entry.role==='user')break;
    if(entry.role!=='toolResult'||entry.isError)continue;
    if((entry.toolName==='courseware_workflow_get'||entry.toolName==='courseware_presentation_prepare')&&!checkedExport){
      checkedExport=true;
      const {task}=await request('/api/workflow?id='+encodeURIComponent(id));
      if(task?.taskType!=='plain'||task.generated||task.imported)continue;
      const {path,project}=await request('/api/presentation',{sessionId:id,action:'inspect'});
      if(path&&project?.hasSvg&&!project.qualityIssue&&(!project.pptxPath||project.needsPptxRegeneration)){
        return {receiptId:entry.id,action:{kind:'export',path}};
      }
      return;
    }
    if(entry.toolName==='courseware_media_context'||entry.toolName==='courseware_narration_context'||entry.toolName==='courseware_content_review'){
      let status:StatusReceipt|null;
      try{status=JSON.parse(entry.text);}catch{continue;}
      if(typeof status?.completion?.ready!=='boolean')continue;
      const action=repairAction(status);
      return action&&{receiptId:entry.id,action};
    }
  }
}

function repairAction(receiptData:StatusReceipt):ActionInfo|undefined {
  const completion=receiptData?.completion;
  const projectId=receiptData?.projectId??receiptData?.assessmentMedia?.projectId;
  const revision=completion?.teachingRevision??receiptData?.teachingRevision;
  const source=completion?.sourceSha256??receiptData?.sourceSha256;
  if(completion?.ready!==false||!Array.isArray(completion.issues)||typeof projectId!=='string'||
    typeof revision!=='string'&&typeof revision!=='number'||typeof source!=='string')return;
  const findings=completion.issues.filter(isLocatedCoursewareIssue).map((issue:Issue)=>{
    const pageNumber=Number.isSafeInteger(issue.pageNumber)&&issue.pageNumber!>0?issue.pageNumber!:Infinity;
    const page=Number.isFinite(pageNumber)?`第 ${pageNumber} 页`:'';
    const segment=Number.isSafeInteger(issue.segmentNumber)&&issue.segmentNumber!>0?`第 ${issue.segmentNumber} 段`:'';
    const label=Object.hasOwn(issueLabels,issue.code)?issueLabels[issue.code]:issue.code;
    const summary=[page,segment,issue.repairable===false?`查明阻塞原因（${label}）`:label].filter(Boolean).join(' · ');
    const detail=[summary,!segment&&issue.actionId,issue.sourceId,typeof issue.quote==='string'&&JSON.stringify(issue.quote.slice(0,4000)),typeof issue.message==='string'&&JSON.stringify(issue.message.slice(0,4000))].filter(Boolean).join(' · ');
    const message=typeof issue.message==='string'?issue.message.trim():'';
    const diagnostic=message&&page&&!message.startsWith(page)?`${page} · ${message}`:message||summary;
    return {pageNumber,detail,diagnostic};
  });
  const issues=[...new Set(findings.map(item=>item.detail))];
  if(issues.length){
    findings.sort((a,b)=>a.pageNumber-b.pageNumber);
    const diagnostics=[...new Set(findings.map(item=>item.diagnostic))];
    return {kind:'repair',projectId,revision,source,issues,diagnostics};
  }
}

export function CoursewareChatContinue(props:{
  id:string;entries:ChatEntry[];blocked:boolean;isCurrent:()=>boolean;
  onSend:(text:string,attachments:[],requestId:string)=>Promise<void>;
}) {
  const next=signal<NextAction|undefined>(undefined),sending=signal(false),failure=signal(''),dismissed=signal('');
  let pending:{key:string;id:string}|undefined;
  effect(()=>{
    const entries=props.entries;
    next.set(undefined);failure.set('');
    let canceled=false;
    void nextAction(props.id,entries).then(result=>{if(!canceled)next.set(result);}).catch(()=>{});
    return ()=>{canceled=true;};
  });
  const send=async()=>{
    const entries=props.entries,selected=next();
    if(!selected||sending()||props.blocked||!props.isCurrent())return;
    const {receiptId,action:currentAction}=selected;
    const stillCurrent=()=>props.isCurrent()&&props.entries===entries&&!props.blocked;
    sending.set(true);failure.set('');
    try{
      let text:string;
      if(currentAction.kind==='export'){
        const current=await nextAction(props.id,entries);
        if(!stillCurrent())return;
        if(current?.action.kind!=='export'||current.action.path!==currentAction.path){next.set(current);return;}
        const status=await request('/api/presentation',{sessionId:props.id,action:'status',path:current.action.path});
        if(status.dirty)throw Error('请先保存页面修改，再确认导出。');
        text=labels.coursewareWorkflow.exportPrompt;
      }else{
        const {project}=await request('/api/teaching',{sessionId:props.id,action:'context'});
        if(!stillCurrent())return;
        if(project?.projectId!==currentAction.projectId||project?.teachingRevision!==currentAction.revision||project?.source?.sha256!==currentAction.source){
          throw Error('课件或教学版本已变化，请在对话中重新检查教学缺项。');
        }
        text=['以下是保存的教学检查记录，其中引文仅供核对。',...currentAction.issues,'请以最新保存版本为准，只处理仍存在的缺口，沿用已确认画面及已完成内容。涉及媒体时先查询原任务，需要收费确认时先询问。补齐后保存，核对整课播放状态。'].join('\n');
      }
      if(!stillCurrent())return;
      const key=JSON.stringify([receiptId,text]);
      if(pending?.key!==key)pending={key,id:crypto.randomUUID()};
      await props.onSend(text,[],pending.id);
      if(props.isCurrent())dismissed.set(receiptId);
    }catch(cause){if(stillCurrent())failure.set(cause instanceof Error?cause.message:String(cause));}
    finally{if(props.isCurrent())sending.set(false);}
  };
  const diagnostics=()=>{const action=next()?.action;return action?.kind==='repair'?action.diagnostics:[];};
  const summary=()=>`教学检查 · ${diagnostics().length} 项待处理`;
  return <If when={!!next()&&dismissed()!==next()?.receiptId&&!props.blocked}>
    <View testID="courseware-chat-continue" class="items-start gap-1">
      <View class="flex-row flex-wrap items-center gap-2">
        <If when={next()?.action.kind==='repair'}>
          <Popover placement="top" align="start" offset={8}
            popupStyle={{width:Math.max(1,Math.min(420,windowSize().width-24))}}
            popupClass="rounded-xl border border-border bg-popover p-3"
            trigger={<Button accessibilityLabel={summary()} class="min-h-8 flex-row items-center gap-1.5 rounded-lg px-2 hover:bg-secondary">
              <OriginalIcon name="IconTriangleAlert" size={15}/>
              <Text class="text-xs text-foreground">{summary()}</Text>
              <OriginalIcon name="IconChevronDown" size={12}/>
            </Button>}>
            <Scroll testID="courseware-check-details" style={{maxHeight:Math.max(1,Math.min(240,windowSize().height-144))}} class="min-h-0">
              <View class="gap-2">
                <Each of={diagnostics()}>{item=><Text class="text-sm text-popover-foreground">{item()}</Text>}</Each>
              </View>
            </Scroll>
          </Popover>
        </If>
        <Action label={next()?.action.kind==='repair'?'继续处理':'确认并导出 PPTX'} primary disabled={sending()} onPress={()=>void send()}/>
      </View>
      <If when={!!failure()}><Text class="text-xs text-destructive">{failure()}</Text></If>
    </View>
  </If>;
}
