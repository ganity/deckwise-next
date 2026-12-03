import {cleanup, effect, signal, untracked, View} from 'nsh';
import {AlertDialog} from 'nsh/base';
import type {Store} from './Desktop';
import {request} from './api';
import {Action, Choose} from './ui';
import {Text} from './Typography';

type Group = {groupId:string;name:string;archived:boolean};
type Collaborator = {userId:number;name:string;role:'OWNER'|'EDITOR'|'VIEWER'};
type Review = {version?:number;groupId:string;sourceSha256:string;recipients?:Collaborator[];outsideCollaborators?:Collaborator[]};

export function CoursewareTeamAssignment(props:{s:Store;id:string;active:boolean;disabled:boolean}) {
  const groups=signal<Group[]|null>(null),groupId=signal(''),assigned=signal('');
  const busy=signal(false),needsSync=signal(false);
  let accountRevision=0;
  cleanup(()=>{accountRevision++;});
  effect(()=>{
    props.id;props.s.teamIdentity();accountRevision++;
    groups.set(null);groupId.set('');assigned.set('');needsSync.set(false);
  });
  const current=(revision:number)=>accountRevision===revision&&props.s.sessionId()===props.id;

  const call=(action:string,fields:object={})=>request('/api/team/courseware-assignment',{sessionId:props.id,action,...fields});
  const run=(action:()=>Promise<void>)=>void props.s.run(async()=>{
    if(busy()||props.disabled)return;
    busy.set(true);
    try{await action();}finally{busy.set(false);}
  });
  const open=()=>run(async()=>{
    const revision=accountRevision;
    const result=await call('list');
    if(!current(revision))return;
    const available=result.groups as Group[];
    assigned.set(result.groupId?(available.find(group=>group.groupId===result.groupId)?.name??'教学团队'):'');
    needsSync.set(!!result.groupId&&!!result.needsSync);
    groupId.set(needsSync()?result.groupId:'');
    groups.set(result.groupId&&!needsSync()?null:available.filter(group=>!group.archived&&(!needsSync()||group.groupId===result.groupId)));
  });
  const inspect=()=>run(async()=>{
    const revision=accountRevision;
    const selected=groups()?.find(group=>group.groupId===groupId());
    if(!selected)return;
    const review:Review=await call('review',{groupId:selected.groupId});
    if(!current(revision)||props.disabled)return;
    const recipients=(review.recipients??[]).map(person=>`${person.name||person.userId}（${person.role==='VIEWER'?'只读':'可编辑'}）`);
    const outside=(review.outsideCollaborators??[]).map(person=>person.name||person.userId);
    const choice=await AlertDialog.show({title:needsSync()?`同步整课到「${selected.name}」`:`归属「${selected.name}」`,
      description:[
        needsSync()?'确认后将已保存的课件和教学内容同步到该团队。':'确认后将保存的课件和教学内容同步到团队，并按以下名单授权。',
        recipients.length?`团队成员　${recipients.join('、')}`:'当前没有新增授权成员。',
        outside.length?`将失去访问权限的组外协作者　${outside.join('、')}`:'',
      ].filter(Boolean).join('\n'),
      actions:[{id:'cancel',label:'取消',role:'cancel'},{id:'confirm',label:needsSync()?'确认更新':'确认归属'}]});
    if(choice.action!=='confirm'||!current(revision)||props.disabled)return;
    await call('confirm',{groupId:selected.groupId,review});
    if(!current(revision))return;
    void props.s.teams.refresh();
    assigned.set(selected.name);
    needsSync.set(false);
    groups.set(null);
  });
  effect(()=>{
    const active=props.active&&!props.disabled&&!!props.s.teamIdentity();
    props.s.editorStatus().confirmedSaveId;
    if(active)untracked(open);
  });
  return <View class="flex-row flex-wrap items-center gap-2">
    <Text class="text-xs text-muted-foreground">{assigned()?`归属 · ${assigned()}`:'归属团队'}</Text>
    <If when={busy()}><Text class="text-xs text-muted-foreground">处理中…</Text></If>
    <If when={props.disabled}><Text class="text-xs text-muted-foreground">课件就绪并保存后可操作</Text></If>
    <If when={groups()!==null}>
      <If when={!needsSync()&&!!groups()?.length}><Choose label="选择团队" value={groupId()} options={[[ '', '选择团队' ],...(groups()??[]).map(group=>[group.groupId,group.name] as [string,string])]}
        disabled={busy()||props.disabled||needsSync()} onChange={value=>groupId.set(value)}/>
      </If>
      <If when={groups()?.length===0}><Action label="查看团队" onPress={()=>props.s.go('team')}/></If>
      <If when={!!groups()?.length}><Action label={needsSync()?'更新团队版':'核对权限'} disabled={busy()||props.disabled||!groupId()} onPress={inspect}/></If>
    </If>
    <If when={groups()===null&&!assigned()&&!busy()&&!props.disabled}><Action label="重试" onPress={open}/></If>
  </View>;
}
