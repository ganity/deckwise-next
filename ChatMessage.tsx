import {Input,Text,TextView,textStyle} from './native/Typography';
import { cleanup, Clipboard, colorScheme, effect, Image, keymap, signal, View, type Accessor } from "nsh";
import { Button} from "nsh/base";
import { OriginalIcon, DeckWiseIcon } from "./DeckWiseIcon";
import logoLight from "./assets/deckwise-mark-light.png";
import logoDark from "./assets/deckwise-mark-dark.png";
import {AttachmentView,type FileTarget} from './native/AttachmentView';
import {formatContextTokens} from './native/context-inspector.mjs';
import {chatUserText} from './native/chat-user-text';

export type ChatEntry = { id: string; invalidArgumentFields?:string[]; role: string; text: string;compaction?:boolean;compactionGeneration?:number;summaryTokens?:number;compactionSummary?:string;generationId?:number;timestamp?:number;callId?:string;modelId?:string; thinking?:string;calls?:{id:string;name:string;arguments?:any;status?:string;output?:string}[];usage?:{input:number;output:number;totalTokens?:number};durationMs?:number;error?:string;steering?:boolean;toolName?: string; isError?: boolean; attachments?:{name:string;kind:string;ref:string;mimeType?:string;size?:number}[] };

function resultSummary(text: string, isError?: boolean): string {
  if (isError) return "操作未完成，请查看详情";
  try {
    const value = JSON.parse(text);
    if (value.verified && value.saved) return "文字已添加并保存，验证通过";
    if (value.saved) return "课件已保存";
    if (typeof value.totalSlides === "number") return `已读取 ${value.totalSlides} 页课件`;
    if (value.source === "fixture") return "已读取示例流程，未修改课件";
  } catch { /* Keep non-JSON tool output available in details. */ }
  return "操作已完成";
}

export function MessageCopy(props:{id:string;text:string;visible:boolean}){
  const copied=signal(false),copyError=signal('');
  let copyTimer:ReturnType<typeof setTimeout>|undefined,mounted=true;
  cleanup(()=>{mounted=false;clearTimeout(copyTimer);});
  const copy=async()=>{
    try{await Clipboard.writeText(props.text);if(!mounted)return;copyError.set('');copied.set(true);clearTimeout(copyTimer);copyTimer=setTimeout(()=>copied.set(false),1500);}
    catch(error){if(mounted)copyError.set(error instanceof Error?error.message:'复制失败');}
  };
  return <View><Button accessibilityLabel={'复制消息 '+props.id} tooltip={<Text class="rounded-md bg-foreground text-background px-2 py-1 text-xs">{copied()?'已复制':'复制'}</Text>} onPress={()=>void copy()} class={`${props.visible||copied()?'opacity-100':'opacity-0'} focus:opacity-100 h-7 w-7 items-center justify-center rounded-md hover:bg-secondary`}><OriginalIcon name={copied()?'IconCheck':'IconCopy'} size={13}/></Button><If when={!!copyError()}><Text class="text-xs text-destructive">{copyError()}</Text></If></View>;
}

export function ChatMessage(props: { entry: Accessor<ChatEntry>;sessionId?:string;workspacePath?:string;onOpenFileRef?:(file:FileTarget)=>void;onLinkPress?:(url:string)=>void;onRevise?:(entry:ChatEntry,text:string,requestId:string)=>Promise<void>;onEditingChange?:(editing:boolean)=>void;revisions?:any[];activeConversation?:number;activeRevision?:number;revisionDisabled?:boolean;onActivateRevision?:(index:number)=>void;onOpenAttachment?:(file:FileTarget)=>void;located?:boolean;disclosures?:Map<string,{thinking:boolean;result:boolean;calls:string[]}> }) {
  const saved=props.disclosures?.get(props.entry().id);
  const expanded = signal(saved?.result??false),thinkingOpen=signal(saved?.thinking??false),callOpen=signal<string[]>(saved?.calls??[]),hovered=signal(false);
  const editing=signal(false),editFocused=signal(false),composing=signal(false),editValue=signal(''),editBusy=signal(false),editError=signal('');let pendingEdit:{text:string;requestId:string}|undefined;
  cleanup(()=>{if(editing())props.onEditingChange?.(false);});
  const cancelEdit=()=>{if(!editBusy()){editing.set(false);props.onEditingChange?.(false);editError.set('');pendingEdit=undefined;}};
  const saveEdit=async()=>{const text=editValue().trim();if(editBusy()||props.revisionDisabled||(!text&&!props.entry().attachments?.length))return;if(pendingEdit?.text!==text)pendingEdit={text,requestId:crypto.randomUUID()};editBusy.set(true);editError.set('');try{await props.onRevise?.(props.entry(),text,pendingEdit.requestId);editing.set(false);props.onEditingChange?.(false);pendingEdit=undefined;}catch(error){editError.set(error instanceof Error?error.message:String(error));}finally{editBusy.set(false);}};
  effect(()=>{if(!editing()||!editFocused()||composing())return;const off=keymap.bind({'escape':cancelEdit,'mod+enter':()=>void saveEdit()},{when:'always'});return()=>off();});
  const remember=()=>props.disclosures?.set(props.entry().id,{result:expanded(),thinking:thinkingOpen(),calls:callOpen()});
  const userTextHeight=signal(0);
  const previewHeight=()=>6*(textStyle('text-base').lineHeight??21);
  const isLongUserText=()=>userTextHeight()>previewHeight()+1;
  const userTextOpen=()=>expanded()||props.located;
  const copyControl=()=> <MessageCopy id={props.entry().id} text={props.entry().text} visible={hovered()}/>;
  const activeVersion=()=>{const versions=props.revisions??[],exact=versions.findIndex(version=>version.conversationId===props.activeConversation);if(exact>=0)return exact;if(Number.isInteger(props.activeRevision)&&props.activeRevision!>=0&&props.activeRevision!<versions.length)return props.activeRevision!;const matching=versions.findLastIndex(version=>version.text===props.entry().text);return matching>=0?matching:versions.length-1;};
  const toolTitle = () => ({ ppt_get_text: "读取课件", ppt_add_text: "添加文字", ppt_save: "保存课件", courseware_workflow_get: "查询示例流程" })[props.entry().toolName ?? ""] ?? "工具结果";
  const assistantText = () => {
    const text = props.entry().text;
    const prefix = "WiseOffice 执行结果：";
    return text.startsWith(prefix) ? resultSummary(text.slice(prefix.length)) : text;
  };

  return (
    <View onMouseEnter={()=>hovered.set(true)} onMouseLeave={()=>hovered.set(false)} class="w-full max-w-[760px] self-center px-8 py-2.5 gap-2.5">
      <If when={props.entry().compaction===true}>
        <View class="flex-row items-center gap-3">
          <View class="h-px flex-1 bg-border"/>
          <Text class="text-xs text-muted-foreground">{props.entry().compactionGeneration?`上下文已压缩 · 第 ${props.entry().compactionGeneration} 次`:'上下文已压缩'}</Text>
          <If when={props.entry().summaryTokens!==undefined}><Text class="text-xs text-muted-foreground">摘要 ≈{formatContextTokens(props.entry().summaryTokens??0)} tokens</Text></If>
          <If when={!!props.entry().compactionSummary}>
            <Button accessibilityLabel={expanded()?'收起压缩摘要':'展开压缩摘要'} onPress={()=>{expanded.set(!expanded());remember();}} class="rounded-md px-2 py-1 hover:bg-secondary">
              <Text class="text-xs text-muted-foreground">{expanded()?'收起摘要':'查看摘要'}</Text>
            </Button>
          </If>
          <View class="h-px flex-1 bg-border"/>
        </View>
        <If when={expanded()&&!!props.entry().compactionSummary}><TextView document={{blocks:[{type:'paragraph',content:[{type:'text',text:props.entry().compactionSummary??''}]}]}} selectable class="rounded-md bg-muted px-3 py-2 text-muted-foreground"/></If>
      </If>
      <If when={props.entry().role === "user"}>
<If when={props.entry().steering===true}><Text class="self-end text-xs text-muted-foreground">立即转向</Text></If>
        <View class="max-w-[82%] self-end"><View style={{maxWidth:600}} class="rounded-2xl bg-secondary px-[14px] py-[10px]">
          <If when={!editing()}><If when={!!props.entry().attachments?.length}><View class="flex-row flex-wrap gap-[5px] mb-[7px]"><Each of={props.entry().attachments??[]}>{file=><AttachmentView file={{...file(),path:file().ref}} sessionId={props.sessionId} onOpen={props.onOpenAttachment?()=>props.onOpenAttachment?.({...file(),path:file().ref}):undefined}/>}</Each></View></If><If when={!!props.entry().text}>
            <View style={isLongUserText()&&!userTextOpen()?{maxHeight:previewHeight(),overflow:'hidden'}:undefined}>
              <View class="shrink-0" onLayout={event=>userTextHeight.set(event.bounds.size.height)}>
                <TextView document={chatUserText(props.entry().text,props.workspacePath)} selectable onLinkPress={event=>props.onLinkPress?.(event.url)} renderCustom={node=><Button accessibilityLabel={(node.attributes?.label??'文件')+' — '+(node.attributes?.path??'')} disabled={!props.onOpenFileRef} onPress={()=>props.onOpenFileRef?.({path:node.attributes?.path??'',name:node.attributes?.label??''})} class="flex-row items-center gap-1 rounded-md bg-muted px-1 hover:bg-secondary"><OriginalIcon name="IconFileText" size={13}/><Text class="text-sm text-foreground">{node.attributes?.label??node.text??''}</Text></Button>} classes={{paragraph:'text-base text-foreground'}} styles={{paragraph:textStyle('text-base')}} class="text-base text-foreground"/>
              </View>
            </View>
            <If when={isLongUserText()&&!props.located}>
              <Button accessibilityLabel={(expanded()?'收起消息 ':'展开消息 ')+props.entry().id} onPress={()=>{expanded.set(!expanded());remember();}} class="self-start rounded-md py-1 hover:bg-muted">
                <Text class="text-xs text-muted-foreground">{expanded()?'收起消息':'展开全文'}</Text>
              </Button>
            </If></If></If>
          <If when={editing()}><View class="w-[440px] max-w-full gap-2"><Input autoFocus multiline submitBehavior="newline" accessibilityLabel="消息内容" value={editValue()} onChange={event=>editValue.set(event.value)} onFocus={()=>editFocused.set(true)} onBlur={()=>{editFocused.set(false);composing.set(false);}} onCompositionChange={event=>composing.set(event.composing)} disabled={editBusy()} maxLength={2000000} class="min-h-[72px] rounded-md border border-border bg-background p-2 text-sm text-foreground"/><If when={!!editError()}><Text class="text-xs text-destructive">{editError()}</Text></If><View class="flex-row justify-end gap-2"><Button accessibilityLabel="取消修订" disabled={editBusy()} onPress={cancelEdit} class="rounded-md px-3 py-1 hover:bg-muted"><Text class="text-sm text-muted-foreground">取消</Text></Button><Button accessibilityLabel="重试修订" disabled={editBusy()||props.revisionDisabled||(!editValue().trim()&&!props.entry().attachments?.length)} onPress={()=>void saveEdit()} class="rounded-md bg-primary px-3 py-1"><Text class="text-sm text-primary-foreground">{editBusy()?'正在重试…':'重试'}</Text></Button></View></View></If>
        </View></View>
        <If when={!editing()}><View class="self-end flex-row gap-2 items-center"><If when={(props.revisions?.length??0)>1}><View class="flex-row items-center gap-1"><Button accessibilityLabel={'上一版本 '+props.entry().id} disabled={props.revisionDisabled||activeVersion()<=0} onPress={()=>props.onActivateRevision?.(activeVersion()-1)} class="h-7 w-7 items-center justify-center rounded-md hover:bg-secondary disabled:opacity-50"><OriginalIcon name="IconChevronLeft" size={13}/></Button><Text class="text-xs text-muted-foreground">{activeVersion()+1} / {props.revisions?.length}</Text><Button accessibilityLabel={'下一版本 '+props.entry().id} disabled={props.revisionDisabled||activeVersion()>=(props.revisions?.length??0)-1} onPress={()=>props.onActivateRevision?.(activeVersion()+1)} class="h-7 w-7 items-center justify-center rounded-md hover:bg-secondary disabled:opacity-50"><OriginalIcon name="IconChevronRight" size={13}/></Button></View></If>{copyControl()}<If when={!!props.onRevise}><Button accessibilityLabel={'修订消息 '+props.entry().id} disabled={props.revisionDisabled} onPress={()=>{editValue.set(props.entry().text);props.onEditingChange?.(true);editing.set(true);}} class="h-7 flex-row items-center justify-center px-2 rounded-md hover:bg-secondary"><Text class="text-xs text-muted-foreground">修订</Text></Button></If></View></If>
      </If>
      <If when={props.entry().role === "assistant"}>
        <View class="flex-row items-center gap-2">
          <Image src={colorScheme() === "dark" ? logoDark : logoLight} class="h-4 w-4" accessibilityLabel="DeckWise" />
          <Text class="text-xs font-medium text-muted-foreground">DeckWise</Text>
        </View>
        <If when={!!props.entry().thinking}><View class="gap-2"><Button accessibilityLabel={'思考过程 '+props.entry().id} onPress={()=>{thinkingOpen.set(!thinkingOpen());remember();}} class="h-7 flex-row items-center gap-2"><OriginalIcon name={thinkingOpen()?'IconChevronDown':'IconChevronRight'} size={13}/><Text class="text-xs text-muted-foreground">{props.entry().id==='live-answer'&&!props.entry().text?'正在思考…':'思考过程'}</Text></Button><If when={thinkingOpen()}><TextView markdown={props.entry().thinking??''} selectable options={{html:false}} class="text-muted-foreground"/></If></View></If>
        <Each of={props.entry().calls??[]}>{call=><View class="gap-1"><Button accessibilityLabel={'工具调用 '+call().id} onPress={()=>{callOpen.set(callOpen().includes(call().id)?callOpen().filter(id=>id!==call().id):[...callOpen(),call().id]);remember();}} class="min-h-7 flex-row items-center gap-2"><OriginalIcon name="IconWrench" size={13}/><Text class="flex-1 text-sm text-foreground">{call().name}</Text><Text class="text-xs text-muted-foreground">{call().status==='done'?'已返回':call().status==='running'?'执行中':'等待执行'}</Text></Button><If when={callOpen().includes(call().id)}><Text class="rounded-md bg-muted p-2 font-mono text-xs text-muted-foreground">{JSON.stringify(call().arguments??{},null,2)}{call().output?'\n'+call().output:''}</Text></If></View>}</Each>
        <If when={!!props.entry().text}><TextView markdown={assistantText()} selectable options={{ html: false, streaming: props.entry().id === "live-answer" }} class="text-foreground" /></If>
        <If when={!!props.entry().error}><Text class="text-sm text-destructive">{props.entry().error}</Text></If>
        <If when={!!props.entry().usage||props.entry().durationMs!==undefined}><View class="flex-row gap-3"><If when={props.entry().durationMs!==undefined}><Text class="text-xs text-muted-foreground">{((props.entry().durationMs??0)/1000).toFixed(1)} 秒</Text></If><If when={!!props.entry().usage}><Text class="text-xs text-muted-foreground">{props.entry().usage?.input} 入 / {props.entry().usage?.output} 出</Text></If></View></If>
        <If when={!!props.entry().text&&props.entry().id!=="live-answer"}>{copyControl()}</If>
      </If>
      <If when={props.entry().role === "toolResult"}>
        <View class="gap-1">
          <Button onPress={() => {expanded.set(!expanded());remember();}} accessibilityLabel={`${toolTitle()}详情`} class="min-h-7 flex-row items-center justify-between gap-3 rounded-md px-1 focus:ring-2 focus:ring-ring">
            <View class="min-w-0 flex-row items-center gap-2">
              <DeckWiseIcon name="plan" size={14} />
              <Text class="text-sm font-medium text-foreground">{toolTitle()}</Text>
              <Text class="flex-1 truncate font-mono text-xs text-muted-foreground">{resultSummary(props.entry().text, props.entry().isError)}</Text>
            </View>
            <View class="flex-row items-center gap-1.5">
              <View class={props.entry().isError ? "h-[6px] w-[6px] rounded-full bg-destructive" : "h-[6px] w-[6px] rounded-full bg-[#40b878]"} />
              <Text class="text-xs text-muted-foreground">{expanded() ? "收起" : "完成"}</Text>
            </View>
          </Button>
          <If when={expanded()}><Text class="ml-6 rounded-md bg-muted p-2 text-xs font-mono text-muted-foreground">{props.entry().text}</Text></If>
        </View>
      </If>
    </View>
  );
}
