import {Text} from './Typography';
import { cleanup, effect, Scroll, signal, View } from 'nsh';
import { AlertDialog } from 'nsh/base';
import type { Store } from './Desktop';
import { Action, Choose, Empty, For, Row, Section } from './ui';
import { request } from './api';
import {CoursewarePlayback} from './CoursewarePlayback';

export function Teaching({s,id}:{s:Store;id:string}) {
  const project=signal<any>(null),context=signal<any>(null),candidates=signal<any[]>([]),history=signal<any>(null),needsRefresh=signal(false),previewActive=signal(false);
  let historyRequest=0,loadRequest=0,activeLoads=0,stopped=false,seenRefresh='';const loading=signal(false);cleanup(()=>{stopped=true;historyRequest++;loadRequest++;});
  const call=(action:string,args?:any)=>request('/api/teaching',{sessionId:id,action,args});
  const load=async()=>{const requestId=++loadRequest;activeLoads++;loading.set(true);try{historyRequest++;history.set(null);const result=await call('context');const nextContext=await call('narration-context');if(stopped||requestId!==loadRequest)return;historyRequest++;history.set(null);project.set(result.project);context.set(nextContext);needsRefresh.set(false);}catch(error){if(!stopped&&requestId===loadRequest)throw error;}finally{activeLoads--;if(!stopped)loading.set(activeLoads>0);}};void s.run(load);
  effect(()=>{const key=s.teachingRefresh()[id];if(!key||key===seenRefresh||loading()||s.modal())return;seenRefresh=key;needsRefresh.set(true);void s.run(load);});
  const refreshAfterWrite=()=>{needsRefresh.set(true);void s.run(load);};
  const identity=(page:any)=>({pageId:page.pageId,expectedSourceRevision:project().source.revision,expectedTeachingRevision:project().teachingRevision});
  const editNarration=(page:any)=>{const baseline=identity(page),speeches=page.actions.filter((action:any)=>action.type==='speech');const fields=speeches.length?speeches.map((action:any,index:number)=>({id:action.id,label:`第 ${index+1} 段讲解`,value:action.text,multiline:true,plainText:true,required:true})):[{id:'new',label:'讲解词',value:'',multiline:true,plainText:true,required:true}];s.edit('编辑讲解词',fields,async edits=>{await call('write-narration',{...baseline,edits});needsRefresh.set(true);void s.run(load);},'修改讲解后，对应的已生成语音需要重新生成。');};
  const edit=(page:any)=>{const baseline=identity(page);s.edit('编辑逐页教学',[{id:'actions',label:'动作 JSON（speech、wait、视频/音乐槽、互动与视觉提示）',value:JSON.stringify(page.actions,null,2),multiline:true,required:true}],async value=>{const actions=JSON.parse(value.actions);await call('write',{...baseline,actions});needsRefresh.set(true);void s.run(load);});};
  const generate=(page:any,index:number)=>s.edit('生成讲解词',[{id:'instruction',label:'讲解要求',value:'根据页面内容生成适合当前年级的逐页详细讲解，保留互动和教学动作。',multiline:true,required:true}],async value=>{const result=await call('narration',{pageNumbers:[index+1],sourceSha256:project().source.sha256,instruction:value.instruction});refreshAfterWrite();s.notice.set(JSON.stringify(result));});
  const loadCandidates=async()=>{const result=await call('candidates');candidates.set(result.candidates??[]);};
  const review=async(candidate:any)=>{const result=await call('review',{candidateId:candidate.candidateId});const choice=await AlertDialog.show({title:'讲解词候选',description:result.actions.map((action:any)=>action.text??action.type).join('\n'),actions:[{id:'cancel',label:'稍后',role:'cancel'},{id:'reject',label:'拒绝'},{id:'adopt',label:'采用'}]});if(['adopt','reject'].includes(choice.action??'')){await call('decide',{reviewId:result.reviewId,decision:choice.action});candidates.set(candidates().filter(item=>item.candidateId!==candidate.candidateId));refreshAfterWrite();}};
  const loadHistory=async()=>{const requestId=++historyRequest;history.set(null);const result=await call('history');if(requestId===historyRequest)history.set(result);};
  const restoreHistory=(entry:any)=>{const snapshot=project();if(!snapshot)return;s.edit('恢复历史教学',[{id:'pageNumber',label:'目标页码',value:1,required:true},{id:'confirmed',label:'确认恢复',value:'no',options:[['no','尚未确认'],['yes','确认恢复']]}],async value=>{const page=snapshot.pages[Number(value.pageNumber)-1];if(!page)throw Error('页码无效');if(value.confirmed!=='yes')throw Error('请先确认恢复');await call('restore-history',{pageId:page.pageId,expectedSourceRevision:snapshot.source.revision,expectedTeachingRevision:snapshot.teachingRevision,historyPageId:entry.pageId,historyRevision:entry.teachingRevision});history.set(null);refreshAfterWrite();},'只能恢复到没有讲解等教学动作的页面，已有音频片段会保留；历史音频和视觉标注不会恢复。');};
  const editingBlocked=()=>loading()||needsRefresh()||previewActive();
  return <Scroll class="flex-1"><View class="max-w-[1060px] w-full self-center px-8 py-6 gap-3"><View class="flex-row gap-2 items-center"><Text class="text-xl font-semibold flex-1 text-foreground">教学与讲解</Text><Action label="刷新教学" disabled={previewActive()} onPress={()=>void s.run(load)}/><Action label="讲解候选" disabled={editingBlocked()} onPress={()=>void s.run(loadCandidates)}/><Action label="教学历史" disabled={editingBlocked()} onPress={()=>void s.run(loadHistory)}/></View>
    <If when={needsRefresh()}><Text class="text-xs text-destructive">操作已完成，教学内容刷新未完成。请点击“刷新教学”后继续编辑。</Text></If>
    <If when={!!context()}><Row title="教学完成度" description={`讲解 ${context().narrationReady?'完成':'待补齐'} · 音频 ${context().audioReady?'完成':'待补齐'} · 教学 ${context().teachingReady?'完成':'待处理'}`}/></If>
    <If when={!!project()}><SavedMediaLibrary s={s} id={id} disabled={editingBlocked()} onAdopted={refreshAfterWrite}/></If>
    <If when={!!project()?.pages?.length}>
      <CoursewarePlayback s={s} id={id} audioMissing={context()?.audioReady===false} onActiveChange={active=>{if(!stopped)previewActive.set(active);}}
        disabled={loading()||needsRefresh()||context()?.audioReady===false||!!s.editorStatus().readOnly||s.boot().sessions.find((session:any)=>session.id===id)?.mode==='chat'}/>
    </If>
    <If when={!project()}><Empty title="尚无已保存课件" description="先导入或生成 PPTX，再编辑逐页教学。"/></If>
    <For each={candidates()}>{(candidate:any)=><Row title={candidate.candidateId} description={candidate.status}><Action label="审阅讲解候选" disabled={editingBlocked()} onPress={()=>void s.run(()=>review(candidate))}/></Row>}</For>
    <If when={!!history()}><If when={history()?.skippedEntryCount>0}><Text class="text-xs text-muted-foreground">{`有 ${history().skippedEntryCount} 条历史记录无法恢复，已跳过。`}</Text></If><If when={!history()?.entries?.length}><Text class="text-xs text-muted-foreground">没有可恢复的教学历史。</Text></If></If>
    <For each={history()?.entries??[]}>{(entry:any)=><Section title={`教学历史 · 第 ${entry.pageNumber} 页`} description={`教学版本 ${entry.teachingRevision} · 来源版本 ${entry.sourceRevision}`}><Text class="text-xs text-muted-foreground">{(entry.actions??[]).map((action:any)=>action.text??action.type).join('\n')}</Text><Text class="text-xs text-muted-foreground">{`恢复不包含 ${entry.omittedAudioCount} 项音频和 ${entry.omittedCueCount} 项视觉标注。`}</Text><Action label="恢复到页面" disabled={editingBlocked()} onPress={()=>restoreHistory(entry)}/></Section>}</For>
    <For each={project()?.pages??[]}>{(page:any,index)=><Section title={`${index+1}. ${page.title??page.pageId}`} description={page.locked?'已锁定':'可编辑'}><View class="flex-row gap-2"><Action label="编辑讲解词" disabled={page.locked||editingBlocked()} onPress={()=>editNarration(page)}/><Action label="编辑教学动作" disabled={page.locked||editingBlocked()} onPress={()=>edit(page)}/><Action label="生成讲解词" disabled={page.locked||editingBlocked()} onPress={()=>generate(page,index)}/><Action label={page.locked?'解锁本页':'锁定本页'} disabled={editingBlocked()} onPress={()=>void s.run(async()=>{await call('lock',{...identity(page),locked:!page.locked});refreshAfterWrite();})}/><Action label="确认教学" disabled={editingBlocked()} onPress={()=>void s.run(async()=>{await call('confirm',identity(page));refreshAfterWrite();})}/></View>
      <For each={page.actions??[]}>{(action:any)=><View class="gap-2"><Row title={action.type==='speech'?'讲解词':action.type} description={action.text??action.question??action.prompt??''}/><If when={action.type==='speech'&&!editingBlocked()}><SavedTts s={s} id={id} pageNumber={index+1} project={project()} action={action} disabled={editingBlocked()} onChanged={refreshAfterWrite}/></If><If when={(action.type==='video_slot'||action.type==='music_slot')&&!editingBlocked()}><Action label="生成槽位媒体" disabled={editingBlocked()} onPress={()=>void s.run(async()=>{await request('/api/chat/input',{sessionId:id,text:`请读取当前已保存课件第 ${index+1} 页媒体上下文，为 ${action.type} 动作 ${action.id} 按保存的要求生成媒体；先说明模型和报价，保留原订单和版本。`,requestId:crypto.randomUUID()});s.go('conversation');})}/></If></View>}</For>
    </Section>}</For>
  </View></Scroll>;
}
type MediaOrder = { kind: 'music' | 'video' | 'tts'; intentId: string; pageNumber: number; sourceSha256: string };
function SavedMediaLibrary(props: { s: Store; id: string; disabled?: boolean; onAdopted(): void }) {
  const orders = signal<MediaOrder[] | null>(null), busy = signal(false);
  const call = (action: string, args: object = {}) => request('/api/teaching', { sessionId: props.id, action, args });
  const load = async () => {
    const current = await call('media-context') as { jobs: MediaOrder[] };
    orders.set(current.jobs.filter(job => job.kind === 'music' || job.kind === 'video'));
  };
  const run = (operation: () => Promise<void>) => void props.s.run(async () => {
    if (busy()) return;
    busy.set(true);
    try { await operation(); } finally { busy.set(false); }
  });
  return <View class="gap-2">
    <Action label="查看待采用音乐与视频" disabled={busy()||props.disabled} onPress={() => run(load)}/>
    <If when={orders()?.length === 0}><Text class="text-xs text-muted-foreground">暂无待采用的音乐或视频。</Text></If>
    <For each={orders() ?? []}>{job => <Row title={`第 ${job.pageNumber} 页 · ${job.kind === 'music' ? '音乐' : '视频'}`} description={job.intentId}>
      <Action label="查询原订单并采用" disabled={busy()||props.disabled} onPress={() => run(async () => {
        const { kind, pageNumber, sourceSha256, intentId } = job;
        const result = await call('media-refresh', { kind, pageNumber, sourceSha256, intentId }) as
          { saved?: boolean; applied?: boolean; waitingFor?: string; state?: string; media?: { errorCode?: string; task?: { state?: string } }; errorCode?: string };
        if (result.saved || result.applied) {
          props.onAdopted();
          orders.set(orders()?.filter(item => item.intentId !== intentId) ?? []);
          props.s.notice.set('已采用到教学页');
        } else {
          props.s.notice.set(result.errorCode ?? result.media?.errorCode ?? (result.waitingFor === 'service'
            ? '订单仍在处理中，请稍后查询' : `未能采用原订单 · ${result.state ?? result.media?.task?.state ?? '请刷新订单列表'}`));
        }
      })}/>
    </Row>}</For>
  </View>;
}
function SavedTts(props:{s:Store;id:string;pageNumber:number;project:any;action:any;disabled?:boolean;onChanged:()=>void}) {
  const models=signal<any[]>([]),model=signal(''),voice=signal(''),jobs=signal<any[]>([]);
  const call=(action:string,args:any={})=>request('/api/teaching/tts',{sessionId:props.id,action,args:{pageNumber:props.pageNumber,expectedTeachingRevision:props.project.teachingRevision,...args}});
  const remember=(job:any)=>jobs.set([...jobs().filter(item=>item.intentId!==job.intentId),job]);
  const list=async()=>{const fresh=await call('list');jobs.set(fresh.map((item:any)=>({...item,task:item.task??jobs().find(old=>old.intentId===item.intentId)?.task})));};
  const configure=async()=>{const result=await call('models');models.set(Array.isArray(result)?result:result.models??[]);model.set(models()[0]?.model??models()[0]?.id??'');await list();};
  const submit=async()=>{const prepared=await call('prepare',{actionId:props.action.id,model:model(),voice:voice()||null});const quote=await call('quote',{intentId:prepared.intentId});await list();const choice=await AlertDialog.show({title:'确认语音生成',description:`${quote.model} · 最高 ${quote.maxPoints} 积分\n有效至 ${quote.expiresAt}`,actions:[{id:'cancel',label:'取消',role:'cancel'},{id:'submit',label:'确认生成'}]});if(choice.action==='submit'){remember(await call('submitConfirmed',{intentId:prepared.intentId,quoteId:quote.quoteId}));await list();}};
  return <View class="gap-2"><View class="flex-row items-center gap-2"><Text class="text-xs text-muted-foreground">{props.action.audioAssetId?'已绑定语音':'尚未绑定语音'}</Text><Action label="语音与订单" disabled={props.disabled} onPress={()=>void props.s.run(configure)}/><If when={!!models().length}><Choose label="语音模型" value={model()} options={models().map(item=>[item.model??item.id,item.model??item.id])} disabled={props.disabled} onChange={value=>model.set(value)}/><Action label={voice()||'默认音色'} disabled={props.disabled} onPress={()=>props.s.edit('音色',[{id:'voice',label:'音色 ID',value:voice()}],async value=>voice.set(value.voice))}/><Action label="报价并生成语音" disabled={props.disabled||!model()} onPress={()=>void props.s.run(submit)}/></If></View><For each={jobs().filter(item=>item.actionId===props.action.id)}>{(job:any)=><Row title={job.model} description={`${job.phase} · ${job.task?.state??'未提交'}`}><Action label="查询语音" disabled={props.disabled} onPress={()=>void props.s.run(async()=>{remember(await call('status',{intentId:job.intentId}));await list();})}/><If when={job.task?.state==='ready'}><Action label="归档并绑定" disabled={props.disabled} onPress={()=>void props.s.run(async()=>{await call('archive',{intentId:job.intentId});await call('adopt',{intentId:job.intentId});jobs.set([]);props.onChanged();})}/></If></Row>}</For></View>;
}
