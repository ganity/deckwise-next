import { Clipboard, cleanup, colorScheme, computed, effect, Image, keymap, List, reduceMotion, Scroll, signal, Video, View, windowSize, type InputRef, type ListRef } from 'nsh';
import { AlertDialog, Button, Dialog, Menu, MenuItem, Popover, Select, Slider, Switch, type TextViewDocument } from 'nsh/base';
import type { JSX } from 'nsh/jsx-runtime';
import { Input, Text, TextView } from './Typography';
import type { Store } from './Desktop';
import {createComposerCatalog, type Attachment} from './Composer';
import {composerModelsForProvider,composerProviderDisplayName} from './origin/composer-models.js';
import { dialogStyle, For } from './ui';
import { request } from './api';
import { OriginalIcon, type OriginalGlyph } from '../DeckWiseIcon';
import { MessageCopy } from '../ChatMessage';
import { createVisualSettingPicker } from './VisualSettingPicker';
import { compileReferencePrompt, imageDimensions, imageOutput, referenceNames, referenceToken, removeReferenceToken, type CanvasImageOptions, type GenerationReference, type ImageFormat } from '../backend/generation-references';

const modes = [
  ['image', '图片生成', 'IconImage', '描述你想生成的图片，也可以添加多张参考图。', '给小学科学做一张水循环插画，留出标注位置。'],
  ['video', '视频生成', 'IconVideo', '描述画面与动作。添加素材后，输入 @ 可以在提示词中引用图片、视频或音频。', '用俯视镜头跟拍一滴水从云端落下，最后汇入溪流。'],
  ['music', '音乐生成', 'IconAudio', '描述你想要的风格、情绪与乐器。', '轻快、温暖的教学配乐，以木琴和原声吉他为主。'],
] as const;
type Mode = typeof modes[number][0];
type ComposerMode = Mode | 'agent';
type AgentModel = {providerId:string;modelId:string};
const autoModel='automatic';
type Frame = 'first_frame' | 'last_frame';
type Form = { text: string; model: string; references: GenerationReference[]; imageFormat?:ImageFormat; count?:number };
type Model = { model: string; displayName?: string; supportsReferenceImage?: boolean; supportsVideoReference?: boolean; supportsVideoExtension?: boolean; supportsVideoEdit?: boolean; supportsMultimodalReference?: boolean; supportsAudioOnlyReference?: boolean;
  imageOptions?:CanvasImageOptions; supportsFirstLastFrames?:boolean; framesRequireAdaptiveRatio?:boolean;
  videoRatios?:string[]; videoResolutions?:string[]; maxDurationSeconds?:number };
const stateNames: Record<string, string> = {
  prepared:'待提交', rejected:'提交失败', queued:'排队中', running:'生成中', submitting:'提交中', submitted:'生成中',
  submission_unknown:'等待确认', 'submission-unknown':'等待确认', archiving:'保存中', archive_failed:'保存失败',
  ready:'已完成', failed:'生成失败', cancelled:'已取消',
};
type ImageJobStatus = { asset?: unknown; task?: { state:string; errorCode?:string; failureReason?:string } | null; phase:string };
const imageQueryError = (job:ImageJobStatus|undefined) =>
  !job?.asset&&['submitted','archiving'].includes(job?.task?.state??'')?job?.task?.errorCode:undefined;
const imageInProgress = (job:ImageJobStatus|undefined) =>
  !!job && !job.asset && !imageQueryError(job) && ['queued','submitting','submitted','running','archiving'].includes(job.task?.state??job.phase);
const imageReasons:Record<string,string> = {
  ASSET_ORIGIN_DENIED:'供应商已出图，图片域名尚未加入模型的下载白名单。',
  UPSTREAM_IMAGE_URL_MISSING:'供应商已完成生成，但网关没有收到可用的图片地址。',
  MODEL_CONFIGURATION_CHANGED:'模型配置已变更，网关暂时无法查询原订单。',
};
const imageReason = (job:ImageJobStatus|undefined) => {
  const code=imageQueryError(job);
  return job?.task?.failureReason??(code&&(imageReasons[code]??'查询或保存图片时出错（'+code+'）。'));
};
const muted = 'text-muted-foreground';
const ink = 'text-foreground';
const pill = 'h-8 px-3 flex-row items-center justify-center gap-1.5 rounded-lg bg-foreground/5 hover:bg-foreground/10 disabled:opacity-40';
const toolButton = 'min-h-9 flex-row items-center justify-center gap-1.5 rounded-lg px-2.5 hover:bg-secondary focus-visible:bg-secondary disabled:opacity-40';
const frameLabels = {first_frame:'首帧',last_frame:'尾帧'};
const automatic = (value:string) => value==='adaptive'?'自适应':value;

function ParameterPanel(props:{label:string; text:string; icon:OriginalGlyph; width:number; disabled?:boolean; children:JSX.Element}) {
  return <Popover placement="top" align="start" offset={8}
    popupStyle={{width:Math.min(props.width,windowSize().width-24)}}
    popupClass="gap-4 rounded-2xl border border-border bg-popover p-4"
    trigger={<Button accessibilityLabel={props.label} disabled={props.disabled} class={toolButton}>
      <OriginalIcon name={props.icon} size={15}/><Text class="text-sm text-foreground">{props.text}</Text>
    </Button>}>{props.children}</Popover>;
}

function ParameterChoices(props:{label:string; values:readonly string[]; value:string; choose:(value:string)=>void; ratio?:boolean}) {
  return <View class="gap-2">
    <Text class="text-xs font-medium text-muted-foreground">{props.label}</Text>
    <View class="flex-row flex-wrap gap-1 rounded-xl bg-secondary p-1">
      <For each={props.values}>{value=>{
        const [x,y]=value.split(':').map(Number);
        return <Button accessibilityLabel={automatic(value)} selected={value===props.value} onPress={()=>props.choose(value)}
          class="min-h-8 flex-1 items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 hover:bg-accent selected:bg-background">
          <If when={props.ratio}><View class="h-5 items-center justify-center">
            <If when={value==='adaptive'} else={<View class="rounded-sm border-2 border-foreground"
              style={{width:Math.max(7,Math.round(18*x/Math.max(x,y))),height:Math.max(6,Math.round(18*y/Math.max(x,y)))}}/>}>
              <OriginalIcon name="IconSliders" size={15}/>
            </If>
          </View></If>
          <Text class="text-xs text-foreground">{automatic(value)}</Text>
        </Button>;
      }}</For>
    </View>
  </View>;
}

function Control(props: { label: string; text?: string; disabled?: boolean; selected?: boolean; onPress: () => void }) {
  return <Button accessibilityLabel={props.label} disabled={props.disabled} selected={props.selected} onPress={props.onPress} class={pill + ' selected:bg-foreground/10'}>
    <Text class={'text-xs ' + ink}>{props.text ?? props.label}</Text>
  </Button>;
}

function ReferenceSource(props: { label:string; text:string; icon:OriginalGlyph; disabled?:boolean; onPress:()=>void }) {
  return <Button accessibilityLabel={props.label} disabled={props.disabled} onPress={props.onPress}
    class="min-h-8 flex-row items-center gap-1.5 rounded-lg px-2 hover:bg-secondary focus-visible:bg-secondary disabled:opacity-40">
    <OriginalIcon name={props.icon} size={15}/><Text class={'text-xs '+ink}>{props.text}</Text>
  </Button>;
}

function Setting(props: { label: string; value: string; options: [string,string][]; onChange: (value: string) => void; disabled?: boolean }) {
  return <Select accessibilityLabel={props.label} value={props.value} disabled={props.disabled}
    items={props.options.map(([value,title])=>({value,title}))} onChange={event=>{if(event.value!==null)props.onChange(event.value);}}
    trigger={<View class={pill}><Text class={'text-xs ' + ink}>{props.options.find(([value])=>value===props.value)?.[1]??props.label}</Text><OriginalIcon name="IconChevronDown" size={12}/></View>}
    popupClass="rounded-lg border border-border bg-popover p-1" itemClass="h-8 px-3 rounded-md text-foreground focus:bg-secondary selected:bg-secondary"/>;
}

type CanvasOption = readonly [value:string, title:string, icon?:OriginalGlyph];

function CanvasPicker(props: {label:string; value:string; options:readonly CanvasOption[];
  icon:OriginalGlyph; width:number; disabled?:boolean; onChange:(value:string)=>void}) {
  const selected=()=>props.options.find(([value])=>value===props.value);
  return <Menu placement="top" align="start" offset={8} margin={12} class="max-w-full"
    popupStyle={{width:Math.min(props.width,windowSize().width-24),maxHeight:400}}
    popupClass="rounded-xl border border-border bg-popover p-1.5"
    trigger={<Button accessibilityLabel={props.label} disabled={props.disabled}
      class="max-w-full min-h-9 flex-row items-center gap-2 rounded-lg bg-foreground/5 px-2.5 py-1.5 hover:bg-foreground/10 focus-visible:bg-foreground/10 disabled:opacity-40">
      <OriginalIcon name={selected()?.[2]??props.icon} size={15}/>
      <Text class="min-w-0 shrink text-sm font-medium text-foreground">{selected()?.[1]??props.label}</Text>
      <OriginalIcon name="IconChevronDown" size={12}/>
    </Button>}>
    <Each of={props.options} key={option=>option[0]}>{option=>
      <MenuItem accessibilityLabel={option()[1]} role="menuitemradio" checked={option()[0]===props.value}
        onSelect={()=>props.onChange(option()[0])} indicator={<View/>}
        class="min-h-9 flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-secondary focus:bg-secondary checked:bg-secondary">
        <If when={option()[2]}>{icon=><OriginalIcon name={icon()} size={15}/>}</If>
        <Text class="min-w-0 flex-1 text-sm text-foreground">{option()[1]}</Text>
        <View class="w-4 items-center"><If when={option()[0]===props.value}><OriginalIcon name="IconCheck" size={14}/></If></View>
      </MenuItem>
    }</Each>
  </Menu>;
}

type CreativeSession = { id:string; title:string; team:string|null };
type CreativeChoice = {source:string;label:string;candidateId?:string};
type CreativeRound = { seq:number; request:string; input:{text:string;mode?:ComposerMode;batch?:{index:number;count:number};references?:{assetId:string;label:string;role?:string}[]}; proposal?:string;
  order?:{key:string;kind:Mode;submitted?:boolean;source?:string;page?:number;pageName?:string;references?:{assetId:string;label:string;role?:string}[]}; error?:string; errorCode?:string };
type CreativeEntry = { id:string; role:string; text:string; creativeRequestId?:string };

export function CreativeWorkspace(props:{s:Store}) {
  const s=props.s;
  const sessions=signal<CreativeSession[]>([]), selected=signal(''), changing=signal(false);
  let loaded=false, generation=0;
  const createKeys=new Map<string,string>();
  const refresh=async()=>{
    const epoch=generation;
    const result=await request('/api/creative',{action:'list'});
    if(epoch!==generation)return;
    sessions.set(result.sessions);
    if(!loaded){
      loaded=true;
      if(result.sessions.length)selected.set(result.sessions[0].id);
      else await create();
    }
  };
  const create=async(teamProjectId?:string)=>{
    if(changing())return;
    const epoch=generation, scope=teamProjectId??'personal';
    const requestId=createKeys.get(scope)??crypto.randomUUID();
    createKeys.set(scope,requestId);
    changing.set(true);
    try{
      const {id}=await request('/api/creative',{action:'create',requestId,teamProjectId});
      if(epoch!==generation)return;
      createKeys.delete(scope);
      await refresh();
      if(epoch===generation)selected.set(id);
    }finally{if(epoch===generation)changing.set(false);}
  };
  effect(()=>{
    const identity=s.teamIdentity();
    generation++;
    createKeys.clear();
    changing.set(false);
    selected.set('');
    sessions.set([]);
    loaded=false;
    if(identity)void s.run(refresh);
  });
  const team=()=>void s.run(async()=>{
    const {projects}=await request('/api/team',{action:'list'});
    if(!projects.length)throw Error('没有可用的团队项目');
    s.edit('选择团队项目',[{id:'project',label:'团队项目',value:projects[0].projectId,
      options:projects.map((item:{projectId:string;title:string})=>[item.projectId,item.title])}],async values=>create(values.project));
  });
  return <View testID="creative-workspace" class="flex-1 min-h-0 bg-background">
    <View class="flex-row flex-wrap items-center gap-2 border-b border-border px-4 py-2">
      <Setting label="创作历史" value={selected()} options={sessions().map(item=>[item.id,item.title])} onChange={selected.set} disabled={!sessions().length}/>
      <Control label="新建个人创作" text="＋ 新建创作" disabled={changing()} onPress={()=>void s.run(()=>create())}/>
      <Control label="新建团队创作" text="团队创作" disabled={changing()} onPress={team}/>
    </View>
    <For each={selected()?[selected()]:[]}>{id=><MediaCanvas s={s} id={id} creative/>}</For>
    <If when={!selected()}><View class="flex-1 items-center justify-center px-6 gap-3">
      <Text class="text-[28px] font-semibold text-foreground">今天想创作什么？</Text>
      <Text class={'text-sm '+muted}>在一个对话里生成图片、视频和音乐。</Text>
      <Control label="开始创作" disabled={changing()} onPress={()=>void s.run(()=>create())}/>
    </View></If>
  </View>;
}

export function MediaCanvas(props:{s:Store;id:string;creative?:boolean}) {
  const {s,id,creative}=props;
  const rounds=signal<CreativeRound[]>([]), entries=signal<CreativeEntry[]>([]), older=signal(true);
  const selectedSource=signal<CreativeRound|null>(null), working=signal(false), draftReady=signal(false);
  const videoOperation=signal<'edit'|'extend'|undefined>(undefined);
  const videoEditSource=signal<{key:string;title:string}|null>(null);
  const editing=()=>videoOperation()==='edit'&&!!(creative?selectedSource():videoEditSource());
  const extending=()=>videoOperation()==='extend'&&!!selectedSource();
  const creativeRequest=(action:string,args:object={})=>request('/api/creative',{action,sessionId:id,...args});
  let historyScroll:ListRef|undefined, previousOffset=0, previousHeight=0, chatBefore:number|null=null;
  const following=signal(true);
  let followModeFor:string|undefined;
  const pendingSend=signal<{body:string;key:string}|undefined>(undefined);
  const mode = signal<ComposerMode>('image'), forms = signal<Partial<Record<ComposerMode,Form>>>({});
  const agent = () => mode()==='agent';
  const agentModel=signal<AgentModel|null>(null);
  const agentTab=signal<'image'|'video'>('image');
  const providers=()=>s.boot().providers??[];
  const {catalogs,loadCatalogs}=createComposerCatalog(providers,message=>s.error.set(message));
  const agentModels=():CanvasOption[]=>{
    const options:CanvasOption[]=[[autoModel,'自动模式','IconBot']];
    for(const provider of providers().filter((item:any)=>item.enabled&&(item.hasSecret||item.hasOauth||item.authKind==='none')))
      for(const model of composerModelsForProvider(provider,catalogs()[provider.id]))
        options.push([JSON.stringify({providerId:provider.id,modelId:model.modelId}),composerProviderDisplayName(provider)+' · '+model.displayName]);
    const current=agentModel();
    if(current&&!options.some(([value])=>value===JSON.stringify(current)))options.push([JSON.stringify(current),current.modelId]);
    return options;
  };
  const models = signal<Partial<Record<Mode,Model[]>>>({}), modelErrors = signal<Partial<Record<Mode,string>>>({});
  const isLoading = new Set<Mode>();
  const duration = signal('5'), ratio = signal('16:9'), instrumental = signal(true), lyrics = signal('');
  const videoResolution=signal(''), videoOptionsSelected=signal(false);
  const videoMode=signal<'references'|'frames'>('references');
  const inactiveVideoPrompt=signal('');
  const frames=signal<Partial<Record<Frame,GenerationReference>>>({});
  const frameMode=()=>mode()==='video'&&videoMode()==='frames'&&!editing()&&!extending();
  const frameRoles=()=> (['first_frame','last_frame'] as const).filter(role=>!!frames()[role]);
  const promptHeight = signal(0);
  const adding = signal(false), busy = signal(false), mentions = signal(false), caret = signal(0);
  const dismissedMention = signal(-1);
  const enhancingVideo = signal(false);
  const videoRewrite = signal<{original:string;rewritten:string}|null>(null);
  const images = signal<any[]>([]), videos = signal<any[]>([]), songs = signal<any[]>([]), legacy = signal<any[]>([]);
  const thumbnails = signal<Record<string,string>>({});
  let loadingThumbnail=false;
  const viewer = signal<{kind:Mode;url:string;title:string}|null>(null);
  const counters = { image:0, video:0, audio:0 };
  let imageNumber = 0;
  let inputRef: InputRef | undefined, unbindSend: (()=>void)|undefined;
  let selection = {start:0,end:0}, referenceSelection = selection, composing = false, stopped = false;
  const empty: Form = {text:'',model:'',references:[]};
  const form = (kind = mode()) => forms()[kind] ?? empty;
  const update = (patch: Partial<Form>, kind = mode()) => forms.set({...forms(),[kind]:{...form(kind),...patch}});
  const outputCount=()=>mode()==='music'||editing()||extending()?1:form().count??1;
  const active = () => modes.find(item=>item[0]===mode())??modes[0];
  const call = (action:string,args:object={}) => request('/api/canvas',{sessionId:id,action,args});
  const media = (kind:string,action:string,args:object={}) => request('/api/canvas/media',{sessionId:id,kind,action,args});
  const video = (action:string,args:object={}) => request('/api/canvas/video',{sessionId:id,action,args});
  const music = (action:string,args:object={}) => request('/api/canvas/mxapi',{sessionId:id,action,args});
  const lock = () => busy() || adding();
  const readOnly = () => s.boot().sessions.find((item:any)=>item.id===id)?.mode==='chat';
  const available = (kind=mode()) => {
    if(kind==='agent')return [];
    const kinds=agent()?[]:form(kind).references.map(ref=>ref.kind);
    const source=agent()?undefined:selectedSource()?.order?.kind;
    if(editing())return (models().video??[]).filter(model=>model.supportsVideoEdit);
    if(source==='video'&&extending())return (models().video??[]).filter(model=>model.supportsVideoExtension);
    if(frameMode())return (models().video??[]).filter(model=>model.supportsFirstLastFrames);
    if(source==='image'||source==='video')kinds.push(source);
    const audioOnly=kinds.length>0&&kinds.every(kind=>kind==='audio');
    return (models()[kind]??[]).filter(model=>!kinds.length||(kind==='video'
      ? (audioOnly?model.supportsAudioOnlyReference:model.supportsMultimodalReference)||kinds.length===1&&(
        kinds[0]==='image'&&model.supportsReferenceImage||kinds[0]==='video'&&model.supportsVideoReference)
      : model.supportsReferenceImage));
  };
  const selectedModel=(kind=mode())=>form(kind).model?available(kind).find(item=>item.model===form(kind).model):available(kind)[0];
  const model=()=>selectedModel()?.model??'';
  const imageOptions=()=>selectedModel('image')?.imageOptions;
  const imageSettings=()=>imageOutput(imageOptions(),form('image').imageFormat);
  const videoRatios=()=>frameMode()&&selectedModel()?.framesRequireAdaptiveRatio?['adaptive']:
    selectedModel('video')?.videoRatios??['16:9','9:16','1:1'];
  const workingRatio=()=>videoRatios().includes(ratio())?ratio():videoRatios()[0];
  const resolutions=()=>selectedModel('video')?.videoResolutions??['720p'];
  const workingResolution=()=>resolutions().includes(videoResolution())?videoResolution():
    resolutions().includes('720p')?'720p':resolutions()[0];
  const referenceVideoSeconds=()=>Math.ceil(form('video').references.reduce((sum,ref)=>sum+(ref.kind==='video'?ref.durationMs??0:0),0)/1000);
  const maxVideoSeconds=()=>Math.min(selectedModel('video')?.maxDurationSeconds??12,30-(frameMode()||agent()?0:referenceVideoSeconds()));
  const workingDuration=()=>Math.min(Number(duration()),maxVideoSeconds());
  const chooseVideoMode=(value:string)=>{
    if(value===videoMode())return;
    const prompt=form('video').text;
    update({text:inactiveVideoPrompt()},'video');
    inactiveVideoPrompt.set(prompt);
    videoMode.set(value==='frames'?'frames':'references');
    selectedSource.set(null);
    mentions.set(false);
    dismissedMention.set(-1);
    selection={start:form('video').text.length,end:form('video').text.length};
    caret.set(selection.end);
    if(!selectedModel())update({model:''},'video');
  };

  const loadModels = async(kind:Mode) => {
    if (models()[kind] || isLoading.has(kind)) return;
    isLoading.add(kind);
    modelErrors.set({...modelErrors(),[kind]:undefined});
    try {
      let list: Model[];
      if (kind === 'music') {
        const catalog = await music('models');
        list = catalog.generation.map((name: string) => {
          const displayName = catalog.displayNames?.[name];
          return { model: name, displayName: typeof displayName === 'string' ? displayName : undefined };
        });
      } else {
        list = kind === 'image' ? await media('image','models') : await video('models');
      }
      if (!stopped) models.set({...models(),[kind]:list});
    } catch {
      if (!stopped) modelErrors.set({...modelErrors(),[kind]:'暂时无法读取生成模型'});
    } finally { isLoading.delete(kind); }
  };
  const selectMode = (kind:ComposerMode) => {
    if (kind !== 'video' && videoOperation()) {
      videoOperation.set(undefined);
      selectedSource.set(null);
      videoEditSource.set(null);
    }
    selection={start:form(kind).text.length,end:form(kind).text.length};
    caret.set(selection.end);
    mentions.set(false);
    dismissedMention.set(-1);
    viewer.set(null);
    mode.set(kind);
    if(kind==='agent')void Promise.all([loadModels('image'),loadModels('video'),loadCatalogs()]);
    else void loadModels(kind);
  };
  const imageJobs=async(window:CreativeRound[])=>{
    const keys=window.filter(round=>round.order?.kind==='image').map(round=>round.request);
    return keys.length?creativeRequest('image-jobs',{keys}):[];
  };
  const mergeImages=(jobs:any[])=>{
    const byId=new Map(images().map(job=>[job.intentId,job]));
    for(const job of jobs)byId.set(job.intentId,{...job,task:job.task??byId.get(job.intentId)?.task});
    images.set([...byId.values()]);
  };
  const loadJobs = async(report=false) => {
    const fetched = await Promise.allSettled([creative?imageJobs(rounds().slice(-40)):media('image','list'),video('list'),music('list'),creative?[]:media('music','list')]);
    if (stopped) return;
    const targets=[images,videos,songs,legacy];
    fetched.forEach((item,index)=>{
      if(item.status==='fulfilled'){
        if(index===0)mergeImages(item.value);
        else targets[index].set(item.value);
      }
      else if(report) s.error.set(String(item.reason?.message??item.reason));
    });
    if(creative&&videos().some(job=>job.state==='ready')&&!models().video&&!modelErrors().video)void loadModels('video');
  };
  const refreshJobs = async() => {
    const running = (value:string) => ['queued','submitting','submission-unknown','submission_unknown','submitted','archiving','running'].includes(value);
    await Promise.allSettled([
      ...images().filter(job=>!job.asset && running(job.task?.state??job.phase)).map(async job=>{
        const updated=await media('image','status',{intentId:job.intentId});
        if (!stopped) images.set(images().map(item=>item.intentId===job.intentId?updated:item));
      }),
      ...videos().filter(job=>running(job.state)).map(async job=>{
        const updated=await video('status',{key:job.key});
        if (!stopped) videos.set(videos().map(item=>item.key===job.key?updated:item));
      }),
      ...songs().filter(job=>running(job.state)||(job.feeState==='reserved'||job.feeState==='pending')&&['ready','failed'].includes(job.state)).map(async job=>{
        const updated=await music('status',{key:job.key});
        if (!stopped) songs.set(songs().map(item=>item.key===job.key?updated:item));
      }),
    ]);
  };
  const loadThumbnail=async()=>{
    if(!creative||loadingThumbnail||stopped)return;
    const recent=rounds().slice(-6).map(round=>round.request);
    const job=recent.map(id=>images().find(item=>item.intentId===id))
      .find(item=>item&&!thumbnails()[item.intentId]&&(item.asset||item.task?.state==='ready'));
    if(!job)return;
    loadingThumbnail=true;
    try{
      const {dataUrl}=await creativeRequest('thumbnail',{key:job.intentId});
      if(!stopped)thumbnails.set({...Object.fromEntries(Object.entries(thumbnails()).filter(([id])=>recent.includes(id))),[job.intentId]:dataUrl});
    }catch{}finally{loadingThumbnail=false;}
  };
  const refresh = async() => { await loadJobs(true); await refreshJobs();await loadThumbnail(); };
  const follow=()=>{if(following())setTimeout(()=>historyScroll?.scrollToEnd({animated:false}),0);};
  const refreshCreative=async()=>{
    const snapshot=await creativeRequest('state');
    if(stopped)return;
    if(!draftReady()){
      chatBefore=snapshot.chatBefore??null;
      const saved=snapshot.draft;
      if(saved){
        forms.set(saved.forms??{});
        selectMode(saved.mode==='agent'||modes.some(([kind])=>kind===saved.mode)?saved.mode:'image');
        agentModel.set(saved.agentModel??null);
        duration.set(saved.duration??'5');ratio.set(saved.ratio??'16:9');
        videoMode.set(saved.videoMode==='frames'?'frames':'references');
        inactiveVideoPrompt.set(saved.inactiveVideoPrompt??'');
        frames.set(saved.frames??{});
        videoResolution.set(saved.videoResolution??'');
        videoOptionsSelected.set(saved.videoOptionsSelected===true);
        instrumental.set(saved.instrumental!==false);lyrics.set(saved.lyrics??'');
        selectedSource.set(saved.source??null);
        videoOperation.set(saved.editVideo===true?'edit':saved.extendVideo===true?'extend':undefined);
        pendingSend.set(saved.pendingSend);
        for(const ref of form('image').references)imageNumber=Math.max(imageNumber,ref.number);
        for(const ref of [...form('video').references,...form('agent').references])counters[ref.kind]=Math.max(counters[ref.kind],ref.number);
      }else void loadModels('image');
      draftReady.set(true);
    }
    const latest:CreativeRound[]=snapshot.rounds;
    const submitted=latest.find(row=>row.request===followModeFor);
    if(submitted?.order){
      followModeFor=undefined;
      if(submitted.input.mode===mode()&&submitted.order.kind!==mode()&&!form().text.trim())
        selectMode(submitted.order.kind);
    }
    const old=rounds().filter(round=>round.seq<(latest.at(-1)?.seq??0));
    const previous=rounds().at(-1)?.seq;
    rounds.set([...old,...latest.slice().reverse()]);
    const latestIds=new Set<string>(snapshot.entries.map((entry:CreativeEntry)=>entry.id));
    const oldest=Number(snapshot.entries[0]?.id.split(':')[0]??0);
    entries.set([...entries().filter(entry=>Number(entry.id.split(':')[0])<oldest&&!latestIds.has(entry.id)),...snapshot.entries]);
    working.set(snapshot.busy);
    if(rounds().at(-1)?.seq!==previous)follow();
  };
  const draftSnapshot=()=>{
    const savedForms=Object.fromEntries(Object.entries(forms()).map(([kind,value])=>[
      kind,{...value,references:value.references.map(({preview,...ref})=>ref)},
    ]));
    const savedFrames=Object.fromEntries(Object.entries(frames()).map(([role,{preview,...ref}])=>[role,ref]));
    return {forms:savedForms,mode:mode(),agentModel:agentModel(),duration:duration(),ratio:ratio(),instrumental:instrumental(),
      lyrics:lyrics(),source:selectedSource(),pendingSend:pendingSend(),extendVideo:extending(),editVideo:editing(),
      frames:savedFrames,videoMode:videoMode(),inactiveVideoPrompt:inactiveVideoPrompt(),
      videoResolution:videoResolution(),videoOptionsSelected:videoOptionsSelected()};
  };
  effect(()=>{
    if(!creative||!draftReady())return;
    const draft=draftSnapshot();
    const saveDraft=()=>creativeRequest('draft',{draft});
    const pending=setTimeout(()=>void saveDraft().catch(()=>{}),300);
    return ()=>{clearTimeout(pending);if(stopped)void saveDraft().catch(()=>{});};
  });
  const previousRounds=()=>void s.run(async()=>{
    const before=rounds()[0]?.seq;
    if(!before)return;
    following.set(false);
    const {rounds:page,entries:history,before:next}=await creativeRequest('history',{before,chatBefore});
    if(page.length<40&&!next)older.set(false);
    const current=new Set(rounds().map(round=>round.request));
    rounds.set([...page.reverse().filter((round:CreativeRound)=>!current.has(round.request)),...rounds()]);
    mergeImages(await imageJobs(page));
    if(history){
      const previous=new Set(entries().map(entry=>entry.id));
      entries.set([...history.filter((entry:CreativeEntry)=>['user','assistant'].includes(entry.role)&&!previous.has(entry.id)),...entries()]);
      chatBefore=next??null;
    }
  });
  if(creative)void s.run(async()=>{await refreshCreative();await refresh();});
  else void Promise.allSettled([loadModels('image'),loadJobs()]);
  let timer: ReturnType<typeof setTimeout>;
  const poll = () => { timer=setTimeout(async()=>{
    if(creative)await refreshCreative().then(()=>loadJobs()).catch(()=>{});
    await refreshJobs();
    await loadThumbnail();
    if(!stopped)poll();
  },creative?3000:8000); };
  poll();
  cleanup(()=>{stopped=true;clearTimeout(timer);unbindSend?.();});

  const addFiles = async(files: Attachment[],kind=mode(),role?:'appearance') => {
    if (kind==='music') return;
    const refs = [...form(kind).references];
    for (const file of files) {
      const ref: Omit<GenerationReference,'number'> = await video('reference',{path:file.path,kind:kind==='agent'?'video':kind});
      if (refs.some(item=>item.assetId===ref.assetId)) continue;
      if (refs.filter(item=>item.kind===ref.kind).length >= (ref.kind==='image'?4:2))
        throw Error(kind==='image'?'最多添加 4 张参考图':'视频最多参考 4 张图片、2 段视频和 2 段音频');
      if (kind!=='image') {
        const combined=[...refs,ref], total=(type:string)=>combined.filter(item=>item.kind===type).reduce((sum,item)=>sum+(item.durationMs??0),0);
        if (total('video')>15000 || total('audio')>15000) throw Error('参考视频和参考音频分别最多合计 15 秒');
      }
      if (ref.kind!=='video' && refs.reduce((sum,item)=>sum+(item.kind==='video'?0:item.byteLength),ref.byteLength)>12*1024*1024)
        throw Error(kind==='image'?'参考图合计不能超过 12 MiB':'参考图和音频合计不能超过 12 MiB');
      refs.push({...ref,role,number:kind==='image'?++imageNumber:++counters[ref.kind]});
    }
    if (!stopped) update({references:refs},kind);
  };
  const attach = (getFiles:()=>Promise<Attachment[]>) => void s.run(async()=>{
    const kind=mode();
    adding.set(true);
    try { const files=await getFiles(); if (!stopped&&files.length) await addFiles(files,kind); }
    finally { adding.set(false); }
  });
  const pickFiles=async()=>{
    const selected=await request('/api/composer/pick',{});
    if(selected.canceled||!selected.token)return [];
    return (await request('/api/composer/import',{sessionId:id,token:selected.token})).files;
  };
  const pick=()=>attach(pickFiles);
  const attachFrames=(getFiles:()=>Promise<Attachment[]>,slot?:Frame)=>void s.run(async()=>{
    adding.set(true);
    try {
      const files=await getFiles();
      if(!files.length||stopped)return;
      if(files.length>(slot?1:2))throw Error('每个帧位请选择一张图片');
      const next={...frames()};
      for(const [index,file] of files.entries()){
        const role=slot??(index===0&&(!next.first_frame||files.length===2)?'first_frame':'last_frame');
        const ref=await video('reference',{path:file.path,kind:'image'});
        next[role]={...ref,number:role==='first_frame'?1:2};
      }
      if(next.first_frame&&next.first_frame.assetId===next.last_frame?.assetId)throw Error('请选择两张不同的首尾帧');
      if(!stopped)frames.set(next);
    }finally { adding.set(false); }
  });
  const pictureCount = () => form().references.filter(ref=>ref.kind==='image').length;
  const library = createVisualSettingPicker({
    sessionId:id, get disabled(){return lock()||readOnly()||pictureCount()>=4;},
    get maxSelection(){return 4-pictureCount();},
    renderTrigger:(open,disabled)=><ReferenceSource label="从视觉设定库选择" text="视觉设定库" icon="IconImage" disabled={disabled} onPress={open}/>,
    shortcut:null,shortcutWidth:0,onShortcutClose:()=>{},captureSelection:()=>({source:form().text,...selection}),
    onAttach:files=>addFiles(files,mode(),'appearance'),onBusy:busy=>adding.set(busy),
  });

  const canMention=()=>agent()||mode()==='image'||mode()==='video'&&!frameMode()&&!editing()&&!extending();
  const trigger = () => !composing && canMention() && selection.start===selection.end && form().text[caret()-1]==='@';
  const typedMention=()=>!mentions()&&trigger()&&caret()!==dismissedMention()&&(form().references.length>0||agent()&&referenceWorks().length>0);
  effect(()=>{
    if(typedMention())return keymap.bind({escape:()=>dismissedMention.set(caret())},{when:'always'});
  });
  const setSelection = (index:number) => {
    selection={start:index,end:index};caret.set(index);
    setTimeout(()=>{if(!stopped){inputRef?.focus();inputRef?.setSelection(index);}},0);
  };
  const insert = (ref:GenerationReference, range=selection) => {
    if (lock()||readOnly()) return;
    const from = range.start===range.end&&form().text[range.start-1]==='@'?range.start-1:range.start;
    const token=referenceToken(ref);
    update({text:form().text.slice(0,from)+token+form().text.slice(range.end)});
    mentions.set(false);
    setSelection(from+token.length);
  };
  const referenceWorks=()=>rounds().filter(round=>round.order?.submitted).slice(-10).reverse();
  const referenceChoices=(range:()=>typeof selection)=><View class="gap-2">
    <If when={form().references.length>0}><View class="flex-row flex-wrap gap-2">
      <For each={form().references}>{ref=><Control label={'插入 '+referenceToken(ref)} text={referenceToken(ref)}
        onPress={()=>insert(ref,range())}/>}</For>
    </View></If>
    <If when={agent()&&referenceWorks().length>0}>
      <Text class="text-xs text-muted-foreground">引用已有作品</Text>
      <Scroll class="max-h-[220px]"><For each={referenceWorks()}>{round=><Button accessibilityLabel={'引用 '+round.input.text} class={toolButton}
        onPress={()=>{
          selectedSource.set(round);
          const {start,end}=range(),text=form().text;
          const from=start===end&&text[start-1]==='@'?start-1:start;
          if(from!==end)update({text:text.slice(0,from)+text.slice(end)});
          mentions.set(false);
          setSelection(from);
        }}><Text class="min-w-0 flex-1 text-sm text-foreground">{round.input.text}</Text></Button>}</For></Scroll>
    </If>
  </View>;
  const chooseSkill=(skill:string)=>{
    const prompts:Record<string,string>={design:'帮我构思适合这节课的画面：',edit:'把引用的图片改成：',animate:'把引用的图片做成视频，画面和镜头：'};
    const {start,end}=selection,text=form().text,insertion=prompts[skill];
    update({text:text.slice(0,start)+insertion+text.slice(end)});
    setSelection(start+insertion.length);
  };
  const insertImageText=()=>{
    const text=form().text, {start,end}=selection;
    update({text:text.slice(0,start)+'“'+text.slice(start,end)+'”'+text.slice(end)});
    setSelection(start===end?start+1:end+2);
  };
  const enhanceVideo=async()=>{
    const draft=form('video');
    if(mode()!=='video'||lock()||readOnly()||enhancingVideo()||!draft.text.trim())return;
    const current=()=>!stopped&&mode()==='video'&&form('video')===draft;
    enhancingVideo.set(true);
    try{
      const {enhancedDraft}=await request('/api/composer/enhance',{sessionId:id,draft:draft.text,purpose:'video'});
      if(current()&&enhancedDraft!==draft.text){
        update({text:enhancedDraft},'video');
        videoRewrite.set({original:draft.text,rewritten:enhancedDraft});
        setSelection(enhancedDraft.length);
      }
    }catch(error){if(current())throw error;}
    finally{if(!stopped)enhancingVideo.set(false);}
  };

  const imageOrder = async(intentId:string) => {
    const quote=await media('image','quote',{intentId});
    const updated=await media('image','submitConfirmed',{intentId,quoteId:quote.quoteId});
    images.set([updated,...images().filter(job=>job.intentId!==intentId)]);
  };
  const persist = async(kind:Mode,prompt:string,references:GenerationReference[]) => {
    const before=await call('get');
    const document={...(before.document??{version:1,projectId:before.projectId,revision:0,viewport:{x:0,y:0,zoom:1},drafts:[]})};
    const draftId='deckwise-generator-'+kind;
    const previous=document.drafts.find((item:any)=>item.id===draftId);
    const expectedDraftRevision=(previous?.revision??0)+1;
    const title=prompt.replace(/\s+/gu,' ').trim().slice(0,70);
    document.drafts=document.drafts.filter((item:any)=>item.id!==draftId);
    document.drafts.push({id:draftId,kind,title,prompt,revision:expectedDraftRevision,x:40,y:40,
      references:references.map(({assetId,revision,label})=>({assetId,revision,label}))});
    document.revision++;
    const saved=await call('set',{expectedRevision:before.revision,document});
    return {draftId,expectedRevision:saved.revision,expectedDraftRevision};
  };
  const runOrder = (submit:()=>Promise<void>) => void s.run(async()=>{
    if(lock()||readOnly())return;
    busy.set(true);
    try { await submit(); }
    finally { await loadJobs(); busy.set(false); }
  });
  async function submitOutputs(count:number,firstKey:string,submit:(key:string)=>Promise<void>){
    let failure:unknown;
    for(let index=0;index<count;index++){
      try{await submit(index===0?firstKey:crypto.randomUUID());}
      catch(error){failure=error;}
    }
    if(failure)throw failure;
  }
  const generate = () => runOrder(async()=>{
    const kind=mode(), selected=model(), draft=form(), key=crypto.randomUUID();
    if ((!selected&&!creative) || !draft.text.trim()) return;
    const count=agent()?1:outputCount(), isFrames=frameMode(), roles=isFrames?frameRoles():undefined;
    const refs=roles?roles.map(role=>frames()[role]!):draft.references;
    if(isFrames&&(!frames().first_frame||!selected))throw Error('请选择模型并添加首帧');
    const prompt=(canMention()?compileReferencePrompt(draft.text,refs):draft.text).trim();
    const imageParameters=kind==='image'?imageSettings().parameters:undefined;
    if(kind==='image'&&imageSettings().error)throw Error(imageSettings().error);
    const resolution=kind==='video'&&!editing()&&!extending()&&selectedModel()?.videoResolutions?workingResolution():undefined;
    if (!prompt) throw Error('请填写生成要求');
    mentions.set(false);
    dismissedMention.set(caret());
    if(kind==='video')videoRewrite.set(null);
    if(creative){
      const payload={text:draft.text,prompt,mode:kind,model:(isFrames||imageParameters||kind==='video'&&videoOptionsSelected()?selected:draft.model)||undefined,
        natural:agent()||!selectedSource()&&!isFrames,source:selectedSource()?.request,
        references:refs.map(({preview,...ref})=>ref),
        durationSeconds:kind==='video'?workingDuration():Number(duration()),ratio:kind==='video'?workingRatio():ratio(),
        instrumental:instrumental(),lyrics:lyrics(),extendVideo:extending()||undefined,editVideo:editing()||undefined,
        imageParameters,resolution:videoOptionsSelected()||isFrames?resolution:undefined,frameRoles:roles,
        videoOptionsSelected:kind==='video'&&videoOptionsSelected()||undefined,count:count>1?count:undefined,
        ...(kind==='agent'?{
          agentModel:agentModel(),
          durationSeconds:undefined,ratio:undefined,
          agentSettings:{
            image:{model:form('image').model||(imageSettings().parameters?selectedModel('image')?.model:undefined),imageFormat:imageOptions()?form('image').imageFormat:undefined},
            video:{model:form('video').model||(videoOptionsSelected()?selectedModel('video')?.model:undefined),...(videoOptionsSelected()?{
              durationSeconds:workingDuration(),ratio:workingRatio(),
              resolution:selectedModel('video')?.videoResolutions?workingResolution():undefined,
            }:{})},
          },
        }:{})};
      const body=JSON.stringify(payload);
      const pending=pendingSend();
      const original=pending?JSON.parse(pending.body):null;
      const replay=pending&&original&&pending.body===JSON.stringify({...payload,
        natural:original.natural,model:original.model===undefined?undefined:payload.model});
      const sendKey=replay?pending.key:key;
      pendingSend.set({key:sendKey,body:replay?pending.body:body});
      await creativeRequest('draft',{draft:draftSnapshot()});
      try{await creativeRequest('send',{requestId:sendKey,...(replay?original:payload)});}
      catch(error){
        if((error as {code?:string}).code==='COURSEWARE_MEDIA_SUCCESS_BILLING_UNAVAILABLE'){
          pendingSend.set(undefined);
          await creativeRequest('draft',{draft:draftSnapshot()}).catch(()=>{});
        }
        await refreshCreative().catch(()=>{});
        throw error;
      }
      if(kind!=='agent')followModeFor=sendKey;
      pendingSend.set(undefined);
      update({text:'',references:[]},kind);selectedSource.set(null);
      if(isFrames)frames.set({});
      following.set(true);
      await refreshCreative();
      follow();
      return;
    }
    if(kind==='agent')return;
    const args={model:selected,key};
    if(kind==='image'){
      const saved=await persist(kind,prompt,draft.references);
      await submitOutputs(count,key,async intentId=>{
        const prepared=await media('image','prepare',{...saved,intentId,model:selected,...(imageParameters?{parameters:imageParameters}:{})});
        await imageOrder(prepared.intentId);
      });
    }else if(kind==='video'){
      const source=videoEditSource();
      const operation=source?'edit':undefined;
      const durationSeconds=source?30:workingDuration();
      const references: GenerationReference[]=source
        ? [{...await video('generatedReference',{key:source.key,direct:true}),number:1}]
        : refs;
      const referenceVideoSeconds=Math.ceil(references.filter(ref=>ref.kind==='video').reduce((sum,ref)=>sum+(ref.durationMs??0),0)/1000);
      const quote=await video('quote',{model:selected,durationSeconds,referenceVideoSeconds,measured:!!source,operation,resolution});
      const saved=await persist(kind,prompt,references);
      await submitOutputs(count,key,async key=>{
        await video('submit',{...saved,...args,key,durationSeconds,ratio:workingRatio(),quote,measured:!!source,operation,resolution,frameRoles:roles});
      });
      if(source){
        videoEditSource.set(null);
        videoOperation.set(undefined);
        update({text:''},kind);
      }
    }else{
      const quote=await music('quote',{operation:'generate',model:selected});
      const saved=await persist(kind,prompt,[]);
      const words=instrumental()?'':lyrics().trim();
      await music('submit',{...saved,...args,operation:'generate',instrumental:instrumental(),
        ...(words?{lyrics:words,tags:prompt}:{}),quote});
    }
  });
  const play = (kind:Mode,title:string,load:()=>Promise<{dataUrl:string}>) => void s.run(async()=>{
    const result=await load();
    if(!stopped&&(creative||mode()===kind))viewer.set({kind,title,url:result.dataUrl});
  });
  const download = async (job:any,candidateId:string) => {
    const {downloadFormats,supplierCostFen}=await music('models');
    s.edit('下载音乐',[{id:'format',label:'文件格式',value:downloadFormats[0],options:downloadFormats.map((format:string)=>[format,format.toUpperCase()])}],async value=>{
      if(songs().some(item=>item.order?.sourceKey===job.key&&item.order.candidateId===candidateId&&item.order.format===value.format)){
        s.notice.set('此格式已有导出订单，请查看该作品的导出记录。');return;
      }
      const quote=await music('quote',{operation:'download',model:value.format});
      const answer=await AlertDialog.show({title:'确认下载音乐',description:'费用上限 '+quote.maxPoints+' 积分',
        actions:[{id:'cancel',label:'取消',role:'cancel'},{id:'confirm',label:'确认下载'}]});
      if(answer.action!=='confirm')return;
      try{await music('submit',{operation:'download',sourceKey:job.key,candidateId,format:value.format,supplierCostFen,quote});}
      finally{await loadJobs();}
    });
  };
  const jobCount=()=>mode()==='image'?images().length:mode()==='video'?videos().length:songs().length+legacy().length;
  const sendEnabled=()=>!lock()&&!readOnly()&&(mode()!=='video'||!enhancingVideo())&&(creative?draftReady()&&!working()&&(agent()||!selectedSource()||!!model()):!!model())&&
    (!frameMode()||!!frames().first_frame&&!!model())&&(mode()!=='image'||!imageSettings().error)&&!!form().text.trim();
  const status = (job:any) => job.task?.errorCode==='VIDEO_DURATION_UNVERIFIED'?'实际时长待核对':
    job.task?.errorCode==='BILLING_RESERVATION_UNKNOWN'?'计费登记待核对':
    stateNames[job.asset?'ready':job.task?.state??job.state??job.phase]??'待查询';
  const imageStatus=(job:ImageJobStatus)=>imageQueryError(job)?'暂未取到图片':status(job);
  const chooseMode=(kind:string)=>{
    if(kind===mode()||!(kind==='agent'&&creative||modes.some(([value])=>value===kind)))return;
    followModeFor=undefined;
    selectedSource.set(null);
    selectMode(kind as ComposerMode);
  };
  const imageFormat=(patch:ImageFormat)=>update({imageFormat:{...form('image').imageFormat,...patch}},'image');
  const suggestedImageSize=()=>{
    const options=imageOptions(), format=form('image').imageFormat;
    return options&&imageDimensions(options,format?.ratio,format?.resolution);
  };
  const imageDimension=(axis:'width'|'height')=>form('image').imageFormat?.[axis]??suggestedImageSize()?.[axis]?.toString()??'';
  const imageFormatLabel=()=>{
    const format=imageOptions()?form('image').imageFormat:undefined;
    if(format?.width!==undefined||format?.height!==undefined){
      const width=imageDimension('width'),height=imageDimension('height');
      if(width&&height)return width+'×'+height;
    }
    return [format?.ratio&&automatic(format.ratio),format?.resolution].filter(Boolean).join(' · ')||'画面尺寸';
  };
  const imageFormatFields=()=><If when={imageOptions()} else={
    <Text class="text-xs text-muted-foreground">{selectedModel('image')?
      '此模型将按默认尺寸生成。网关提供尺寸选项后，可在这里设置比例和分辨率。':
      '可选尺寸会随模型加载。'}</Text>}>
    {options=><View class="gap-4">
      <If when={!!options().ratios?.length}>
        <ParameterChoices label="画面比例" values={['adaptive',...(options().ratios??[])]}
          value={form('image').imageFormat?.ratio??'adaptive'} choose={value=>imageFormat({ratio:value,width:undefined,height:undefined})} ratio/>
      </If>
      <ParameterChoices label="分辨率" values={options().resolutions} value={form('image').imageFormat?.resolution??''}
        choose={value=>imageFormat({resolution:value,width:undefined,height:undefined})}/>
      <If when={!!options().customSize}><View class="gap-2">
        <Text class="text-xs font-medium text-muted-foreground">{options().sizeKey==='size'?'尺寸（px）':'预计尺寸，可自定义（px）'}</Text>
        <View class="flex-row items-center gap-2">
          <Input accessibilityLabel="图片宽度" value={imageDimension('width')} placeholder="宽"
            class="h-9 flex-1 rounded-lg border border-border bg-secondary px-2 text-sm text-foreground"
            onChange={event=>imageFormat({width:event.value})}/>
          <Text class="text-muted-foreground">×</Text>
          <Input accessibilityLabel="图片高度" value={imageDimension('height')} placeholder="高"
            class="h-9 flex-1 rounded-lg border border-border bg-secondary px-2 text-sm text-foreground"
            onChange={event=>imageFormat({height:event.value})}/>
        </View>
      </View></If>
    </View>}
  </If>;
  const videoFormatLabel=()=>automatic(workingRatio())+' · '+workingResolution().toUpperCase();
  const videoFormatFields=()=><View class="gap-4">
    <ParameterChoices label="画面比例" values={videoRatios()} value={workingRatio()} ratio
      choose={value=>{ratio.set(value);videoOptionsSelected.set(true);}}/>
    <ParameterChoices label="分辨率" values={resolutions()} value={workingResolution()}
      choose={value=>{videoResolution.set(value);videoOptionsSelected.set(true);}}/>
    <If when={!!selectedModel('video')&&!selectedModel('video')?.videoResolutions}>
      <Text class="text-xs text-muted-foreground">当前网关只提供 720P。更新 LLM-HA 后，界面会按模型显示可选分辨率。</Text>
    </If>
  </View>;
  const videoDurationFields=()=><View class="gap-4">
    <Text class="text-xs font-medium text-muted-foreground">视频生成时长</Text>
    <View class="flex-row items-center gap-3">
      <Slider accessibilityLabel="选择时长" value={workingDuration()} min={4} max={maxVideoSeconds()} step={1}
        class="flex-1" trackClass="h-5 justify-center" indicatorClass="h-1 rounded-full bg-border" rangeClass="bg-foreground"
        thumbClass="h-4 w-4 rounded-full bg-foreground"
        onChange={event=>{duration.set(String(event.value));videoOptionsSelected.set(true);}}/>
      <Text class="w-12 text-right text-sm text-foreground">{workingDuration()} 秒</Text>
    </View>
    <View class="flex-row justify-between"><Text class="text-xs text-muted-foreground">4 秒</Text>
      <Text class="text-xs text-muted-foreground">{maxVideoSeconds()} 秒</Text></View>
  </View>;
  const frameSlot=(role:Frame)=><View class="items-center gap-0.5">
    <Button accessibilityLabel={(frames()[role]?'更换':'上传')+frameLabels[role]} disabled={lock()||readOnly()}
      class="h-[76px] w-[60px] items-center justify-center overflow-hidden rounded-lg border border-border bg-secondary hover:bg-accent"
      onPress={()=>attachFrames(pickFiles,role)}>
      <If when={!!frames()[role]?.preview} else={<View class="items-center gap-1">
        <OriginalIcon name={frames()[role]?'IconImage':'IconPlus'} size={18}/>
        <Text class="text-xs text-muted-foreground">{frameLabels[role]}</Text>
      </View>}>
        <Image src={frames()[role]?.preview!} class="h-full w-full" style={{objectFit:'cover'}}/>
      </If>
    </Button>
    <If when={!!frames()[role]}><Button accessibilityLabel={'移除'+frameLabels[role]} disabled={lock()} class="px-2 py-1"
      onPress={()=>frames.set({...frames(),[role]:undefined})}>
      <Text class="text-[11px] text-muted-foreground">{frameLabels[role]} ×</Text>
    </Button></If>
  </View>;

  const composer=()=> <View class={'gap-4 '+(creative?'w-full max-w-[920px] self-center px-4 pb-4':'')}>
      <If when={!creative}><Text class="text-[29px] text-center font-medium text-foreground">今天想创作什么？</Text></If>
      <View testID="creative-composer" class="rounded-[20px] border border-foreground/10 bg-background dark:bg-card px-3.5 pt-3.5 pb-2.5 gap-2.5"
        onFileDrop={event=>{
          if(lock()||readOnly()||editing()||extending()||mode()==='music')return;
          const files=async()=>(await request('/api/composer/drop',{sessionId:id,uris:event.uris})).files;
          if(frameMode())attachFrames(files);else attach(files);
        }}>
        <If when={!!selectedSource()||!!videoEditSource()}><View class="flex-row items-center gap-2">
          <Text class={'flex-1 text-xs '+ink}>{(editing()?'编辑：':extending()?'续长：':'引用：')+(selectedSource()?.input.text??videoEditSource()?.title)}</Text>
          <Control label="取消作品引用" text="移除" onPress={()=>{selectedSource.set(null);videoEditSource.set(null);videoOperation.set(undefined);}}/>
        </View></If>
        <If when={mode()!=='music'&&!editing()&&!extending()&&!frameMode()}>
          <If when={form().references.length>0}><View class="flex-row flex-wrap items-start gap-2">
            <For each={form().references}>{ref=><View class="flex-row items-center rounded-xl bg-secondary p-1.5 gap-2 max-w-[240px]">
              <If when={ref.preview} else={<View class="w-9 h-9 rounded-lg bg-accent justify-center items-center"><Text class={ink}>{ref.kind==='video'?'▷':'♫'}</Text></View>}>
                <Image src={ref.preview!} class="w-9 h-9 rounded-lg" style={{objectFit:'cover'}}/>
              </If>
              <View class="gap-0.5 min-w-0">
                <Text class={'text-xs '+ink}>{referenceNames[ref.kind]+ref.number}</Text>
                <Text style={{numberOfLines:1}} class={'text-[10px] max-w-[112px] '+muted}>{ref.label}</Text>
              </View>
              <Control label={'移除'+referenceNames[ref.kind]+ref.number} text="×" disabled={lock()} onPress={()=>{
                update({references:form().references.filter(item=>item.assetId!==ref.assetId),text:removeReferenceToken(form().text,ref)});
                setSelection(Math.min(selection.end,form().text.length));
              }}/>
            </View>}</For>
          </View></If>
        </If>

        <View class="flex-row items-start gap-3">
        <If when={frameMode()}><View class="flex-row items-start gap-1.5">
          {frameSlot('first_frame')}
          <Button accessibilityLabel="交换首尾帧" disabled={lock()||!frames().first_frame||!frames().last_frame}
            class="mt-[22px] h-8 w-7 items-center justify-center rounded-lg hover:bg-secondary disabled:opacity-40"
            onPress={()=>frames.set({first_frame:frames().last_frame,last_frame:frames().first_frame})}>
            <Text class="text-base text-muted-foreground">⇄</Text>
          </Button>
          {frameSlot('last_frame')}
        </View></If>
        <If when={mode()!=='music'&&!editing()&&!extending()&&!frameMode()}>
          <Button accessibilityLabel={mode()==='image'?'上传参考图':'上传参考素材'}
            disabled={lock()||readOnly()||(mode()==='image'&&pictureCount()>=4)} onPress={pick}
            class="h-[76px] w-[60px] items-center justify-center gap-1 rounded-lg border border-foreground/10 bg-foreground/5 hover:bg-foreground/10 disabled:opacity-40">
            <OriginalIcon name="IconPlus" size={19}/><Text class="text-[11px] text-muted-foreground">{mode()==='image'?'参考图':'素材'}</Text>
          </Button>
        </If>
        <Input ref={ref=>{inputRef=ref;}} accessibilityLabel="生成提示词" value={form().text} disabled={lock()||readOnly()}
          multiline submitBehavior={creative&&s.boot().settings.enterToSend!==false?'submit':'newline'}
          onFocus={()=>{if(creative){unbindSend?.();unbindSend=keymap.bind({'mod+enter':()=>{if(!composing&&!mentions()&&!typedMention()&&sendEnabled())generate();}},{when:'always'});}}}
          onBlur={()=>{unbindSend?.();unbindSend=undefined;}}
          onSubmit={()=>{if(creative&&!composing&&!mentions()&&!typedMention()&&sendEnabled())generate();}} maxLength={mode()==='music'?1000:4000}
          placeholder={frameMode()?'描述首帧到尾帧之间的动作和镜头变化。':
            agent()?'聊创意、修改上一版，或指定一张图做成视频。输入 @ 引用素材。':
            creative&&mode()==='image'&&rounds().length?'描述新图片，或说“把上一张图的文字改成英文”。':active()[3]}
          class="flex-1 min-w-0 border-0 bg-transparent px-1 text-[15px] text-foreground focus:ring-0"
          style={{height:form().text?Math.max(76,Math.min(148,promptHeight()+12)):76}}
          onContentSizeChange={event=>promptHeight.set(event.size.height)}
          onChange={event=>{update({text:event.value});mentions.set(false);dismissedMention.set(-1);if(mode()==='video')videoRewrite.set(null);}}
          onSelectionChange={event=>{selection={start:event.start,end:event.end};caret.set(event.end);}}
          onCompositionChange={event=>{composing=event.composing;}}/>
        </View>
        <If when={mode()!=='music'&&!editing()&&!extending()&&!frameMode()}><View class="flex-row flex-wrap items-center gap-1.5">
          {library.dialog()}
          <If when={pictureCount()>0}><Text class="px-1 text-xs text-muted-foreground">{pictureCount()}/4 张图片</Text></If>
        </View></If>
        <If when={typedMention()}>
          <View testID="generation-mentions" class="gap-2 rounded-xl border border-border bg-popover p-2.5">
            {referenceChoices(()=>selection)}
          </View>
        </If>
        <If when={mode()==='music'&&!instrumental()}>
          <Input accessibilityLabel="歌词" value={lyrics()} disabled={lock()} onChange={event=>lyrics.set(event.value)}
            placeholder="歌词（选填）" multiline maxLength={3000}
            class="h-[74px] rounded-xl border border-border bg-background p-2 text-xs text-foreground"/>
        </If>
        <View testID="creative-composer-toolbar" class="flex-row items-end gap-3 border-t border-border pt-2">
          <View class="flex-1 min-w-0 flex-row flex-wrap items-center gap-1.5">
            <CanvasPicker label="创作类型" value={mode()} options={[...(creative?[['agent','Agent 模式','IconSparkles'] as CanvasOption]:[]),...modes.map(([value,title,icon]):CanvasOption=>[value,title,icon])]}
              icon="IconImage" width={192} disabled={lock()} onChange={chooseMode}/>
            <If when={agent()}>
              <ParameterPanel label="创作设置" text="创作设置" icon="IconSliders" width={510} disabled={lock()||working()}>
                <View class="flex-row gap-2">
                  <Control label="图片设置" text="图片" selected={agentTab()==='image'} onPress={()=>agentTab.set('image')}/>
                  <Control label="视频设置" text="视频" selected={agentTab()==='video'} onPress={()=>agentTab.set('video')}/>
                </View>
                <CanvasPicker label={agentTab()==='image'?'Agent 图片模型':'Agent 视频模型'} value={form(agentTab()).model||autoModel}
                  options={[[autoModel,'智能选择'],...(models()[agentTab()]??[]).map((item):CanvasOption=>[item.model,item.displayName||item.model])]}
                  icon="IconBot" width={400} disabled={lock()} onChange={name=>update({
                    model:name===autoModel?'':name,imageFormat:undefined,
                  },agentTab())}/>
                <If when={!!modelErrors()[agentTab()]}><Control label="重试读取模型" onPress={()=>void loadModels(agentTab())}/></If>
                <If when={agentTab()==='image'} else={<View class="gap-4">{videoFormatFields()}{videoDurationFields()}</View>}>
                  {imageFormatFields()}
                  <If when={!!imageSettings().error}><Text class="text-xs text-destructive">{imageSettings().error}</Text></If>
                </If>
              </ParameterPanel>
            </If>
            <If when={agent()}>
              <CanvasPicker label="技能" value="" options={[
                ['design','构思画面'],['edit','修改已有图片'],['animate','把图片转成视频'],
              ]} icon="IconSparkles" width={219} disabled={lock()||working()} onChange={chooseSkill}/>
            </If>
            <If when={!agent()}>
              <CanvasPicker label="生成模型" value={model()} options={available().map(item=>[item.model,item.displayName || item.model])}
                icon="IconBot" width={400} disabled={lock()||!available().length} onChange={name=>{
                  update({model:name,...(name===model()?{}:{imageFormat:undefined})});
                }}/>
            </If>
            <If when={mode()==='image'}>
              <ParameterPanel label="图片尺寸" text={imageFormatLabel()} icon="IconSquare" width={490} disabled={lock()}>
                {imageFormatFields()}
              </ParameterPanel>
            </If>
            <If when={mode()==='video'}>
              <If when={!extending()&&!editing()}>
                <CanvasPicker label="视频模式" value={videoMode()} options={[
                  ['references','全能参考','IconImage'],['frames','首尾帧','IconVideo'],
                ]} icon="IconImage" width={192} disabled={lock()} onChange={chooseVideoMode}/>
                <ParameterPanel label="画面比例" text={videoFormatLabel()} icon="IconSquare" width={410} disabled={lock()}>
                  {videoFormatFields()}
                </ParameterPanel>
              </If>
            </If>
            <If when={!agent()&&mode()!=='music'&&!editing()&&!extending()}>
              <ParameterPanel label="生成数量" text={outputCount()+(mode()==='image'?' 张':' 个')} icon="IconCopy" width={230} disabled={lock()}>
                <ParameterChoices label="生成数量" values={['1','2','3','4']} value={String(outputCount())}
                  choose={value=>update({count:Number(value)})}/>
              </ParameterPanel>
            </If>
            <If when={mode()==='image'}>
              <Button accessibilityLabel="文字效果增强" disabled={lock()||readOnly()} onPress={insertImageText} class={toolButton}
                tooltip={<Text class="rounded-md bg-foreground px-2 py-1 text-xs text-background">标出画面中要显示的文字</Text>}>
                <Text class="text-sm text-foreground">T„</Text>
              </Button>
            </If>
            <If when={mode()==='video'}>
              <If when={!editing()} else={<Text class={'text-xs '+muted}>时长由模型决定，成功后按实际输出秒数扣费</Text>}>
                <ParameterPanel label={extending()?'续长时长':'视频时长'} text={workingDuration()+' 秒'} icon="IconClock" width={335} disabled={lock()}>
                  {videoDurationFields()}
                </ParameterPanel>
              </If>
            </If>
            <If when={canMention()}>
              <Popover open={mentions()} onOpenChange={event=>{
                if(event.open){referenceSelection=selection;dismissedMention.set(caret());}
                mentions.set(event.open);
              }} placement="top" align="end" offset={8}
                popupStyle={{width:Math.min(310,windowSize().width-24)}}
                popupClass="gap-2 rounded-xl border border-border bg-popover p-3"
                trigger={<Button accessibilityLabel="插入参考素材" class={toolButton} disabled={lock()||readOnly()}
                  tooltip={<Text class="rounded-md bg-foreground px-2 py-1 text-xs text-background">引用参考</Text>}>
                  <Text class="text-base text-foreground">@</Text>
                </Button>}>
                {referenceChoices(()=>referenceSelection)}
                <If when={form().references.length===0&&(!agent()||!referenceWorks().length)}>
                  <Text class="text-xs text-muted-foreground">添加参考素材后即可引用。</Text>
                </If>
              </Popover>
            </If>
            <If when={mode()==='music'}><View class="flex-row items-center gap-2 px-1">
              <Text class={'text-xs '+ink}>纯音乐</Text>
              <Switch accessibilityLabel="纯音乐" checked={instrumental()} disabled={lock()} onChange={event=>instrumental.set(event.checked)}
                class="h-7 w-10 items-center justify-center" trackClass="h-5 w-9 rounded-full bg-border checked:bg-primary px-0.5 justify-center"
                thumbClass="w-4 h-4 rounded-full bg-background checked:bg-primary-foreground checked:translate-x-4"/>
            </View></If>
          </View>
          <View class="shrink-0 flex-row items-center gap-2">
          <If when={agent()}><View class="max-w-[224px]">
            <CanvasPicker label="Agent 对话模型" value={agentModel()?JSON.stringify(agentModel()):autoModel} options={agentModels()}
              icon="IconBot" width={425} disabled={lock()||working()} onChange={value=>agentModel.set(value===autoModel?null:JSON.parse(value))}/>
          </View></If>
          <If when={mode()==='video'}>
            <If when={videoRewrite()?.rewritten===form().text&&!enhancingVideo()}>
              <Button accessibilityLabel="撤销提示词优化" onPress={()=>{
                const rewrite=videoRewrite();
                if(!rewrite||rewrite.rewritten!==form().text)return;
                update({text:rewrite.original},'video');
                videoRewrite.set(null);
                setSelection(rewrite.original.length);
              }} class={toolButton} disabled={lock()||readOnly()}>
                <Text class="text-xs text-foreground">撤销</Text>
              </Button>
            </If>
            <Button accessibilityLabel={enhancingVideo()?'正在优化提示词':'优化提示词'}
              class={toolButton} disabled={lock()||readOnly()||enhancingVideo()||!form().text.trim()}
              tooltip={<Text class="rounded-md bg-foreground px-2 py-1 text-xs text-background">优化提示词</Text>}
              onPress={()=>void s.run(enhanceVideo)}>
              <OriginalIcon name="IconSparkles" size={16}/>
              <If when={enhancingVideo()}><Text class="text-xs text-muted-foreground">优化中…</Text></If>
            </Button>
          </If>
          <Button accessibilityLabel={agent()?'发送':'生成'} disabled={!sendEnabled()} onPress={generate}
            tooltip={<Text class="rounded-md bg-foreground px-2 py-1 text-xs text-background">{agent()?'发送':'生成'}</Text>}
            class="h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary hover:opacity-90 disabled:bg-secondary">
            <If when={busy()||creative&&working()} else={<OriginalIcon name="IconArrowUp" size={19} inverse={sendEnabled()}/>}>
              <Text class="text-sm text-muted-foreground">…</Text>
            </If>
          </Button>
          </View>
        </View>
        <If when={mode()==='image'&&imageSettings().error}><Text class="text-xs text-destructive">{imageSettings().error}</Text></If>
        <If when={!agent()&&(!!modelErrors()[mode() as Mode]||!!models()[mode() as Mode]&&!model())}>
          <View class="flex-row flex-wrap gap-2 items-center">
            <Text class={'text-xs '+muted}>{modelErrors()[mode() as Mode]??(form().model?'所选模型不可用，请重新选择生成模型':form().references.length?'当前没有支持这类参考的模型':'当前没有可用的生成模型')}</Text>
            <If when={!!modelErrors()[mode() as Mode]}><Control label="重试读取模型" onPress={()=>void loadModels(mode() as Mode)}/></If>
          </View>
        </If>
      </View>

    </View>;
  const closePreview=()=>viewer.set(null);
  const preview=()=> <If when={viewer()}>{item=>{
    const isImage=()=>item().kind==='image';
    return <Dialog open testID="canvas-media-preview" backdropTestID="canvas-preview-backdrop"
      accessibilityLabel={isImage()?'图片预览':item().title} animation={isImage()?'none':'fade'}
      onOpenChange={event=>{if(!event.open)closePreview();}}
      style={isImage()?dialogStyle(windowSize().width,windowSize().height):dialogStyle(1100,900)}
      class={isImage()?'bg-transparent':'gap-3 rounded-xl border border-border bg-popover p-4'}
      backdropClass={isImage()?'bg-black/90':'bg-black/70'}>
      <If when={isImage()} else={<>
        <View class="flex-row items-center justify-between gap-2">
          <Text class={'min-w-0 flex-1 text-sm '+ink}>{item().title}</Text>
          <Control label="关闭预览" onPress={closePreview}/>
        </View>
        <Video src={item().url} controls class={item().kind==='music'?'w-full h-[100px]':'w-full flex-1 min-h-0'} onError={event=>s.error.set(event.message)}/>
      </>}>
        <Image src={item().url} class="w-full flex-1 min-h-0" style={{objectFit:'contain'}}/>
        <Button accessibilityLabel="关闭预览" onPress={closePreview}
          class="absolute right-0 top-0 h-9 w-9 items-center justify-center rounded-full bg-black/60 hover:bg-black/80 focus-visible:bg-black/80">
          <OriginalIcon name="IconClose" size={18} inverse={colorScheme()==='light'}/>
        </Button>
      </If>
    </Dialog>;
  }}</If>;
  const answers=()=>{
    const result=new Map<string,CreativeEntry[]>();
    let current:string|undefined;
    for(const entry of entries()){
      if(entry.role==='user'){
        current=entry.creativeRequestId;
        if(current)result.set(current,[]);
      }else if(current&&entry.text)result.get(current)?.push(entry);
    }
    return result;
  };
  const useSource=(round:CreativeRound,kind:Mode,operation?:'edit'|'extend')=>{
    selectMode(kind);
    if(kind==='video')chooseVideoMode('references');
    selectedSource.set(round);videoOperation.set(operation);
    if(operation)update({model:'',references:[]},kind);
    inputRef?.focus();
  };
  const save=async(round:CreativeRound,candidateId?:string)=>{
    const action='creative-save';
    const {requestId}=await request('/api/creative/'+action+'/start',{sessionId:id,key:round.request,candidateId});
    for(;;){
      const result=await request('/api/creative/'+action+'/status',{requestId});
      if(!result.pending){if(result.path)s.notice.set('已保存到 '+result.path);return result.path as string|undefined;}
      await new Promise(resolve=>setTimeout(resolve,300));
    }
  };
  const copyFilePath=(round:CreativeRound,candidateId?:string)=>void s.run(async()=>{
    const path=await save(round,candidateId);
    if(path){await Clipboard.writeText(path);s.notice.set('文件路径已复制，到课件中粘贴路径并选择上传文件');}
  });
  const adopt=(round:CreativeRound,kind:Mode,key=round.request)=>void s.run(async()=>{
    const {targets}=await creativeRequest('targets',{kind});
    if(!targets.length)throw Error(kind==='image'?'请先生成或导入可编辑课件':'没有支持嵌入教学媒体的可编辑课件');
    s.edit('选择目标课件',[{id:'target',label:'课件',value:targets[0].id,
      options:targets.map((target:{id:string;title:string})=>[target.id,target.title])}],async values=>{
      const targetId=values.target;
      const {sourceSha256}=await creativeRequest('target',{targetId});
      setTimeout(()=>s.edit('采用到课件',[{id:'page',label:'幻灯片页码',value:'1',required:true},
        ...(kind==='image'?[{id:'operation',label:'图片用法',value:'insert',options:[['insert','插入图片'],['background','替换背景']] as [string,string][] }]:[])],
      async fields=>{
        const {requestId}=await creativeRequest('adopt-start',{key,kind,targetId,sourceSha256,page:Number(fields.page),operation:fields.operation});
        for(;;){
          const result=await creativeRequest('adopt-status',{requestId});
          if(!result.pending){
            s.notice.set('作品已用于第 '+result.page+' 页');
            return;
          }
          await new Promise(resolve=>setTimeout(resolve,400));
        }
      },round.input.text),0);
    });
  });
  const creativeResult=(round:CreativeRound)=>{
    const order=round.order;
    const image=()=>images().find(job=>job.intentId===round.request);
    const clip=()=>videos().find(job=>job.key===round.request);
    const song=()=>songs().find(job=>job.key===round.request);
    if(!order)return null;
    const orderStatus=()=>{
      if(round.errorCode==='COURSEWARE_MEDIA_SUCCESS_BILLING_UNAVAILABLE')return '提交失败';
      const job=order.kind==='image'?image():order.kind==='video'?clip():song();
      if(!job)return round.error?'提交未完成':'等待订单';
      return order.kind==='image'?imageStatus(job):status(job);
    };
    return <View class="gap-2">
      <If when={!!thumbnails()[round.request]}><Button accessibilityLabel="放大图片" onPress={()=>play('image',round.input.text,()=>media('image',image()?.asset?'preview':'archive',{intentId:round.request}))} class="max-w-[430px] overflow-hidden rounded-lg">
        <Image src={thumbnails()[round.request]} class="w-full h-[230px]" style={{objectFit:'contain'}}/>
      </Button></If>
      <Result title={(order.kind==='image'?'图片':order.kind==='video'?'视频':'音乐')+
        (round.input.batch?' '+round.input.batch.index+'/'+round.input.batch.count:'')}
        pending={order.kind==='image'&&imageInProgress(image())}
        reason={order.kind==='image'?imageReason(image()):undefined} status={orderStatus()}>
        <If when={order.kind==='image'&&(image()?.asset||image()?.task?.state==='ready')}>
          <Control label="继续修改" onPress={()=>useSource(round,'image')}/>
          <Control label="做成视频" onPress={()=>useSource(round,'video')}/>
          <Control label="保存图片" onPress={()=>void s.run(()=>save(round))}/><Control label="复制图片路径" onPress={()=>copyFilePath(round)}/>
          <Control label="采用到课件" onPress={()=>adopt(round,'image')}/>
        </If>
        <If when={order.kind==='video'&&clip()?.state==='ready'}>
          <Control label="播放视频" onPress={()=>play('video',round.input.text,()=>video('archive',{key:round.request}))}/>
          <Control label="以此视频为参考" onPress={()=>useSource(round,'video')}/>
          <If when={(models().video??[]).some(model=>model.supportsVideoEdit)}><Control label="编辑视频" onPress={()=>useSource(round,'video','edit')}/></If>
          <If when={(models().video??[]).some(model=>model.supportsVideoExtension)}><Control label="续长视频" onPress={()=>useSource(round,'video','extend')}/></If>
          <Control label="保存视频" onPress={()=>void s.run(()=>save(round))}/><Control label="复制视频路径" onPress={()=>copyFilePath(round)}/>
          <Control label="采用到课件" onPress={()=>adopt(round,'video')}/>
        </If>
      </Result>
      <For each={order.kind==='music'&&Array.isArray(song()?.result)?song().result:[]}>{(item:any,index)=>{
        const candidateId=String(item.result?.custom_id??item.result?.customId??'');
        const title=String(item.result?.title??'候选 '+(index+1));
        return <Result title={title} status={candidateId?'候选音乐':item.errorCode==='CANDIDATE_UNAVAILABLE'?'供应商未返回可用歌曲':'该候选生成失败'}>
          <If when={!!candidateId}><Control label="试听" onPress={()=>play('music',title,()=>music('preview',{key:round.request,candidateId}))}/>
            <Control label="导出格式" onPress={()=>void s.run(()=>download(song(),candidateId))}/></If>
        </Result>;
      }}</For>
      <For each={order.kind==='music'?songs().filter(item=>item.order?.sourceKey===round.request):[]}>{downloaded=>
        <Result title={'导出 '+downloaded.order.format.toUpperCase()} status={downloaded.errorCode==='MUSIC_ARCHIVE_ORIGIN_UNAVAILABLE'?'供应商文件地址未获准归档，导出失败':downloaded.errorCode==='MUSIC_ARCHIVE_URL_UNAVAILABLE'?'供应商文件链接已失效，导出失败':status(downloaded)}>
          <If when={downloaded.state==='ready'}><View class="flex-row flex-wrap gap-2"><Control label="播放音乐" onPress={()=>play('music',round.input.text,()=>music('archive',{key:downloaded.key}))}/>
          <Control label="保存音乐" onPress={()=>void s.run(()=>save(round,downloaded.key))}/>
          <Control label="复制音乐路径" onPress={()=>copyFilePath(round,downloaded.key)}/>
          <If when={downloaded.order.format==='mp3'}><Control label="采用到课件" onPress={()=>adopt(round,'music',downloaded.key)}/></If></View></If>
        </Result>}</For>
    </View>;
  };
  const unresolved=(round:CreativeRound):CreativeChoice[]=>{
    if(!round.proposal||round.order)return [];
    const proposal=JSON.parse(round.proposal);
    return proposal.choice===undefined?proposal.choices??[]:[];
  };
  if(creative)return <View testID="creative-chat" class="flex-1 min-h-0">
    <If when={!rounds().length}><View class="flex-1 items-center justify-center">
      <Text class="text-center text-lg text-foreground">今天想创作什么？</Text>
    </View></If>
    <If when={rounds().length>0}>
      <If when={older()&&rounds().length>=40}><View class="items-center py-1"><Control label="加载更早的创作" onPress={previousRounds}/></View></If>
      <View selectable class="flex-1 min-h-0">
      <List testID="creative-transcript" class="flex-1 min-h-0 py-3" each={rounds()} keyExtractor={round=>round.request}
        estimatedItemSize={160} maintainVisibleContentPosition={following()?{autoscrollToBottomThreshold:72}:{}}
        ref={ref=>{historyScroll=ref??undefined;}} onScroll={event=>{
          if(previousHeight===event.contentSize.height&&previousOffset!==event.offset.y)
            following.set(event.contentSize.height-event.size.height-event.offset.y<72);
          previousHeight=event.contentSize.height;previousOffset=event.offset.y;
        }}>
        {row=>{
          const image=()=>images().find(job=>job.intentId===row().request);
          const checkImage=()=>row().order?.kind==='image'&&image()?.phase==='submission-unknown';
          return <View class="w-full max-w-[920px] self-center px-4 py-3 gap-2">
          <If when={!row().input.batch||row().input.batch?.index===1}><View class="self-end rounded-xl bg-secondary max-w-[80%] pl-4 pr-2 py-1.5 flex-row items-start gap-2">
            <SelectableText text={row().input.text} class="text-sm text-foreground min-w-0 shrink"/>
            <MessageCopy id={row().request} text={row().input.text} visible/>
          </View>
          <For each={row().order?.references??row().input.references??[]}>{ref=><Text class={'text-xs '+muted}>{(ref.role==='base'?'底图 · ':ref.role==='appearance'?'角色外观 · ':'参考 · ')+ref.label}</Text>}</For></If>
          <If when={!!row().order?.source}><Text class={'text-xs '+muted}>{'来源 · '+(rounds().find(item=>item.request===row().order?.source)?.input.text??'历史作品')}</Text></If>
          <If when={row().order?.page||row().order?.pageName}><Text class={'text-xs '+muted}>
            {row().order?.pageName??'第 '+row().order?.page+' 页'}
          </Text></If>
          <If when={!!row().proposal&&!row().order&&!row().error&&!unresolved(row()).length}><Text class={'text-xs '+muted}>等待参考作品或提交</Text></If>
          <If when={unresolved(row()).length>0}>
            <View class="items-start gap-2"><Text class={'text-sm '+ink}>要继续哪个作品？</Text>
              <For each={unresolved(row())}>{(choice,index)=><View class="flex-row items-center gap-2">
                <If when={!!thumbnails()[choice.source]}><Image src={thumbnails()[choice.source]} class="h-10 w-14 rounded-md" style={{objectFit:'contain'}}/></If>
                <Control label={'选项 '+(index+1)+' '+choice.label} text={(index+1)+' · '+choice.label}
                  disabled={lock()||working()} onPress={()=>runOrder(async()=>{
                    await creativeRequest('choose',{key:row().request,number:index+1});await refreshCreative();
                  })}/>
              </View>}</For>
            </View>
          </If>
          {creativeResult(row())}
          <Each of={answers().get(row().request)??[]} key={entry=>entry.id}>{entry=><View class="flex-row items-start gap-2">
            <SelectableText text={entry().text} class="min-w-0 flex-1 text-sm text-foreground"/>
            <MessageCopy id={entry().id} text={entry().text} visible/>
          </View>}</Each>
          <If when={!!row().error}><SelectableText text={row().error??''} class="text-xs text-destructive"/>
            <If when={!!row().proposal&&!row().order?.submitted&&!row().errorCode&&image()?.phase!=='rejected'}><View class="items-start"><Control label={checkImage()?'查询原订单':row().order?.kind==='image'?'重试生成':row().order?'恢复原订单':'重试提交'} disabled={lock()} onPress={()=>runOrder(async()=>{
              if(checkImage()){
                const job=await creativeRequest('image',{key:row().request});
                mergeImages([job]);
                if(job.phase==='submission-unknown')s.notice.set('网关暂未返回原订单回执。');
              }else await creativeRequest('retry',{key:row().request});
              await refreshCreative();
            })}/></View></If>
          </If>
        </View>;}}
      </List>
      </View>
    </If>
    {composer()}
    {preview()}
  </View>;
  return <View testID="generation-page" class="flex-1 min-h-0 bg-background">
    <Scroll class="flex-1"><View class="w-full max-w-[1040px] self-center px-5 pt-10 pb-12 gap-7">
      {composer()}
      <If when={!form().text&&!readOnly()&&!lock()}><View class="items-start">
        <Control label="使用示例提示词" text={active()[4]} onPress={()=>{update({text:active()[4]});setSelection(active()[4].length);}}/>
      </View></If>
      <View class="gap-2">
        <View class="min-h-10 flex-row items-center justify-between">
          <Text class={'text-base font-semibold '+ink}>生成记录</Text>
          <Control label="刷新生成记录" text="刷新" onPress={()=>void s.run(refresh)}/>
        </View>
        <If when={!jobCount()}><Text class={'text-sm '+muted}>生成结果会出现在这里。</Text></If>
        <If when={mode()==='image'}><For each={images()}>{job=><Result title={job.draft?.title??'图片'} status={imageStatus(job)} pending={imageInProgress(job)} reason={imageReason(job)}>
          <If when={job.asset||job.task?.state==='ready'}><Control label="查看图片" onPress={()=>play('image',job.draft.title,()=>media('image',job.asset?'preview':'archive',{intentId:job.intentId}))}/></If>
          <If when={job.current&&job.phase==='prepared'}><Control label="继续生成" disabled={lock()} onPress={()=>runOrder(()=>imageOrder(job.intentId))}/></If>
        </Result>}</For></If>
        <If when={mode()==='video'}><For each={videos()}>{job=><Result title={job.title} status={status(job)}>
          <If when={job.state==='ready'}>
            <Control label="播放视频" onPress={()=>play('video',job.title,()=>video('archive',{key:job.key}))}/>
            <If when={(models().video??[]).some(model=>model.supportsVideoEdit)}><Control label="编辑视频" disabled={lock()||readOnly()} onPress={()=>{
              videoEditSource.set({key:job.key,title:job.title});
              videoOperation.set('edit');
              update({model:'',references:[]},'video');
              inputRef?.focus();
            }}/></If>
          </If>
        </Result>}</For></If>
        <If when={mode()==='music'}>
          <For each={songs()}>{job=><View class="gap-1">
            <Result title={job.order.title??(job.order.format?.toUpperCase()??'音乐')+' 下载'} status={status(job)}>
              <If when={job.order.operation==='download'&&job.state==='ready'}><Control label="播放音乐" onPress={()=>play('music','已下载的音乐',()=>music('archive',{key:job.key}))}/></If>
            </Result>
            <For each={Array.isArray(job.result)?job.result:[]}>{(song:any,index)=>{
              const candidateId=String(song.result?.custom_id??song.result?.customId??'');
              const title=String(song.result?.title??'版本 '+(index+1));
              return <If when={!!candidateId}><Result title={title} status="候选音乐">
                <Control label="试听" onPress={()=>play('music',title,()=>music('preview',{key:job.key,candidateId}))}/>
                <Control label="下载此版本" onPress={()=>void s.run(()=>download(job,candidateId))}/>
              </Result></If>;
            }}</For>
          </View>}</For>
          <For each={legacy()}>{job=><Result title={job.draft?.title??'音乐记录'} status={status(job)}>
            <If when={job.operation==='music-export'&&(job.asset||job.task?.state==='ready')}><Control label="播放归档音乐"
              onPress={()=>play('music',job.draft?.title??'音乐',()=>media('music','exportArchive',{intentId:job.intentId}))}/></If>
            <For each={job.candidates??[]}>{(candidate:any)=><Control label={'试听候选 '+(candidate.order+1)} onPress={()=>play('music',job.draft?.title??'音乐',()=>media('music','preview',{intentId:job.intentId,candidateId:candidate.candidateId}))}/>}</For>
          </Result>}</For>
        </If>
      </View>
    </View></Scroll>
    {preview()}
  </View>;
}

function SelectableText(props:{text:string;class:string}) {
  const text = computed(() => props.text);
  const document = computed<TextViewDocument>(() => ({
    blocks: [{ type:'paragraph', content:[{ type:'text', text:text() }] }],
  }));
  return <TextView document={document()} selectable contextMenu={[{id:'copy'}]} class={props.class}
    classes={{paragraph:props.class}}/>;
}

function Result(props:{title:string;status:string;pending?:boolean;reason?:string;children?:any}) {
  return <View class="min-h-[53px] flex-row flex-wrap items-center gap-2 rounded-xl border border-foreground/10 bg-background dark:bg-card px-3 py-2">
    <View class="flex-1 min-w-0 gap-0.5"><Text class={'text-sm '+ink}>{props.title}</Text>
      <View class="flex-row items-center gap-1.5">
        <If when={props.pending}><View testID="image-generation-activity"
          class="h-3 w-3 rounded-full border-2 border-muted-foreground border-t-transparent"
          style={{animationName:reduceMotion()?'none':'spin',animationDuration:1000,animationTimingFunction:'linear',
            animationIterationCount:'infinite',animationFrameRate:30}}/></If>
        <Text class={'text-[11px] '+(props.status==='已完成'?ink:muted)}>{props.status}</Text>
      </View>
      <If when={!!props.reason}><SelectableText text={props.reason??''} class="text-xs text-destructive"/></If>
    </View>
    {props.children}
  </View>;
}
