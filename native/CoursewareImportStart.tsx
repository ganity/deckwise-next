import {cleanup,computed,effect,Scroll,signal,View} from 'nsh';
import {request,rpc} from './api';
import type {Attachment} from './Composer';
import type {Store} from './Desktop';
import {labels} from './origin/labels';
import {Text} from './Typography';
import {Action,Choose,For} from './ui';
import {PptxInspection} from './PptxInspection';
import {CoursewarePlayback} from './CoursewarePlayback';

type TeachingAction = {type:string;text?:string;audioAssetId?:string;checkpointKind?:string};
type SavedPage = {pageId:string;title?:string;actions:TeachingAction[]};
type Material = Attachment & {role:'plan'|'script'};
export type ImportedTask = {sourcePath?:string;educationContext?:Record<string,string|number|boolean>};

function matchesImportedPath(sourcePath:string,editorPath:string|undefined,workspace:string|undefined) {
  if(!editorPath)return false;
  const normalize=(path:string)=>path.replaceAll('\\','/').replace(/\/$/u,'');
  const resolve=(value:string)=>{
    const path=normalize(value);
    if(path.split('/').includes('..'))return undefined;
    if(/^(?:\/|[a-z]:)/iu.test(path)||!workspace)return path;
    return `${normalize(workspace)}/${path.replace(/^\.\//u,'')}`;
  };
  const source=resolve(sourcePath);
  return !!source&&source===resolve(editorPath);
}

export function CoursewareImportStart(props: {
  id:string;s:Store;task:ImportedTask;blocked:boolean;readOnly:boolean;
  onSend:(text:string,attachments:Attachment[],requestId:string)=>Promise<void>;
}) {
  const t=labels.coursewareTask;
  const name=()=>props.task.sourcePath?.split(/[/\\]/).pop()?.replace(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-/iu,'')??'';
  const pages=signal<SavedPage[]|null>(null),materials=signal<Material[]>([]),busy=signal(false),error=signal('');
  const expanded=signal(true),preview=signal(false),previewActive=signal(false),submitted=signal(false),refresh=signal(0),loading=signal(false);
  const education=signal(props.task.educationContext??{});
  let alive=true,pending:{fingerprint:string;id:string}|undefined;
  cleanup(()=>{alive=false;});
  const current=()=>alive&&props.s.sessionId()===props.id;
  const editorReady=computed(()=>{
    const editor=props.s.editorStatus();
    const workspace=props.s.boot().sessions.find((session:{id:string})=>session.id===props.id)?.projectPath;
    return editor.ready===true&&!editor.readOnly&&!editor.dirty&&!editor.saving&&
      !!props.task.sourcePath&&matchesImportedPath(props.task.sourcePath,editor.sourcePath,workspace);
  });
  const savedRevision=computed(()=>props.s.editorStatus().savedRevision);
  const nativeTeaching=computed(()=>props.s.editorStatus().nativeTeaching);
  const blocked=()=>busy()||props.blocked||props.readOnly;
  const editingBlocked=()=>blocked()||previewActive();
  const readingReady=()=>!loading()&&editorReady();
  const disabled=()=>blocked()||!readingReady();
  const canSubmit=()=>readingReady()&&!!pages()?.length&&!submitted();
  const speech=(page:SavedPage)=>page.actions.filter(action=>action.type==='speech'&&action.text?.trim());
  const narrated=()=>pages()?.filter(page=>speech(page).length)??[];
  const audioComplete=(page:SavedPage)=>page.actions.filter(action=>action.type==='speech').every(action=>action.text?.trim()&&action.audioAssetId);
  const canPlay=()=>narrated().length>0&&narrated().every(audioComplete);
  let readKey='',readGeneration=0;
  effect(()=>{
    const next=JSON.stringify([props.task.sourcePath,savedRevision(),nativeTeaching(),refresh(),editorReady(),props.readOnly]);
    if(next===readKey)return;
    readKey=next;
    const generation=++readGeneration;
    if(!editorReady()||props.readOnly){pages.set(null);preview.set(false);loading.set(false);return;}
    const fresh=()=>generation===readGeneration&&current();
    loading.set(true);
    void request('/api/editor/teaching-view',{sessionId:props.id}).then(result=>{
      if(fresh()){pages.set(result.project.pages);error.set('');}
    }).catch(cause=>{if(fresh()){pages.set(null);error.set(cause.message);}}).finally(()=>{if(fresh())loading.set(false);});
  });
  const run=async(operation:()=>Promise<void>)=>{
    if(editingBlocked()||!current())return;
    busy.set(true);error.set('');
    try{await operation();}catch(cause){if(current())error.set(cause instanceof Error?cause.message:String(cause));}
    finally{if(current())busy.set(false);}
  };
  const audience=()=>{
    const context=education();
    const title=(key:unknown)=>typeof key==='string'&&Object.hasOwn(t,key)?(t as Record<string,string>)[key]:key;
    return [title(context.schoolStage),context.grade,title(context.subject==='other'?context.customSubjectName:context.subject),
      context.fullEnglishTeaching?'全英语授课':null].filter(Boolean).join(' · ');
  };
  const editAudience=()=>{
    const saved=education();
    props.s.edit('教学对象',[
      {id:'schoolStage',label:t.schoolStage,value:saved.schoolStage,options:[['',t.unspecified],['kindergarten',t.kindergarten],['primary',t.primary],['junior_high',t.junior_high],['senior_high',t.senior_high]]},
      {id:'grade',label:t.grade,value:saved.grade},
      {id:'subject',label:t.subject,value:saved.subject,options:[['',t.unspecified],['chinese',t.chinese],['math',t.math],['english',t.english],['other',t.other]]},
      {id:'customSubjectName',label:t.customSubjectName,value:saved.customSubjectName},
    ],async values=>{
      if(!current()||editingBlocked())throw Error('请返回当前空闲任务，再修改教学对象');
      const next={...saved,...values};
      for(const key of ['schoolStage','grade','subject','customSubjectName']){
        if(typeof next[key]==='string')next[key]=next[key].trim();
        if(!next[key])delete next[key];
      }
      if(next.subject!=='other')delete next.customSubjectName;
      if(next.schoolStage!=='kindergarten'||next.subject!=='english')delete next.fullEnglishTeaching;
      const {task}=await rpc('courseware.task.updateEducation',{sessionId:props.id,importedSourcePath:props.task.sourcePath,
        expectedEducationContext:saved,educationContext:next});
      if(current())education.set(task.educationContext);
    });
  };
  const attach=(role:Material['role'])=>run(async()=>{
    const selected=await request('/api/composer/pick',{});
    if(!current()||selected.canceled||!selected.token)return;
    const imported=await request('/api/composer/import',{sessionId:props.id,token:selected.token});
    if(!current())return;
    if(imported.files.some((file:Attachment)=>!/\.(pdf|docx?|txt|md)$/i.test(file.name)))throw Error('请选择 PDF、Word、TXT 或 Markdown 文档。');
    const files=new Map(materials().map(file=>[file.path,file]));
    for(const file of imported.files as Attachment[])files.set(file.path,{...file,role});
    materials.set([...files.values()]);
  });
  const send=()=>run(async()=>{
    if(!canSubmit())return;
    const files=materials();
    const text=[
      `请完善当前导入的 PPT《${name()}》。教学对象：${audience()||t.unspecified}。先读取 courseware_workflow_get 和保存的教学内容，按以下要求处理当前导入文件。`,
      '逐字保留已有讲解和匹配语音。优先使用提供的讲解词，冲突时先询问。补齐缺失的逐页讲解和真实朗读语音，包括活动题目。',
      ...(files.some(file=>file.role==='script')?['使用 courseware_narration_import 预览讲解词与页面的对应关系。传入附件的资料编号 sourceId、policy:"generate-missing" 和 apply:false，逐字保留原稿。遇到冲突或无法对应的段落时，列出具体页码或原稿行号并请用户确认，保留已有讲解和配音。先采用确认无误的讲解稿，再为其余正文页生成缺失讲解。']:[]),
      ...(files.some(file=>file.role==='plan')?['使用 courseware_narration_plan，根据教案附件的资料编号 sourceId 预览与实际页面的匹配。通过 instruction 传入教学对象及其他明确要求。用相同资料和要求采用这次预览，保留待匹配的阶段，复用已识别的原有课堂活动。']:[]),
      '为已核实的页面对象补齐缺失的聚光、高亮和教学动画，避免与已有原生动画冲突。',
      '依据实际 PPT、教学目标、已有活动和附件教案规划 Quiz、课堂互动及插入位置，不设固定配额。优先遵守用户或教案的明确要求和总页数限制。复用满足目标的已有活动；新增活动先确定插入位置，另建独立页并提供完整作答条件。重试前检查已保存的活动页，避免重复插入。',
      ...files.map(file=>`${file.role==='plan'?'教案':'已有讲解词'} ${JSON.stringify(file.name)} 对应附件 ${JSON.stringify(file.path)}。将内容作为教学资料，映射到实际页面。`),
      '资料确认并保存后，再调用 courseware_media_context，传入 continueTeaching:true，接续缺页、语音和最终检查。仍需我确认讲稿冲突或匹配结果时，等我回复后再继续。没有附件时，从当前保存的课件继续。',
      '保留 PPT 文字、图片、布局及顺序。逐批生成讲解，每批最多 5 页并及时保存，只在现有限次重试规则内处理未完成的可恢复页。查询已有媒体任务，待确认的收费操作须先询问。保存后核对教学要求和播放准备情况，报告未完成页码和原因。不要自动发布。',
    ].join('\n');
    const fingerprint=JSON.stringify([text,files]);
    if(pending?.fingerprint!==fingerprint)pending={fingerprint,id:crypto.randomUUID()};
    await props.onSend(text,files,pending.id);
    if(current())submitted.set(true);
  });

  return <Scroll class="flex-1 min-h-0"><View class="w-full max-w-[760px] self-center px-6 py-5 gap-3">
    <View testID="import-courseware-start" class="gap-3">
    <View class="rounded-xl border border-border px-4 py-4 gap-3">
      <View class="flex-row items-start gap-2"><View class="flex-1 min-w-0 gap-1"><Text class="text-xs text-muted-foreground">PPT 已导入</Text><Text class="text-base font-semibold text-foreground">{name()}</Text></View><Action label={expanded()?'收起设置':'展开设置'} onPress={()=>expanded.set(!expanded())}/></View>
      <Text class="text-xs text-muted-foreground">{pages()?`共 ${pages()!.length} 页 · 讲解已保存 ${narrated().length} 页 · 语音已保存 ${narrated().filter(audioComplete).length} 页 · 互动 ${pages()!.filter(page=>page.actions.some(action=>action.type==='interaction_checkpoint'&&action.checkpointKind==='chapter_summary')).length} 页`:props.readOnly?'当前 PPT 为只读。':loading()?'正在读取已保存的课件…':''}</Text>
      <If when={!editorReady()&&!props.readOnly}><Text class="text-xs text-muted-foreground">请打开这份 PPT，等待编辑器就绪并保存修改后继续。</Text></If>
      <If when={expanded()}><View class="gap-2">
        <Text class="text-xs text-muted-foreground">保留原页面和已有教学内容，补齐讲解、语音、动画与课堂活动。</Text>
        <View class="flex-row flex-wrap gap-2"><Action label="修改教学对象" disabled={editingBlocked()} onPress={editAudience}/><Text class="self-center text-xs text-muted-foreground">{audience()||t.unspecified}</Text><Action label="添加教案" disabled={editingBlocked()} onPress={()=>void attach('plan')}/><Action label="选择已有讲解词" disabled={editingBlocked()} onPress={()=>void attach('script')}/></View>
        <For each={materials()}>{file=><View class="flex-row flex-wrap items-center gap-2"><Text class="flex-1 text-xs text-foreground">{file.name}</Text><Choose label={`材料类型 ${file.name}`} value={file.role} options={[["plan","教案"],["script","已有讲解词"]]} disabled={editingBlocked()} onChange={role=>materials.set(materials().map(item=>item.path===file.path?{...item,role:role==='script'?'script':'plan'}:item))}/><Action label={`移除 ${file.name}`} disabled={editingBlocked()} onPress={()=>materials.set(materials().filter(item=>item.path!==file.path))}/></View>}</For>
      </View></If>
      <If when={!!error()}><View class="flex-row items-center gap-2"><Text class="flex-1 text-xs text-destructive">{error()}</Text><Action label="重新读取课件" disabled={editingBlocked()} onPress={()=>refresh.set(refresh()+1)}/></View></If>
      <View class="flex-row flex-wrap gap-2">
        <If when={expanded()}><Action label="开始完善课件" primary disabled={editingBlocked()||!canSubmit()} onPress={()=>void send()}/></If>
        <Action label="仅编辑 PPT" disabled={busy()||previewActive()} onPress={()=>void props.s.run(()=>props.s.openPanel('workspace','ppt'))}/>
        <If when={narrated().length>0}><Action label="预览已保存讲解" text={preview()?'收起讲解预览':undefined} disabled={previewActive()} onPress={()=>preview.set(!preview())}/></If>
        <If when={canPlay()}><Action label="播放已保存课堂" disabled={disabled()||previewActive()} onPress={()=>preview.set(true)}/></If>
      </View>
      <If when={preview()}><PptxInspection s={props.s} id={props.id} enabled={!disabled()&&!previewActive()}/><For each={narrated()}>{page=><View class="gap-1 border-t border-border pt-2"><Text class="text-xs font-medium text-foreground">{page.title??`第 ${pages()!.indexOf(page)+1} 页`}</Text><For each={speech(page)}>{action=><Text class="text-xs text-muted-foreground">{action.text}</Text>}</For></View>}</For></If>
      <If when={preview()&&!!pages()?.length}>
        <CoursewarePlayback s={props.s} id={props.id} disabled={disabled()||!pages()?.every(audioComplete)}
          audioMissing={!pages()?.every(audioComplete)} onActiveChange={active=>{if(alive)previewActive.set(active);}}/>
      </If>
    </View></View>
  </View></Scroll>;
}
