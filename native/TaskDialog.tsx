import {leafName} from '../renderer/vendor/apps/desktop/src/lib/chat-links';
import {Text,Input,fieldSurface} from './Typography';
import {effect,Scroll,signal,View,windowSize} from 'nsh';
import {Button} from 'nsh/base';
import {request} from './api';
import type {CoursewareScriptPage} from '../renderer/vendor/packages/shared/src/courseware-script-generation';
import {labels} from './origin/labels';
import {Action,Choose,Toggle,DesktopDialog} from './ui';
import {OriginalIcon} from '../DeckWiseIcon';
import type {Store} from './Desktop';
import {configuredModels,providerReady} from './provider-config';
import {composerProviderDisplayName} from './origin/composer-models.js';

export type TaskRequest={projectPath:string;taskType:'plain'|'scene'|'import'|'free';quickstart:string};
export function TaskDialog(props:{s:Store;request:TaskRequest}) {
 const t=labels.coursewareTask,story=labels.coursewareStory;
 const stylePresets=(['cartoon3d','cartoon2d','vector','watercolor','papercut','realistic'] as const).map(key=>t[key]);
 const kind=signal(props.request.taskType),brief=signal(''),project=signal(props.request.projectPath),education=signal<Record<string,any>>({}),mode=signal<'direct'|'story'|'script'>('direct'),more=signal(false),advanced=signal(false),busy=signal(false),failure=signal('');
 const script=signal<{name:string;pages:CoursewareScriptPage[]}|null>(null), previewPage=signal(0),picking=signal(false);
 const dialogBusy=()=>busy()||picking();
 const free=()=>kind()==='free';
 const skills=signal<{id:string;name:string}[]>([]),skillId=signal('');
 effect(()=>{
  const path=project();
  if(!free()||!path)return;
  let active=true;
  skills.set([]);skillId.set('');
  void request('/api/composer/skills',{projectPath:path}).then(result=>{
   if(active)skills.set(result.skills.filter((skill:{id:string})=>!skill.id.startsWith('deckwise/')));
  },()=>{});
  return()=>{active=false;};
 });
 const scriptMode=()=>!free()&&kind()!=='import'&&mode()==='script';
 const pickScript=async()=>{
  if(dialogBusy())return;
  picking.set(true);failure.set('');
  try{
   const selected=await request('/api/courseware/script/pick',{});
   if(!selected.canceled){script.set(selected);previewPage.set(0);}
  }catch{script.set(null);failure.set(labels.coursewareScript.invalid);}
  finally{picking.set(false);}
 };
 const title=signal('新建课件'),provider=signal('default'),model=signal('');
 const readyProviders=()=>props.s.boot().providers.filter(providerReady);
 const providerModels=()=>configuredModels(readyProviders().find((item:any)=>item.id===provider()));
 const initialModelId=()=>props.s.boot().settings.defaultModelId;
 const set=(key:string,value:string|boolean)=>{
  const next={...education(),[key]:value};
  if(next.schoolStage!=='kindergarten'||next.subject!=='english')delete next.fullEnglishTeaching;
  education.set(next);
 };
 const close=()=>{if(!dialogBusy())props.s.taskDialog.set(null);};
 const submit=async()=>{if(dialogBusy())return;busy.set(true);failure.set('');try{
  if(!project())throw Error('请选择任务所属的项目');
  if(free()){
   await props.s.createTask({projectPath:project(),title:title().trim()||'自由创作',conversationOnly:true,mode:'agent',providerId:provider(),modelId:model()},[skillId()?'/'+skillId():'',brief().trim()||props.request.quickstart].filter(Boolean).join(' '));
   props.s.taskDialog.set(null);return;
  }
  const context:Record<string,any>={...education()};
  const pageLimit=String(context.bodyPageLimit??'').trim();
  delete context.bodyPageLimit;
  if(scriptMode()&&!script())throw Error(labels.coursewareScript.required);
  if(scriptMode())context.bodyPageLimit=script()!.pages.length;
  else if(kind()!=='import'&&pageLimit){
   const limit=Number(pageLimit);
   if(!Number.isInteger(limit)||limit<1||limit>30)throw Error('正文页数范围为 1–30');
   context.bodyPageLimit=limit;
  }
  if(kind()!=='scene')delete context.visualStyle;
  if(context.schoolStage!=='kindergarten'||context.subject!=='english')delete context.fullEnglishTeaching;
  if(context.subject!=='other')delete context.customSubjectName;
  const initialBrief=brief().trim()||props.request.quickstart;
  const scriptFile=scriptMode()?script():null;
  await props.s.createTask({
   projectPath:project(),title:title().trim()||'新建课件',taskType:kind(),storyFirst:kind()!=='import'&&mode()==='story',
   ...(scriptFile?{scriptPages:scriptFile.pages}:{}),educationContext:context,providerId:provider(),modelId:model(),
   creation:{brief:initialBrief,scriptName:scriptFile?.name},
  },[scriptFile?labels.coursewareScript.startPrompt:'',initialBrief].filter(Boolean).join('\n\n'));
  props.s.taskDialog.set(null);
 }catch(error){failure.set(String(error instanceof Error?error.message:error));}finally{busy.set(false);}};
 const textField=(key:string,label:string,placeholder='选填')=><View style={{width:windowSize().width<=520?'100%':'48%'}} class="gap-2"><Text class="text-xs text-foreground">{label}</Text><Input disabled={busy()} accessibilityLabel={label} value={String(education()[key]??'')} placeholder={placeholder} maxLength={500} onChange={event=>set(key,event.value)} class={`h-9 rounded-xl px-3 text-sm text-foreground ${fieldSurface}`}/></View>;
 const selectField=(key:string,label:string,options:[string,string][])=><View style={{width:windowSize().width<=520?'100%':'48%'}} class="gap-2"><Text class="text-xs text-foreground">{label}</Text><Choose field disabled={busy()} label={label} value={education()[key]??''} options={options} onChange={value=>set(key,value)}/></View>;
 return <DesktopDialog id="new-task" title={t.title} busy={dialogBusy()} closeOnBackdropPress={!dialogBusy()} onDismiss={close} width={620} height={860} class="rounded-[18px] bg-popover border border-border" backdropClass="bg-black/30 dark:bg-black/55">
  <View class="px-6 pt-6 pb-4 gap-2"><View class="flex-row items-center"><Text class="flex-1 text-lg font-semibold text-foreground">{t.title}</Text><Button accessibilityLabel="关闭" disabled={dialogBusy()} onPress={close} class="h-6 w-6 items-center justify-center rounded-md"><OriginalIcon name="IconX" size={16}/></Button></View><Text class="text-xs text-muted-foreground">{t.description}</Text></View>
  <Scroll testID="task-dialog-body" class="flex-1 min-h-0"><View class="px-6 pb-6 gap-5">
   <View class="gap-2"><Text class="text-sm text-foreground">{t.type}</Text>{(['plain','scene','import','free'] as const).map(value=><Button accessibilityLabel={value==='free'?'自由创作':t[value]} disabled={busy()} selected={kind()===value} onPress={()=>kind.set(value)} class="min-h-[64px] flex-row items-center gap-3 rounded-xl border border-foreground/10 px-3 py-3 selected:bg-foreground/5 selected:border-foreground/30"><View class={`h-4 w-4 items-center justify-center rounded-full border ${kind()===value?'border-foreground':'border-foreground/30'}`}><If when={kind()===value}><View class="h-2 w-2 rounded-full bg-foreground"/></If></View><View class="flex-1 gap-1"><Text class="text-sm font-medium text-foreground">{value==='free'?'自由创作':t[value]}</Text><Text class="text-xs text-muted-foreground">{value==='free'?'先在聊天里写稿、试做素材，或输入 / 选择 Skill。准备好后再决定课件形式。':t[(value+'Hint') as 'plainHint'|'sceneHint'|'importHint']}</Text></View></Button>)}</View>
   <If when={!free()&&kind()!=='import'}>
    <View class="gap-3">
     <Text class="text-sm font-medium text-foreground">{story.creationMode}</Text>
     <View class={windowSize().width<=520?"gap-2.5":"flex-row gap-2.5"}>
      {(['direct','story','script'] as const).map(value=><Button accessibilityLabel={value==='script'?labels.coursewareScript.mode:value==='story'?story.first:story.direct}
       selected={mode()===value} disabled={busy()} onPress={()=>mode.set(value)}
       class="grow basis-0 min-w-0 min-h-[92px] items-stretch gap-2 rounded-xl border border-foreground/10 p-3.5 selected:border-foreground/30 selected:bg-foreground/5 hover:bg-foreground/5 disabled:opacity-40">
       <View class="flex-row items-center gap-2">
        <OriginalIcon name={value==='direct'?'IconMonitor':'IconBookOpen'} size={19}/>
        <Text class="flex-1 text-sm font-medium text-foreground">{value==='script'?labels.coursewareScript.mode:value==='story'?story.first:story.direct}</Text>
        <View class={`h-4 w-4 items-center justify-center rounded-full border ${mode()===value?'border-foreground':'border-foreground/30'}`}><If when={mode()===value}><View class="h-2 w-2 rounded-full bg-foreground"/></If></View>
       </View>
       <Text class="text-[12px] leading-[18px] text-muted-foreground">{value==='script'?labels.coursewareScript.hint:value==='story'?story.modeHint:story.directHint}</Text>
      </Button>)}
     </View>
    </View>
   </If>
   <If when={free()&&skills().length>0}><Choose label="选择我的 Skill" value={skillId()} options={[['','先自由聊天'],...skills().map(({id,name})=>[id,name] as [string,string])]} onChange={value=>skillId.set(value)}/></If>
   <If when={scriptMode()}><View class="gap-2">
    <Action label={labels.coursewareScript.upload} disabled={picking()||busy()} onPress={()=>void pickScript()}/>
    <Text class="text-xs text-muted-foreground">{labels.coursewareScript.format}</Text>
    <If when={!!script()}><Text class="text-sm text-foreground">{labels.coursewareScript.count.replace('{{name}}',script()?.name??'').replace('{{count}}',String(script()?.pages.length??0))}</Text>
    {(script()?.pages??[]).map(page=><View><Action label={labels.coursewareScript.page.replace('{{number}}',String(page.pageNumber))} onPress={()=>previewPage.set(previewPage()===page.pageNumber?0:page.pageNumber)}/>
      <If when={previewPage()===page.pageNumber}><Text class="text-sm text-foreground">{page.segments.join('\n')}</Text></If></View>)}</If>
   </View></If>
   <View class="gap-2"><Text class="text-xs text-foreground">{t.brief}</Text><Input disabled={busy()} accessibilityLabel="课件需求" multiline value={brief()} maxLength={4000} placeholder={t.briefHint} onChange={event=>brief.set(event.value)} class={`h-[88px] rounded-xl px-3 py-3 text-sm text-foreground ${fieldSurface}`}/><Text class="text-xs text-muted-foreground">{t.briefReview}</Text></View>
   <If when={!free()}><View class="gap-3"><Text class="text-sm text-foreground">{t.education}</Text><View class="flex-row flex-wrap gap-4">{selectField('schoolStage',t.schoolStage,[['',t.unspecified],...(['kindergarten','primary','junior_high','senior_high'] as const).map(value=>[value,t[value]] as [string,string])])}{textField('grade',t.grade,t.gradeHint)}{selectField('subject',t.subject,[['',t.unspecified],...(['chinese','math','english','other'] as const).map(value=>[value,t[value]] as [string,string])])}<If when={education().subject==='other'}>{textField('customSubjectName',t.customSubjectName)}</If></View><If when={education().schoolStage==='kindergarten'&&education().subject==='english'}><View class="flex-row items-center gap-3"><Toggle disabled={busy()} label={t.fullEnglishTeaching} checked={education().fullEnglishTeaching===true} onChange={value=>set('fullEnglishTeaching',value)}/><Text class="text-sm text-foreground">{t.fullEnglishTeaching}</Text></View></If><If when={kind()!=='import'&&!scriptMode()}>{textField('bodyPageLimit','正文页数（Quiz 和互动另外增加）','选填')}</If><Action disabled={busy()} label={t.moreDetails} onPress={()=>more.set(!more())}/><If when={more()}><View class="flex-row flex-wrap gap-4">{textField('textbookVersion',t.textbookVersion)}{textField('chapter',t.chapter)}{textField('lessonType',t.lessonType)}</View></If></View>
   </If><If when={kind()==='scene'}>
    <View class="gap-3">
     <Text class="text-sm text-foreground">{t.visualStyle}</Text>
     <Choose disabled={busy()} field label={t.stylePreset}
      value={stylePresets.includes(education().visualStyle)?education().visualStyle:''}
      options={[[ '',t.styleCustom],...stylePresets.map(style=>[style,style] as [string,string])]}
      onChange={value=>set('visualStyle',value)}/>
     <View class="gap-2">
      <Text class="text-xs text-foreground">{t.styleDescription}</Text>
      <Input disabled={busy()} accessibilityLabel={t.styleDescription} value={education().visualStyle??''} placeholder={t.styleHint}
       multiline submitBehavior="newline" maxLength={500} onChange={event=>set('visualStyle',event.value)}
       class={`h-[68px] rounded-xl px-3 py-2 text-sm text-foreground ${fieldSurface}`}/>
     </View>
     <Text class="text-xs text-muted-foreground">{t.styleScope}</Text>
    </View>
   </If>
   <View class="gap-2"><Text class="text-xs text-foreground">项目</Text><Choose disabled={busy()} label="项目" value={project()} options={props.s.boot().projects.filter((item:any)=>item.path===project()||!props.s.boot().sessionSidebar?.projects?.[item.path]?.archived).map((item:any)=>[item.path,item.name??leafName(item.path)])} onChange={value=>project.set(value)}/></View>
   <Action disabled={busy()} label="任务与模型设置" onPress={()=>advanced.set(!advanced())}/><If when={advanced()}><View class="gap-3">
    <Text class="text-xs text-foreground">任务名称</Text><Input disabled={busy()} accessibilityLabel="任务名称" value={title()} onChange={event=>title.set(event.value)} class={`h-9 rounded-xl px-3 text-sm text-foreground ${fieldSurface}`}/>
    <Choose disabled={busy()} label="模型服务商" value={provider()} options={[
     ['default',initialModelId()?`使用默认模型 · ${initialModelId()}`:'使用默认模型'],
     ...readyProviders().map((item:any)=>[item.id,composerProviderDisplayName(item)] as [string,string]),
    ]} onChange={value=>{provider.set(value);model.set(providerModels()[0]?.id??'');}}/>
    <If when={provider()!=='default'}><Choose disabled={busy()} label="模型" value={model()} options={providerModels().map(item=>[item.id,item.alias||item.id])} onChange={value=>model.set(value)}/></If>
   </View></If>
   <If when={!!failure()}><Text class="text-xs text-destructive">{failure()}</Text></If>
  </View></Scroll><View class="px-6 py-4 flex-row justify-end gap-2 border-t border-border"><Action label="取消" disabled={dialogBusy()} onPress={close}/><Action label={busy()?t.creating:t.create} primary disabled={dialogBusy()||!project()||(scriptMode()&&!script())} onPress={()=>void submit()}/></View>
 </DesktopDialog>;
}
