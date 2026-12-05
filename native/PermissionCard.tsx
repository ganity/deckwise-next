import {cleanup,Scroll,signal,View} from 'nsh';
import {Text} from './Typography';
import {Action} from './ui';
import {request} from './api';

export function PermissionCard(props:{sessionId:string;permission:any;queued:number;workspace?:string;onError:(message:string)=>void}){
 const now=signal(Date.now()),resolving=signal(false);
 const timer=setInterval(()=>now.set(Date.now()),1000);cleanup(()=>clearInterval(timer));
 const seconds=()=>typeof props.permission.expiresAt==='number'?Math.max(0,Math.ceil((props.permission.expiresAt-now())/1000)):null;
 const risk=()=>['low','medium','high'].includes(props.permission.risk)?props.permission.risk:'high';
 const resolve=async(decision:string)=>{
  if(resolving()||seconds()===0)return;resolving.set(true);
  try{await request('/api/permissions/resolve',{sessionId:props.sessionId,requestId:props.permission.requestId,decision});}
  catch(error){resolving.set(false);props.onError(error instanceof Error?error.message:String(error));}
 };
 return <View testID="permission-card" accessibilityLabel="权限请求" class="rounded-xl border border-border bg-muted p-4 gap-3">
  <View class="flex-row items-center gap-2"><Text class="flex-1 text-sm font-semibold text-foreground">权限请求</Text><If when={props.queued>0}><Text class="text-xs text-muted-foreground">另有 {props.queued} 项待处理</Text></If><Text class={risk()==='high'?'text-xs text-destructive':'text-xs text-muted-foreground'}>{risk()==='high'?'高风险':risk()==='medium'?'中风险':'低风险'}</Text></View>
  <Text class="text-sm text-foreground">请求执行 {props.permission.toolName}</Text>
  <Scroll style={{maxHeight:160}} class="rounded-lg bg-background p-2"><Text class="text-xs text-foreground">{JSON.stringify(props.permission.args,null,2)}</Text></Scroll>
  <View class="flex-row flex-wrap gap-2"><Text class="flex-1 text-xs text-muted-foreground">工作区：{props.workspace||'临时会话'}</Text><If when={seconds()!==null}><Text class="text-xs text-muted-foreground">{seconds()===0?'已超时，工具不会执行':`${seconds()} 秒后自动拒绝`}</Text></If></View>
  <View class="flex-row justify-end gap-2"><Action label="拒绝" danger disabled={resolving()||seconds()===0} onPress={()=>void resolve('deny')}/><If when={!props.permission.once}><Action label="此会话允许" disabled={resolving()||seconds()===0} onPress={()=>void resolve('allow-session')}/></If><Action label="仅允许本次" primary disabled={resolving()||seconds()===0} onPress={()=>void resolve('allow-once')}/></View>
 </View>;
}
