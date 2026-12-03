import {cleanup,computed,effect,signal,View} from 'nsh';
import type {CoursewareDeliveryView} from '../renderer/vendor/packages/shared/src/protocol';
import type {Store} from './Desktop';
import {request} from './api';
import {Text} from './Typography';
import {Action,For,Section} from './ui';

type Approval = {cloudRevisionId?:string;reviewId?:string};

export function CoursewareDelivery(props:{s:Store;id:string;title:string;active:boolean;disabled?:boolean;onSync:()=>void;
  toolbar:(sync:()=>void,blocked:()=>boolean)=>any}) {
  const delivery=signal<CoursewareDeliveryView|null>(null),review=signal<Approval|null>(null);
  const overwrite=signal<string|null>(null),delivering=signal(false),message=signal('');
  const principal=computed(()=>{
    const auth=props.s.boot().auth;
    return JSON.stringify([auth.status,auth.profile?.tenantId,auth.profile?.userId]);
  });
  const writable=()=>!props.disabled&&!props.s.runningSessions()[props.id]&&!props.s.editorStatus().dirty&&!props.s.editorStatus().saving;
  const blocked=()=>delivering()||!writable();
  let mounted=true;
  let accountRevision=0;
  let actionRevision=0;
  effect(()=>{principal();accountRevision++;delivery.set(null);review.set(null);overwrite.set(null);message.set('');});
  cleanup(()=>{mounted=false;});
  const call=(operation:string,args:object={})=>request('/api/classroom/delivery',{sessionId:props.id,action:operation,...args}) as Promise<CoursewareDeliveryView>;
  const savedVersion=computed(()=>{
    const editor=props.s.editorStatus();
    return JSON.stringify([editor.savedRevision,editor.confirmedSaveId,editor.dirty,editor.saving]);
  });
  effect(()=>{
    const account=principal();
    savedVersion();
    if(!props.active)return;
    let current=true;
    const version=actionRevision;
    const canApply=()=>current&&account===principal()&&version===actionRevision&&!delivering();
    void call('state').then(value=>{
      if(canApply())delivery.set(value);
    },error=>{
      if(canApply())message.set(error.message);
    });
    return ()=>{current=false;};
  });
  const publishReady=()=>delivery()?.pendingAction==='publish'||!!delivery()?.synced&&!delivery()?.dirty;
  const status=()=>{
    const value=delivery();
    if(delivering())return '处理中…';
    if(props.s.editorStatus().dirty)return '请先保存';
    if(!value)return '';
    if(value.pendingAction==='publish')return '发布待确认';
    if(!publishReady())return '待同步';
    return value.publishedRevisionId&&value.publishedRevisionId===value.revisionId?'已发布':'草稿已同步';
  };

  const deliver=async(action:'sync'|'publish',approval?:Approval)=>{
    if(blocked())return;
    actionRevision++;
    delivering.set(true);
    message.set('');
    review.set(null);
    overwrite.set(null);
    const s=props.s,id=props.id,account=principal(),revision=accountRevision;
    const active=()=>mounted&&s.sessionId()===id&&principal()===account&&revision===accountRevision&&writable();
    try{
      const current=await call('state');
      if(!active())return;
      delivery.set(current);
      if(action==='publish'&&current.pendingAction!=='publish'&&(!current.synced||current.dirty))throw Error('请先同步最新课件，再发布');
      if(approval&&approval.cloudRevisionId!==current.cloudRevisionId){
        throw Error('云端草稿已变化，请重新同步并确认当前版本。');
      }
      const conflict=action==='sync'&&current.cloudRevisionId!==current.revisionId?current.cloudRevisionId:undefined;
      if(conflict&&!approval){
        overwrite.set(conflict);
        return;
      }
      const result=await call(action,action==='sync'?{title:props.title,expectedCloudRevisionId:conflict,reviewId:approval?.reviewId}:{});
      if(!active())return;
      delivery.set(result);
      review.set(result.review?{reviewId:result.review.id,cloudRevisionId:result.cloudRevisionId}:null);
      if(result.review)return;
      message.set(result.dirty?'本地课件又有修改，请重新同步':action==='sync'?'课件已同步到培训平台（平台草稿）':'课件已发布到培训平台');
    }catch(error){
      if(active())message.set(error instanceof Error?error.message:String(error));
    }finally{if(mounted)delivering.set(false);}
  };

  return <>
  {props.toolbar(()=>{props.onSync();void deliver('sync');},blocked)}
  <If when={props.active}><View testID="courseware-delivery" class="min-w-0 max-w-full gap-2 border-b border-border px-3 py-2">
    <View class="flex-row flex-wrap items-center gap-2">
      <Text class="text-xs text-muted-foreground">培训平台</Text>
      <Action label="正式发布" disabled={blocked()||!publishReady()} onPress={()=>void deliver('publish')}/>
      <If when={!!status()}><Text class="text-xs text-muted-foreground">{status()}</Text></If>
    </View>
    <If when={!!message()}><Text class="text-xs text-foreground">{message()}</Text></If>
    <If when={!!overwrite()}><View role="alert" class="gap-2">
      <Text class="text-xs text-foreground">云端草稿已修改。覆盖草稿后，已发布版本保持不变。</Text>
      <View class="flex-row flex-wrap gap-2">
        <Action label="覆盖草稿" disabled={blocked()} onPress={()=>{const cloudRevisionId=overwrite();if(cloudRevisionId)void deliver('sync',{cloudRevisionId});}}/>
        <Action label="取消" onPress={()=>overwrite.set(null)}/>
      </View>
    </View></If>
    <If when={!!delivery()?.review&&!!review()}><Section title="检查转换差异">
      <For each={delivery()?.review?.diagnostics??[]}>{item=><Text class="text-xs text-foreground">{item.message}</Text>}</For>
      <View class="flex-row gap-2">
        <Action label="确认同步" primary disabled={blocked()} onPress={()=>{const approved=review();if(approved)void deliver('sync',approved);}}/>
        <Action label="取消" disabled={delivering()} onPress={()=>{review.set(null);}}/>
      </View>
    </Section></If>
  </View></If></>;
}
