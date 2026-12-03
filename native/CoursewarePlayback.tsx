import {cleanup,effect,signal,View} from 'nsh';
import {AlertDialog} from 'nsh/base';
import type {Store} from './Desktop';
import {request} from './api';
import {Text} from './Typography';
import {labels} from './origin/labels';
import {Action,Choose,For,Toggle} from './ui';
import {ClassroomPlayer,classroomPreview,type ClassroomPreview} from './ClassroomPlayer';

type Diagnostic = {code:string;message:string;severity?:string};
type Build = {id:string;status:'review';diagnostics:Diagnostic[]}|{id:string;status:'ready';snapshotId:string;buildId:string};
type Share = {intentId:string;state:'unknown'|'bound'};

export function CoursewarePlayback(props:{s:Store;id:string;disabled?:boolean;audioMissing?:boolean;onActiveChange?:(active:boolean)=>void}) {
  const t=labels.panel.pptEditor;
  const build=signal<Build|null>(null),confirmed=signal<string[]>([]),busy=signal(false),error=signal('');
  const playing=signal<ClassroomPreview|null>(null),versionOpen=signal(false);
  const projects=signal<[string,string][]>([]),team=signal(''),channel=signal('shared'),shareStatus=signal<Share|null|undefined>(undefined);
  const sharing=signal(false);
  const call=(action:string,args:object={})=>request('/api/classroom/fixed',{sessionId:props.id,action,...args});
  const account=()=>{const auth=props.s.boot().auth;return `${auth.status}:${auth.profile?.tenantId}:${auth.profile?.userId}`;};
  const blocked=()=>props.disabled||busy()||props.s.runningSessions()[props.id]||props.s.editorStatus().dirty||props.s.editorStatus().saving;
  let mounted=true,operationVersion=0;
  const setActive=(value:boolean)=>props.onActiveChange?.(value);
  cleanup(()=>{mounted=false;setActive(false);if(build()||busy())void call('cancel',{id:build()?.id}).catch(()=>{});});
  effect(()=>{account();sharing.set(false);projects.set([]);team.set('');shareStatus.set(undefined);});

  const run=(operation:(current:()=>boolean)=>Promise<void>)=>void (async()=>{
    if(blocked())return;
    const owner=account(),version=++operationVersion;
    const current=()=>mounted&&props.s.sessionId()===props.id&&owner===account()&&version===operationVersion;
    busy.set(true);error.set('');setActive(true);
    try{await operation(current);}catch(cause){if(current())error.set(cause instanceof Error?cause.message:String(cause));}
    finally{if(mounted){busy.set(false);if(!build())setActive(false);}}
  })();
  const start=()=>run(async current=>{
    const {project}=await request('/api/teaching',{sessionId:props.id,action:'context'});
    if(!current()||props.disabled||props.s.editorStatus().dirty||props.s.editorStatus().saving)return;
    const result=await call('build',{teachingRevision:project.teachingRevision,sourceSha256:project.source.sha256});
    if(current()){build.set(result);confirmed.set([]);}
  });
  const codes=()=>{
    const result=build();
    return result?.status==='review'?[...new Set(result.diagnostics.filter(entry=>(entry.severity??'warning')==='warning').map(entry=>entry.code))]:[];
  };
  const approve=()=>run(async current=>{
    const result=build();if(result?.status!=='review'||confirmed().length!==codes().length)return;
    const next=await call('approve',{id:result.id,codes:confirmed()});
    if(current()){build.set(next);confirmed.set([]);}
  });
  const play=()=>run(async current=>{const result=await call('play',{id:build()?.id});if(current())playing.set(classroomPreview(result));});
  const cancel=()=>void (async()=>{
    operationVersion++;
    const id=build()?.id;
    try{
      await call('cancel',{id});
      if(mounted&&build()?.id===id){playing.set(null);build.set(null);confirmed.set([]);sharing.set(false);error.set('');setActive(false);}
    }catch(cause){if(mounted)error.set(String(cause));}
  })();
  const openSharing=()=>run(async current=>{
    const [status,teams]=await Promise.all([call('share-status'),request('/api/team',{action:'list'})]);
    if(!current())return;
    shareStatus.set(status.intent??null);
    projects.set([['','选择团队项目'],...teams.projects.filter((item:{role:string})=>item.role!=='VIEWER').map((item:{projectId:string;title?:string;name?:string})=>[item.projectId,item.title??item.name??item.projectId] as [string,string])]);
    sharing.set(true);
  });
  const recover=()=>run(async current=>{
    const intent=shareStatus();if(!intent)return;
    const result=await call('share-recover',{intentId:intent.intentId});
    if(current()){shareStatus.set(result.intent??null);props.s.notice.set('已核对团队共享记录');}
  });
  const share=()=>run(async current=>{
    const id=build()?.id,teamProjectId=team(),destination=channel();
    if(!id||!teamProjectId||shareStatus()===undefined||shareStatus()?.state==='unknown')return;
    const choice=await AlertDialog.show({title:destination==='formal'?'正式发布固定课堂':'共享固定课堂',description:projects().find(([value])=>value===teamProjectId)?.[1],
      actions:[{id:'cancel',label:'取消',role:'cancel'},{id:'confirm',label:'确认发布'}]});
    if(choice.action!=='confirm'||!current()||build()?.id!==id)return;
    try{const result=await call('share',{id,teamProjectId,channel:destination});if(current()){shareStatus.set(result.intent??null);props.s.notice.set('固定课堂已发布到团队项目');void props.s.teams.refresh();}}
    catch(cause){if(current()){shareStatus.set(undefined);try{const result=await call('share-status');if(current())shareStatus.set(result.intent??null);}catch{sharing.set(false);}}throw cause;}
  });

  return <View testID="fixed-courseware" class="min-w-0 max-w-full gap-2">
    <Text class="text-sm font-semibold text-foreground">{t.playbackTitle}</Text>
    <Text class="text-xs text-muted-foreground">{t.playbackScope}</Text>
    <If when={!!props.audioMissing}><Text class="text-xs text-muted-foreground">{t.playbackAudioRequired}</Text></If>
    <If when={build()?.status==='ready'}><Action label={t.playbackVersion} selected={versionOpen()} onPress={()=>versionOpen.set(!versionOpen())}/>
      <If when={versionOpen()}><Text class="text-xs text-muted-foreground">Snapshot: {(build() as Extract<Build,{status:'ready'}>).snapshotId} · Build: {(build() as Extract<Build,{status:'ready'}>).buildId}</Text></If>
    </If>
    <View class="flex-row flex-wrap gap-2">
      <If when={!build()}><Action label={t.playbackBuild} text={busy()?t.playbackBuilding:undefined} disabled={!!blocked()} onPress={start}/></If>
      <If when={build()?.status==='ready'}><Action label={t.playbackPlay} disabled={!!blocked()} onPress={play}/><If when={props.s.boot().auth.status==='authenticated'&&!sharing()}><Action label="发布到团队" disabled={!!blocked()} onPress={openSharing}/></If></If>
      <If when={!!build()||busy()}><Action label={t.playbackClose} onPress={cancel}/></If>
    </View>
    <If when={build()?.status==='review'}><View class="gap-2">
      <For each={(build() as Extract<Build,{status:'review'}>)?.diagnostics??[]}>{entry=><Text class="text-xs text-foreground">{entry.message}</Text>}</For>
      <For each={codes()}>{code=><View class="flex-row items-center gap-2"><Toggle label={`确认 ${code}`} checked={confirmed().includes(code)} disabled={!!blocked()} onChange={checked=>confirmed.set(checked?[...confirmed(),code]:confirmed().filter(item=>item!==code))}/><Text class="text-xs text-foreground">{code}</Text></View>}</For>
      <Action label="确认警告并继续构建" disabled={!!blocked()||!codes().length||confirmed().length!==codes().length} onPress={approve}/>
    </View></If>
    <If when={build()?.status==='ready'}><Text class="text-xs text-foreground">{t.playbackReady}</Text><Text class="text-xs text-muted-foreground">{t.playbackFidelity}</Text></If>
    <If when={sharing()}><View class="flex-row flex-wrap items-center gap-2">
      <Choose label="团队项目" value={team()} options={projects()} disabled={!!blocked()} onChange={value=>team.set(value)}/>
      <Choose label="发布频道" value={channel()} options={[["shared","团队共享"],["formal","正式发布"]]} disabled={!!blocked()} onChange={value=>channel.set(value)}/>
      <If when={shareStatus()?.state==='unknown'}><Action label="查询原共享记录" disabled={!!blocked()} onPress={recover}/></If>
      <Action label="确认团队目标" disabled={!!blocked()||!team()||shareStatus()===undefined||shareStatus()?.state==='unknown'} onPress={share}/>
    </View></If>
    <If when={!!error()}><Text class="text-xs text-destructive">{error()}</Text></If>
    <If when={!!playing()}><ClassroomPlayer preview={playing()!} title="固定课堂播放" onClose={()=>playing.set(null)}/></If>
  </View>;
}
