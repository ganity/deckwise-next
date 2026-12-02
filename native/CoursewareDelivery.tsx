import {cleanup,computed,effect,signal,View} from 'nsh';
import type {CoursewareDeliveryView} from '../renderer/vendor/packages/shared/src/protocol';
import type {Store} from './Desktop';
import {request} from './api';
import {Text} from './Typography';
import {Action,For,Section} from './ui';

type Approval = {cloudRevisionId?:string;reviewId?:string};

export function CoursewareDelivery(props:{s:Store;id:string;title:string;disabled?:boolean}) {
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
  effect(()=>{principal();accountRevision++;delivery.set(null);review.set(null);overwrite.set(null);message.set('');});
  cleanup(()=>{mounted=false;});

  const deliver=async(action:'sync'|'publish',approval?:Approval)=>{
    if(blocked())return;
    delivering.set(true);
    message.set('');
    review.set(null);
    overwrite.set(null);
    const s=props.s,id=props.id,account=principal(),revision=accountRevision;
    const active=()=>mounted&&s.sessionId()===id&&principal()===account&&revision===accountRevision&&writable();
    const call=(operation:string,args:object={})=>request('/api/classroom/delivery',{sessionId:id,action:operation,...args}) as Promise<CoursewareDeliveryView>;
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

  return <View testID="courseware-delivery" class="min-w-0 max-w-full gap-2">
    <View class="flex-row flex-wrap items-center gap-2">
      <Action label="同步" text={delivering()?'正在处理…':undefined} disabled={blocked()} onPress={()=>void deliver('sync')}/>
      <Action label="发布" disabled={blocked()} onPress={()=>void deliver('publish')}/>
      <If when={!!delivery()?.courseId}><Text class="text-xs text-muted-foreground">课程 {delivery()?.courseId} · 版本 {delivery()?.version??0}</Text></If>
    </View>
    <If when={!!message()}><Text class="text-xs text-foreground">{message()}</Text></If>
    <If when={!!overwrite()}><View role="alert" class="gap-2">
      <Text class="text-xs text-foreground">云端草稿已修改。覆盖草稿后，已发布版本保持不变。</Text>
      <View class="flex-row flex-wrap gap-2">
        <Action label="用本地版本覆盖云端草稿" disabled={blocked()} onPress={()=>{const cloudRevisionId=overwrite();if(cloudRevisionId)void deliver('sync',{cloudRevisionId});}}/>
        <Action label="取消覆盖" onPress={()=>overwrite.set(null)}/>
      </View>
    </View></If>
    <If when={!!delivery()?.review&&!!review()}><Section title="检查转换差异">
      <For each={delivery()?.review?.diagnostics??[]}>{item=><Text class="text-xs text-foreground">{item.message}</Text>}</For>
      <View class="flex-row gap-2">
        <Action label="确认差异并同步" primary disabled={blocked()} onPress={()=>{const approved=review();if(approved)void deliver('sync',approved);}}/>
        <Action label="取消同步" disabled={delivering()} onPress={()=>{review.set(null);delivery.set(null);}}/>
      </View>
    </Section></If>
  </View>;
}
