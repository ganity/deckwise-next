import {computed,effect,signal,View,type Accessor} from 'nsh';
import {Button,TextView as MarkdownView} from 'nsh/base';
import {Text,TextView} from './Typography';
import {OriginalIcon} from '../DeckWiseIcon';
import {MessageCopy} from '../ChatMessage';
import {labels} from './origin/labels';
import {formatToolDuration} from './origin/transcript';
import type {ChatTurn,ProcessStep} from './chat-transcript.mjs';
import {linkifyChatDocument} from './chat-markdown-links.mjs';

export type TurnDisclosure={open?:boolean;steps:Map<string,boolean>};
type Reveal={id:string;request:number}|null;
function ProcessItem(props:{step:Accessor<ProcessStep>;mode:'compact'|'detailed';active:boolean;disclosure:TurnDisclosure;claim:()=>void;onManualDisclosure?:()=>void;reveal:Accessor<Reveal>;onLinkPress?:(url:string)=>void;workspacePath?:string}){
 const revision=signal(0),opened=computed(()=>{revision();return props.disclosure.steps.get(props.step().id)??false;});
 let version=0,revealed=0;effect(()=>{const target=props.reveal();if(target&&target.request!==revealed&&props.step().entry.id===target.id&&props.step().kind==='tool'){revealed=target.request;props.disclosure.steps.set(props.step().id,true);revision.set(++version);}});
 const toggle=()=>{
  props.onManualDisclosure?.();
  props.claim();
  props.disclosure.steps.set(props.step().id,!opened());
  revision.set(++version);
 };
 return <View class="gap-1 py-1">
  <If when={props.step().kind==='thinking'&&(props.mode==='detailed'||(props.active&&props.step().entry.id==='live-answer'&&!props.step().entry.text))}>
   <Button accessibilityLabel={'思考过程 '+props.step().entry.id} onPress={toggle} class="h-7 flex-row items-center gap-2"><OriginalIcon name={opened()?'IconChevronDown':'IconChevronRight'} size={12}/><Text class="text-xs text-muted-foreground">{props.active&&props.step().entry.id==='live-answer'&&!props.step().entry.text?'正在思考…':'思考过程'}</Text></Button>
   <If when={opened()&&props.mode==='detailed'}><TextView document={linkifyChatDocument(MarkdownView.parse(props.step().entry.thinking??'',{html:false}),props.workspacePath)} selectable onLinkPress={event=>props.onLinkPress?.(event.url)} options={{html:false}} class="text-muted-foreground"/></If>
  </If>
  <If when={props.step().kind==='tool'}>
   <Button accessibilityLabel={'工具调用 '+(props.step().call?.id??props.step().entry.callId??props.step().id)} onPress={toggle} class="min-h-7 flex-row items-center gap-2"><OriginalIcon name="IconWrench" size={13}/><Text class="flex-1 text-sm text-foreground">{props.step().call?.name??props.step().entry.toolName??'工具结果'}</Text><Text class={props.step().status==='error'?'text-xs text-destructive':'text-xs text-muted-foreground'}>{props.step().status==='error'?'需处理':props.step().status==='awaitingConfirmation'?'保存待确认':props.step().status==='recovered'?'保存已确认':props.step().status==='running'?'执行中':props.step().status==='pending'?'等待执行':'已返回'}{props.step().entry.role==='toolResult'&&typeof props.step().entry.durationMs==='number'&&Number.isFinite(props.step().entry.durationMs)&&props.step().entry.durationMs!>0?' · '+formatToolDuration(props.step().entry.durationMs!/1000):''}</Text><OriginalIcon name={opened()?'IconChevronDown':'IconChevronRight'} size={12}/></Button>
   <If when={opened()}><View class="gap-2 rounded-md bg-muted p-2"><If when={!!props.step().call?.arguments}><Text class="font-mono text-xs text-muted-foreground">{JSON.stringify(props.step().call?.arguments,null,2)}</Text></If><If when={!!props.step().result}><Text class="font-mono text-xs text-muted-foreground">{props.step().result}</Text></If></View></If>
  </If>
 </View>;
}

export function AssistantTurn(props:{turn:Accessor<ChatTurn>;disclosures:Map<string,TurnDisclosure>;reveal?:Accessor<Reveal>;onManualDisclosure?:()=>void;onRetry?:(id:string)=>void;onFork?:(id:string)=>void;retryDisabled?:boolean;onLinkPress?:(url:string)=>void;workspacePath?:string}){
 const disclosure=props.disclosures.get(props.turn().id)??{steps:new Map<string,boolean>()};props.disclosures.set(props.turn().id,disclosure);
 const revision=signal(0),hovered=signal(false),now=signal(Date.now());
 let version=0,revealed=0;effect(()=>{const target=props.reveal?.();if(target&&target.request!==revealed&&props.turn().process.some(step=>step.entry.id===target.id)){revealed=target.request;disclosure.open=true;revision.set(++version);}});
 const liveStart=computed(()=>props.turn().active?props.turn().startedAt:undefined);
 effect(()=>{if(liveStart()===undefined)return;now.set(Date.now());const timer=setInterval(()=>now.set(Date.now()),1000);return()=>clearInterval(timer);});
 const automatic=()=>props.turn().active&&(props.turn().failed||props.turn().mode==='detailed');
 const open=computed(()=>{revision();return disclosure.open??automatic();});
 const claim=()=>{disclosure.open=open();revision.set(++version);};
 const toggle=()=>{
  props.onManualDisclosure?.();
  disclosure.open=!open();
  revision.set(++version);
 };
 const label=()=>{
  const template=props.turn().active?(props.turn().thinking?labels.chat.thinkingFor:labels.chat.processingFor):labels.chat.processedFor;
  const start=props.turn().startedAt,end=props.turn().active?now():props.turn().endedAt;
  const elapsed=start===undefined||end===undefined?props.turn().durationMs??0:Math.max(0,end-start);
  return template.replace('{{time}}',formatToolDuration(elapsed/1000));
 };
 return <View testID={props.turn().id} onMouseEnter={()=>hovered.set(true)} onMouseLeave={()=>hovered.set(false)} class="w-full max-w-[760px] self-center px-8 py-3 gap-2">
  <If when={props.turn().steps>0}><View class="w-full gap-1">
   <Button accessibilityLabel={'处理过程 '+props.turn().id} onPress={toggle} class="min-h-[26px] self-start flex-row items-center gap-[5px] rounded-sm px-[5px] py-0.5 hover:bg-secondary"><OriginalIcon name="IconSparkles" size={14}/><Text class="text-sm font-medium text-muted-foreground">{label()}</Text><If when={props.turn().failed}><Text class="text-xs text-destructive">工具失败</Text></If><If when={props.turn().awaitingConfirmation}><Text class="text-xs text-muted-foreground">保存待确认</Text></If><Text class="text-xs text-muted-foreground">{labels.chat.processingSteps.replace('{{count}}',String(props.turn().steps))}</Text><OriginalIcon name={open()?'IconChevronDown':'IconChevronRight'} size={12}/></Button>
   <If when={open()}><View class="pl-[18px] border-l border-border"><Each key={step=>step.id} of={props.turn().process.filter(step=>step.kind!=='thinking'||props.turn().mode==='detailed'||(props.turn().active&&step.entry.id==='live-answer'&&!step.entry.text))}>{step=><ProcessItem step={step} mode={props.turn().mode} active={props.turn().active} disclosure={disclosure} claim={claim} onManualDisclosure={props.onManualDisclosure} reveal={props.reveal??(()=>null)} onLinkPress={props.onLinkPress} workspacePath={props.workspacePath}/>}</Each></View></If>
  </View></If>
  <Each key={message=>message} of={props.turn().musicFailures}>{message=><Text class="text-sm text-destructive">{message()}</Text>}</Each>
  <Each key={response=>response.generationId===undefined?response.id:'generation:'+response.generationId} of={props.turn().responses}>{response=><View class="gap-2"><If when={!!response().text}><TextView document={linkifyChatDocument(MarkdownView.parse(response().text,{html:false,streaming:response().id==='live-answer'}),props.workspacePath)} selectable onLinkPress={event=>props.onLinkPress?.(event.url)} options={{html:false,streaming:response().id==='live-answer'}} class="text-foreground"/></If><If when={!!response().error}><Text class="text-sm text-destructive">{response().error}</Text></If></View>}</Each>
  <If when={!props.turn().active&&props.turn().steps>0&&props.turn().responses.every(entry=>!entry.text?.trim()&&!entry.error)}><Text class="text-sm text-muted-foreground">本轮仅包含工具调用，模型没有输出文字说明。</Text></If>
  <If when={!props.turn().active&&!!props.turn().modelId}><Text class="text-xs text-muted-foreground">{props.turn().modelId}</Text></If>
  <If when={!props.turn().active&&!!props.turn().content&&!props.turn().responses.some(entry=>!!entry.error)}><View class="flex-row items-center"><MessageCopy id={props.turn().actionId??props.turn().id} text={props.turn().content} visible={hovered()}/><If when={!!props.onFork&&!!props.turn().actionId}><Button accessibilityLabel={'从此回复创建分支 '+props.turn().actionId} tooltip={<Text class="rounded-md bg-foreground text-background px-2 py-1 text-xs">从此回复创建分支</Text>} disabled={props.retryDisabled} onPress={()=>props.onFork?.(props.turn().actionId!)} class={`${hovered()?'opacity-100':'opacity-0'} focus:opacity-100 h-7 w-7 items-center justify-center rounded-md hover:bg-secondary`}><OriginalIcon name="IconBranch" size={13}/></Button></If><If when={!!props.onRetry&&!!props.turn().actionId}><Button accessibilityLabel={'重试回复 '+props.turn().actionId} tooltip={<Text class="rounded-md bg-foreground text-background px-2 py-1 text-xs">重试</Text>} disabled={props.retryDisabled} onPress={()=>props.onRetry?.(props.turn().actionId!)} class={`${hovered()?'opacity-100':'opacity-0'} focus:opacity-100 h-7 w-7 items-center justify-center rounded-md hover:bg-secondary`}><OriginalIcon name="IconReview" size={13}/></Button></If></View></If>
 </View>;
}
