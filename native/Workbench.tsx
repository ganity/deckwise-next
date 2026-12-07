import {leafName} from '../renderer/vendor/apps/desktop/src/lib/chat-links';
import {Presentation} from './Presentation';
import {Files} from './Files';
import {nativeWebviewSandboxAvailable} from './webview-sandbox';
import {labels} from './origin/labels';
import {Text} from './Typography';
import { cleanup, colorScheme, effect, Image, platform, Scroll, signal, View, WebView, openUrl, type ViewRef } from 'nsh';
import { AlertDialog, Button, Editor, Switch } from 'nsh/base';
import type { Store } from './Desktop';
import { Toggle, For, Action, Choose, Empty, Row, Section } from './ui';
import { request, rpc } from './api';
import { SceneAssets } from './SceneAssets';
import {PptxInspection} from './PptxInspection';
import {CoursewareDelivery} from './CoursewareDelivery';
import {Menu} from 'nsh/desktop';
import { MediaCanvas } from './Canvas';
import { Teaching } from './Teaching';
import { StoryPreview } from './StoryPreview';
import { PptxCandidateReview } from './PptxCandidateReview';
import { ImageReview } from './ImageReview';
import { taskTypeInfo } from './task-types';
import { composerProviderDisplayName } from './origin/composer-models.js';
import { configuredModels } from './provider-config';
import type { CoursewareWorkflowView } from '../renderer/vendor/packages/shared/src/courseware-workflow';

export function Workbench({s,page,workflow,reloadWorkflow,navigation}:{s:Store;page:string;workflow?:()=>any;reloadWorkflow?:()=>Promise<void>;navigation?:()=>any}) {
  const sourceReady=()=>{
    if(!workflow)return true;
    const state=workflow();
    return !!state&&(!!state.task?.sourcePath||!['scene','import'].includes(state.task?.taskType));
  };
  return <View class="flex-1 min-h-0"><If when={page==='scheduled'}><Scheduled s={s}/></If><If when={page!=='scheduled'&&!s.sessionId()}><Empty title="先选择一个课件任务" description="文件、规划、教学和编辑器均与任务绑定。"><Action label="新建任务" primary onPress={()=>s.newTask()}/></Empty></If><If when={page!=='scheduled'&&!!s.sessionId()}><For each={[s.sessionId()]}>{id=><View class="flex-1 min-h-0">
    <If when={page==='files'||page==='svg'}><Files s={s} id={id} svg={page==='svg'}/></If>
    <If when={page==='workflow'||page==='story'}><Workflow s={s} id={id} story={page==='story'} workflow={workflow} reloadWorkflow={reloadWorkflow}/></If>
    <If when={page==='script'}><TeachingScript task={()=>workflow?.()?.task}/></If>
    <If when={page==='presentation'}><Presentation s={s} id={id} autoPreview={()=>s.panel().workspaceView==='presentation'}/></If>
    <If when={page==='ppt'&&sourceReady()}><Office s={s} id={id} workflow={workflow} reloadWorkflow={reloadWorkflow} navigation={navigation}/></If>
    <If when={page==='ppt'&&!sourceReady()}>
      <Scroll horizontal class="h-11 shrink-0 border-b border-border"><View class="h-full px-3 justify-center">{navigation?.()}</View></Scroll>
      <Empty title="课件正在准备" description={workflow?.()?.task?.taskType==='import'?'导入 PPTX 后即可编辑。':'生成并保存 PPTX 后，编辑器会自动打开。'}>
        <Action label="查看课件规划" onPress={()=>void s.run(()=>s.openPanel('workspace','workflow'))}/>
      </Empty>
    </If>
    <If when={page==='canvas'}><MediaCanvas s={s} id={id}/></If>
    <If when={page==='teaching'}><Teaching s={s} id={id}/></If>
    <If when={page==='pulls'||page==='review'}><Changes s={s} id={id} pulls={page==='pulls'}/></If>
  </View>}</For></If></View>;
}
function TeachingScript(props:{task:()=>CoursewareWorkflowView['task']}) {
  const pages=()=>props.task()?.scriptPages??[];
  return <Scroll testID="teaching-script" class="flex-1">
    <View class="w-full max-w-[950px] self-center px-5 py-5 gap-4">
      <View class="gap-1">
        <Text class="text-xl font-semibold text-foreground">教学讲稿</Text>
        <Text class="text-xs text-muted-foreground">{[props.task()?.creation?.scriptName,`${pages().length} 页正文`].filter(Boolean).join(' · ')}</Text>
      </View>
      <For each={pages()}>{page=><View class="gap-2 rounded-lg border border-border p-4">
        <Text class="text-sm font-semibold text-foreground">第 {page.pageNumber} 页</Text>
        <For each={page.segments}>{segment=><Text class="text-sm text-foreground">{segment}</Text>}</For>
      </View>}</For>
    </View>
  </Scroll>;
}
function PlanPage(props:{page:any;index:number;settingNames?:Record<string,string>}) {
  const expanded=signal(props.index===0);
  return <View class="rounded-lg border border-border"><Button accessibilityLabel={`第 ${props.index+1} 页 ${props.page.title}`} onPress={()=>expanded.set(!expanded())} class="px-3 py-3 items-start gap-1"><Text class="text-sm font-medium text-foreground">{`${props.index+1}. ${props.page.title} · ${props.page.quiz?'Quiz（额外页面）':props.page.teaching?.question?'互动（额外页面）':'正文'}`}</Text><Text class="text-xs text-muted-foreground">{(props.page.visibleText??[]).join(' · ')}</Text></Button><If when={expanded()}><View class="px-3 pb-3 gap-1"><Text class="text-xs text-muted-foreground">{`学生可见文字：${(props.page.visibleText??[]).join(' · ')}`}</Text><If when={!!props.page.visualSettingIds?.length}><Text class="text-xs text-muted-foreground">视觉设定 · {props.page.visualSettingIds?.map((id:string)=>props.settingNames?.[id]??id.slice(0,12)).join("、")}</Text></If><Text class="text-xs text-muted-foreground">{`画面意图：${props.page.visualIntent??''}`}</Text><Text class="text-xs text-muted-foreground">{`讲解词：${props.page.narration??''}`}</Text></View></If></View>;
}
function TaskRequirements(props:{s:Store;id:string;task:NonNullable<CoursewareWorkflowView['task']>;onEdit?:()=>void;summary?:boolean}) {
  const {s,id,task}=props;
  const t=labels.coursewareTask, context=task.educationContext??{}, creation=task.creation;
  const session=s.boot().sessions.find((item:any)=>item.id===id);
  const project=s.boot().projects.find((item:any)=>item.path===session?.projectPath);
  const type=taskTypeInfo(task.taskType);
  const mode=creation?.mode??(task.taskType==='import'?'import':task.scriptPages?.length?'script':task.storyFirst?'story':'direct');
  const modeLabel={import:'导入现有 PPT',script:labels.coursewareScript.mode,story:labels.coursewareStory.first,direct:labels.coursewareStory.direct};
  const providerId=creation?creation.providerId:session?.providerId;
  const modelId=creation?creation.modelId:session?.modelId;
  const provider=s.boot().providers.find((item:any)=>item.id===providerId);
  const model=configuredModels(provider).find(item=>item.id===modelId);
  const modelLabel=[creation?.usesDefaultModel?'使用默认模型':'',model?.alias||modelId].filter(Boolean).join(' · ');
  const displayNames:Record<string,string>={
    kindergarten:t.kindergarten,primary:t.primary,junior_high:t.junior_high,senior_high:t.senior_high,
    chinese:t.chinese,math:t.math,english:t.english,other:t.other,science:'科学',
  };
  const display=(value?:string)=>value?(displayNames[value]??value):undefined;
  const info=(label:string,value?:string,wide=false)=>!value?.trim()&&props.summary?null:
    <View class="gap-1 min-w-0" style={{width:wide?'100%':'46%'}}>
      <Text class="text-xs text-muted-foreground">{label}</Text>
      <Text class="text-sm text-foreground">{value?.trim()||t.unspecified}</Text>
    </View>;
  const fileName=task.imported?task.sourcePath?.split(/[/\\]/).pop():creation?.scriptName;
  return <>
    <View class="flex-row flex-wrap items-center gap-2 rounded-xl border border-border bg-secondary/40 px-4 py-3">
      <Text class={`rounded-md px-2 py-0.5 text-xs font-medium ${type?.style??'text-muted-foreground'}`}>{type?.label??t.unspecified}</Text>
      <View class="h-3 w-px bg-border"/>
      <Text class="text-sm font-medium text-foreground">{modeLabel[mode]}</Text>
    </View>
    <View class="flex-row flex-wrap gap-3">
      {info('任务名称',session?.title)}
      {info('项目',project?.name??session?.projectPath?.split(/[/\\]/).pop())}
      {info('模型服务商',provider?composerProviderDisplayName(provider):providerId)}
      {info('模型',modelLabel)}
      <If when={mode==='script'||!!task.imported}>
        {info(mode==='script'?'讲解词文件':'导入文件',fileName??undefined,true)}
      </If>
      {info('课件需求',creation?.brief,true)}
    </View>
    <View class="gap-3 border-t border-border pt-3">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm font-medium text-foreground">教学设置</Text>
        <If when={!!props.onEdit}><Action label="编辑教学要求" text="编辑" onPress={()=>props.onEdit?.()}/></If>
      </View>
      <View class="flex-row flex-wrap gap-3">
        {info(t.schoolStage,display(context.schoolStage))}
        {info(t.grade,context.grade)}
        {info(t.subject,context.customSubjectName||display(context.subject))}
        <If when={mode!=='import'||context.bodyPageLimit!==undefined}>
          {info('正文页数',context.bodyPageLimit===undefined?undefined:`${context.bodyPageLimit} 页`)}
        </If>
        <If when={context.fullEnglishTeaching!==undefined||context.schoolStage==='kindergarten'&&context.subject==='english'}>
          {info(t.fullEnglishTeaching,context.fullEnglishTeaching?'开启':'关闭')}
        </If>
        {info(t.textbookVersion,context.textbookVersion)}
        {info(t.chapter,context.chapter)}
        {info(t.lessonType,context.lessonType)}
        <If when={task.taskType==='scene'||!!context.visualStyle}>{info('视觉风格',context.visualStyle,true)}</If>
      </View>
    </View>
  </>;
}
export function Workflow({s,id,story,workflow,reloadWorkflow}:{s:Store;id:string;story:boolean;workflow?:()=>any;reloadWorkflow?:()=>Promise<void>}) {
  const local=signal<any>(null),loading=signal(false),acting=signal(false);
  const value=()=>workflow?workflow():local();
  const load=async()=>{loading.set(true);try{if(reloadWorkflow)await reloadWorkflow();else local.set(await request('/api/workflow?id='+id));}finally{loading.set(false);}};
  if(!workflow)void s.run(load);
  const continuations=new Map<string,string>();
  const resume=async(text:string)=>{if(!continuations.has(text))continuations.set(text,crypto.randomUUID());await request('/api/chat/input',{sessionId:id,text,requestId:continuations.get(text)});continuations.delete(text);};
  const decide=(action:()=>Promise<void>)=>void s.run(async()=>{if(acting()||s.runningSessions()[id])return;acting.set(true);try{await action();}finally{acting.set(false);}});
  const planApproved=()=>!!value()?.plan?.sha256&&value()?.plan?.approvedSha256===value()?.plan?.sha256;
  const storyLabels=labels.coursewareStory;
  const currentStory=()=>value()?.story;
  const storyApproved=()=>!!currentStory()?.draft&&!!currentStory()?.sha256&&currentStory().approvedSha256===currentStory().sha256;
  const storyBlocked=()=>acting()||s.runningSessions()[id];
  const requirementsChanged=()=>{
    if(!currentStory()?.draft)return false;
    const saved=currentStory().educationContext??{},current=value()?.task?.educationContext??{};
    // Host compares content settings, leaving pagination and visual style to production.
    return [...new Set([...Object.keys(saved),...Object.keys(current)])].some(
      key=>key!=='bodyPageLimit'&&key!=='visualStyle'&&saved[key]!==current[key]);
  };
  const storyDecision=async(action:'approve'|'disable')=>{
    const snapshot=currentStory();
    await rpc('courseware.story.decide',{sessionId:id,sha256:snapshot.sha256,expectedRevision:snapshot.revision,action});
    await load();
    await resume(action==='approve'?storyLabels.continuePrompt:storyLabels.directPrompt);
  };
  const editRequirements=()=>s.edit('编辑教学要求',[
    ...(!value()?.task?.scriptPages?.length?[{id:'bodyPageLimit',label:'正文页数（互动和 Quiz 额外增加）',value:value()?.task?.educationContext?.bodyPageLimit}]:[]),
    {id:'grade',label:'年级',value:value()?.task?.educationContext?.grade},{id:'subject',label:'学科',value:value()?.task?.educationContext?.subject},
    {id:'visualStyle',label:'视觉风格',value:value()?.task?.educationContext?.visualStyle},
  ],async v=>{
    const saved=value()?.task?.educationContext??{};
    const educationContext={...saved,...v};
    if('bodyPageLimit' in v) {
      if(v.bodyPageLimit) educationContext.bodyPageLimit=Number(v.bodyPageLimit);
      else delete educationContext.bodyPageLimit;
    }
    await rpc('courseware.task.updateEducation',{sessionId:id,expectedEducationContext:saved,educationContext});
    await load();
  });
  const editable=()=>!value()?.task?.imported&&!value()?.task?.generated&&!planApproved()&&!currentStory()?.bound;
  const openRequirements=()=>{
    const task=value()?.task;
    if(!task)return;
    s.modal.set({title:'教学要求',fields:[],summary:()=><TaskRequirements s={s} id={id} task={task} onEdit={editable()?editRequirements:undefined}/>});
  };
  if(story)return <View class="flex-1 min-h-0 w-full max-w-[950px] self-center px-5 py-5 gap-3">
    <If when={loading()}><Text class="text-xs text-muted-foreground">读取任务状态…</Text></If>
      <If when={!currentStory()}><Empty title="当前任务没有故事方案" description={storyLabels.empty}/></If>
      <If when={!!currentStory()}>
        <View class="flex-1 min-h-0 gap-3">
          <If when={!currentStory()?.draft}><Empty title={storyLabels.title} description={storyLabels.empty}/></If>
          <If when={!!currentStory()?.draft}>
            <StoryPreview draft={currentStory().draft}/>
          </If>
          <If when={!!currentStory()?.draft}><Text class="text-xs text-muted-foreground">{currentStory().bound?storyLabels.bound:storyLabels.revise}</Text></If>
          <If when={requirementsChanged()}><Text class="text-sm text-muted-foreground">{storyLabels.requirementsChanged}</Text></If>
          <View class="flex-row flex-wrap gap-2">
            <If when={!currentStory()?.bound&&requirementsChanged()}>
              <Action label={storyLabels.update} primary disabled={storyBlocked()} onPress={()=>decide(()=>resume(storyLabels.updatePrompt))}/>
            </If>
            <If when={!currentStory()?.bound&&!requirementsChanged()&&!storyApproved()}>
              <Action label={storyLabels.approve} primary disabled={storyBlocked()||!currentStory()?.draft||!currentStory()?.sha256} onPress={()=>decide(()=>storyDecision('approve'))}/>
            </If>
            <If when={!currentStory()?.bound}>
              <Action label={storyLabels.disable} disabled={storyBlocked()} onPress={()=>decide(()=>storyDecision('disable'))}/>
            </If>
            <If when={storyApproved()}>
              <Action label={labels.coursewareWorkflow.resume} disabled={storyBlocked()} onPress={()=>decide(()=>resume(storyLabels.continuePrompt))}/>
            </If>
          </View>
        </View>
      </If>
  </View>;
  const showScene=()=>planApproved()&&!value()?.task?.sourcePath;
  const sceneKey=(sha256:string)=>{
    const auth=s.boot().auth;
    return `${sha256}:${auth.status}:${auth.profile?.tenantId}:${auth.profile?.userId}`;
  };
  return <>
  <For each={value()?.pageProgress?.filter((row:any)=>row.state==="paused"||row.state==="rejected")??[]}>{(row:any)=>
    <View class="px-3 py-1"><Text class="text-sm text-foreground">{`第 ${row.pageNumber} 页 · ${row.kind==="image"?"图片已归档":row.hasSavedSpeech?"已有正式讲稿，本次草稿待审":row.draftHash?"讲稿草稿已保存":"讲稿生成"} · ${row.state==="rejected"?"审核要求修改":"处理已暂停"}`}</Text>
    <Text class="text-xs text-muted-foreground">{row.error}</Text></View>}</For>
  <If when={showScene()}>
    <View class="flex-row justify-end px-3 pt-2"><Action label="教学要求" onPress={openRequirements}/></View>
    <Each of={value()?.plan?[{plan:value().plan,key:sceneKey(value().plan.sha256)}]:[]} key={item=>item.key}>{item=><SceneAssets s={s} id={id} plan={item().plan}
      compilation={value()?.compilation} continuing={acting()} onContinue={()=>decide(()=>resume(labels.coursewareWorkflow.resumePrompt))}/>}</Each>
  </If>

  <If when={!showScene()}>
    <Scroll testID="courseware-workflow-scroll" class="flex-1">
      <View class="w-full max-w-[950px] self-center px-5 py-5 gap-4">
        <View class="flex-row flex-wrap items-center gap-2">
          <Text class="flex-1 text-xl font-semibold text-foreground">课件规划</Text>
          <If when={!!value()?.task?.sourcePath}><Action label="打开课件" onPress={()=>void s.run(()=>s.openPanel('workspace','ppt'))}/></If>
          <Action label="刷新工作流" text="刷新" onPress={()=>void s.run(load)}/>
        </View>
        <If when={loading()}><Text class="text-xs text-muted-foreground">读取任务状态…</Text></If>
        <If when={!!value()?.task}><TaskRequirements s={s} id={id} task={value().task} summary onEdit={editable()?editRequirements:undefined}/></If>
        <If when={!!value()&&!value()?.plan&&!value()?.task?.sourcePath}>
          <Section title={value()?.task?.taskType==='import'?'导入课件':'尚未提交课件规划'}>
            <If when={value()?.task?.taskType==='import'} else={
              <View class="gap-2 items-start">
                <Text class="text-xs text-muted-foreground">在对话中提交课件需求后，可在这里查看每页的内容和讲解。</Text>
                <Action label="打开对话" onPress={()=>s.go('conversation')}/>
              </View>
            }>
              <View testID="import-courseware-picker" class="gap-2 items-start">
                <Action label="导入 PPTX" text={s.importingCourseware()===id?'正在导入…':undefined} primary
                  disabled={!!s.importingCourseware()||s.runningSessions()[id]} onPress={()=>void s.run(()=>s.importCourseware(id))}/>
                <Action label="从备份文件夹恢复" disabled={!!s.importingCourseware()||s.runningSessions()[id]}
                  onPress={()=>void s.run(()=>s.importCourseware(id,true))}/>
                <Text class="text-xs text-muted-foreground">选择 .deckwise 备份文件夹，将课件、讲稿和已采纳媒体恢复到当前项目。聊天记录、教学修改历史和独立参考材料不包含在备份中。</Text>
              </View>
            </If>
          </Section>
        </If>
        <If when={!!value()?.plan}>
          <Section title={value()?.plan?.title??'分页规划'} description={planApproved()?'已确认':'待确认'}>
            <Text class="text-xs text-muted-foreground">{`${(value()?.plan?.pages??[]).filter((page:any)=>!page.quiz&&!page.teaching?.question).length} 页正文 · ${(value()?.plan?.pages??[]).filter((page:any)=>page.quiz).length} 页 Quiz · ${(value()?.plan?.pages??[]).filter((page:any)=>page.teaching?.question).length} 页互动`}</Text>
            <If when={!!value()?.plan?.visualBible}><View class="gap-1">
              <Text class="text-sm font-medium text-foreground">整体画风</Text>
              <Text class="text-xs text-muted-foreground">{value()?.plan?.visualBible?.artDirection}</Text>
              <Text class="text-xs text-muted-foreground">{value()?.plan?.visualBible?.characters}</Text>
              <Text class="text-xs text-muted-foreground">{value()?.plan?.visualBible?.setting}</Text>
            </View></If>
            <For each={value()?.plan?.pages??[]}>{(page:any,index:number)=><PlanPage page={page} index={index} settingNames={value()?.visualSettingNames}/>}</For>
            <If when={!planApproved()}><View class="flex-row">
              <Action label="确认课件规划并继续" text="确认规划" primary disabled={acting()||s.runningSessions()[id]} onPress={()=>decide(async()=>{
                const sha256=value().plan.sha256;
                const result=await request('/api/plan/approve',{sessionId:id,sha256});
                if(!result.plan||result.plan.sha256!==sha256||result.plan.approvedSha256!==sha256)throw Error('课件规划已变化，请重新审阅');
                await load();
                await resume(labels.coursewareWorkflow.planPrompt);
              })}/>
            </View></If>
          </Section>
        </If>
      </View>
    </Scroll>
  </If></>;
}
function Office({s,id,workflow,reloadWorkflow,navigation}:{s:Store;id:string;workflow?:()=>any;reloadWorkflow?:()=>Promise<void>;navigation?:()=>any}) {
  const url=signal(''),failure=signal(''),embedded=signal(true),unavailableReason=signal('');let disposed=false;
  const openedInstance=signal(s.boot().hostInstance);
  const stale=()=>!!url()&&openedInstance()!==s.boot().hostInstance;
  const inspectionOpen=signal(false),candidateOpen=signal(false),imageOpen=signal(false);
  effect(()=>{if(s.candidateTarget()?.sessionId===id){inspectionOpen.set(true);candidateOpen.set(true);imageOpen.set(false);}});
  effect(()=>{const theme=colorScheme();if(url()&&!stale())void request('/api/editor/theme',{sessionId:id,theme}).catch(error=>{if(!disposed)failure.set(String(error));});});
  const open=async()=>{try{const result=await s.openEditor(id);if(!disposed){const canEmbed=platform.os!=='linux'||result?.nativeWebview?.testOnlySandboxBypass===true||await nativeWebviewSandboxAvailable();if(disposed)return;embedded.set(canEmbed);unavailableReason.set('当前原生进程无法创建 WebKit 沙箱，请为此应用配置 userns 权限。');openedInstance.set(result?.hostInstance);failure.set('');url.set(result?.url?result.url+(result.url.includes('?')?'&':'?')+'hostInstance='+encodeURIComponent(result.hostInstance??''):'' );}}catch(cause){failure.set(cause instanceof Error?cause.message:String(cause));throw cause;}};
  const reconnect=()=>void s.run(async()=>{
    const result=await AlertDialog.show({title:'重新连接课件？',description:'业务 Host 已重启。将重新打开当前任务最后保存的课件；旧窗口中未保存的修改不会自动重放。',actions:[{id:'cancel',label:'取消',role:'cancel'},{id:'reconnect',label:'打开已保存课件'}]});
    if(result.action==='reconnect'){await open();}
  });
  void s.run(open);cleanup(()=>{disposed=true;});
  const editorError=()=>stale()?'业务 Host 已重启，请重新连接课件':url()&&s.editorStatus().failure;
  const hasSvg=signal(false);
  effect(()=>{
    if(workflow?.()?.task?.taskType!=='plain')return;
    let current=true;
    void request('/api/presentation',{sessionId:id,action:'inspect'}).then(result=>{
      if(current)hasSvg.set(result.project?.hasSvg===true);
    }).catch(()=>{});
    return ()=>{current=false;};
  });
  const savedPages=():{pageNumber:number}[]=>{
    const receipt=s.teachingRefresh()[id];
    return receipt?.startsWith('[')?JSON.parse(receipt):[];
  };
  const closeInspection=()=>{
    inspectionOpen.set(false);
    imageOpen.set(false);
    candidateOpen.set(false);
  };
  const refreshing=signal(false),saving=signal(false);
  const publishOpen=signal(false);
  const readOnly=()=>!!s.editorStatus().readOnly;
  const changing=()=>saving()||!!s.editorStatus().saving;
  const importNarration=(source:'notes'|'external')=>void s.run(async()=>{
    const {baseline,text}=await request('/api/editor/import-narration',{sessionId:id,action:'preview',source});
    s.edit(source==='notes'?'预览原 PPT 备注':'粘贴外部讲解稿',[
      {id:'text',label:`第 ${baseline.pageNumber} 页讲解词`,value:text,multiline:true,plainText:true,required:true},
    ],async value=>{
      const result=await request('/api/editor/import-narration',{sessionId:id,action:'save',source,baseline,text:value.text});
      s.notice.set(`已保存第 ${result.pageNumber} 页讲解词`);
      await request('/api/editor/teaching',{sessionId:id,open:true});
    });
  });
  const refresh=async()=>{
    refreshing.set(true);
    try{await reloadWorkflow?.();}
    finally{refreshing.set(false);}
  };
  const canShare=()=>!!url()&&!!workflow?.()?.task?.sourcePath&&!readOnly();
  const canImportNarration=()=>!!url()&&workflow?.()?.task?.taskType==='import'&&!readOnly();
  const narrationImportBlocked=()=>changing()||!s.editorStatus().ready||!!s.editorStatus().dirty||!!s.runningSessions()[id];
  const copying=signal(false);
  let pendingExportId:string|undefined;
  const exportStatus=async(requestId?:string)=>request('/api/editor/copy-project/status',{sessionId:id,requestId});
  const showExport=(state:any)=>{
    if(state.status==='failed')throw Error(state.error);
    s.notice.set(state.status==='done'?'已复制课件整包到 '+state.path:
      state.status==='running'?'课件整包正在导出':'当前任务还没有导出记录');
  };
  const copyProject=()=>void s.run(async()=>{
    if(copying())return;
    copying.set(true);
    try{
      pendingExportId??=crypto.randomUUID();
      let state=await request('/api/editor/copy-project/start',{sessionId:id,requestId:pendingExportId});
      pendingExportId=state.requestId;
      if(state.status==='running')showExport(state);
      while(state.status==='running'){
        await new Promise(resolve=>setTimeout(resolve,500));
        state=await exportStatus(pendingExportId);
      }
      pendingExportId=undefined;
      showExport(state);
    }finally{copying.set(false);}
  });
  let moreAnchor:ViewRef|undefined;
  const more=async()=>{
    const frame=await moreAnchor?.measure();
    await Menu.popup([
    {label:'检查',checked:inspectionOpen(),onSelect:()=>inspectionOpen()?closeInspection():inspectionOpen.set(true)},
    ...(canShare()?[
      {label:'复制课件整包',disabled:copying()||changing()||!s.editorStatus().ready||!!s.runningSessions()[id],onSelect:copyProject},
      {label:'查看最近导出结果',onSelect:()=>void s.run(async()=>showExport(await exportStatus()))},
    ]:[]),
    ...(hasSvg()?[{label:'页面预览',onSelect:()=>void s.run(()=>s.openPanel('workspace','presentation'))}]:[]),
    ...(canImportNarration()?[
      {label:'读取备注',disabled:narrationImportBlocked(),onSelect:()=>importNarration('notes')},
      {label:'粘贴讲稿',disabled:narrationImportBlocked(),onSelect:()=>importNarration('external')},
    ]:[]),
    ...(reloadWorkflow?[{label:'刷新状态',disabled:refreshing(),onSelect:()=>void s.run(refresh)}]:[]),
    ],frame?{x:frame.pagePosition.x,y:frame.pagePosition.y+frame.bounds.size.height}:undefined);
  };
  const save=()=>void s.run(async()=>{
    saving.set(true);
    try{
      const result=await request('/api/editor/save',{sessionId:id});
      s.notice.set(`课件已保存 (${result.bytes??0} bytes)`);
    }finally{saving.set(false);}
  });
  const toolbar=(sync?:()=>void,syncBlocked?:()=>boolean)=>
   <Scroll horizontal class="h-11 shrink-0 border-b border-border">
   <View testID="office-toolbar" class="h-full px-3 flex-row items-center justify-between gap-3" style={{minWidth:s.panelLayout().panelWidth-5}}>
    {navigation?.()}
    <View class="flex-row shrink-0 items-center gap-1.5">
     <If when={!!sync}><Action label="同步" disabled={syncBlocked?.()} onPress={()=>sync?.()}/></If>
     <If when={canShare()}><Action label="发布" selected={publishOpen()} onPress={()=>publishOpen.set(!publishOpen())}/></If>
     <View ref={ref=>{moreAnchor=ref;}}><Action label="更多编辑操作" text="···" onPress={()=>void s.run(more)}/></View>
     <Action label="保存" primary disabled={stale()||changing()||readOnly()||!s.editorStatus().canSave} onPress={save}/>
    </View>
   </View></Scroll>;
  return <View testID="office-surface" class="flex-1 min-h-0">
   <If when={canShare()} else={toolbar()}>
    <CoursewareDelivery s={s} id={id} active={publishOpen()} disabled={stale()||changing()}
      title={s.boot().sessions.find((session:any)=>session.id===id)?.title??'课件'} toolbar={toolbar} onSync={()=>publishOpen.set(true)}/>
   </If>
   <If when={!!editorError()}><View role="alert" testID="office-error" class="border-b border-border px-3 py-1 flex-row flex-wrap items-center gap-x-2">
    <Text class="text-xs text-destructive">{editorError()}</Text>
    <If when={stale()}><Action label="重新连接已保存课件" text="重连" primary onPress={reconnect}/></If>
   </View></If>
   <View class="flex-1 min-h-0 flex-row"><View class="flex-1 min-h-0"><For each={url()&&embedded()?[url()]:[]}>{source=><WebView src={source} class="flex-1" onError={event=>{
     if(event.code==='ERR_FEATURE_UNAVAILABLE_ON_PLATFORM'){
      unavailableReason.set(platform.os==='windows'?'无法启动 WebView2，请检查系统的 Microsoft Edge WebView2 Runtime。':event.message);
      embedded.set(false);
     }else failure.set(event.message);
    }}/>}</For><If when={!!url()&&!embedded()}><Empty title="当前系统无法内嵌编辑器" description={'WiseOffice 编辑服务已启动。'+unavailableReason()}><Action label="在浏览器中打开编辑器" primary onPress={()=>void s.run(()=>openUrl(url()))}/><Text class="text-xs text-muted-foreground">浏览器连接的是同一课件；Chat 修改、保存和教学同步继续使用当前会话。</Text></Empty></If><If when={!url()}><Empty title={failure()?'课件未能打开':'正在打开课件'} description={failure()||'正在连接当前任务绑定的 PPTX。'}><If when={!!failure()}><Action label="重试打开课件" onPress={()=>void s.run(async()=>{failure.set('');await open();})}/></If></Empty></If></View><If when={inspectionOpen()}><Scroll class="border-l border-border" style={{width:"45%",maxWidth:360}}><View class="p-3 gap-2"><View class="flex-row items-center"><Text class="text-sm font-semibold text-foreground flex-1">课件检查</Text><Action label="关闭检查" onPress={closeInspection}/></View><PptxInspection s={s} id={id} enabled={!changing()&&!readOnly()&&!!s.editorStatus().canSave&&!s.editorStatus().dirty}/>
    <If when={savedPages().length>0}>
     <View class="gap-1 border-t border-border pt-2">
      <Text class="text-xs text-muted-foreground">{labels.panel.pptEditor.teachingSaved}</Text>
      <For each={savedPages()}>{page=><Text class="text-xs text-foreground">{labels.panel.pptEditor.teachingPage.replace('{{page}}',String(page.pageNumber))}</Text>}</For>
     </View>
    </If>
    <View class="flex-row flex-wrap gap-2 border-t border-border pt-2">
     <If when={!imageOpen()}><Action label="图片素材" onPress={()=>{candidateOpen.set(false);imageOpen.set(true);}}/></If>
     <If when={!candidateOpen()}><Action label="PPTX 候选" onPress={()=>{imageOpen.set(false);candidateOpen.set(true);}}/></If>
    </View>
    <If when={imageOpen()}><ImageReview s={s} id={id} close={()=>imageOpen.set(false)}/></If><If when={candidateOpen()}><PptxCandidateReview s={s} id={id} close={()=>candidateOpen.set(false)}/></If>
   </View></Scroll></If>
  </View></View>;
}
function Changes({s,id,pulls}:{s:Store;id:string;pulls:boolean}) {
  const data=signal<any>(null);const load=async()=>data.set(await request(pulls?'/api/pulls':'/api/review',{sessionId:id}));void s.run(load);
  return <View class="flex-1 min-h-0"><View class="px-8 py-6 flex-row gap-3 items-center"><Text class="text-xl font-semibold flex-1 text-foreground">{pulls?'Pull Requests':'变更审阅'}</Text><Action label="刷新变更" onPress={()=>void s.run(load)}/></View><If when={pulls}><Scroll class="flex-1"><View class="px-8"><For each={data()?.pulls??[]}>{(pull:any)=><Row title={`#${pull.number} ${pull.title}`} description={`${pull.headRefName} → ${pull.baseRefName}`}><Action label="打开 PR" onPress={()=>void s.run(()=>openUrl(pull.url))}/></Row>}</For></View></Scroll></If><If when={!pulls}><Editor value={data()?.diff??''} readOnly language="diff" placeholder="当前没有未提交变更。" class="flex-1"/></If></View>;
}
function Scheduled({s}:{s:Store}) {
  const tasks=signal<any[]>([]),runs=signal<any[]>([]);const load=async()=>tasks.set((await rpc('scheduled.list')).tasks);void s.run(load);
  const edit=(task?:any)=>s.edit(task?'编辑定时任务':'创建定时任务',[
    {id:'title',label:'名称',value:task?.title,required:true},{id:'prompt',label:'任务指令',value:task?.prompt,multiline:true,required:true},
    {id:'cadence',label:'周期',value:task?.cadence??'daily',options:[['daily','每天'],['weekly','每周']]},
    {id:'hour',label:'小时（本地时间 0–23）',value:task?.schedule?.hour??9},{id:'minute',label:'分钟（0–59）',value:task?.schedule?.minute??0},{id:'weekday',label:'星期',value:String(task?.schedule?.weekday??0),options:[['0','周一'],['1','周二'],['2','周三'],['3','周四'],['4','周五'],['5','周六'],['6','周日']]},
    {id:'workspacePath',label:'项目',value:task?.workspacePath??s.boot().projects[0]?.path,options:s.boot().projects.map((project:any)=>[project.path,project.name??leafName(project.path)])},
  ],async v=>{await rpc(task?'scheduled.update':'scheduled.create',{title:v.title,prompt:v.prompt,cadence:v.cadence,workspacePath:v.workspacePath,schedule:{hour:Number(v.hour),minute:Number(v.minute),weekday:Number(v.weekday)},...(task?{id:task.id}:{}),enabled:task?.enabled??false,mode:'agent',permissionMode:'ask'});await load();});
  return <Scroll class="flex-1"><View class="w-full max-w-[900px] self-center px-8 py-6"><Section title="定时任务" description="配置保存到独立业务内核。"><View class="flex-row"><Action label="创建定时任务" primary onPress={()=>edit()}/></View><For each={tasks()}>{(task:any)=><Row title={task.title} description={task.prompt}><Toggle label={'启用 '+task.title} checked={task.enabled} onChange={enabled=>void s.run(async()=>{await rpc('scheduled.update',{id:task.id,enabled});await load();})}/><Action label="立即运行" onPress={()=>void s.run(async()=>{const run=await request('/api/scheduled/run',{id:task.id});await s.reload();await s.select(run.sessionId);})}/><Action label="运行记录" onPress={()=>void s.run(async()=>runs.set((await rpc('scheduled.listRuns',{taskId:task.id,limit:100})).runs??[]))}/><Action label="编辑任务" onPress={()=>edit(task)}/><Action label="删除定时任务" danger onPress={()=>void s.remove('删除此定时任务？',async()=>{await rpc('scheduled.delete',{id:task.id});await load();})}/></Row>}</For><For each={runs()}>{(run:any)=><Row title={run.status} description={run.errorCode??run.startedAt}><Action label="打开运行对话" onPress={()=>void s.run(()=>s.select(run.sessionId))}/></Row>}</For><If when={!tasks().length}><Empty title="没有定时任务"/></If></Section></View></Scroll>;
}
