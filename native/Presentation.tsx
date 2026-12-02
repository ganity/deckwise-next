import {cleanup,colorScheme,openUrl,platform,signal,View,WebView} from 'nsh';
import {AlertDialog} from 'nsh/base';
import {Text} from './Typography';
import {Action,Empty} from './ui';
import {request} from './api';
import {labels} from './origin/labels';
import {nativeWebviewSandboxAvailable} from './webview-sandbox';
import type {Store} from './Desktop';

export function Presentation(props:{s:Store;id:string;file?:string;autoPreview?:()=>boolean}){
 const state=signal<any>(null),failure=signal(''),url=signal(''),busy=signal(false),embedded=signal(platform.os!=='linux');
 let alive=true,generation=0,opening=0,previewPath='',autoOpened='',timer:ReturnType<typeof setTimeout>;const continuations=new Map<string,string>();
 const call=(action:string,args:object={})=>request('/api/presentation',{sessionId:props.id,action,...args});
 const writable=()=>props.s.boot().sessions.find((item:any)=>item.id===props.id)?.mode!=='chat';
 const leave=async()=>{
  if(!previewPath)return;
  const path=previewPath,status=await call('status',{path});if(!status.dirty)return;
  const answer=await AlertDialog.show({title:'保存页面修改？',description:'SVG 页面和批注尚未写入课件项目。',actions:[{id:'cancel',label:'继续编辑',role:'cancel'},{id:'save',label:'保存并继续'}]});
  if(answer.action!=='save')throw Error('已保留当前页面编辑');
  await call('request',{path,route:'/api/save-all',method:'POST',body:{}});
 };
 props.s.setBeforeLeave(leave);
 const openPreview=async(path:string,slide?:string)=>{
  if(busy()||!alive||props.s.sessionId()!==props.id)return;
  const revision=++opening;busy.set(true);failure.set('');
  try{
   if(previewPath&&previewPath!==path)await leave();
   const result=await call('open',{path,slide,theme:colorScheme()});
   const available=platform.os!=='linux'||result.nativeWebview?.testOnlySandboxBypass===true||await nativeWebviewSandboxAvailable();
   if(!alive||revision!==opening||state()?.path!==path||props.s.sessionId()!==props.id)return;
   previewPath=path;embedded.set(available);url.set(result.url);
  }catch(error){if(alive&&revision===opening)failure.set(error instanceof Error?error.message:String(error));}
  finally{if(alive&&revision===opening)busy.set(false);}
 };
 const load=async()=>{
  clearTimeout(timer);const revision=++generation;
  try{
   const next=await call('inspect');if(!alive||revision!==generation)return;
   if(state()?.path!==next.path){await leave();if(!alive||revision!==generation)return;opening++;busy.set(false);url.set('');previewPath='';autoOpened='';}
   state.set(next);failure.set('');
   if(next.project?.pptxPath&&!next.project.needsPptxRegeneration&&!next.project.qualityIssue&&
      props.s.panel().workspaceView==='auto'&&props.s.sessionId()===props.id&&!props.s.runningSessions()[props.id]){
    const dirty=previewPath&&(await call('status',{path:previewPath})).dirty;
    if(!dirty&&alive&&revision===generation&&props.s.panel().workspaceView==='auto'&&props.s.sessionId()===props.id){
     await props.s.openPanel('workspace','ppt',false,props.id);
    }
   }
   if(next.project?.hasSvg&&(!next.project.pptxPath||props.autoPreview?.())&&autoOpened!==next.path){autoOpened=next.path;void openPreview(next.path);}
  }catch(error){if(alive&&revision===generation)failure.set(error instanceof Error?error.message:String(error));}
  finally{if(alive&&revision===generation)timer=setTimeout(()=>void load(),2000);}
 };
 if(props.file){
  const path=props.file.split('/').slice(0,-2).join('/');
  state.set({path,project:{hasSvg:true}});
  void openPreview(path,props.file.split('/').at(-1));
 }else void load();
 cleanup(()=>{alive=false;generation++;opening++;clearTimeout(timer);props.s.setBeforeLeave();});
 const send=async(text:string)=>{
  if(disabled()||props.s.sessionId()!==props.id)return;
  const path=state()?.path;
  busy.set(true);
  try{
   if(text===labels.coursewareWorkflow.exportPrompt){
    const current=await call('inspect');
    if(!path||current.path!==path||!current.project?.hasSvg||current.project.qualityIssue||
       (current.project.pptxPath&&!current.project.needsPptxRegeneration))throw Error('页面或质量检查已变化，请刷新课件进度。');
    if((await call('status',{path})).dirty)throw Error('请先保存页面修改，再确认导出。');
   }
   if(!alive||props.s.sessionId()!==props.id||state()?.path!==path||!writable()||props.s.runningSessions()[props.id])return;
   if(!continuations.has(text))continuations.set(text,crypto.randomUUID());
   await request('/api/chat/input',{sessionId:props.id,text,requestId:continuations.get(text)});
   continuations.delete(text);
  }finally{if(alive)busy.set(false);}
 };
 const project=()=>state()?.project;
 const stage=()=>props.s.runningSessions()[props.id]?'working':!state()?.path?'requirements':!project()?'checkingPages':project().qualityIssue?'needsRepair':project().needsPptxRegeneration?'pagesChanged':project().pptxPath?'editable':project().hasSvg?'previewReady':'pagesPending';
 const disabled=()=>busy()||!writable()||props.s.runningSessions()[props.id];
 return <View testID="presentation-workspace" class="flex-1 min-h-0"><View class="px-4 py-3 gap-2 border-b border-border"><View class="flex-row gap-2 items-center"><Text class="text-sm font-semibold text-foreground flex-1">{labels.coursewareWorkflow.title}</Text><Text class="text-xs text-muted-foreground">{(labels.coursewareWorkflow as any)[stage()]}</Text><If when={!props.file}><Action label="刷新课件进度" disabled={busy()} onPress={()=>void load()}/></If></View>
  <If when={!state()?.path}><Text class="text-xs text-muted-foreground">{labels.coursewareWorkflow.briefHint}</Text></If>
  <If when={!props.file&&project()?.hasSvg}><View class="flex-row flex-wrap gap-2"><Action label={labels.coursewareWorkflow.previewPages} disabled={busy()} onPress={()=>void openPreview(state().path)}/>
   <If when={!!project()?.pptxPath&&!project()?.needsPptxRegeneration}><Action label={labels.coursewareWorkflow.openEditor} disabled={disabled()||!!project()?.qualityIssue} onPress={()=>void props.s.run(()=>props.s.openPanel('workspace','ppt'))}/></If>
   <If when={!project()?.pptxPath||project()?.needsPptxRegeneration}><Action label={labels.coursewareWorkflow.buildPpt} primary disabled={disabled()||!!project()?.qualityIssue} onPress={()=>void props.s.run(()=>send(labels.coursewareWorkflow.exportPrompt))}/></If>
   <If when={!!project()?.qualityIssue}><Action label={labels.coursewareWorkflow.repairPages} disabled={disabled()} onPress={()=>void props.s.run(()=>send(state().repairPrompt))}/></If>
  </View></If>
  <If when={!!project()?.qualityIssue}><Text class="text-xs text-destructive">{project()?.qualityIssue}</Text></If>
  <If when={!!failure()}><Text class="text-xs text-destructive">{failure()}</Text></If>
 </View>
 <If when={!!url()&&embedded()}><WebView testID="presentation-svg-editor" src={url()} class="flex-1" onError={event=>failure.set(event.message)}/></If>
 <If when={!!url()&&!embedded()}><Empty title="课件页面预览已就绪" description="当前系统无法内嵌 WebKit，可在系统浏览器中使用同一页面编辑器。"><Action label="在浏览器打开页面预览" onPress={()=>void openUrl(url())}/></Empty></If>
 <If when={!url()&&!!props.file&&!!failure()}><Action label="重试页面预览" onPress={()=>void openPreview(state().path,props.file?.split('/').at(-1))}/></If>
 <If when={!url()&&!failure()}><Empty title={busy()?'正在打开页面预览':project()?.pptxPath?'课件已生成':state()?.path?'正在等待课件页面':'描述你的课件要求'} description={project()?.pptxPath?'预览页面或打开 PPT 编辑器继续处理。':'Chat 中的生成进度和页面会自动同步到这里。'}/></If>
 </View>;
}
