import {Scroll,signal,View} from 'nsh';
import {Button,TextView as Markdown} from 'nsh/base';
import {Input,Text,TextView,fieldSurface} from './Typography';
import {Action,Choose} from './ui';
import {request,rpc} from './api';

export type Proposal={id:string;kind:'plan'|'goal';title:string;markdown:string;question:string;turnId:string;toolCallId:string;version:number;artifact:{relativePath:string}};
export type QuestionRequest={requestId:string;questions:{question:string;multiSelect:boolean;options:{label:string;description?:string}[]}[]};

export function PlanCard(props:{sessionId:string;proposal:()=>Proposal;busy:boolean;onSettled:()=>void;onError:(message:string)=>void}){
  const pending=signal(false),permission=signal('ask');
  const resolve=async(action:'approve'|'reject')=>{
    if(pending())return;
    const item=props.proposal();
    pending.set(true);
    try{
      await rpc('plans.resolve',{sessionId:props.sessionId,proposalId:item.id,turnId:item.turnId,toolCallId:item.toolCallId,version:item.version,action,...(action==='approve'?{targetPermissionMode:permission()}: {})});
      props.onSettled();
    }catch(error){props.onError(error instanceof Error?error.message:String(error));}
    finally{pending.set(false);}
  };
  return <View class="gap-2 rounded-xl border border-border bg-popover p-3" testID="plan-approval">
    <Text class="text-sm font-semibold text-foreground">{props.proposal().kind==='goal'?'审批目标':'审批计划'} · {props.proposal().title}</Text>
    <Scroll style={{maxHeight:200}}><TextView document={Markdown.parse(props.proposal().markdown,{html:false})}/></Scroll>
    <Text class="text-sm text-foreground">{props.proposal().question}</Text>
    <Text class="text-xs text-muted-foreground">{props.proposal().artifact.relativePath}</Text>
    <View class="flex-row flex-wrap items-center gap-2">
      <Choose label="执行权限" value={permission()} options={ [['ask','逐次确认'],['accept-edits','允许修改'],['auto','自动']] } onChange={value=>permission.set(value)}/>
      <Action primary label="批准并执行" disabled={props.busy||pending()} onPress={()=>void resolve('approve')}/>
      <Action label="退回修改" disabled={props.busy||pending()} onPress={()=>void resolve('reject')}/>
    </View>
  </View>;
}

export function QuestionCard(props:{sessionId:string;item:QuestionRequest;onSettled:()=>void;onError:(message:string)=>void}){
  const pending=signal(false),answers=signal<(string[]|null)[]>(props.item.questions.map(()=>[])),custom=signal<string[]>(props.item.questions.map(()=>''));
  const setAnswer=(index:number,answer:string[]|null)=>answers.set(answers().map((entry,i)=>i===index?answer:entry));
  const value=(index:number)=>{
    const selected=answers()[index],typed=custom()[index].trim();
    if(selected===null)return null;
    if(!typed)return selected;
    return props.item.questions[index].multiSelect?[...new Set([...selected,typed])]:[typed];
  };
  const submit=async()=>{
    if(pending())return;
    pending.set(true);
    try{await request('/api/chat/answer',{sessionId:props.sessionId,requestId:props.item.requestId,answers:props.item.questions.map((_,i)=>value(i))});props.onSettled();}
    catch(error){props.onError(error instanceof Error?error.message:String(error));}
    finally{pending.set(false);}
  };
  return <View class="gap-2 rounded-xl border border-border bg-popover p-3" testID="ask-tool-card">
    <Scroll style={{maxHeight:230}}><View class="gap-3"><Each of={props.item.questions}>{(item,index)=><View class="gap-1">
      <Text class="text-sm font-semibold text-foreground">{item().question}</Text>
      <View class="flex-row flex-wrap gap-1"><Each of={item().options}>{option=><Button
        accessibilityLabel={option().label} selected={answers()[index()]?.includes(option().label)??false}
        class="rounded-md border border-border px-2 py-1 selected:bg-secondary"
        onPress={()=>{
          const selected=answers()[index()]??[],label=option().label;
          setAnswer(index(),selected.includes(label)?selected.filter(value=>value!==label):item().multiSelect?[...selected,label]:[label]);
          if(!item().multiSelect)custom.set(custom().map((entry,i)=>i===index()?'':entry));
        }}><Text class="text-sm text-foreground">{option().label}</Text><If when={!!option().description}><Text class="text-xs text-muted-foreground">{option().description}</Text></If></Button>}</Each>
        <Button accessibilityLabel={'跳过问题 '+(index()+1)} selected={answers()[index()]===null} class="rounded-md px-2 py-1 selected:bg-secondary" onPress={()=>setAnswer(index(),null)}><Text class="text-sm text-muted-foreground">跳过</Text></Button>
      </View>
      <Input class={`rounded-md px-2 py-1 text-foreground ${fieldSurface}`} accessibilityLabel={'自定义答案 '+(index()+1)} placeholder="输入其他答案" value={custom()[index()]} onChange={event=>{custom.set(custom().map((entry,i)=>i===index()?event.value:entry));if(answers()[index()]===null)setAnswer(index(),[]);}}/>
    </View>}</Each></View></Scroll>
    <Action primary label="提交答案" disabled={pending()||props.item.questions.some((_,index)=>value(index)?.length===0)} onPress={()=>void submit()}/>
  </View>;
}
