import {signal, View} from 'nsh';
import {AlertDialog} from 'nsh/base';
import type {Store} from './Desktop';
import {request} from './api';
import {Action, Choose} from './ui';
import {Text} from './Typography';

type Group = {groupId:string;name:string;archived:boolean};
type Collaborator = {userId:number;name:string;role:'OWNER'|'EDITOR'|'VIEWER'};
type Review = {version:number;sourceSha256:string;recipients:Collaborator[];outsideCollaborators:Collaborator[]};

export function CoursewareTeamAssignment(props:{s:Store;id:string;disabled:boolean}) {
  const groups=signal<Group[]|null>(null),groupId=signal(''),assigned=signal('');
  const busy=signal(false);
  const call=(action:string,fields:object={})=>request('/api/team/courseware-assignment',{sessionId:props.id,action,...fields});
  const run=(action:()=>Promise<void>)=>void props.s.run(async()=>{
    if(busy()||props.disabled)return;
    busy.set(true);
    try{await action();}finally{busy.set(false);}
  });
  const open=()=>run(async()=>{
    const result=await call('list');
    if(props.s.sessionId()!==props.id)return;
    const available=result.groups as Group[];
    if(result.groupId)assigned.set(available.find(group=>group.groupId===result.groupId)?.name??'教学团队');
    else groups.set(available.filter(group=>!group.archived));
  });
  const inspect=()=>run(async()=>{
    const selected=groups()?.find(group=>group.groupId===groupId());
    if(!selected)return;
    const review:Review=await call('review',{groupId:selected.groupId});
    if(props.s.sessionId()!==props.id||props.disabled)return;
    const recipients=review.recipients.map(person=>`${person.name||person.userId}（${person.role==='VIEWER'?'只读':'可编辑'}）`);
    const outside=review.outsideCollaborators.map(person=>person.name||person.userId);
    const choice=await AlertDialog.show({title:`归属「${selected.name}」`,
      description:[
        '确认后将保存的课件和教学内容同步到团队，并按以下名单授权。',
        recipients.length?`团队成员　${recipients.join('、')}`:'当前没有新增授权成员。',
        outside.length?`将失去访问权限的组外协作者　${outside.join('、')}`:'',
      ].filter(Boolean).join('\n'),
      actions:[{id:'cancel',label:'取消',role:'cancel'},{id:'confirm',label:'确认归属'}]});
    if(choice.action!=='confirm'||props.s.sessionId()!==props.id||props.disabled)return;
    await call('confirm',{groupId:selected.groupId,review});
    if(props.s.sessionId()!==props.id)return;
    assigned.set(selected.name);
    groups.set(null);
  });
  return <If when={!!assigned()} else={<View class="flex-row flex-wrap items-center gap-2">
    <If when={groups()===null} else={<>
      <Choose label="选择教学团队" value={groupId()} options={[[ '', '选择教学团队' ],...(groups()??[]).map(group=>[group.groupId,group.name] as [string,string])]}
        disabled={busy()||props.disabled} onChange={value=>groupId.set(value)}/>
      <If when={groups()?.length===0}><Text class="text-xs text-muted-foreground">当前没有可选团队</Text></If>
      <Action label="核对访问范围" disabled={busy()||props.disabled||!groupId()} onPress={inspect}/>
      <Action label="取消归属操作" disabled={busy()} onPress={()=>{groups.set(null);groupId.set('');}}/>
    </>}><Action label="归属教学团队" disabled={busy()||props.disabled} onPress={open}/></If>
  </View>}><Text class="self-center text-xs text-muted-foreground">教学团队 · {assigned()}</Text></If>;
}
