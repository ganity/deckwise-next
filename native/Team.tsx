import {Clipboard, cleanup, effect, lifecycle, Scroll, signal, View, type ViewRef} from 'nsh';
import {AlertDialog, Button} from 'nsh/base';
import {Menu, type MenuItem} from 'nsh/desktop';
import {OriginalIcon} from '../DeckWiseIcon';
import type {
  CoursewareGroup, CoursewareGroupMember, CoursewareGroupRequest as GroupRequest, CoursewareGroupResult,
  CoursewareGroupShareReview, CoursewareTeamMember, CoursewareTeamMemberCandidate, CoursewareTeamProject as TeamProject,
} from '../renderer/vendor/packages/shared/src/courseware-contract';
import type {Store} from './Desktop';
import {request} from './api';
import {ClassroomPlayer, classroomPreview, type ClassroomPreview} from './ClassroomPlayer';
import {Text} from './Typography';
import {Action, Choose, Empty, For, Row, Section} from './ui';

type CoursewareTeamProject=TeamProject & {teachingReady?:boolean};
type CoursewareGroupRequest=GroupRequest |
  {action:'createInvitation'|'revokeInvitation';groupId:string} |
  {action:'previewInvitation'|'acceptInvitation';link:string};
type GroupResult<T extends CoursewareGroupRequest['action']>=
  T extends 'previewInvitation'|'acceptInvitation' ? Pick<CoursewareGroup,'groupId'|'name'> :
  T extends 'createInvitation' ? {link:string} :
  T extends GroupRequest['action'] ? CoursewareGroupResult<T> : null;

type Directory = {groups: CoursewareGroup[]; projects: CoursewareTeamProject[]};
const projectRole = {OWNER:'所有者', EDITOR:'可编辑', VIEWER:'只读'};
const groupRole = {OWNER:'所有者', ADMIN:'管理员', MEMBER:'成员'};
const projectTitle = (project: CoursewareTeamProject) => project.title?.trim() || project.projectId;
const assignable = (project: CoursewareTeamProject) => project.role==='OWNER'&&!project.groupId&&project.teachingReady!==false;
const sharedGroup='shared-with-me';
const matchesGroup = (project: CoursewareTeamProject, groupId: string) =>
  groupId===sharedGroup?!project.groupId&&project.role!=='OWNER':project.groupId===groupId;
const groupRequest = <T extends CoursewareGroupRequest>(input: T): Promise<GroupResult<T['action']>> =>
  request('/api/team/groups',input);

export function createTeamDirectory(account: ()=>string) {
  const directory=signal<Directory|null>(null), error=signal(''), loading=signal(false);
  const selectedGroup=signal('');
  const view=signal<'projects'|'members'>('projects');
  let generation=0;
  const refresh=async()=>{
    const identity=account();
    const revision=++generation;
    if(!identity)return;
    loading.set(true);
    error.set('');
    try {
      const [groups,{projects}]=await Promise.all([groupRequest({action:'list'}),request('/api/team',{action:'list'})]);
      if(revision===generation&&account()===identity)directory.set({groups,projects});
    } catch (cause) {
      if(revision===generation&&account()===identity)error.set(cause instanceof Error?cause.message:String(cause));
    } finally {
      if(revision===generation)loading.set(false);
    }
  };
  let previousAccount='', previousVisibility=lifecycle();
  effect(()=>{
    const identity=account(),visibility=lifecycle();
    const changed=identity!==previousAccount;
    const resumed=visibility==='active'&&visibility!==previousVisibility;
    previousAccount=identity;previousVisibility=visibility;
    if(changed){
      generation++;
      directory.set(null);error.set('');loading.set(false);selectedGroup.set('');view.set('projects');
    }
    if(identity&&(changed||resumed))void refresh();
  });
  cleanup(()=>{generation++;});
  return {directory,error,loading,refresh,selectedGroup,view};
}

export function TeamSidebar(props:{s:Store}) {
  const directory=props.s.teams;
  const collapsed=signal<Record<string,boolean>>({});
  const manage=(groupId='')=>{directory.selectedGroup.set(groupId);directory.view.set('projects');props.s.go('team');};
  const sections=()=>{
    const value=directory.directory();
    if(!value)return [];
    const groups=value.groups.filter(group=>!group.archived).map(group=>({id:group.groupId,name:group.name}));
    if(value.projects.some(project=>matchesGroup(project,sharedGroup)))groups.push({id:sharedGroup,name:'共享给我'});
    return groups.map(group=>({...group,projects:value.projects.filter(project=>matchesGroup(project,group.id))}));
  };
  return <View testID="team-directory-sidebar" class="gap-1">
    <View class="h-8 px-2 flex-row items-center gap-1">
      <Text class="text-sm text-muted-foreground flex-1">教学团队</Text>
      <Button accessibilityLabel="管理教学团队" onPress={()=>manage()} class="h-7 w-7 items-center justify-center"><OriginalIcon name="IconSettings" size={14}/></Button>
    </View>
    <If when={!!directory.error()}><Action label="重新读取团队" onPress={()=>void directory.refresh()}/></If>
    <If when={!!directory.directory()&&!sections().length&&!directory.error()}>
      <Button onPress={()=>manage()} class="h-7 px-2 justify-center rounded-md hover:bg-secondary"><Text class="text-xs text-muted-foreground">创建或加入</Text></Button>
    </If>
    <For each={sections()}>{group=><View class="gap-1">
      <View class="flex-row items-center">
        <Button accessibilityLabel={(collapsed()[group.id]?'展开 ':'收起 ')+group.name}
          onPress={()=>collapsed.set({...collapsed(),[group.id]:!collapsed()[group.id]})} class="h-8 w-6 items-center justify-center">
          <OriginalIcon name={collapsed()[group.id]?'IconChevronRight':'IconChevronDown'} size={12}/>
        </Button>
        <Button accessibilityLabel={group.name} onPress={()=>manage(group.id)}
          class="h-8 min-w-0 flex-1 flex-row items-center gap-2 px-2">
          <OriginalIcon name="IconFolder" size={13}/><Text class="min-w-0 flex-1 truncate text-xs text-foreground">{group.name}</Text>
        </Button>
      </View>
      <If when={!collapsed()[group.id]}>
        <If when={!group.projects.length}><Text class="pl-8 text-xs text-muted-foreground">暂无团队课件</Text></If>
        <For each={group.projects}>{project=><Button accessibilityLabel={`打开团队课件 ${projectTitle(project)}`}
          onPress={()=>props.s.openTeamProject(project)} class="h-8 ml-5 px-2 rounded-lg flex-row items-center hover:bg-secondary">
          <Text class="text-xs text-foreground">{projectTitle(project)}</Text>
        </Button>}</For>
      </If>
    </View>}</For>
  </View>;
}

async function confirmed(title:string,description:string,label='确认') {
  const choice=await AlertDialog.show({title,description,actions:[{id:'cancel',label:'取消',role:'cancel'},{id:'confirm',label}]});
  return choice.action==='confirm';
}

function TeamMenu(props:{label:string;items:()=>MenuItem[];disabled:boolean}) {
  let anchor:ViewRef|undefined;
  async function open() {
    const frame=await anchor?.measure();
    await Menu.popup(props.items(),frame?{x:frame.pagePosition.x,y:frame.pagePosition.y+frame.bounds.size.height}:undefined);
  }
  return <View ref={ref=>{anchor=ref;}}>
    <Action label={props.label} text="···" disabled={props.disabled} onPress={()=>void open()}/>
  </View>;
}

export function Team(props:{s:Store}) {
  const {s}=props;
  const groups=s.teams;
  const groupId=groups.selectedGroup;
  const view=groups.view;
  const account=s.teamIdentity;
  const selected=()=>groups.directory()?.groups.find(group=>group.groupId===groupId());
  const projects=()=>groups.directory()?.projects??[];
  const visibleProjects=()=>projects().filter(project=>!groupId()||matchesGroup(project,groupId()));
  const noTeams=()=>!!groups.directory()&&!groups.directory()?.groups.length;
  const scopeTitle=()=>selected()?.name??(groupId()===sharedGroup?'共享给我':'全部课件');
  const scopeDetails=()=>[groups.directory()?`${visibleProjects().length} 份课件`:'',
    selected()?.archived?'已归档':selected()?`${selected()!.memberCount} 位成员`:''].filter(Boolean).join(' · ');
  const scopeOptions=()=>{
    const options=[{id:'',label:'全部课件'},...(groups.directory()?.groups??[]).map(group=>({
      id:group.groupId,label:group.name+(group.archived?' · 已归档':''),
    }))];
    if(groupId()===sharedGroup||projects().some(project=>matchesGroup(project,sharedGroup)))options.push({id:sharedGroup,label:'共享给我'});
    return options;
  };
  let switchAnchor:ViewRef|undefined;
  const switchGroup=async()=>{
    const frame=await switchAnchor?.measure();
    let chosen:string|undefined;
    await Menu.popup(scopeOptions().map(({id,label})=>({label,checked:id===groupId(),onSelect:()=>{chosen=id;}})),
      frame?{x:frame.pagePosition.x,y:frame.pagePosition.y+frame.bounds.size.height}:undefined);
    if(chosen===undefined||chosen===groupId())return;
    groupId.set(chosen);view.set('projects');
  };
  const [roster, candidates, invite, shareProject, transferProject]=[
    signal<CoursewareGroupMember[]>([]), signal<CoursewareTeamMemberCandidate[]|null>(null), signal(''),signal(''),signal(''),
  ] as const;
  const busy=signal(false), rosterLoading=signal(false), rosterError=signal('');
  const projectId=signal(''), projectMembers=signal<CoursewareTeamMember[]>([]), projectCandidates=signal<CoursewareTeamMemberCandidate[]|null>(null);
  const preview=signal<{preview:ClassroomPreview;title:string}|null>(null);
  const owner=()=>selected()?.role==='OWNER';
  const managing=()=>!selected()?.archived&&(owner()||selected()?.role==='ADMIN');
  let alive=true;
  cleanup(()=>{alive=false;});
  const guard=(scope?:()=>boolean)=>{
    const identity=account();
    return ()=>{if(!alive||!identity||identity!==account()||scope&&!scope())throw Error('团队或登录账号已切换，请重新操作');};
  };
  const loadRoster=async(id:string)=>{
    const check=guard(()=>id===groupId());
    const value=await groupRequest({action:'members',groupId:id});
    check();roster.set(value);
  };
  effect(()=>{
    const id=view()==='members'?groupId():'',identity=account();
    roster.set([]);candidates.set(null);invite.set('');shareProject.set('');transferProject.set('');rosterError.set('');
    rosterLoading.set(Boolean(id&&identity));
    if(!id||!identity)return;
    let current=true;
    void groupRequest({action:'members',groupId:id}).then(value=>{if(current)roster.set(value);},
      cause=>{if(current)rosterError.set(String(cause.message??cause));})
      .finally(()=>{if(current)rosterLoading.set(false);});
    return ()=>{current=false;};
  });
  effect(()=>{groupId();projectId.set('');projectMembers.set([]);projectCandidates.set(null);});
  effect(()=>{account();projectId.set('');projectMembers.set([]);projectCandidates.set(null);preview.set(null);});

  const run=(work:()=>Promise<unknown>)=>void s.run(async()=>{
    if(busy())return;
    busy.set(true);
    try {await work();} finally {busy.set(false);}
  });
  const change=(input:CoursewareGroupRequest, message?:string)=>run(async()=>{
    const id=groupId(), check=guard(()=>id===groupId());
    if(message&&!await confirmed(message,'确认后会立即更新团队权限。'))return;
    check();
    await groupRequest(input);
    check();
    if(input.action==='leave')groupId.set('');
    else if(input.action==='removeMember')invite.set('');
    candidates.set(null);transferProject.set('');
    await groups.refresh();
    if(groupId()===id)await loadRoster(id);
  });
  const editName=(group?:CoursewareGroup)=>{
    const check=guard(()=>!group||group.groupId===groupId());
    s.edit(group?'重命名团队':'创建团队',[
      {id:'name',label:'团队名称',value:group?.name,required:true},
    ],async value=>{
      check();
      const id=group?.groupId;
      const result=id?await groupRequest({action:'rename',groupId:id,name:value.name}):await groupRequest({action:'create',name:value.name});
      check();await groups.refresh();check();
      groupId.set(result?.groupId??id??'');
    });
  };
  const join=()=>{
    const check=guard();
    s.edit('通过邀请加入团队',[{id:'link',label:'团队邀请链接',required:true}],async value=>{
      check();
      const group=await groupRequest({action:'previewInvitation',link:value.link});
      check();
      if(!await confirmed(`加入「${group.name}」？`,'确认后将以成员身份加入团队。','加入团队'))return;
      check();
      const joined=await groupRequest({action:'acceptInvitation',link:value.link});
      check();await groups.refresh();check();groupId.set(joined.groupId);
    });
  };
  const invitation=(revoke:boolean)=>run(async()=>{
    const id=groupId(),check=guard(()=>id===groupId());
    if(revoke) {
      if(!await confirmed('撤销邀请链接？','此前发出的链接将无法再用于加入团队。','撤销链接'))return;
      check();
      await groupRequest({action:'revokeInvitation',groupId:id});
      check();invite.set('');
    }else{
      const value=await groupRequest({action:'createInvitation',groupId:id});
      check();invite.set(value.link);
    }
  });
  const search=(project?:CoursewareTeamProject)=>{
    const id=project?.projectId??groupId(), check=guard(()=>id===(project?projectId():groupId()));
    s.edit('搜索可添加的成员',[{id:'query',label:'姓名或账号',required:true}],async value=>{
      check();
      const result=project?(await request('/api/team',{action:'search',projectId:id,query:value.query})).members
        :await groupRequest({action:'search',groupId:id,query:value.query});
      check();(project?projectCandidates:candidates).set(result);
    });
  };
  const assign=(project:CoursewareTeamProject, id=groupId())=>run(async()=>{
    const check=guard();
    const review=await groupRequest({action:'review',groupId:id,projectId:project.projectId});
    check();
    if(!await confirmTeamShare(projectTitle(project),groups.directory()?.groups.find(group=>group.groupId===id)?.name??'所选团队',review))return;
    check();
    await groupRequest({action:'share',groupId:id,projectId:project.projectId,...review,keepOutsideAccess:false});
    check();shareProject.set('');await groups.refresh();
  });
  const showMembers=(project:CoursewareTeamProject)=>run(async()=>{
    projectId.set('');projectCandidates.set(null);
    const check=guard();
    const {members}=await request('/api/team',{action:'members',projectId:project.projectId});
    check();projectMembers.set(members);projectId.set(project.projectId);
  });
  const changeProjectMember=(project:CoursewareTeamProject, member:{userId:number;name?:string;role?:string}, revoke=false)=>{
    const id=project.projectId, check=guard(()=>projectId()===id);
    const save=async(role?:string)=>{
      check();
      await request('/api/team',{action:revoke?'revoke':'grant',projectId:id,userId:member.userId,role});
      check();
      const {members}=await request('/api/team',{action:'members',projectId:id});
      check();projectMembers.set(members);projectCandidates.set(null);
    };
    if(revoke)run(async()=>{if(await confirmed('移除课件成员？',member.name||String(member.userId),'移除'))await save();});
    else s.edit('设置课件成员权限',[{id:'role',label:'角色',value:member.role??'VIEWER',
      options:[['VIEWER','只读'],['EDITOR','可编辑']]}],value=>save(value.role),member.name);
  };
  const createProject=()=>{
    const check=guard();
    s.edit('创建团队课件项目',[{id:'title',label:'课件名称',required:true}],async value=>{
      check();await request('/api/team',{action:'create',title:value.title});check();await groups.refresh();
    });
  };
  const chooseAssignment=(project:CoursewareTeamProject)=>{
    const check=guard();
    s.edit('选择归属团队',[{id:'group',label:'教学团队',required:true,
      options:(groups.directory()?.groups??[]).filter(group=>!group.archived).map(group=>[group.groupId,group.name]),
    }],async value=>{check();assign(project,value.group);});
  };
  const play=(project:CoursewareTeamProject,channel:'shared'|'formal')=>run(async()=>{
    const check=guard();
    const result=await request('/api/team',{action:'play',projectId:project.projectId,channel});
    check();preview.set({preview:classroomPreview(result),title:projectTitle(project)});
  });
  const archive=(group:CoursewareGroup)=>run(async()=>{
    const check=guard(()=>group.groupId===groupId());
    const active=await groupRequest({action:'activeProjects',groupId:group.groupId});
    check();
    if(active.length)throw Error('仍有课件在协同编辑，请结束编辑后再归档团队');
    if(!await confirmed(`归档「${group.name}」？`,'归档后将暂停团队管理和共享。','归档'))return;
    check();await groupRequest({action:'archive',groupId:group.groupId});check();invite.set('');await groups.refresh();
  });
  const teamMenu=()=>{
    const group=selected();
    return [
      ...(noTeams()?[]:[{label:'新建团队',onSelect:()=>editName()},{label:'加入团队',onSelect:join}]),
      {label:'刷新',onSelect:()=>void groups.refresh()},
      ...(group&&managing()?[{label:'邀请',onSelect:()=>{view.set('members');invitation(false);}},
        {label:'撤销邀请',onSelect:()=>invitation(true)}]:[]),
      ...(group&&owner()&&!group.archived?[{label:'改名',onSelect:()=>editName(group)},{label:'归档',onSelect:()=>archive(group)}]:[]),
      ...(group&&!owner()&&!group.archived?[{label:'退出团队',onSelect:()=>change({action:'leave',groupId:group.groupId},'确认退出团队？')}]:[]),
    ];
  };
  const projectActions=(project:CoursewareTeamProject)=>{
    const canManage=project.role==='OWNER'&&!project.groupId;
    const canAssign=assignable(project)&&!!groups.directory()?.groups.some(group=>!group.archived);
    return [
      ...(project.sharedPublished!==false?[{label:'播放团队版',onSelect:()=>play(project,'shared')}]:[]),
      ...(project.formalPublished!==false?[{label:'播放正式版',onSelect:()=>play(project,'formal')}]:[]),
      ...(canManage?[{label:'课件权限',onSelect:()=>projectId()===project.projectId?projectId.set(''):showMembers(project)}]:[]),
      ...(canAssign?[{label:'归属团队',onSelect:()=>chooseAssignment(project)}]:[]),
    ];
  };
  return <If when={!!account()} else={<Empty title="登录后查看团队课件"><Action label="前往账户设置" onPress={()=>s.go('settings-account')}/></Empty>}>
    <Scroll class="flex-1"><View testID="team-workspace" class="w-full max-w-[1000px] self-center px-6 pb-6">
      <View class="gap-4 pt-6 pb-4">
        <View class="flex-row items-start gap-3">
          <View class="h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-secondary"><OriginalIcon name="IconFolder" size={19}/></View>
          <View class="min-w-0 flex-1 gap-1">
            <Text style={{numberOfLines:0}} class="text-xl font-semibold text-foreground">{scopeTitle()}</Text>
            <If when={!!scopeDetails()}><Text class="text-xs text-muted-foreground">{scopeDetails()}</Text></If>
          </View>
          <TeamMenu label="团队操作" disabled={busy()} items={teamMenu}/>
        </View>
        <If when={scopeOptions().length>1||noTeams()}><View class="flex-row flex-wrap items-center gap-2">
          <If when={scopeOptions().length>1}><View ref={ref=>{switchAnchor=ref;}}>
            <Button accessibilityLabel="切换团队" disabled={busy()} onPress={()=>void s.run(switchGroup)}
              class="h-8 flex-row items-center gap-2 rounded-md border border-border px-3 hover:bg-secondary focus-visible:bg-secondary disabled:opacity-40">
              <Text class="text-xs text-foreground">切换团队</Text><OriginalIcon name="IconChevronDown" size={12}/>
            </Button>
          </View></If>
          <If when={noTeams()}>
            <Action label="新建团队" disabled={busy()} onPress={()=>editName()}/>
            <Action label="加入团队" disabled={busy()} onPress={join}/>
          </If>
        </View></If>
        <If when={groups.loading()}><Text class="text-xs text-muted-foreground">正在读取团队课件…</Text></If>
        <If when={!!groups.error()}><View class="flex-row flex-wrap items-center gap-2"><Text class="min-w-0 flex-1 text-xs text-destructive">{groups.error()}</Text><Action label="重试" onPress={()=>void groups.refresh()}/></View></If>
        <View class="flex-row flex-wrap items-center gap-1 border-b border-border pb-1">
          <Button accessibilityLabel="课件" selected={view()==='projects'} onPress={()=>view.set('projects')}
            class="h-9 justify-center rounded-md px-3 hover:bg-secondary/60 selected:bg-secondary"><Text class="text-sm font-medium text-foreground">课件</Text></Button>
          <If when={!!selected()}><Button accessibilityLabel="成员" selected={view()==='members'} onPress={()=>view.set('members')}
            class="h-9 justify-center rounded-md px-3 hover:bg-secondary/60 selected:bg-secondary"><Text class="text-sm font-medium text-foreground">成员</Text></Button></If>
          <View class="flex-1"/>
          <If when={view()==='projects'&&!groupId()}><Action label="新建课件" disabled={busy()} onPress={createProject}/></If>
          <If when={view()==='members'&&managing()}><Action label="添加成员" disabled={busy()} onPress={()=>search()}/></If>
        </View>
      </View>
      <If when={view()==='members'&&!!selected()}>
        <View class="gap-2">
            <Text class="text-xs text-muted-foreground">{groupRole[selected()!.role]} · {selected()!.memberCount} 位成员</Text>
            <If when={!!invite()}>
              <View class="gap-2"><Text class="text-xs text-foreground">{invite()}</Text>
                <Action label="复制邀请链接" text="复制" disabled={busy()} onPress={()=>run(async()=>{await Clipboard.writeText(invite());s.notice.set('已复制团队邀请链接');})}/></View>
            </If>
            <If when={rosterLoading()}><Text class="text-xs text-muted-foreground">正在读取成员…</Text></If>
            <If when={!!rosterError()}><Text class="text-xs text-destructive">{rosterError()}</Text></If>
            <If when={candidates()?.length===0}><Text class="text-xs text-muted-foreground">未找到成员</Text></If>
            <For each={candidates()??[]}>{person=><Row title={person.name} description={person.departmentName??undefined}>
              <Action label={`添加 ${person.name}`} disabled={busy()||roster().some(member=>member.userId===person.userId)}
                onPress={()=>change({action:'setMember',groupId:groupId(),userId:person.userId,role:'MEMBER'})}/>
            </Row>}</For>
            <If when={!selected()?.archived&&projects().some(project=>project.groupId===groupId()&&project.role==='OWNER')}>
              <Choose label="选择要移交的课件" value={transferProject()} disabled={busy()} onChange={id=>transferProject.set(id)}
                options={[[ '', '选择要移交的课件' ],...projects().filter(project=>project.groupId===groupId()&&project.role==='OWNER').map(project=>[project.projectId,projectTitle(project)] as [string,string])]}/>
            </If>
            <For each={roster()}>{member=><Row title={member.name||String(member.userId)} description={groupRole[member.role]}>
              <If when={managing()&&member.role!=='OWNER'&&(owner()||member.role==='MEMBER')}>
                <Action label={`移除 ${member.name}`} disabled={busy()} danger onPress={()=>change({action:'removeMember',groupId:groupId(),userId:member.userId},`移除团队成员「${member.name}」？`)}/>
              </If>
              <If when={owner()&&managing()&&member.role!=='OWNER'}>
                <Action label={member.role==='ADMIN'?'设为普通成员':'设为管理员'} text={member.role==='ADMIN'?'取消管理':'设为管理'} disabled={busy()}
                  onPress={()=>change({action:'setMember',groupId:groupId(),userId:member.userId,role:member.role==='ADMIN'?'MEMBER':'ADMIN'})}/>
                <Action label="移交团队所有权" text="移交团队" disabled={busy()} onPress={()=>change({action:'transfer',groupId:groupId(),userId:member.userId},`将团队移交给「${member.name}」？`)}/>
              </If>
              <If when={!selected()?.archived&&!!transferProject()&&projects().some(project=>project.projectId===transferProject()&&project.ownerUserId!==member.userId)}>
                <Action label="移交课件所有权" text="移交课件" disabled={busy()} onPress={()=>change({action:'transferProject',groupId:groupId(),projectId:transferProject(),userId:member.userId},`将所选课件移交给「${member.name}」？`)}/>
              </If>
            </Row>}</For>
        </View>
      </If>
      <If when={view()==='projects'||!selected()}>
        <View class="gap-2">
            <If when={!!selected()&&!selected()?.archived&&projects().some(assignable)}>
              <View class="flex-row flex-wrap gap-2">
                <Choose label="选择要归属的课件" value={shareProject()} disabled={busy()} onChange={id=>shareProject.set(id)}
                  options={[[ '', '选择要归属的课件' ],...projects().filter(assignable).map(project=>[project.projectId,projectTitle(project)] as [string,string])]}/>
                <Action label="核对权限" disabled={busy()||!shareProject()} onPress={()=>{const project=projects().find(item=>item.projectId===shareProject()&&assignable(item));if(project)assign(project);}}/>
              </View>
            </If>
        <If when={!groups.loading()&&!!groups.directory()&&!visibleProjects().length}>
          <View class="items-center justify-center gap-2 rounded-lg border border-border bg-muted/30 px-4 py-9">
            <OriginalIcon name="IconFolder" size={22}/>
            <Text class="text-sm font-medium text-foreground">{groupId()===sharedGroup?'暂无共享给你的课件':'暂无团队课件'}</Text>
            <If when={!!selected()&&!selected()?.archived}><Text class="text-center text-xs text-muted-foreground">可从左侧任务的右键菜单归属已保存的课件。</Text></If>
          </View>
        </If>
        <For each={visibleProjects()}>{project=>
          <View>
            <Row title={projectTitle(project)} description={[
              projectRole[project.role],!groupId()&&groups.directory()?.groups.find(group=>group.groupId===project.groupId)?.name,
              project.formalPublished?'正式发布':project.sharedPublished?'团队共享':undefined,
            ].filter(Boolean).join(' · ')}>
              <Action label={'打开 '+projectTitle(project)} text="打开" onPress={()=>s.openTeamProject(project)}/>
              <If when={projectActions(project).length>0}>
                <TeamMenu label={projectTitle(project)+' 操作'} disabled={busy()} items={()=>projectActions(project)}/>
              </If>
            </Row>
            <If when={projectId()===project.projectId&&project.role==='OWNER'&&!project.groupId}>
              <Section title="课件成员">
                <Action label="搜索课件成员" disabled={busy()} onPress={()=>search(project)}/>
                <If when={projectCandidates()?.length===0}><Text class="text-xs text-muted-foreground">未找到成员</Text></If>
                <For each={projectCandidates()??[]}>{member=><Row title={member.name} description={member.departmentName??undefined}>
                  <Action label={`添加 ${member.name}`} disabled={busy()||projectMembers().some(person=>person.userId===member.userId)} onPress={()=>changeProjectMember(project,member)}/>
                </Row>}</For>
                <For each={projectMembers()}>{member=><Row title={member.name||String(member.userId)} description={projectRole[member.role]}>
                  <If when={member.role!=='OWNER'}><Action label="修改角色" disabled={busy()} onPress={()=>changeProjectMember(project,member)}/>
                    <Action label="移除课件成员" danger disabled={busy()} onPress={()=>changeProjectMember(project,member,true)}/></If>
                </Row>}</For>
              </Section>
            </If>
          </View>
        }</For>
        </View>
      </If>
    </View></Scroll>
    <For each={preview()?[preview()!]:[]}>{item=><ClassroomPlayer preview={item.preview} title={item.title} onClose={()=>preview.set(null)}/>}</For>
  </If>;
}

export function confirmTeamShare(title:string,name:string,review:CoursewareGroupShareReview) {
  const recipients=review.recipients.map(person=>`${person.name||person.userId}（${projectRole[person.role]}）`);
  const outside=review.outsideCollaborators.map(person=>person.name||person.userId);
  return confirmed(`将《${title}》归属「${name}」？`,[
    recipients.length?`可访问成员　${recipients.join('、')}`:'当前没有新增授权成员。',
    outside.length?`将失去访问权限的组外协作者　${outside.join('、')}`:'',
  ].filter(Boolean).join('\n'),'确认归属');
}

export async function assignTaskToTeam(s:Store,sessionId:string,title:string,identity:string,group:CoursewareGroup,update:boolean) {
  const check=()=>{if(identity!==s.teamIdentity())throw Error('登录账号已切换，请重新操作');};
  const target={sessionId,groupId:group.groupId};
  check();
  const review=await request('/api/team/courseware-assignment',{...target,action:'review'});
  check();
  const accepted=update
    ? await confirmed(`更新「${group.name}」的课件？`,'将已保存的课件和教学内容同步到该团队。','确认更新')
    : await confirmTeamShare(title,group.name,review);
  if(!accepted)return;
  check();
  s.showToast('正在同步已保存的课件…');
  await request('/api/team/courseware-assignment',{...target,action:'confirm',review});
  check();
  s.notice.set(update?`已更新「${group.name}」的课件`:`课件已归属「${group.name}」`);
  void s.teams.refresh();
}
