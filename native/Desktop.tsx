import {leafName} from '../renderer/vendor/apps/desktop/src/lib/chat-links';
import {handlePluginResult,PluginWindow,type PluginPanelEvent} from './PluginLauncher';
import app from '../nsh.json';
import {compareSessions,groupSessionsByTime,sortSidebarProjects} from './session-order';
import {Text,Input,fieldSurface} from './Typography';
import { cleanup, Clipboard, computed, effect, ErrorBoundary, colorScheme, Image, Scroll, signal, View, keymap, windowSize, lifecycle, platform, type InputRef, type ViewRef } from 'nsh';
import { Button, AlertDialog } from 'nsh/base';
import { Application, Menu, type MenuItem, currentWindow, isAvailable as desktopAvailable, titleBar } from 'nsh/desktop';
import {TaskDialog,type TaskRequest} from './TaskDialog';
import {ProjectDialog,type ProjectInput} from './ProjectDialog';
import {typography} from './Typography';
import {normalizeFontScale,resolveFontScale} from './origin/font-size';
import {shortcutPlatform} from './ShortcutSettings';
import {desktopShortcuts,nativeKeystroke,shortcutBinding} from './shortcuts';
import type {KeyboardShortcutId} from '../renderer/vendor/packages/shared/src/keyboard-shortcuts';
import {MAIN_PANE_MIN_WIDTH,WORK_PANEL_DEFAULT_WIDTH,WORK_PANEL_MIN_WIDTH,clampWorkPanelWidth,workPanelLayout,workPanelWidthForSidebarReopen} from './origin/work-panel-resize';
import {windowCaptionRight,windowTitleBarHeight} from './window-chrome';
import {nativeWebSearchTransport} from './origin/native-web-search-transport';
import {replacePastedSelection,insertComposerAttachments,modeCommand,Composer,type ComposerDraft,type PasteSelection} from './Composer';
import {HomeHero} from './HomeHero';
import {Onboarding} from './Onboarding';
import {OriginalIcon,type OriginalGlyph} from '../DeckWiseIcon';
import {labels,appLanguage,currentAppLocale,setAppLanguage} from './origin/labels';
import {SETTINGS_NAV,SETTINGS_NAV_GROUP_LABELS,searchSettings} from './origin/settings-search';
import { NativeChat,type TranscriptPosition } from '../NativeChat';
import logoLight from '../assets/deckwise-mark-light.png';
import logoDark from '../assets/deckwise-mark-dark.png';
import { For, Action, Empty, Form, Row, Section, DesktopDialog, type Field } from './ui';
import {taskTypeInfo} from './task-types';
import { request, rpc } from './api';
import { Settings } from './Settings';
import { checkAppUpdate, update, updateReady } from './app-update-state';
import {Projects} from './Projects';
import { Extensions } from './Extensions';
import { PluginLauncher } from './PluginLauncher';
import { Search } from './Search';
import { Workbench } from './Workbench';
import { CreativeWorkspace } from './Canvas';
import {assignTaskToTeam, createTeamDirectory, TeamSidebar} from './Team';
import {TeamOnlineEditor} from './TeamOnlineEditor';
import type {CoursewareGroup,CoursewareTeamProject} from '../renderer/vendor/packages/shared/src/courseware-contract';
import { WorkPanel, panelTools, workspaceViews } from './WorkPanel';
import { DeckWiseIcon } from '../DeckWiseIcon';
import type {FileTarget} from './AttachmentView';

export const settingsNavigation: [string,string,string][] = [
  ['settings-general','通用','设置'],['settings-ai','AI 偏好','设置'],['settings-shortcuts','快捷键','设置'],['settings-agent','模型与服务商','设置'],
  ['settings-import','导入','设置'],['settings-projects','项目设置','设置'],['settings-account','账户','设置'],['settings-about','关于','设置'],
  ['plugins','插件','扩展'],['skills','Skills','扩展'],['mcp','MCP','扩展'],['subagents','子 Agent','扩展'],['skill-market','Skill 市场','扩展'],['mcp-market','MCP 市场','扩展'],['launcher','插件启动器','扩展'],['plugin-market','插件市场','扩展'],
];
const translate=(key:string):string=>key.split('.').reduce((value:any,part)=>value?.[part],labels as any)??key;
const navIcons:Record<string,OriginalGlyph>={'settings-general':'IconSliders','settings-ai':'IconSparkles','settings-shortcuts':'IconKeyboard','settings-agent':'IconBot','settings-import':'IconDownload','settings-projects':'IconArchive','settings-account':'IconUser','settings-about':'IconInfo',plugins:'IconPlug',skills:'IconBookOpen',mcp:'IconServer',subagents:'IconBot','skill-market':'IconDownload','mcp-market':'IconServer',launcher:'IconPlug','plugin-market':'IconPlug'};
export const navigation:[string,string,string][]=[['home','首页','工作区'],['creative','创作','工作区'],['projects','项目','工作区'],['pulls','Pull Requests','工作区'],['scheduled','定时任务','工作区'],...settingsNavigation];
export type PanelTabCloseScope='others'|'right'|'all';
export type PanelContext={open:boolean;tabs:string[];active:string;workspaceView:string;maximized:boolean;filesTabSeen?:boolean};
function conversationTitle(title?:string) {
  const trimmed=(title??'').trim().toLowerCase();
  return !trimmed||['new task','new chat','新建任务','新对话'].includes(trimmed)?labels.chat.untitledTask:title!;
}
const emptyPanel=():PanelContext=>({open:false,tabs:[],active:'',workspaceView:'auto',maximized:false});
const isSettingsPage=(page:string)=>settingsNavigation.some(([key])=>key===page);
const sidebarWidth=275;
const sidebarProjects=(boot:any,sort:string)=>sortSidebarProjects(boot.projects,boot.sessions,boot.sessionSidebar,sort);
function createStore(onBootstrap:(value:any)=>boolean) {
  const boot=signal<any>({settings:{},projects:[],groups:[],sessions:[],providers:[],auth:{status:'signedOut'}});
  const teamIdentity=computed(()=>{
    const auth=boot().auth;
    return auth?.status==='authenticated'?`${auth.profile?.tenantId}:${auth.profile?.userId}`:'';
  });
  const billingBalance=signal<{balancePoints:number;asOf:string;stale:boolean}|null>(null);
  const billingBalanceUnavailable=signal(false);
  let refreshBillingBalance=()=>{};
  effect(()=>{
    const identity=teamIdentity();
    billingBalance.set(null);
    billingBalanceUnavailable.set(false);
    if(!identity)return;
    let active=true,pending=false;
    const refresh=async()=>{
      if(!active||pending)return;
      pending=true;
      try{
        const balance=await request('/api/billing/balance');
        if(active){
          billingBalance.set({...balance,stale:false});
          billingBalanceUnavailable.set(false);
        }
      }catch{
        if(active){
          const last=billingBalance();
          if(last)billingBalance.set({...last,stale:true});
          billingBalanceUnavailable.set(true);
        }
      }finally{pending=false;}
    };
    refreshBillingBalance=refresh;
    void refresh();
    const timer=setInterval(refresh,45000);
    return ()=>{
      active=false;
      refreshBillingBalance=()=>{};
      clearInterval(timer);
    };
  });
  const teams=createTeamDirectory(teamIdentity);
  const teamProject=signal<CoursewareTeamProject|null>(null);
  effect(()=>{teamIdentity();teamProject.set(null);});
  const openTeamProject=(project:CoursewareTeamProject)=>{
    if(teamIdentity())teamProject.set(project);
  };
  const jumpTarget=signal<{sessionId:string;id:string}|null>(null);
  const openedPresentationRequests=new Set<string>(),openedBrowserRequests=new Set<string>(),openedWorkflowReviews=new Set<string>();
  const page=signal('home'),sessionId=signal(''),error=signal(''),notice=signal(''),connected=signal(false),placeholderIndex=signal(0);
  const toasts=signal<{id:number;message:string;level:string}[]>([]);let toastId=0;const toastTimers=new Map<number,{timer?:ReturnType<typeof setTimeout>;remaining:number;started:number}>();
  const dismissToast=(id:number)=>{clearTimeout(toastTimers.get(id)?.timer);toastTimers.delete(id);toasts.set(toasts().filter(item=>item.id!==id));};
  const pauseToast=(id:number)=>{const entry=toastTimers.get(id);if(!entry?.timer)return;clearTimeout(entry.timer);entry.timer=undefined;entry.remaining=Math.max(0,entry.remaining-(Date.now()-entry.started));};
  const resumeToast=(id:number)=>{const entry=toastTimers.get(id);if(!entry||entry.timer)return;entry.started=Date.now();entry.timer=setTimeout(()=>dismissToast(id),entry.remaining);};
  const showToast=(message:string,level='info')=>{for(const item of toasts())if(item.message===message&&item.level===level)dismissToast(item.id);const id=++toastId;const next=[...toasts(),{id,message,level}];while(next.length>4){const removed=next.shift()!;clearTimeout(toastTimers.get(removed.id)?.timer);toastTimers.delete(removed.id);}toasts.set(next);toastTimers.set(id,{remaining:level==='error'?8000:4000,started:0});resumeToast(id);};
  cleanup(()=>{for(const entry of toastTimers.values())clearTimeout(entry.timer);});
  let placeholderSession='';
  effect(()=>{const current=page()==='conversation'?sessionId():'';if(!current){placeholderSession='';placeholderIndex.set(0);}else if(placeholderSession!==current){if(placeholderSession)placeholderIndex.set((placeholderIndex()+1)%3);placeholderSession=current;}});
  let composer:InputRef|undefined;
  const setComposer=(ref?:InputRef)=>{composer=ref;};
  const focusComposer=(position?:number)=>{composer?.focus();if(position!==undefined)composer?.setSelection(position);};
  const taskDialog=signal<TaskRequest|null>(null);
  const projectDialog=signal<{onCreated?:(path:string)=>void;source?:ProjectInput['source']}|null>(null);
  const shortcutRecording=signal(false);
  const sessionSort=signal('recent'),workPanelWidth=signal(WORK_PANEL_DEFAULT_WIDTH);
  let widthWrites:Promise<unknown>=Promise.resolve();
  const saveWorkPanelWidth=()=>{const width=Math.max(1,Math.round(workPanelWidth()));widthWrites=widthWrites.catch(()=>{}).then(()=>request('/api/work-panel/width',{width})).catch(cause=>{error.set(cause instanceof Error?cause.message:String(cause));});};
  const searchOpen=signal(false),sidebarOpen=signal(true),panels=signal<Record<string,PanelContext>>({}),drafts=new Map<string,ComposerDraft>(),transcriptPositions=new Map<string,TranscriptPosition>(),compactions=signal<Record<string,number>>({});
  const draftClearers=new Map<string,(text:string)=>void>();
  const draftImporters=new Map<string,(files:any[])=>void>();
  const importDraftFiles=(id:string,files:any[])=>{
    const attach=draftImporters.get(id);
    if(attach)attach(files);
    else drafts.set(id,insertComposerAttachments(drafts.get(id)??{text:'',attachments:[]},files));
  };
  const clearCompletedDraft=(id:string,text:string)=>{const clear=draftClearers.get(id);if(clear){clear(text);return;}const saved=drafts.get(id);if(saved?.text.trim()===text)drafts.set(id,{...saved,text:''});};
  const setCompaction=(id:string,taskId:number)=>{const next={...compactions()};if(taskId)next[id]=taskId;else delete next[id];compactions.set(next);};
  const directoryDrops=signal<Record<string,string[]>>({}),selectedProject=signal('');
  let workspaceRevision=0;
  const setSelectedProject=(path:string)=>{workspaceRevision++;selectedProject.set(path);};
  const setDirectoryDrop=(owner:string,paths:string[])=>directoryDrops.set({...directoryDrops(),[owner]:paths});
  const homeDraft=signal<ComposerDraft>({text:'',attachments:[]}),homeConfiguration=signal<any>({});
  const editorStatus=signal<any>({});
  const reviewingCovers=signal<string[]>([]);
  const runningSessions=signal<Record<string,boolean>>({}),permissionSessions=signal<Record<string,boolean>>({}),sessionOutcomes=signal<Record<string,any>>({});
  const teachingRefresh=signal<Record<string,string>>({});
  const importingCourseware=signal('');
  const importCourseware=async(id:string,portable=false)=>{
    if(importingCourseware()||sessionId()!==id||runningSessions()[id])return;
    importingCourseware.set(id);
    try{
      if(portable){
        const result=await request('/api/import/portable',{sessionId:id});
        if(result.canceled)return;
        teachingRefresh.set({...teachingRefresh(),[id]:`import:${result.jobId}`});
        if(sessionId()===id)notice.set(`已恢复 ${result.pages} 页课件`);
        return;
      }
      const selected=await request('/api/composer/pick',{});
      if(selected.canceled||!selected.token||sessionId()!==id||runningSessions()[id])return;
      const {files}=await request('/api/composer/import',{sessionId:id,token:selected.token});
      if(files.length!==1||!/\.pptx$/i.test(files[0].name))throw Error('请选择一个 PPTX 文件');
      if(sessionId()!==id||runningSessions()[id])return;
      const {jobId}=await request('/api/import',{sessionId:id,path:files[0].path});
      if(sessionId()===id)notice.set('正在解析课件…');
      const deadline=Date.now()+120000;
      let status=await request('/api/import/status',{jobId});
      while(status.status==='RUNNING'){
        if(Date.now()>deadline)throw Error('解析超时，请刷新状态');
        await new Promise(resolve=>setTimeout(resolve,250));
        status=await request('/api/import/status',{jobId});
      }
      if(status.status!=='SUCCEEDED')throw Error(status.message??'课件解析失败');
      await request('/api/import/open',{sessionId:id,jobId});
      teachingRefresh.set({...teachingRefresh(),[id]:`import:${jobId}`});
      if(sessionId()===id)notice.set(`已导入并解析 ${status.pages} 页课件`);
    }finally{importingCourseware.set('');}
  };
  const candidateTarget=signal<{sessionId:string;candidateId:string}|null>(null);
  const resolvedCandidates=signal<Record<string,string[]>>({});
  const filePreviews=signal<Record<string,Record<string,FileTarget>>>({});
  const browserUrls=signal<Record<string,string>>({});
  const pluginWindow=signal<PluginPanelEvent|null>(null);
  const pluginTabs=signal<Record<string,Record<string,PluginPanelEvent>>>({});
  const editor=signal<{sessionId:string;url:string;hostInstance?:string;nativeWebview?:{available:boolean;reason?:string}}|null>(null);
  const editorOpening=signal<Promise<any>|undefined>(undefined);
  const hasOpenEditor=()=>!!editorOpening()||editor()?.sessionId===sessionId();
  const panel=()=>panels()[sessionId()]??emptyPanel();
  const panelVisible=()=>panel().open&&
    (page()==='conversation'||panel().active==='team'&&!isSettingsPage(page()));
  const compactPanel=()=>panelVisible()&&windowSize().width<MAIN_PANE_MIN_WIDTH+WORK_PANEL_MIN_WIDTH;
  const panelExpanded=()=>compactPanel()||panel().maximized;
  const panelLayout=()=>workPanelLayout({
    containerWidth:windowSize().width,sidebarWidth,
    sidebarCollapsed:compactPanel()||!sidebarOpen(),requestedPanelWidth:workPanelWidth(),maximized:panelExpanded(),
  });
  const toggleSidebar=()=>{
    if(compactPanel()){
      void run(async()=>{await closePanel();sidebarOpen.set(true);});
      return;
    }
    if(!sidebarOpen()&&panelVisible()&&!panel().maximized){
      const nextWidth=workPanelWidthForSidebarReopen({containerWidth:windowSize().width,sidebarWidth,currentPanelWidth:workPanelWidth()});
      if(nextWidth<WORK_PANEL_MIN_WIDTH){
        void run(async()=>{await closePanel();sidebarOpen.set(true);});
        return;
      }
      if(nextWidth!==workPanelWidth()){workPanelWidth.set(nextWidth);saveWorkPanelWidth();}
    }
    sidebarOpen.set(!sidebarOpen());
  };
  const updatePanel=(patch:Partial<PanelContext>)=>panels.set({...panels(),[sessionId()]:{...panel(),...patch}});
  const openEditor=async(id:string)=>{
    if(editor()?.sessionId===id&&editor()?.hostInstance===boot().hostInstance)return editor();
    editorStatus.set({});
    if(!editorOpening()){
      const hostInstance=boot().hostInstance;
      editorOpening.set(request('/api/editor/open',{sessionId:id,theme:colorScheme(),locale:currentAppLocale()}).then(result=>{
        if(hostInstance!==boot().hostInstance)throw Error('业务 Host 已重启，请重新连接课件');
        editor.set({sessionId:id,url:result.url,hostInstance,nativeWebview:result.nativeWebview});
        return editor();
      }).finally(()=>editorOpening.set(undefined)));
    }
    return editorOpening();
  };
  const closeEditor=async()=>{await editorOpening();if(editor()){await request('/api/editor/close',{sessionId:editor()!.sessionId,save:true});editor.set(null);}};
  let navigation:Promise<unknown>=Promise.resolve(),navigationRevision=0;
  const transition=(action:()=>Promise<void>)=>{navigationRevision++;const next=navigation.then(action);navigation=next.catch(()=>{});return next;};
  const modal=signal<Omit<Parameters<typeof Form>[0],'onClose'>|null>(null);
  let beforeLeave:(()=>Promise<void>)|undefined;
  const setBeforeLeave=(handler?:()=>Promise<void>)=>{beforeLeave=handler;};
  const saveBeforeLeaving=async(keepEditor=false)=>{
    await beforeLeave?.();
    if(!keepEditor)await closeEditor();
  };
  const prepareQuit=()=>transition(saveBeforeLeaving);
  const setLanguage=(language:string)=>transition(async()=>{
    if(appLanguage(language,boot().systemLanguage)!==currentAppLocale())await closeEditor();
    await rpc('settings.set',{language});
    await reload();
  });
  const leave=async(keepEditor=false)=>{
    await saveBeforeLeaving(keepEditor);
    const id=lifecycle()==='active'&&page()==='conversation'?sessionId():'';
    if(id)try{
      const status=(await request('/api/chat/sidebar-status'))[id],latest=status?.latest,read=boot().sessionSidebar?.sessions?.[id]?.readOutcome;
      if(latest&&!status.running&&(latest.id!==read?.id||latest.conversationId!==read?.conversationId)){
        const sessionSidebar=await request('/api/session/sidebar',{id,key:'readOutcome',value:latest});boot.set({...boot(),sessionSidebar});
      }
    }catch{}
  };
  let sortLoaded=false;
  const reload=async(initial?:any)=>{
    const revision=workspaceRevision,value=initial??await request('/api/bootstrap');
    if(!onBootstrap(value))return;
    if(!sortLoaded){
      if(['recent','oldest','name','created'].includes(value.sessionSort))sessionSort.set(value.sessionSort);
      if(Number.isSafeInteger(value.workPanelWidth)&&value.workPanelWidth>=1)workPanelWidth.set(clampWorkPanelWidth(value.workPanelWidth));
      sortLoaded=true;
    }
    if('workspace' in value&&revision===workspaceRevision)setSelectedProject(value.workspace?.path??'');
    boot.set(value);setAppLanguage(value.settings?.language,value.systemLanguage);typography.set(value.settings);connected.set(true);
  };
  const logout=()=>transition(async()=>{
    await saveBeforeLeaving();
    const auth=await request('/api/auth/logout',{});
    onBootstrap({...boot(),auth});
  });
  const run=async(action:()=>Promise<unknown>)=>{error.set('');notice.set('');try{await action();}catch(cause){error.set(cause instanceof Error?cause.message:String(cause));}};
  const stoppingSessions=new Map<string,Promise<any>>();
  const stopSession=(id:string)=>{const pending=stoppingSessions.get(id);if(pending)return pending;const operation=request('/api/chat/stop',{sessionId:id}).finally(()=>{if(stoppingSessions.get(id)===operation)stoppingSessions.delete(id);});stoppingSessions.set(id,operation);return operation;};
  const edit=(title:string,fields:Field[],onSave:(value:any)=>Promise<void>,description?:string)=>modal.set({title,fields,onSave,description});
  const trail=[{page:'home',id:''}];
  let trailIndex=0;
  const showPage=(next:string,remember=true)=>{
    page.set(next);
    if(!remember)return;
    const entry={page:next,id:sessionId()};
    const previous=trail[trailIndex];
    if(previous.page===entry.page&&previous.id===entry.id)return;
    trail.splice(trailIndex+1,trail.length,entry);
    if(trail.length>100)trail.shift();
    trailIndex=trail.length-1;
  };
  const selectInsideTransition=async(id:string,alreadyLeft=false,remember=true)=>{
    let inheritFiles=false;
    if(sessionId()!==id){
      if(!alreadyLeft)await leave();
      const sessions=boot().sessions, item=sessions.find((value:any)=>value.id===id);
      if(item?.projectPath){
        inheritFiles=panel().tabs.includes('files')&&sessions.some((value:any)=>value.id===sessionId()&&value.projectPath===item.projectPath);
        await rpc('workspace.set',{path:item.projectPath});setSelectedProject(item.projectPath);
      }
      sessionId.set(id);
    }
    showPage('conversation',remember);searchOpen.set(false);
    if(!panels()[id]){const result=await rpc('courseware.task.get',{sessionId:id});if(result.task)updatePanel({open:true,tabs:['workspace'],active:'workspace'});}
    if(inheritFiles&&!panel().filesTabSeen)updatePanel({tabs:[...panel().tabs,'files'],filesTabSeen:true});
  };
  const select=(id:string)=>transition(()=>selectInsideTransition(id));
  const openPanel=(kind='workspace',view?:string,replaceNew=false,autoEditorSession?:string)=>{
    const canAutoOpen=()=>sessionId()===autoEditorSession&&panel().open&&panel().active==='workspace'&&panel().workspaceView==='auto';
    let intent:number;
    const operation=transition(async()=>{
    if(autoEditorSession&&(intent!==navigationRevision||!canAutoOpen()))return;
    if(!sessionId()&&kind!=='team')throw Error('请先选择一个课件任务');
    if(panel().active!==kind||(view&&panel().workspaceView!==view))await leave(!replaceNew||panel().active!=='workspace');
    if(autoEditorSession&&(intent!==navigationRevision||!canAutoOpen()))return;
    const tabs=[...panel().tabs],source=replaceNew?tabs.indexOf(panel().active):-1;
    if(source>=0){if(tabs.includes(kind))tabs.splice(source,1);else tabs[source]=kind;}
    else if(!tabs.includes(kind)){
      const workspace=tabs.indexOf('workspace');
      if(kind==='team'&&workspace>=0)tabs.splice(workspace+1,0,kind);
      else tabs.push(kind);
    }
    updatePanel({open:true,active:kind,tabs,...(kind==='files'?{filesTabSeen:true}:{}),...(view?{workspaceView:view}:{})});
    if(kind!=='team')showPage('conversation');
    });
    intent=navigationRevision;
    return operation;
  };
  const closePanel=(tab?:string,scope?:PanelTabCloseScope,expectedSessionId?:string)=>transition(async()=>{
    const id=sessionId();
    if(expectedSessionId!==undefined&&id!==expectedSessionId)return;
    if(!tab){await leave();updatePanel({open:false,maximized:false});return;}
    const current=panel(),index=current.tabs.indexOf(tab);
    if(index<0)return;
    const closing=current.tabs.filter((value,i)=>scope==='all'||(scope==='others'?value!==tab:scope==='right'?i>index:value===tab));
    if(!closing.length)return;
    if(closing.includes(current.active)||closing.includes('workspace'))await leave(!closing.includes('workspace'));
    const tabs=current.tabs.filter(value=>!closing.includes(value));
    const active=tabs.includes(current.active)?current.active:
      scope==='others'?tab:scope==='right'?tab:(tabs[Math.min(index,tabs.length-1)]??'');
    updatePanel({tabs,active});
    const plugins={...pluginTabs()[id]},files={...filePreviews()[id]},releases=[];
    for(const key of closing){
      if(plugins[key]?.url)releases.push(request('/api/plugin-panel/close',plugins[key]));
      delete plugins[key];delete files[key];
    }
    if(closing.some(key=>key.startsWith('plugin-view:')))pluginTabs.set({...pluginTabs(),[id]:plugins});
    if(closing.some(key=>key.startsWith('file-preview:')))filePreviews.set({...filePreviews(),[id]:files});
    await Promise.all(releases);
  });
  const openAttachment=(file:FileTarget,id:string)=>transition(async()=>{
    if(sessionId()!==id)throw Error('会话已切换，请在原会话打开附件');
    await leave(true);
    const segments:string[]=[],path=file.path.replace(/\\/g,'/'),absolute=path.startsWith('/');
    for(const part of path.split('/')){if(!part||part==='.')continue;if(part==='..'){if(segments.length&&segments.at(-1)!=='..')segments.pop();else if(!absolute)segments.push(part);}else segments.push(part);}
    const tab='file-preview:'+(absolute?'/':'')+segments.join('/');
    filePreviews.set({...filePreviews(),[id]:{...filePreviews()[id],[tab]:file}});
    updatePanel({open:true,active:tab,tabs:panel().tabs.includes(tab)?panel().tabs:[...panel().tabs,tab]});showPage('conversation');
  });
  const openBrowser=(url:string,id:string)=>transition(async()=>{
    if(sessionId()!==id)throw Error('会话已切换，请在原会话打开链接');
    if(!/^https?:\/\/\S+$/i.test(url))throw Error('无效网址');
    await leave(true);browserUrls.set({...browserUrls(),[id]:url});
    updatePanel({open:true,active:'browser',tabs:panel().tabs.includes('browser')?panel().tabs:[...panel().tabs,'browser']});showPage('conversation');
  });
  let fileReferenceRequest=Promise.resolve();
  const openChatFileRef=(file:FileTarget,id:string)=>{const next=fileReferenceRequest.catch(()=>{}).then(async()=>{const resolved=await request('/api/chat/resolve-file',{sessionId:id,path:file.path});if(resolved.previewUrl)await openBrowser(resolved.previewUrl,id);else await openAttachment(resolved,id);});fileReferenceRequest=next;return next;};
  const back=()=>{showPage(sessionId()?'conversation':'home');};
  const navigateHistory=(direction:-1|1)=>transition(async()=>{
    let targetIndex=trailIndex+direction,target=trail[targetIndex];
    while(target?.id&&!boot().sessions.some((value:any)=>value.id===target.id)){
      trail.splice(targetIndex,1);
      if(direction===-1)trailIndex--;
      targetIndex=trailIndex+direction;target=trail[targetIndex];
    }
    if(!target)return;
    const keepEditor=hasOpenEditor()&&target.id===sessionId()&&(target.page==='conversation'||isSettingsPage(target.page));
    await leave(keepEditor);
    if(!keepEditor&&page()==='conversation'&&panel().maximized)updatePanel({maximized:false});
    if(target.id&&target.page==='conversation')await selectInsideTransition(target.id,true,false);
    else{sessionId.set(target.id);showPage(target.page,false);}
    trailIndex=targetIndex;
  });
  const setSessionSidebar=async(key:string,value:boolean,id?:string)=>{
    await transition(async()=>{
      if(key==='archived'&&value&&id===sessionId()){
        const current=boot().sessions.find((item:any)=>item.id===id);
        const candidates=boot().sessions.filter((item:any)=>item.id!==id&&item.projectPath===current?.projectPath&&!boot().sessionSidebar?.sessions?.[item.id]?.archived).sort((a:any,b:any)=>Number(!!boot().sessionSidebar?.sessions?.[b.id]?.pinned)-Number(!!boot().sessionSidebar?.sessions?.[a.id]?.pinned)||compareSessions(a,b,sessionSort()));
        let next=candidates[0],alreadyLeft=false;
        if(!next){
          if(!current?.projectPath)throw Error('当前任务没有项目，无法创建替代任务');
          await leave();alreadyLeft=true;
          const result=await request('/api/session/create',{projectPath:current.projectPath,conversationOnly:true});next=result.session;
          await reload();
        }
        await selectInsideTransition(next.id,alreadyLeft);
      }
      const sessionSidebar=await request('/api/session/sidebar',{...(id?{id}:{}),key,value});boot.set({...boot(),sessionSidebar});
    });
  };
  const renameTask=(id:string)=>edit('重命名任务',[{id:'title',label:'任务名称',value:boot().sessions.find((item:any)=>item.id===id)?.title,required:true}],async value=>{await rpc('session.rename',{id,title:value.title});await reload();});
  const deleteTask=(id:string)=>transition(async()=>{
    if(sessionId()===id)await leave();
    await rpc('session.delete',{id});drafts.delete(id);setCompaction(id,0);const retainedDrops={...directoryDrops()};delete retainedDrops[id];directoryDrops.set(retainedDrops);
    const retained={...panels()};delete retained[id];panels.set(retained);
    const files={...filePreviews()};delete files[id];filePreviews.set(files);const urls={...browserUrls()};delete urls[id];browserUrls.set(urls);
    if(sessionId()===id){sessionId.set('');if(page()==='conversation')showPage('home');}
    transcriptPositions.delete(id);
  });
  const remove=async(title:string,action:()=>Promise<unknown>)=>{const result=await AlertDialog.show({title,description:'此操作将移除所选记录。',actions:[{id:'cancel',label:'取消',role:'cancel'},{id:'remove',label:'删除',role:'destructive'}]});if(result.action==='remove')await run(async()=>{await action();await reload();});};
  const openProject=(path:string)=>transition(async()=>{await leave();await request('/api/project/open',{path});await reload();setSelectedProject(path);sessionId.set('');showPage('home');});
  const archiveProject=(path:string,archived:boolean)=>transition(async()=>{
    const active=selectedProject()===path||boot().sessions.find((item:any)=>item.id===sessionId())?.projectPath===path;
    if(archived&&active){
      await leave();const next=sidebarProjects(boot(),sessionSort()).find((project:any)=>project.path!==path&&!boot().sessionSidebar?.projects?.[project.path]?.archived);
      if(next){await rpc('workspace.set',{path:next.path});setSelectedProject(next.path);}else{await rpc('workspace.clear',{});setSelectedProject('');}
      sessionId.set('');showPage('home');
    }
    const sessionSidebar=await request('/api/session/sidebar',{projectPath:path,key:'archived',value:archived});boot.set({...boot(),sessionSidebar});
  });
  const createProject=(value:ProjectInput)=>transition(async()=>{
    const pending=projectDialog();
    await leave();const {project}=await request('/api/project/create',value);await reload();
    setSelectedProject(project.path);sessionId.set('');showPage('home');projectDialog.set(null);pending?.onCreated?.(project.path);
  });
  const newProject=(source?:ProjectInput['source'],onCreated?:(path:string)=>void)=>{
    if(!projectDialog()&&!taskDialog()&&!modal())projectDialog.set({source,onCreated});
  };
  const reusableSession=async(projectPath:string,nonemptyId?:string)=>{
    const latest=boot().sessions.filter((item:any)=>item.projectPath===projectPath&&!boot().sessionSidebar?.sessions?.[item.id]?.archived).sort((a:any,b:any)=>(Date.parse(b.updatedAt)||0)-(Date.parse(a.updatedAt)||0)||b.id.localeCompare(a.id))[0];
    if(latest?.messageCount!==0||latest.id===nonemptyId||runningSessions()[latest.id])return undefined;
    const state=await request('/api/chat/state?id='+encodeURIComponent(latest.id));
    return state.busy===false&&Array.isArray(state.entries)&&state.entries.length===0&&(!Array.isArray(state.queued)||state.queued.length===0)?latest.id:undefined;
  };
  const pendingNewSessions=new Map<string,{revision:number;operation:Promise<void>}>();
  const newSession=(requestedPath?:string)=>{
    const projectPath=requestedPath||selectedProject();if(!projectPath){newProject();return Promise.resolve();}
    const pending=pendingNewSessions.get(projectPath);if(pending?.revision===navigationRevision)return pending.operation;
    let intent=0;const operation=transition(async()=>{
      const reusable=await reusableSession(projectPath);
      if(intent!==navigationRevision)return;
      if(reusable)await selectInsideTransition(reusable);
      else{await leave();if(intent!==navigationRevision)return;const result=await request('/api/session/create',{projectPath,conversationOnly:true,activateWorkspace:false});if(intent!==navigationRevision){if(!boot().sessions.some((item:any)=>item.id===result.session.id))boot.set({...boot(),sessions:[...boot().sessions,result.session]});return;}await reload();if(intent!==navigationRevision)return;await selectInsideTransition(result.session.id,true);}
      const id=sessionId();setTimeout(()=>{if(page()==='conversation'&&sessionId()===id)focusComposer();},0);
    }).finally(()=>{if(pendingNewSessions.get(projectPath)?.operation===operation)pendingNewSessions.delete(projectPath);});
    intent=navigationRevision;pendingNewSessions.set(projectPath,{revision:intent,operation});return operation;
  };
  const createTask=(input:any,brief='')=>{
    let intent:number;
    const operation=transition(async()=>{
      await leave();
      if(intent!==navigationRevision)return;
      const {session}=await request('/api/session/create',{...input,activateWorkspace:false});
      const id=session.id;
      drafts.set(id,{text:brief,attachments:[]});
      boot.set({...boot(),sessions:[...boot().sessions.filter((item:any)=>item.id!==id),session]});
      if(intent!==navigationRevision)return;
      await run(()=>selectInsideTransition(id,true));
      setTimeout(()=>{if(page()==='conversation'&&sessionId()===id)focusComposer(brief.length);},0);
    });
    intent=navigationRevision;
    return operation;
  };
  const newTask=(projectPath?:string,taskType:TaskRequest['taskType']='plain',quickstart='')=>{
    if(taskDialog()||modal()||projectDialog())return;
    searchOpen.set(false);
    if(page()==='conversation'&&panel().maximized)updatePanel({maximized:false});
    const target=projectPath||selectedProject();
    if(!target&&!boot().projects.some((project:any)=>!boot().sessionSidebar?.projects?.[project.path]?.archived)){
      projectDialog.set({source:'empty',onCreated:path=>taskDialog.set({projectPath:path,taskType,quickstart})});return;
    }
    taskDialog.set({projectPath:target??'',taskType,quickstart});
  };
  const go=(value:string)=>{
    if(value==='search'){searchOpen.set(true);return;}
    if(value==='conversation'&&page()==='conversation'){
      if(compactPanel())void run(async()=>{await closePanel();focusComposer();});
      else{updatePanel({maximized:false});focusComposer();}
      return;
    }
    if(value==='teaching'||workspaceViews.some(([key])=>key===value)){void run(()=>openPanel('workspace',value));return;}
    if(panelTools.some(([key])=>key===value)){void run(()=>openPanel(value));return;}
    if(value!==page())void run(()=>transition(async()=>{
      const keepEditor=hasOpenEditor()&&isSettingsPage(value);
      await leave(keepEditor);
      if(!keepEditor&&page()==='conversation'&&panel().maximized)updatePanel({maximized:false});
      showPage(value);
    }));
  };
  return {logout,setLanguage,billingBalance,billingBalanceUnavailable,refreshBillingBalance:()=>refreshBillingBalance(),teams,teamProject,teamIdentity,openTeamProject,pluginWindow,pluginTabs,openedPresentationRequests,openedBrowserRequests,openedWorkflowReviews,jumpTarget,go,boot,page,sessionId,placeholderIndex,error,notice,toasts,showToast,dismissToast,pauseToast,resumeToast,connected,modal,reload,run,stopSession,edit,select,remove,newProject,projectDialog,createProject,newSession,reusableSession,newTask,prepareQuit,setBeforeLeave,searchOpen,sidebarOpen,panel,panelVisible,compactPanel,panelExpanded,panelLayout,updatePanel,openPanel,closePanel,openAttachment,openChatFileRef,filePreviews,openBrowser,browserUrls,back,navigateHistory,drafts,transcriptPositions,draftClearers,draftImporters,importDraftFiles,clearCompletedDraft,compactions,setCompaction,editor,openEditor,hasOpenEditor,editorStatus,reviewingCovers,runningSessions,permissionSessions,sessionOutcomes,teachingRefresh,importingCourseware,importCourseware,candidateTarget,resolvedCandidates,setComposer,focusComposer,renameTask,deleteTask,setSessionSidebar,taskDialog,createTask,sessionSort,workPanelWidth,saveWorkPanelWidth,toggleSidebar,homeDraft,homeConfiguration,directoryDrops,setDirectoryDrop,openProject,selectedProject,archiveProject,shortcutRecording};
}
export type Store=ReturnType<typeof createStore>;

export function NativeDesktop(props:{initial:any;onBootstrap:(value:any)=>boolean;registerClose:(close?:()=>void)=>void}) {
  const mainWindow=currentWindow();
  const s=createStore(props.onBootstrap);let stopped=false;let timer:ReturnType<typeof setTimeout>;
  const inSettings=()=>isSettingsPage(s.page());
  const conversationCaptionInset=()=>{
    const right=windowCaptionRight();
    return right&&s.panelVisible()?Math.max(0,right-s.panelLayout().panelWidth):right;
  };
  let quitting=false;
  const quit = () => {
    if(quitting)return;
    quitting=true;
    mainWindow.focus();
    void s.run(async()=>{
      try{
        if(updateReady()&&(s.importingCourseware()||Object.values(s.runningSessions()).some(Boolean))){
          throw Error('请等待正在运行的课件任务结束，再退出安装更新');
        }
        await s.prepareQuit();
        if(updateReady())await request('/api/app/desktop-update',{action:'prepare'});
        Application.quit();
      }
      finally{quitting=false;}
    });
  };
  if (desktopAvailable) {
    mainWindow.set({title:'DeckWise Next',titleBar:{style:'hidden',height:windowTitleBarHeight}});
    cleanup(Application.on('quitRequest',quit));
    props.registerClose(()=>{
      if((platform.os==='windows'&&updateReady())||(platform.os!=='macos'&&s.boot().settings.closeBehavior==='quit'))quit();
      else mainWindow.hide();
    });
    cleanup(()=>props.registerClose());
  }
  const modalOpen=()=>Boolean(s.searchOpen()||s.taskDialog()||s.modal()||s.projectDialog()||s.pluginWindow()||s.teamProject());
  const openProject=()=>void s.run(async()=>{
    const {folders}=await request('/api/project/pick-folders',{multiple:false});
    if(folders?.[0])await s.openProject(folders[0]);
  });
  const zoom=(increment:number)=>void s.run(async()=>{
    const current=resolveFontScale(s.boot().settings);
    const fontScale=increment===0?1:normalizeFontScale(current+increment);
    await rpc('settings.set',{fontScale});await s.reload();
  });
  const shortcuts:Partial<Record<KeyboardShortcutId,()=>void>>={
    navigateBack:()=>void s.run(()=>s.navigateHistory(-1)),navigateForward:()=>void s.run(()=>s.navigateHistory(1)),
    newTask:()=>s.newTask(),openProject,openSettings:()=>s.go('settings-general'),openSearch:()=>s.go('search'),openCommandPalette:()=>s.go('search'),
    toggleSidebar:s.toggleSidebar,openWorkPanel:()=>{if(s.sessionId()&&s.page()==='conversation')void s.run(()=>s.panel().open?s.closePanel():s.openPanel(s.panel().active||'workspace'));},
    abort:()=>{const id=s.sessionId();if(id&&s.runningSessions()[id])void s.run(()=>s.stopSession(id));},
    resetZoom:()=>zoom(0),zoomIn:()=>zoom(0.1),zoomOut:()=>zoom(-0.1),toggleFullScreen:()=>mainWindow.setMode(mainWindow.state()?.mode==='fullScreen'?'normal':'fullScreen'),
  };
  const activeKeys=computed(()=>JSON.stringify(s.boot().settings.keybindings??{}));
  effect(()=>{
    if(s.shortcutRecording())return;
    const saved=JSON.parse(activeKeys()),unbind:(()=>void)[]=[];
    for(const {id} of desktopShortcuts){
      const handler=shortcuts[id],binding=shortcutBinding(id,saved,shortcutPlatform);
      if(!handler||!binding)continue;
      const run=()=>{if(!modalOpen())handler();};
      try{
        unbind.push(keymap.bind(nativeKeystroke(binding),run,{when:'always'}));
        if(binding.endsWith('+Equal')&&!binding.includes('+Shift+'))unbind.push(keymap.bind(nativeKeystroke(binding.replace('+Equal','+Shift+Equal')),run,{when:'always'}));
      }catch{/* The window manager owns its standard full-screen shortcut. */}
    }
    return ()=>unbind.forEach(remove=>remove());
  });
  if(desktopAvailable&&platform.os==='macos'){
    const item=labels.menu;
    const go=(page:string)=>()=>{if(!modalOpen())s.go(page);};
    Menu.setApplicationMenu([
      {label:'DeckWise Next',submenu:[{role:'about'},{label:item.settings,onSelect:go('settings-general')},{type:'separator'},{role:'hide'},{role:'hideOthers'},{role:'showAll'},{type:'separator'},{role:'quit'}]},
      {label:item.file,submenu:[{label:item.newTask,onSelect:()=>{if(!modalOpen())s.newTask();}},{label:item.openProject,onSelect:openProject},{role:'close'}]},
      {label:item.edit,submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},
      {label:item.view,submenu:[{label:item.search,onSelect:go('search')},{label:item.toggleSidebar,onSelect:s.toggleSidebar},{role:'toggleFullScreen'}]},
      {label:item.window,submenu:[{role:'minimize'},{role:'zoom'}]},
      {label:item.help,submenu:[{label:'版本说明',onSelect:go('releases')}]},
    ]);
    cleanup(()=>Menu.setApplicationMenu(null));
  }
  const connectionError=signal('');
  const visibleError=()=>s.connected()?s.error():connectionError()||s.error();
  const connect=async()=>{
    try{
      await s.reload();
    }catch(cause){
      if(!stopped){
        connectionError.set(`业务 Host 未连接：${cause instanceof Error?cause.message:String(cause)}`);
        s.connected.set(false);
      }
    }
    if(!stopped)timer=setTimeout(()=>void connect(),10000);
  };
  let statusTimer:ReturnType<typeof setTimeout>;
  let clipboardTimer:ReturnType<typeof setTimeout>;
  let pluginEventsTimer:ReturnType<typeof setTimeout>;
  const pollPluginEvents=async()=>{try{const result=await request('/api/plugin-events');if(!stopped&&result.events?.length)handlePluginResult(s,result);}catch{}finally{if(!stopped)pluginEventsTimer=setTimeout(()=>void pollPluginEvents(),1000);}};
  const pollClipboard=async()=>{try{const {operation}=await request('/api/plugin-clipboard');if(!stopped&&operation){try{const value=operation.operation==='read'?await Clipboard.readText():await Clipboard.writeText(operation.text);await request('/api/plugin-clipboard',{id:operation.id,value});}catch(error){await request('/api/plugin-clipboard',{id:operation.id,error:error instanceof Error?error.message:String(error)});}}}catch{}finally{if(!stopped)clipboardTimer=setTimeout(()=>void pollClipboard(),500);}};
  const refreshSidebarStatus=async()=>{try{const status=await request('/api/chat/sidebar-status');if(!stopped){s.runningSessions.set(Object.fromEntries(Object.entries(status).map(([id,value]:[string,any])=>[id,!!value.running])));s.permissionSessions.set(Object.fromEntries(Object.entries(status).map(([id,value]:[string,any])=>[id,!!value.permission])));s.sessionOutcomes.set(Object.fromEntries(Object.entries(status).map(([id,value]:[string,any])=>[id,value.latest])));
      const id=lifecycle()==='active'&&s.page()==='conversation'?s.sessionId():'';const latest=status[id]?.latest,read=s.boot().sessionSidebar?.sessions?.[id]?.readOutcome;
      if(id&&latest&&!status[id]?.running&&(latest.id!==read?.id||latest.conversationId!==read?.conversationId)){const sessionSidebar=await request('/api/session/sidebar',{id,key:'readOutcome',value:latest});if(!stopped)s.boot.set({...s.boot(),sessionSidebar});}}}catch{}finally{if(!stopped)statusTimer=setTimeout(()=>void refreshSidebarStatus(),1000);}};
  void s.reload(props.initial).then(()=>{if(!stopped)void checkAppUpdate(s.boot().desktopUpdates,true);});
  timer=setTimeout(()=>void connect(),10000);
  void refreshSidebarStatus();void pollClipboard();void pollPluginEvents();cleanup(()=>{stopped=true;clearTimeout(timer);clearTimeout(statusTimer);clearTimeout(clipboardTimer);clearTimeout(pluginEventsTimer);});
  const settingsQuery=signal('');
  const versionLabel=()=>{const offer=update();return offer?'发现新版本 v'+offer.version:'版本信息';};
  return <View class="flex-1 flex-row bg-white dark:bg-[#181818]">
    <If when={inSettings()}>
      <View testID="settings-navigation" class="w-[275px] shrink-0 bg-[#f3f3f3] dark:bg-[#000000] px-3 pt-12 pb-3 gap-4">
        <If when={titleBar().height>0}><View desktop={{windowDrag:true}} style={{position:'absolute',top:0,left:titleBar().left,right:0,height:titleBar().height}}/></If>
        <Input accessibilityLabel={currentAppLocale()==='zh-CN'?'搜索设置':labels.settings.searchPlaceholder} placeholder={labels.settings.searchPlaceholder} value={settingsQuery()} onChange={event=>settingsQuery.set(event.value)} class={`h-8 rounded-full px-3 text-sm text-foreground ${fieldSurface}`}/>
        <Scroll class="flex-1"><View class="gap-5"><For each={['preferences','agent','workspace','system'] as const}>{group=><View class="gap-1"><Text class="px-2 pb-1 text-sm text-muted-foreground">{translate(SETTINGS_NAV_GROUP_LABELS[group])}</Text><For each={SETTINGS_NAV.filter(entry=>entry.group===group&&(!settingsQuery()||searchSettings(settingsQuery(),translate,100).some(hit=>hit.tab===entry.id)))}>{entry=><Nav label={(currentAppLocale()==='zh-CN'?settingsNavigation.find(([key])=>key==='settings-'+entry.id)?.[1]:undefined)??translate(entry.labelKey)} caption={translate(entry.labelKey)} icon={navIcons['settings-'+entry.id]} selected={s.page()==='settings-'+entry.id} onPress={()=>s.go('settings-'+entry.id)}/>}</For></View>}</For><View class="gap-1"><Text class="px-2 pb-1 text-sm text-muted-foreground">扩展</Text><For each={settingsNavigation.filter(([key,label])=>!key.startsWith('settings-')&&(!settingsQuery()||label.toLowerCase().includes(settingsQuery().toLowerCase())))}>{([key,label])=><Nav label={label} icon={navIcons[key]} selected={s.page()===key} onPress={()=>s.go(key)}/>}</For></View></View></Scroll>
        <Button accessibilityLabel={currentAppLocale()==='zh-CN'?'返回对话':labels.settings.backToApp} onPress={s.back} class="h-8 flex-row items-center gap-1 px-2"><OriginalIcon name="IconChevronLeft" size={15}/><Text class="text-sm text-foreground">{labels.settings.backToApp}</Text></Button>
      </View>
    </If>
    <If when={!inSettings()&&s.sidebarOpen()&&!s.compactPanel()}>
      <View testID="project-navigation" class="w-[275px] shrink-0 bg-[#f3f3f3] dark:bg-[#000000]">
        <View desktop={{windowDrag:desktopAvailable}} class="h-[46px] flex-row items-center gap-2 px-4" style={{paddingLeft:16+titleBar().left}}><Button accessibilityLabel={labels.nav.home} onPress={()=>s.go('home')} class="shrink-0 flex-row items-center gap-2"><Image src={colorScheme()==='dark'?logoDark:logoLight} class="w-5 h-5"/><Text class="text-base font-semibold text-foreground">DeckWise</Text></Button><View class="flex-1"/><IconAction label="收起导航" icon="sidebar" onPress={s.toggleSidebar}/></View>
        <View class="px-3 pt-3 pb-1 h-10 flex-row items-center gap-1"><Text class="text-sm text-muted-foreground flex-1">{labels.nav.projects}</Text><IconAction label="排序任务" original="IconArrowUpDown" onPress={()=>void s.run(async()=>{let chosen='';await Menu.popup([['recent','最近更新'],['oldest','最早创建'],['name','名称'],['created','创建日期']].map(([key,label])=>({label,onSelect:()=>{chosen=key;}})).concat([{label:s.boot().sessionSidebar?.showArchived?'隐藏已归档':'显示已归档',onSelect:()=>{chosen='archive';}}]));if(chosen==='archive'){await s.setSessionSidebar('showArchived',!s.boot().sessionSidebar?.showArchived);}else if(chosen){await request('/api/session/sort',{sort:chosen});s.sessionSort.set(chosen);}})}/><IconAction label="新建项目" original="IconNewProject" onPress={()=>s.newProject()}/></View>
        <Scroll testID="desktop-navigation" class="flex-1 min-h-0"><View class="px-3 pb-4 gap-3"><Nav label="创作" icon="IconImage" selected={s.page()==='creative'} onPress={()=>s.go('creative')}/><TeamSidebar s={s}/><PinnedSessions s={s}/><For each={sidebarProjects(s.boot(),s.sessionSort())}>{project=><ProjectSessions s={s} project={project}/>}</For><If when={!s.boot().projects.length}><Nav label="创建第一个项目" onPress={()=>s.newProject()}/></If></View></Scroll>
        <View class="px-3 h-12 flex-row items-center gap-1"><IconAction label={labels.nav.settings} original="IconSettings" onPress={()=>s.go('settings-general')}/><IconAction label={labels.nav.plugins} original="IconPlug" onPress={()=>s.go('plugins')}/><IconAction label="管理项目" original="IconFolder" onPress={()=>s.go('projects')}/><IconAction label="Pull Requests" original="IconPullRequest" onPress={()=>s.go('pulls')}/><IconAction label="定时任务" original="IconClock" onPress={()=>s.go('scheduled')}/><View class="flex-1"/>
          <Button accessibilityLabel={versionLabel()} tooltip={<View class="rounded-md bg-foreground px-2 py-1"><Text class="text-xs text-background">{versionLabel()}</Text></View>}
            onPress={()=>s.go('settings-about')} class="h-7 px-1 flex-row items-center gap-1.5 rounded-md hover:bg-secondary">
            <Text class="text-xs text-muted-foreground">v{app.version}</Text>
            <If when={!!update()}><View testID="app-update-indicator" class="h-1.5 w-1.5 rounded-full bg-[#b45309] dark:bg-[#fbbf24]"/></If>
          </Button>
        </View>
      </View>
    </If>
    <View class="flex-1 min-w-0 min-h-0">
      <If when={inSettings()&&titleBar().height>0}><View desktop={{windowDrag:true}} class="shrink-0" style={{height:titleBar().height,marginRight:titleBar().right}}/></If>
      <If when={!!visibleError()}><View class="mx-5 p-3 rounded-md bg-destructive/10" style={{marginRight:20+(inSettings()?0:windowCaptionRight()),marginLeft:20+(!inSettings()&&!s.sidebarOpen()?titleBar().left:0)}}><Text class="text-xs text-destructive">{visibleError()}</Text></View></If>
      <If when={!!s.notice()}><Text class="px-6 py-2 text-xs text-muted-foreground" style={{paddingRight:24+(inSettings()?0:windowCaptionRight()),paddingLeft:24+(!inSettings()&&!s.sidebarOpen()?titleBar().left:0)}}>{s.notice()}</Text></If>
      <View class="flex-1 min-h-0 flex-row" style={{display:inSettings()?"none":"flex"}}>
        <If when={!inSettings()}><View testID="main-pane" style={{display:s.panelVisible()&&s.panelExpanded()?'none':'flex',flexDirection:'column'}} class="flex-1 min-w-0 min-h-0">
          <View testID="conversation-topbar" desktop={{windowDrag:desktopAvailable}} class="h-[46px] flex-row items-center px-4 gap-2 border-b border-border" style={{paddingLeft:16+(s.sidebarOpen()?0:titleBar().left),paddingRight:16+conversationCaptionInset()}}><If when={!s.sidebarOpen()}><IconAction label="展开导航" icon="sidebar" onPress={s.toggleSidebar}/></If><Text class="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{s.page()==='home'?'新建任务':s.page()==='conversation'?conversationTitle(s.boot().sessions.find((item:any)=>item.id===s.sessionId())?.title):navigation.find(([key])=>key===s.page())?.[1]??'DeckWise'}</Text><Button accessibilityLabel="＋ 新建任务" disabled={!s.connected()} onPress={()=>s.newTask()} class="h-8 shrink-0 flex-row items-center gap-1.5 rounded-md px-2 hover:bg-secondary"><OriginalIcon name="IconNewSession" size={15}/><Text class="text-xs font-medium text-foreground">新建任务</Text></Button><If when={s.page()==='conversation'&&s.boot().sessions.some((item:any)=>item.id===s.sessionId()&&item.projectPath&&!item.scheduledRun)}><Action label="打开画布" onPress={()=>void s.run(()=>s.openPanel('canvas'))}/></If><IconAction label="搜索" original="IconSearch" onPress={()=>s.go('search')}/><If when={s.page()!=='conversation'||!s.panel().open}><IconAction label="展开工作面板" icon="panel" disabled={!s.sessionId()||s.page()!=='conversation'} onPress={()=>void s.run(()=>s.openPanel(s.panel().active||'workspace'))}/></If></View>
          <If when={s.page()==='home'}><Home s={s}/></If><If when={s.page()==='creative'}><CreativeWorkspace s={s}/></If><If when={s.page()==='projects'}><Projects s={s}/></If>
          <If when={s.page()==='conversation'}><For each={s.sessionId()?[s.sessionId()]:[]}>{id=><NativeChat s={s} sessionId={id} enterToSend={s.boot().settings.enterToSend}/>}</For></If>
          <If when={s.page()==='pulls'||s.page()==='scheduled'}><For each={[s.page()]}>{page=><Workbench s={s} page={page}/>}</For></If>
        </View></If>
        <If when={s.panelVisible()||inSettings()&&s.panel().open&&s.hasOpenEditor()}><ErrorBoundary fallback={(cause,reset)=><View testID="work-panel-error" style={{width:s.panelLayout().panelWidth}} class="border-l border-border px-5 pb-5 gap-3" ><View desktop={{windowDrag:desktopAvailable}} class="h-[46px] shrink-0"/><Text class="text-sm text-destructive">工作面板发生错误</Text><Text class="text-xs text-muted-foreground">{cause instanceof Error?cause.message:String(cause)}</Text><Action label="重新加载工作面板" onPress={reset}/><Action label="关闭故障面板" onPress={()=>void s.run(()=>s.closePanel())}/></View>}><WorkPanel s={s}/></ErrorBoundary></If>
      </View>
      <If when={inSettings()}><For each={[s.page()]}>{page=><View testID="settings-content" class="flex-1 min-h-0"><If when={page.startsWith('settings-')}><Settings s={s} tab={page.slice(9)} onQuit={quit}/></If><If when={page==='launcher'||page==='plugin-market'}><PluginLauncher s={s} market={page==='plugin-market'}/></If><If when={['plugins','skills','mcp','subagents','skill-market','mcp-market'].includes(page)}><Extensions s={s} kind={page}/></If></View>}</For></If>
    </View>
    <For each={s.teamProject()?[s.teamProject()!]:[]}>{project=><TeamOnlineEditor project={project} onClose={()=>s.teamProject.set(null)}/>}</For>
    <If when={s.searchOpen()}><DesktopDialog id="search" title="搜索全部对话" onDismiss={()=>s.searchOpen.set(false)} width={800} height={650} class="rounded-xl bg-background border border-border" backdropClass="bg-black/40"><View class="h-12 px-5 flex-row items-center justify-between border-b border-border"><Text class="text-sm font-semibold text-foreground">搜索全部对话</Text><IconAction label="关闭搜索" text="×" onPress={()=>s.searchOpen.set(false)}/></View><Search s={s} translate={translate}/></DesktopDialog></If>
    <For each={s.taskDialog()?[s.taskDialog()!]:[]}>{request=><TaskDialog s={s} request={request}/>}</For>
    <If when={s.toasts().length>0}><View style={{position:'absolute',top:windowTitleBarHeight+8,left:Math.max(16,(windowSize().width-360)/2),width:Math.min(360,windowSize().width-32)}} class="gap-2"><For each={[...s.toasts()].reverse()}>{toast=><View onMouseEnter={()=>s.pauseToast(toast.id)} onMouseLeave={()=>s.resumeToast(toast.id)} class="max-w-[360px] flex-row items-start gap-2 rounded-lg border border-border bg-popover px-3 py-2"><OriginalIcon name={toast.level==='error'?'IconCircleAlert':toast.level==='warn'?'IconTriangleAlert':'IconInfo'} size={16}/><Text class="flex-1 text-sm text-foreground">{toast.message}</Text><Button accessibilityLabel={'关闭通知 '+toast.message} onPress={()=>s.dismissToast(toast.id)}><OriginalIcon name="IconClose" size={13}/></Button></View>}</For></View></If>
    <For each={s.modal()?[s.modal()!]:[]}>{dialog=><Form {...dialog} onClose={()=>s.modal.set(null)}/>}</For>
    <For each={s.pluginWindow()?[s.pluginWindow()!]:[]}>{panel=><PluginWindow s={s} panel={panel}/>}</For>
    <If when={!!s.projectDialog()}><ProjectDialog source={s.projectDialog()?.source} create={s.createProject} close={()=>s.projectDialog.set(null)}/></If>
  </View>;
}
function SessionRow(props:{s:Store;session:any;global?:boolean}) {
  const hovered=signal(false);let menuAnchor:ViewRef|undefined;
  const badge=()=>taskTypeInfo(props.session.taskType);
  const title=()=>props.session.title||'未命名任务';
  const menu=async(at?:{x:number;y:number})=>{
    const meta=props.s.boot().sessionSidebar?.sessions?.[props.session.id]??{};
    const sessionId=props.session.id,identity=props.s.teamIdentity();
    const task=identity&&props.session.mode==='agent'
      ? (await rpc('courseware.task.get',{sessionId}).catch(()=>null))?.task : null;
    let chosen='';
    const items:MenuItem[]=[{label:'重命名任务',onSelect:()=>{chosen='rename';}},
      {label:meta.pinned?'取消置顶':'置顶任务',onSelect:()=>{chosen='pin';}},
      {label:meta.archived?'恢复任务':'归档任务',onSelect:()=>{chosen='archive';}},
      {label:labels.nav.createBranch,disabled:!!props.s.runningSessions()[sessionId],onSelect:()=>{chosen='fork';}},
      {label:'删除任务',onSelect:()=>{chosen='delete';}}];
    let assignment:(()=>Promise<void>)|undefined;
    if((task?.generatedPath||task?.importPath)&&identity===props.s.teamIdentity()){
      const {groups,groupId,needsSync}=await request('/api/team/courseware-assignment',{sessionId,action:'list'})
        .catch(()=>({groups:null}));
      if(identity!==props.s.teamIdentity())return;
      const available=(groups??[]).filter((group:CoursewareGroup)=>!group.archived&&(!groupId||group.groupId===groupId));
      const update=!!groupId&&!!needsSync;
      const submenu:MenuItem[]=available.map((group:CoursewareGroup)=>({
        label:update?'更新 '+group.name:group.name,
        checked:!!groupId,disabled:!!groupId&&!update,
        onSelect:()=>{assignment=()=>assignTaskToTeam(props.s,sessionId,title(),identity,group,update);},
      }));
      if(!submenu.length)submenu.push({label:groups?'暂无可归属的团队':'暂时无法读取归属，请重试',disabled:true});
      items.splice(1,0,{label:'归属团队',submenu});
    }
    await Menu.popup(items,at);
    if(assignment)await assignment();
    if(chosen==='fork'){const result=await request('/api/chat/fork',{sessionId:props.session.id});await props.s.reload();await props.s.select(result.session.id);}
    if(chosen==='rename')props.s.renameTask(props.session.id);
    if(chosen==='pin')await props.s.setSessionSidebar('pinned',!meta.pinned,props.session.id);
    if(chosen==='archive')await props.s.setSessionSidebar('archived',!meta.archived,props.session.id);
    if(chosen==='delete')await props.s.remove('删除此任务？',()=>props.s.deleteTask(props.session.id));
  };
  const meta=()=>props.s.boot().sessionSidebar?.sessions?.[props.session.id]??{};
  const projectName=()=>props.s.boot().projects.find((project:any)=>project.path===props.session.projectPath)?.name??leafName(props.session.projectPath??'');
  return <View onMouseEnter={()=>hovered.set(true)} onMouseLeave={()=>hovered.set(false)} onContextMenu={event=>void props.s.run(()=>menu(event.pagePosition))} style={{opacity:meta().archived?0.68:1}} class={`h-8 flex-row items-center rounded-lg ${props.s.page()==='conversation'&&props.s.sessionId()===props.session.id?'bg-secondary':''} hover:bg-secondary/50`}>
    <Button accessibilityLabel={title()}
      tooltip={<View style={{width:Math.max(1,Math.min(320,windowSize().width-24))}} class="rounded-md bg-foreground px-2 py-1"><Text style={{numberOfLines:0}} class="text-xs text-background">{title()}</Text></View>}
      onPress={()=>void props.s.run(()=>props.s.select(props.session.id))} class="h-8 flex-1 min-w-0 flex-row items-center gap-2 px-2"><View class="h-4 w-6 shrink-0 flex-row items-center justify-center gap-0.5"><If when={!!props.s.permissionSessions()[props.session.id]}><View accessibilityLabel="等待权限" class="h-2 w-2 rounded-full bg-purple-500"/></If><If when={!props.s.permissionSessions()[props.session.id]&&!!props.s.runningSessions()[props.session.id]}><View accessibilityLabel="处理中" class="h-2 w-2 rounded-full bg-amber-500"/></If><If when={!props.s.permissionSessions()[props.session.id]&&!props.s.runningSessions()[props.session.id]&&lifecycle()==='active'&&props.s.page()==='conversation'&&props.s.sessionId()===props.session.id}><View accessibilityLabel="当前任务" class="h-2 w-2 rounded-full border border-primary"/></If><If when={!props.s.permissionSessions()[props.session.id]&&!props.s.runningSessions()[props.session.id]&&!(lifecycle()==='active'&&props.s.page()==='conversation'&&props.s.sessionId()===props.session.id)&&!!props.s.sessionOutcomes()[props.session.id]&&(props.s.sessionOutcomes()[props.session.id].id!==meta().readOutcome?.id||props.s.sessionOutcomes()[props.session.id].conversationId!==meta().readOutcome?.conversationId)}><View accessibilityLabel={props.s.sessionOutcomes()[props.session.id].outcome==='completed'?'任务已完成':'任务失败'}><OriginalIcon name={props.s.sessionOutcomes()[props.session.id].outcome==='completed'?'IconCheck':'IconCircleAlert'} size={11}/></View></If><If when={!!meta().pinned}><OriginalIcon name="IconPin" size={11}/></If></View><Text class="min-w-0 flex-1 truncate text-sm text-foreground">{title()}</Text><If when={!!props.global}><Text class="max-w-[70px] truncate text-xs text-muted-foreground">{projectName()}</Text></If>
      <If when={!!badge()}><Text accessibilityLabel={badge()?.label} class={`shrink-0 rounded-md px-1.5 text-[11px] font-medium ${badge()?.style??''}`}>{badge()?.short}</Text></If>
    </Button>
    <View ref={ref=>{menuAnchor=ref;}}><Button accessibilityLabel={'任务操作 '+title()} onPress={()=>void props.s.run(async()=>{const frame=await menuAnchor?.measure();await menu(frame?{x:frame.pagePosition.x+frame.bounds.size.width,y:frame.pagePosition.y+frame.bounds.size.height}:undefined);})} class={`${hovered()?'opacity-100':'opacity-0'} focus:opacity-100 h-6 w-6 items-center justify-center rounded-md hover:bg-secondary`}><OriginalIcon name="IconMore" size={14}/></Button></View>
  </View>;
}
function PinnedSessions(props:{s:Store}) {
  const sessions=()=>props.s.boot().sessions.filter((item:any)=>{const meta=props.s.boot().sessionSidebar?.sessions?.[item.id];return meta?.pinned&&(props.s.boot().sessionSidebar?.showArchived||(!meta.archived&&!props.s.boot().sessionSidebar?.projects?.[item.projectPath]?.archived));}).sort((a:any,b:any)=>Number(!!props.s.boot().sessionSidebar?.sessions?.[a.id]?.archived)-Number(!!props.s.boot().sessionSidebar?.sessions?.[b.id]?.archived)||compareSessions(a,b,props.s.sessionSort()));
  return <If when={sessions().length>0}><View class="gap-1"><Text class="px-2 text-xs text-muted-foreground">置顶任务</Text><For each={sessions()}>{(session:any)=><SessionRow s={props.s} session={session} global/>}</For></View></If>;
}
function ProjectSessions(props:{s:Store;project:any}) {
  const showAll=signal(false);const expanded=()=>!props.s.boot().sessionSidebar?.projects?.[props.project.path]?.collapsed;const name=()=>props.project.name??leafName(props.project.path);
  const saveProject=async(key:string,value:boolean|string)=>{const sessionSidebar=await request('/api/session/sidebar',{projectPath:props.project.path,key,value});const projects=props.s.boot().projects.map((project:any)=>project.path===props.project.path&&key==='name'?{...project,name:sessionSidebar.projects[project.path].name}:project);props.s.boot.set({...props.s.boot(),projects,sessionSidebar});};
  let menuAnchor:ViewRef|undefined;
  const menu=async(at?:{x:number;y:number})=>{const projectMeta=props.s.boot().sessionSidebar?.projects?.[props.project.path]??{},pinned=!!projectMeta.pinned;let selected='';await Menu.popup([{label:'编辑项目',onSelect:()=>{selected='edit';}},{label:pinned?'取消置顶项目':'置顶项目',onSelect:()=>{selected='pin';}},{label:projectMeta.archived?'恢复项目':'归档项目',onSelect:()=>{selected='archive';}}],at);if(selected==='pin')await saveProject('pinned',!pinned);if(selected==='archive')await props.s.archiveProject(props.project.path,!projectMeta.archived);if(selected==='edit')props.s.edit('编辑项目',[{id:'name',label:'项目名称',value:name(),required:true}],async value=>saveProject('name',value.name));};
  const sessions=()=>props.s.boot().sessions.filter((item:any)=>{const meta=props.s.boot().sessionSidebar?.sessions?.[item.id];return item.projectPath===props.project.path&&!meta?.pinned&&(!meta?.archived||props.s.boot().sessionSidebar?.showArchived);}).sort((a:any,b:any)=>Number(!!props.s.boot().sessionSidebar?.sessions?.[a.id]?.archived)-Number(!!props.s.boot().sessionSidebar?.sessions?.[b.id]?.archived)||compareSessions(a,b,props.s.sessionSort()));
  return <View class="gap-1" style={{opacity:props.s.boot().sessionSidebar?.projects?.[props.project.path]?.archived?0.68:1}}><View class="flex-row items-center" onContextMenu={event=>void props.s.run(()=>menu(event.pagePosition))}><Button accessibilityLabel={'项目 '+name()} onPress={()=>void props.s.run(()=>saveProject('collapsed',expanded()))} class="h-8 flex-row items-center flex-1 px-2 gap-2"><OriginalIcon name={expanded()?'IconChevronDown':'IconChevronRight'} size={12}/><OriginalIcon name="IconFolder" size={13}/><Text class="text-xs text-foreground flex-1">{name()}</Text><If when={!!props.s.boot().sessionSidebar?.projects?.[props.project.path]?.pinned}><OriginalIcon name="IconPin" size={11}/></If></Button><View ref={ref=>{menuAnchor=ref;}}><IconAction label={'项目操作 '+name()} original="IconMore" onPress={()=>void props.s.run(async()=>{const frame=await menuAnchor?.measure();await menu(frame?{x:frame.pagePosition.x,y:frame.pagePosition.y+frame.bounds.size.height}:undefined);})}/></View><IconAction label={'在 '+name()+' 新建任务'} original="IconNewSession" onPress={()=>props.s.newTask(props.project.path)}/></View><If when={expanded()}><View class="pl-3 gap-0.5"><For each={groupSessionsByTime(sessions().slice(0,showAll()?undefined:10))}>{group=><View><If when={!!group.label}><Text class="px-2 pt-2 pb-1 text-xs text-muted-foreground">{group.label}</Text></If><For each={group.items}>{(session:any)=><SessionRow s={props.s} session={session}/>}</For></View>}</For><If when={!showAll()&&sessions().length>10}><Button accessibilityLabel="显示更多任务" onPress={()=>showAll.set(true)} class="h-7 px-2"><Text class="text-xs text-muted-foreground">加载更多（{sessions().length-10} 条）…</Text></Button></If></View></If></View>;
}
export function IconAction(props:{testID?:string;label:string;onPress:()=>void;icon?:'sidebar'|'panel';original?:OriginalGlyph;text?:string;disabled?:boolean}) {
  return <Button testID={props.testID} accessibilityLabel={props.label} disabled={props.disabled} onPress={()=>props.onPress()} class="h-7 w-7 items-center justify-center rounded-md"><If when={!!props.icon}><DeckWiseIcon name={props.icon!} size={15}/></If><If when={!!props.original}><OriginalIcon name={props.original!} size={15}/></If><If when={!props.icon&&!props.original}><Text class="text-base text-muted-foreground">{props.text}</Text></If></Button>;
}
function Nav(props:{label:string;caption?:string;icon?:OriginalGlyph;selected?:boolean;onPress:()=>void}) {
  return <Button accessibilityLabel={props.label} selected={props.selected} onPress={()=>props.onPress()} class="h-8 w-full flex-row items-center rounded-lg px-2 gap-2 selected:bg-secondary hover:bg-secondary/50"><If when={!!props.icon}><OriginalIcon name={props.icon!} size={14}/></If><Text class="text-sm text-foreground">{props.caption??props.label}</Text></Button>;
}
function Home({s}:{s:Store}) {
  let input:InputRef|undefined;
  const submitting=signal(false),failure=signal('');const imports=new Set<Promise<void>>();let mounted=true,pending:{projectPath:string;id?:string;requestId:string;fingerprint?:string;creating?:Promise<string>}|undefined;
  cleanup(()=>{mounted=false;});
  const previewDraft=()=>{
    const draft=s.homeDraft(),quickstart=s.taskDialog()?.quickstart;
    if(!quickstart)return draft;
    const tokens=draft.attachments.flatMap(file=>typeof file!=='string'&&file.token?[file.token]:[]);
    return {...draft,text:[...tokens,quickstart].join('\n')};
  };
  const configuration=()=>({providerId:s.boot().settings.defaultProviderId??null,modelId:s.boot().settings.defaultModelId??null,...s.homeConfiguration()});
  const composerProvider=()=>s.boot().providers.find((item:any)=>item.id===configuration().providerId);
  const modelReady=()=>{
    const provider=composerProvider();
    return !provider||provider.type==='managed'||provider.id==='deckwise-managed'
      ? s.boot().managedModelReady
      : !!(provider.enabled&&(provider.hasSecret||provider.hasOauth||provider.authKind==='none')&&(configuration().modelId||provider.defaultModelId||provider.models?.length));
  };
  const searchSupported=()=>{
    const provider=composerProvider();
    if(!provider||provider.type==='managed'||provider.id==='deckwise-managed')return s.boot().managedSearchSupported;
    const {apiStyle}=nativeWebSearchTransport({apiStyle:provider.apiStyle,baseUrl:provider.baseUrl,enabled:true});
    return !apiStyle||/responses|messages/.test(apiStyle);
  };
  const materialize=async()=>{
    const projectPath=s.selectedProject();
    if(!projectPath){s.newProject();throw Error('请先创建项目');}
    if(pending?.projectPath!==projectPath)pending={projectPath,requestId:crypto.randomUUID()};
    const current=pending;if(current.id)return current.id;
    if(!current.creating)current.creating=request('/api/session/create',{projectPath,conversationOnly:true,...configuration()}).then(result=>{current.id=result.session.id;return current.id!;}).finally(()=>{current.creating=undefined;});
    return current.creating;
  };
  const activate=async(id:string)=>{s.drafts.set(id,{...s.homeDraft()});const folders=s.directoryDrops().home;if(folders?.length){s.setDirectoryDrop(id,folders);s.setDirectoryDrop('home',[]);}s.homeDraft.set({text:'',attachments:[]});await s.reload();if(mounted)await s.select(id);};
  const trackImport=(action:()=>Promise<void>)=>{const task=action();imports.add(task);void task.finally(()=>imports.delete(task)).catch(()=>{});return task;};
  const attach=async(selection?:PasteSelection)=>{
    const selected=await request('/api/composer/pick',{});if(selected.canceled||!selected.token)return;
    const id=await materialize();const imported=await request('/api/composer/import',{sessionId:id,token:selected.token});
    s.homeDraft.set(insertComposerAttachments(s.homeDraft(),imported.files,selection));await activate(id);
  };
  const submit=async()=>{
    if(submitting()||(!s.homeDraft().text.trim()&&!s.homeDraft().attachments.length))return;
    if(s.homeDraft().text.trim()==='/new'&&!s.homeDraft().attachments.length){if(!s.selectedProject()){s.newProject();return;}submitting.set(true);try{await s.newSession();s.homeDraft.set({...s.homeDraft(),text:''});}finally{submitting.set(false);}return;}
    if(s.homeDraft().text.trim()==='/compact'&&!s.homeDraft().attachments.length){failure.set('请先打开一个会话再压缩上下文');return;}
    const text=s.homeDraft().text.trim(),switchMode=modeCommand.exec(text);
    if(switchMode){
      const mode=switchMode[1];
      const rest=text.slice(switchMode[0].length).trim();
      failure.set('');submitting.set(true);
      try{
        await rpc('settings.set',{defaultMode:mode});
        await s.reload();
        s.homeDraft.set({...s.homeDraft(),text:rest});
      }finally{submitting.set(false);}
      if(!rest&&!s.homeDraft().attachments.length)return;
    }
    if(modelReady()===false){failure.set('请先配置可用模型');return;}
    failure.set('');submitting.set(true);try{const id=await materialize();const draft={...s.homeDraft()};const fingerprint=JSON.stringify(draft);if(pending!.fingerprint!==fingerprint){pending!.requestId=crypto.randomUUID();pending!.fingerprint=fingerprint;}await request('/api/chat/input',{sessionId:id,...draft,requestId:pending!.requestId});await Promise.allSettled([...imports]);s.homeDraft.set({...s.homeDraft(),text:s.homeDraft().text===draft.text?'':s.homeDraft().text,attachments:s.homeDraft().attachments.filter(file=>!draft.attachments.some(sent=>JSON.stringify(file)===JSON.stringify(sent)))});await activate(id);}finally{submitting.set(false);}
  };
  return <View class="flex-1 min-h-0"><View class="flex-1 justify-center pb-8"><HomeHero s={s} onChoose={prompt=>s.newTask(undefined,'plain',prompt)}/><Onboarding s={s} focus={()=>input?.focus()}/></View><If when={!!failure()}><Text class="self-center text-sm text-destructive">{failure()}</Text></If><View class="w-full max-w-[816px] self-center px-6 pb-4"><Composer setRef={ref=>{input=ref;}} workspacePath={s.selectedProject()||undefined} directories={s.directoryDrops().home??[]} onDirectories={paths=>s.setDirectoryDrop('home',paths)} onOpenDirectory={s.openProject} home draft={previewDraft()} onChange={value=>s.homeDraft.set(value)} configuration={configuration()} providers={s.boot().providers} modelReady={modelReady()} webSearchSupported={searchSupported()} managedSignedOut={s.boot().auth?.status==="signedOut"} onConfigure={async patch=>s.homeConfiguration.set({...s.homeConfiguration(),...patch})} onAttach={attach} createVisualSettingsSession={s.selectedProject()?()=>materialize():undefined} onVisualSettings={async (files,id,selection)=>{s.homeDraft.set(insertComposerAttachments(s.homeDraft(),files,selection));await activate(id);}} onDropFiles={(uris,selection)=>{const duringSubmit=submitting();return trackImport(async()=>{const id=await materialize();const imported=await request('/api/composer/drop',{sessionId:id,uris});s.homeDraft.set({...s.homeDraft(),text:replacePastedSelection(s.homeDraft().text,selection),attachments:[...s.homeDraft().attachments,...imported.files]});if(!duringSubmit&&!submitting())await activate(id);});}} onPasteFiles={(files,selection)=>{const duringSubmit=submitting();return trackImport(async()=>{const id=await materialize();const imported=await request('/api/composer/paste',{sessionId:id,files});s.homeDraft.set({...s.homeDraft(),text:replacePastedSelection(s.homeDraft().text,selection),attachments:[...s.homeDraft().attachments,...imported.files]});if(!duringSubmit&&!submitting())await activate(id);});}} onSubmit={submit} onPluginResult={result=>handlePluginResult(s,result)} onPluginComplete={text=>{if(s.homeDraft().text.trim()===text)s.homeDraft.set({...s.homeDraft(),text:''});}} onPluginError={message=>s.error.set(message)} onStop={()=>{if(pending?.id)void request('/api/chat/stop',{sessionId:pending.id}).catch(error=>{if(mounted)failure.set(error.message);});}} busy={submitting()} disabled={!s.connected()} enterToSend={s.boot().settings.enterToSend} largePasteThreshold={s.boot().settings.largePasteThreshold} onError={message=>failure.set(message)}/></View></View>;
}
