import {leafName} from '../renderer/vendor/apps/desktop/src/lib/chat-links';
import {cleanup,Image,Scroll,signal,View} from 'nsh';
import {AlertDialog,Button,Editor} from 'nsh/base';
import {Text} from './Typography';
import {Action,Empty,For} from './ui';
import {OriginalIcon} from '../DeckWiseIcon';
import {FilePreview} from './FilePreview';
import {request} from './api';
import type {Store} from './Desktop';

const isDirectory=(entry:any)=>entry.isDir||entry.kind==='dir'||entry.type==='directory';
export function Files(props:{s:Store;id:string;svg:boolean}){
 const dirs=signal<Record<string,any[]>>({}),expanded=signal<string[]>([]),selected=signal(''),content=signal(''),image=signal(''),kind=signal(''),sha=signal(''),dirty=signal(false),loading=signal(false),saving=signal(false),error=signal(''),preview=signal(false),dirErrors=signal<Record<string,string>>({});
 let alive=true,readGeneration=0,opening=0;const dirGenerations=new Map<string,number>();let savePromise:Promise<void>|undefined;
 const writable=()=>props.s.boot().sessions.find((item:any)=>item.id===props.id)?.mode!=='chat';
 const editable=()=>writable()&&/\.(md|json|txt|svg|css|ts|tsx|js|html)$/i.test(selected());
 const load=async(path='')=>{
  const generation=(dirGenerations.get(path)??0)+1;dirGenerations.set(path,generation);
  try{const result=await request('/api/fs/list',{sessionId:props.id,path});if(alive&&dirGenerations.get(path)===generation){dirs.set({...dirs(),[path]:result.entries});const errors={...dirErrors()};delete errors[path];dirErrors.set(errors);}}
  catch(cause){if(alive&&dirGenerations.get(path)===generation)dirErrors.set({...dirErrors(),[path]:cause instanceof Error?cause.message:String(cause)});}
 };
 const read=async(path:string)=>{
  const generation=++readGeneration;selected.set(path);loading.set(true);error.set('');kind.set('');preview.set(false);
  try{const result=await request('/api/fs/read',{sessionId:props.id,path});if(!alive||generation!==readGeneration)return;
   kind.set(result.kind);content.set(result.content??'');image.set(result.dataUrl??'');sha.set(result.sha256??'');dirty.set(false);preview.set(result.kind==='text'&&/\.(md|markdown)$/i.test(path));
  }catch(cause){if(alive&&generation===readGeneration)error.set(cause instanceof Error?cause.message:String(cause));}finally{if(alive&&generation===readGeneration)loading.set(false);}
 };
 const save=()=>{
  if(savePromise)return savePromise;
  const path=selected(),text=content(),expectedSha256=sha();saving.set(true);
  const operation=(async()=>{await request('/api/fs/write',{sessionId:props.id,path,content:text,expectedSha256});const result=await request('/api/fs/read',{sessionId:props.id,path});
   if(alive&&selected()===path){if(result.kind!=='text'||result.content!==text)throw Error('保存后文件已被其他操作修改；保留本地编辑，请核对文件后再继续');sha.set(result.sha256??'');image.set(result.dataUrl??'');dirty.set(content()!==text);props.s.notice.set('文件已保存');}
  })().finally(()=>{saving.set(false);savePromise=undefined;});savePromise=operation;return operation;
 };
 const leave=async()=>{await savePromise;if(!dirty())return;const answer=await AlertDialog.show({title:'保存文件修改？',description:selected(),actions:[{id:'cancel',label:'继续编辑',role:'cancel'},{id:'save',label:'保存并继续'}]});if(answer.action!=='save')throw Error('已保留当前文件编辑');await save();if(dirty())throw Error('保存期间文件已修改，请再次保存');};
 props.s.setBeforeLeave(leave);cleanup(()=>{alive=false;readGeneration++;props.s.setBeforeLeave();});
 const open=async(path:string)=>{
  const sequence=++opening;await leave();if(!alive||sequence!==opening)return;
  if(/\.(pdf|docx?|pptx?|xlsx?|odt|odp|ods)$/i.test(path)){readGeneration++;await props.s.openAttachment({path,name:leafName(path)},props.id);return;}
  await read(path);
 };
 const toggle=async(path:string)=>{if(expanded().includes(path)){expanded.set(expanded().filter(item=>item!==path));return;}expanded.set([...expanded(),path]);if(!dirs()[path])await load(path);};
 const tree=(path:string,depth=0):any=><View><If when={!!dirErrors()[path]}><Text class="px-3 text-xs text-destructive">{dirErrors()[path]}</Text><Action label={'重试目录 '+(path||'项目文件')} onPress={()=>void load(path)}/></If><For each={(dirs()[path]??[]).filter(entry=>!props.svg||isDirectory(entry)||/\.svg$/i.test(entry.name))}>{entry=>{const target=entry.path??[path,entry.name].filter(Boolean).join('/'),folder=isDirectory(entry);return <View><Button accessibilityLabel={(folder?'文件夹 ':'')+entry.name} selected={selected()===target} onPress={()=>void props.s.run(()=>folder?toggle(target):open(target))} style={{paddingLeft:8+depth*14}} class="h-8 flex-row items-center gap-2 pr-2 rounded-md hover:bg-secondary selected:bg-secondary"><If when={folder}><OriginalIcon name={expanded().includes(target)?'IconChevronDown':'IconChevronRight'} size={12}/></If><OriginalIcon name={folder?'IconFolder':'IconFileText'} size={14}/><Text class="flex-1 min-w-0 truncate text-xs text-foreground">{entry.name}</Text></Button><If when={folder&&expanded().includes(target)}>{tree(target,depth+1)}</If></View>;}}</For></View>;
 void load();
 return <View class="flex-1 flex-row min-h-0"><View style={{width:'30%',minWidth:140,maxWidth:250}} class="border-r border-border min-h-0"><View class="p-3 gap-2"><Text class="text-xs font-medium text-foreground">项目文件</Text><View class="flex-row flex-wrap gap-2"><Action label="刷新文件" onPress={()=>void Promise.all(['',...expanded()].map(path=>load(path)))}/><If when={writable()}><Action label="新建文本文件" onPress={()=>props.s.edit('新建文本文件',[{id:'path',label:'项目内相对路径',value:props.svg?'drawing.svg':'notes.md',required:true},{id:'content',label:'内容',multiline:true,value:props.svg?'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#f5f5f5"/></svg>':''}],async value=>{await leave();await request('/api/fs/write',{sessionId:props.id,...value,createOnly:true});await load();await read(value.path);})}/></If></View></View><Scroll testID="workspace-file-tree" class="flex-1 min-h-0"><View class="px-1">{tree('')}</View></Scroll></View>
  <View class="flex-1 min-w-0 min-h-0"><If when={!selected()}><Empty title={props.svg?'选择一个 SVG 文件':'选择文件查看或编辑'}/></If><If when={!!selected()}><View class="min-h-12 px-3 py-2 flex-row flex-wrap items-center gap-2 border-b border-border"><Text class="text-xs flex-1 text-foreground">{selected()}{dirty()?' · 未保存':''}</Text><If when={kind()==='text'&&/\.(md|markdown)$/i.test(selected())}><Action label={preview()?'查看源码':'预览文档'} disabled={loading()||saving()} onPress={()=>void props.s.run(async()=>{if(!preview())await leave();preview.set(!preview());})}/></If><If when={kind()==='text'&&/\.html$/i.test(selected())}><Action label="预览网页" onPress={()=>void props.s.run(async()=>{await leave();await props.s.openChatFileRef({path:selected(),name:leafName(selected())},props.id);})}/></If><If when={!loading()&&!error()&&/^\.deckwise-ppt\/projects\/[^/]+\/svg_output\/[^/]+\.svg$/i.test(selected())}><Action label="在页面编辑器中打开" onPress={()=>void props.s.run(()=>props.s.openPanel('slide:'+selected()))}/></If><If when={editable()}><Action label={saving()?'保存中…':'保存文件'} disabled={!dirty()||saving()||loading()} primary onPress={()=>void props.s.run(save)}/></If></View>
   <If when={loading()}><Empty title="正在读取文件…"/></If><If when={!!error()}><Empty title="无法读取文件" description={error()}><Action label="重试文件" onPress={()=>void read(selected())}/></Empty></If>
   <If when={!loading()&&!error()&&kind()==='text'&&preview()}><FilePreview sessionId={props.id} file={{path:selected(),name:leafName(selected())}} onOpen={file=>void props.s.run(()=>props.s.openAttachment(file,props.id))} onOpenUrl={url=>void props.s.run(()=>props.s.openBrowser(url,props.id))}/></If>
   <If when={!loading()&&!error()&&kind()==='text'&&!preview()}><View class="flex-1 flex-row min-h-0"><Editor testID="workspace-file-editor" value={content()} language={selected().split('.').pop()?.toLowerCase()} readOnly={!editable()||saving()} softWrap onChange={event=>{if(!editable()||saving())return;content.set(event.value);dirty.set(true);}} class="flex-1 min-h-0"/><If when={!!image()}><View class="flex-1 border-l border-border"><Text class="p-3 text-xs text-muted-foreground">已保存的 SVG 预览</Text><Image src={image()} class="flex-1 w-full" style={{objectFit:'contain'}}/></View></If></View></If>
   <If when={!loading()&&!error()&&kind()==='image'}><Image src={image()} class="flex-1 w-full" style={{objectFit:'contain'}}/></If><If when={!loading()&&!error()&&!!kind()&&!['text','image'].includes(kind())}><Empty title="此文件不能作为文本编辑"><Action label="打开文件预览" onPress={()=>void props.s.run(()=>props.s.openAttachment({path:selected(),name:leafName(selected())},props.id))}/></Empty></If>
  </If></View>
 </View>;
}
