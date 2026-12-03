import {Text} from './Typography';
import {cleanup,PanResponder,effect,Scroll,signal,View,windowSize} from 'nsh';
import {Menu,titleBar} from 'nsh/desktop';
import {Button,Tab,Tabs} from 'nsh/base';
import {IconAction,type PanelTabCloseScope,type Store} from './Desktop';
import {Workbench} from './Workbench';
import {Action,For} from './ui';
import {clampWorkPanelWidth,MAIN_PANE_MIN_WIDTH} from './origin/work-panel-resize';
import {windowCaptionRight} from './window-chrome';
import {request} from './api';
import {FilePreview} from './FilePreview';
import {BrowserPanel} from './BrowserPanel';
import {Presentation} from './Presentation';
import {Team} from './Team';
import {PluginSurface,type PluginPanelEvent} from './PluginLauncher';
import {OriginalIcon,type OriginalGlyph} from '../DeckWiseIcon';

export const panelTools:[string,string][]=[['workspace','课件工作区'],['files','文件'],['review','变更审阅'],['team','教学团队'],['canvas','媒体画布'],['svg','SVG 编辑']];
export const workspaceViews:[string,string][]=[['workflow','课件规划'],['story','教学故事'],['script','教学讲稿'],['ppt','课件编辑']];
let newTabSequence=0;

/** Session tools belong beside Chat; they are not application routes. */
export function WorkPanel(props:{s:Store}) {
 const s=props.s,width=s.workPanelWidth;let startWidth=width();
 const isNew=(key:string)=>key.startsWith('new:');
 const tabIcon=(key:string):OriginalGlyph=>isNew(key)?'IconPlus':key==='browser'?'IconExternal':key==='review'?'IconDiff':key==='canvas'?'IconImage':key==='team'?'IconFolder':'IconFileText';
 const isFile=(key:string)=>key.startsWith('file-preview:');
 const isSlide=(key:string)=>key.startsWith('slide:');
 const isPlugin=(key:string)=>key.startsWith('plugin-view:');
 const toolLabel=(key:string)=>isPlugin(key)?s.pluginTabs()[s.sessionId()]?.[key]?.title??'插件视图':isSlide(key)?key.split('/').pop()??'SVG 页面':key==='browser'?'浏览器':isFile(key)?s.filePreviews()[s.sessionId()]?.[key]?.name??'文件预览':isNew(key)?'新工具':panelTools.find(([id])=>id===key)?.[1]??'工具';
 const pluginViews=signal<{pluginId:string;viewId:string;title:string}[]>([]);
 effect(()=>{
  const id=s.sessionId(),active=s.panel().active;
  pluginViews.set([]);
  if(!id||(active&&!isNew(active)))return;
  let current=true;
  void request('/api/plugin-views',{action:'list',sessionId:id}).then(result=>{if(current)pluginViews.set(result.views??[]);}).catch(()=>{});
  return ()=>{current=false;};
 });
 const tabMenu=async(tab:string,at:{x:number;y:number})=>{
  const id=s.sessionId(),tabs=s.panel().tabs;
  let scope:PanelTabCloseScope|undefined;
  await Menu.popup([
   {label:'关闭其他标签',disabled:tabs.length<2,onSelect:()=>{scope='others';}},
   {label:'关闭右侧标签',disabled:tabs.at(-1)===tab,onSelect:()=>{scope='right';}},
   {label:'关闭全部标签',onSelect:()=>{scope='all';}},
  ],at);
  if(scope)await s.closePanel(tab,scope,id);
 };
 const resize=PanResponder.create({onStartShouldSetPanResponder:()=>!s.panelExpanded(),onPanResponderGrant:()=>{startWidth=panelWidth();},onPanResponderMove:(_event,gesture)=>width.set(clampWorkPanelWidth(Math.min(windowSize().width-MAIN_PANE_MIN_WIDTH,startWidth-gesture.dx))),onPanResponderRelease:()=>s.saveWorkPanelWidth(),onPanResponderTerminate:()=>width.set(startWidth)});
 effect(()=>{if(s.panelVisible()&&s.panelLayout().shouldCollapseSidebar)s.sidebarOpen.set(false);});
 const panelWidth=()=>s.panelLayout().panelWidth;
 const stackedHeader=()=>windowCaptionRight()>0&&panelWidth()<windowCaptionRight()+216;
 return <View testID="work-panel" class="flex-row min-w-0 min-h-0 shrink-0 border-l border-border bg-background" style={{width:panelWidth()}}>
  <If when={!s.panelExpanded()}><View accessibilityLabel="调整工作面板宽度" {...resize.panHandlers} class="w-1 h-full bg-border/30" style={{cursor:'col-resize'}}/></If>
  <View class="flex-1 min-w-0 min-h-0">
   <If when={stackedHeader()}><View testID="work-panel-caption-space" desktop={{windowDrag:true}} class="h-[46px] shrink-0 border-b border-border"/></If>
   <View desktop={{windowDrag:titleBar().height>0}} class="h-[46px] px-3 flex-row items-center gap-2 border-b border-border"
    style={{paddingRight:12+(stackedHeader()?0:windowCaptionRight()),paddingLeft:12+(s.compactPanel()||s.panel().maximized&&!s.sidebarOpen()?titleBar().left:0)}}>
    <Scroll horizontal class="flex-1 h-full min-w-0"><Tabs class="h-full flex-row gap-1 items-center"><For each={s.panel().tabs}>{tab=><View onContextMenu={event=>void s.run(()=>tabMenu(tab,event.pagePosition))} class="min-w-[92px] max-w-[180px] shrink-0 flex-row items-center rounded-md bg-muted/40"><Tab accessibilityLabel={'切换到 '+toolLabel(tab)} selected={s.panel().active===tab} onPress={()=>void s.run(()=>s.openPanel(tab))} class="h-8 min-w-0 flex-1 pl-2 pr-0.5 flex-row items-center gap-1.5 rounded-md selected:bg-secondary"><OriginalIcon name={tabIcon(tab)} size={14}/><Text style={{numberOfLines:1}} class="min-w-0 flex-1 text-xs text-foreground">{toolLabel(tab)}</Text></Tab><If when={tab!=='workspace'}><IconAction label={'关闭 '+toolLabel(tab)} original="IconClose" onPress={()=>void s.run(()=>s.closePanel(tab))}/></If></View>}</For></Tabs></Scroll>
    <If when={!!s.sessionId()}><IconAction label="添加工具" original="IconPlus" onPress={()=>void s.run(()=>s.openPanel('new:'+(++newTabSequence)))}/></If>
    <If when={!s.compactPanel()}><IconAction label={s.panel().maximized?'还原工作面板':'最大化工作面板'} original={s.panel().maximized?'IconPanelRestore':'IconPanelMaximize'} onPress={()=>s.updatePanel({maximized:!s.panel().maximized})}/></If>
    <IconAction label="关闭工作面板" icon="panel" onPress={()=>void s.run(()=>s.closePanel())}/>
   </View>
   <For each={[s.sessionId()]}>{id=><View class="flex-1 min-h-0">
    <If when={s.panel().active==='workspace'||s.hasOpenEditor()}>
     <View class="flex-1 min-h-0" style={{display:s.panel().active==='workspace'?'flex':'none'}}>
      <CoursewareWorkspace s={s} id={id}/>
     </View>
    </If>
    <If when={s.panelVisible()&&s.panel().tabs.includes('browser')}><View class="flex-1 min-h-0" style={{display:s.panel().active==='browser'?'flex':'none'}}><BrowserPanel resolveFile={async path=>{const resolved=await request('/api/chat/resolve-file',{sessionId:id,path:(/^file:\/\//i.test(path)?decodeURIComponent(new URL(path).pathname).replace(/^\/([a-z]:\/)/i,'$1'):path)});if(!resolved.previewUrl)throw Error('无法预览文件');return resolved.previewUrl;}} url={s.browserUrls()[id]??''} onUrlChange={url=>s.browserUrls.set({...s.browserUrls(),[id]:url})}/></View></If><For each={s.panelVisible()&&!['workspace','browser'].includes(s.panel().active)?[s.panel().active]:[]}>{active=><View class="flex-1 min-h-0">
    <If when={isNew(active)||!active}><View class="px-6 py-6 gap-3"><Text class="text-lg font-semibold text-foreground">添加工具</Text><For each={panelTools}>{([key,label])=><Action label={label} onPress={()=>void s.run(()=>s.openPanel(key,undefined,isNew(active)))}/>}</For><Action label="浏览器" onPress={()=>void s.run(()=>s.openPanel('browser',undefined,isNew(active)))}/><For each={pluginViews()}>{view=><Action label={view.title} onPress={()=>void s.run(async()=>{
      const key='plugin-view:'+JSON.stringify([view.pluginId,view.viewId]);
      if(s.pluginTabs()[id]?.[key]?.url){await s.openPanel(key,undefined,isNew(active));return;}
      const panel=await request('/api/plugin-views',{action:'open',sessionId:id,pluginId:view.pluginId,viewId:view.viewId}) as PluginPanelEvent;
      if(s.sessionId()!==id||s.panel().active!==active){await request('/api/plugin-panel/close',panel);return;}
      s.pluginTabs.set({...s.pluginTabs(),[id]:{...s.pluginTabs()[id],[key]:panel}});
      await s.openPanel(key,undefined,isNew(active));
    })}/>}</For></View></If>
    <If when={isFile(active)&&!!s.filePreviews()[id]?.[active]}><FilePreview sessionId={id} file={s.filePreviews()[id][active]} onOpen={file=>void s.run(()=>s.openAttachment(file,id))} onOpenUrl={url=>void s.run(()=>s.openBrowser(url,id))}/></If>
    <If when={isPlugin(active)}><PluginSurface url={s.pluginTabs()[id]?.[active]?.url??''}/></If>
    <If when={isSlide(active)}><Presentation s={s} id={id} file={active.slice('slide:'.length)}/></If>
    <If when={active==='team'}><Team s={s}/></If>
    <If when={!!active&&active!=='team'&&active!=='workspace'&&active!=='browser'&&!isNew(active)&&!isFile(active)&&!isSlide(active)&&!isPlugin(active)}><Workbench s={s} page={active}/></If>
   </View>}</For></View>}</For>
  </View>
 </View>;
}

function CoursewareWorkspace(props:{s:Store;id:string}) {
 const workflow=signal<any>(null),readError=signal('');let stopped=false,timer:ReturnType<typeof setTimeout>;
 let refreshRevision=0;
 const refresh=async()=>{
  clearTimeout(timer);
  const revision=++refreshRevision;
  const current=()=>!stopped&&revision===refreshRevision;
  try{
   const result=await request('/api/workflow?id='+props.id);
   if(!current())return;
   const previous=workflow();
   if(JSON.stringify(previous?.plan)===JSON.stringify(result?.plan)&&previous?.plan)result.plan=previous.plan;
   if(JSON.stringify(previous)!==JSON.stringify(result))workflow.set(result);
   readError.set('');
  }catch(error){if(current())readError.set(String(error instanceof Error?error.message:error));}
  finally{if(current())timer=setTimeout(()=>void refresh(),2000);}
 };
 void refresh();cleanup(()=>{stopped=true;clearTimeout(timer);});
 const hasStory=()=>{
  const view=workflow(),task=view?.task;
  return !!view?.story?.draft&&(task?.storyFirst===true||
   (task?.storyFirst===undefined&&!task?.scriptPages?.length&&task?.taskType!=='import'&&(!task?.creation||task.creation.mode==='story')));
 };
 const hasScript=()=>{
  const task=workflow()?.task;
  return !!task?.scriptPages?.length&&(task.creation?.mode??'script')==='script';
 };
 const available=(key:string)=>key==='story'?hasStory():key==='script'?hasScript():true;
 const resolved=()=>{
  const view=workflow();
  const explicit=props.s.panel().workspaceView;
  if(explicit!=='auto')return available(explicit)?explicit:'workflow';
  if(hasStory()&&!view.task?.sourcePath&&view.story.approvedSha256!==view.story.sha256)return 'story';
  return view?.task?.taskType==='plain'?'presentation':view?.task?.sourcePath?'ppt':'workflow';
 };
 const showingEditor=()=>resolved()==='ppt';
 const selectView=(key:string)=>{
  const task=workflow()?.task;
  const view=key==='ppt'&&task?.taskType==='plain'&&!task.sourcePath?'auto':key;
  void props.s.run(()=>props.s.openPanel('workspace',view));
 };
 const navigation=()=><View class="flex-row shrink-0 items-center gap-0.5">
  <For each={workspaceViews.filter(([key])=>available(key))}>{([key,label])=>
   <Button accessibilityLabel={label} selected={resolved()===key||(key==='ppt'&&resolved()==='presentation')} onPress={()=>selectView(key)}
    class="h-8 shrink-0 flex-row items-center justify-center rounded-md px-2 selected:bg-secondary">
    <Text class="text-xs text-foreground">{label}</Text>
   </Button>
  }</For>
 </View>;
 return <View class="flex-1 min-h-0">
  <If when={!showingEditor()}><Scroll horizontal class="h-11 shrink-0 border-b border-border">
   <View class="h-full px-3 justify-center">{navigation()}</View>
  </Scroll></If>
  <If when={!!readError()}><Text class="p-3 text-xs text-destructive">{readError()}</Text></If>
  <If when={showingEditor()||props.s.hasOpenEditor()}>
   <View class="flex-1 min-h-0" style={{display:showingEditor()?'flex':'none'}}>
    <Workbench s={props.s} page="ppt" workflow={workflow} reloadWorkflow={refresh} navigation={navigation}/>
   </View>
  </If>
  <For each={showingEditor()?[]:[resolved()]}>{page=><Workbench s={props.s} page={page} workflow={workflow} reloadWorkflow={refresh}/>}</For>
 </View>;
}
