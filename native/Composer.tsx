import {labels} from './origin/labels';
import {createVisualSettingPicker} from './VisualSettingPicker';
import {ComposerModelPicker} from './ComposerModelPicker';
import {composerModelsForProvider,composerProviderDisplayName,modelIdsMatch,composerModelBinding,initialThinkingLevelForBinding,thinkingLevelForProvider,thinkingProviderForModel} from './origin/composer-models.js';
import {providerThinkingLevels,resolveComposerThinkingProvider} from './origin/session-thinking';
import {Text,Input,typography} from './Typography';
import {resolveFontScale} from './origin/font-size';
import {Canvas,cleanup,colorScheme,effect,keymap,Overlay,platform,Scroll,signal,View,windowSize,type InputRef,type ViewRef,type ScrollRef} from 'nsh';
import {detectTrigger,applyCompletion,formatFileInsert,formatCommandInsert,rewriteIdeographicCommaTrigger,stripInlineComposerFileReferenceTokens,restoreInlineComposerFileReferenceTokens} from './origin/composer-trigger';
import {fuzzyMatchPath,fuzzyMatchCommand,selectBestMatches,compareMatches} from './origin/fuzzy';
import {Button,Popover} from 'nsh/base';
import {OriginalIcon} from '../DeckWiseIcon';
import {AttachmentView,attachmentTarget,type FileTarget} from './AttachmentView';
import {request,rpc} from './api';
import {contextColor,formatContextTokens} from './context-inspector.mjs';
export type Attachment={path:string;name:string;kind?:string;mimeType?:string;size?:number;token?:string};
export type PasteSelection={source:string;start:number;end:number};
export const replacePastedSelection=(text:string,selection?:PasteSelection)=>selection&&text===selection.source?text.slice(0,selection.start)+text.slice(selection.end):text;
export const modeCommand=/^\/(agent|plan|goal)-mode(?:\s+|$)/;
export type ComposerDraft={text:string;attachments:(Attachment|string)[];webSearchEnabled?:boolean};
export function insertComposerAttachments(draft:ComposerDraft,files:Attachment[],selection?:PasteSelection):ComposerDraft {
 if(!selection||draft.text!==selection.source||!files.length)return {...draft,attachments:[...draft.attachments,...files]};
 const tokens=new Set<string>();
 const attached=files.map(file=>{
  const name=file.name.replace(/[\r\n【】]/g,' ').slice(0,140);
  let number=1,token='【附件 '+name+'】';
  while(draft.text.includes(token)||tokens.has(token)){
   token='【附件 '+name+' '+(++number)+'】';
  }
  tokens.add(token);return {...file,token};
 });
 const insertion=attached.map(file=>file.token).join(' ');
 return {...draft,text:draft.text.slice(0,selection.start)+insertion+draft.text.slice(selection.end),attachments:[...draft.attachments,...attached]};
}
export function createComposerCatalog(providers:()=>any[],onError:(message:string)=>void){
 let mounted=true;cleanup(()=>{mounted=false;});
 const catalogs=signal<Record<string,any[]>>({}),catalogLoads=new Map<string,{key:string}>();
 const loadCatalogs=async()=>{
  await Promise.all(providers().filter(item=>item.enabled&&(item.hasSecret||item.hasOauth||item.authKind==='none')).map(async provider=>{
   const key=JSON.stringify(provider);if(catalogLoads.get(provider.id)?.key===key)return;const load={key};catalogLoads.set(provider.id,load);
   try{const result=await rpc('providers.listModels',{providerId:provider.id});if(mounted&&catalogLoads.get(provider.id)===load)catalogs.set({...catalogs(),[provider.id]:result.models??[]});}
   catch(error){if(catalogLoads.get(provider.id)===load){catalogLoads.delete(provider.id);if(mounted)onError(error instanceof Error?error.message:String(error));}}
  }));
 };
 const metadata=(value:string)=>{const {providerId,modelId}=JSON.parse(value),provider=providers().find(item=>item.id===providerId);return provider?composerModelsForProvider(provider,catalogs()[provider.id]).find(item=>typeof modelId==='string'&&modelIdsMatch(item.modelId,modelId)):undefined;};
 return {catalogs,loadCatalogs,metadata};
}

export function Composer(props:{workspacePath?:string;directories?:string[];onDirectories?:(paths:string[])=>void;onOpenDirectory?:(path:string)=>Promise<void>;draft:ComposerDraft;onChange:(draft:ComposerDraft)=>void;onAttach:(selection?:PasteSelection)=>Promise<void>;onVisualSettings?:(files:Attachment[],sessionId:string,selection?:PasteSelection)=>void|Promise<void>;createVisualSettingsSession?:()=>Promise<string>;onDropFiles?:(uris:string[],selection?:PasteSelection)=>Promise<void>;onPasteFiles?:(files:{name:string;data:string;mimeType?:string}[],selection?:PasteSelection)=>Promise<void>;onOpenAttachment?:(file:FileTarget)=>void;onSubmit:()=>Promise<void>;onPluginResult?:(result:any)=>void;onPluginComplete?:(text:string)=>void;onPluginError?:(message:string)=>void;onSteer?:()=>Promise<void>;onStop?:()=>void;configuration:any;providers:any[];onConfigure:(patch:any)=>Promise<void>;sessionId?:string;busy?:boolean;submissionBlocked?:boolean;disabled?:boolean;enterToSend?:boolean;largePasteThreshold?:number;home?:boolean;placeholderIndex?:number;modelLabel?:string;modelReady?:boolean;webSearchSupported?:boolean;managedSignedOut?:boolean;usage?:{input:number;output:number;contextTokens?:number;contextWindow?:number;latest?:{input:number;output:number;cacheRead?:number;cacheWrite?:number;reasoningTokens?:number};throughput?:number;throughputEstimated?:boolean;cacheRate?:number;toolCalls?:number;toolKinds?:number;toolTokens?:number;compaction?:{generation:number;summaryTokens:number}};contextUsageDisplay?:string;setRef?:(ref:InputRef)=>void;onError:(message:string)=>void}){
 const enhancementError=signal<{message:string;code:string}|null>(null);
 const attaching=signal(false),enhancing=signal(false),undo=signal<string|null>(null),composerWidth=signal(1000);let editVersion=0,mounted=true,inputRef:InputRef|undefined,composerRef:ViewRef|undefined,selection={start:0,end:0},unbindSteer:(()=>void)|undefined;cleanup(()=>{mounted=false;unbindSteer?.();});
 const {catalogs,loadCatalogs,metadata}=createComposerCatalog(()=>props.providers,props.onError);
 const contentHeight=signal(0),nativeLineHeight=signal(21),focused=signal(false),caret=signal(0),composition=signal(false),dismissed=signal(''),fileIndex=signal<{path:string;kind:'file'|'dir'}[]>([]),fileIndexPath=signal(''),skills=signal<{id:string;name:string;description?:string;argumentHint?:string;kind?:'template'|'plugin'}[]>([]),skillsPath=signal(''),highlight=signal(0);let composing=false,indexLoadedAt=0,skillsLoadedAt=0;const completionLoads=new Map<string,Promise<any>>();
 const completionLoad=(key:string,url:string,body:object)=>{let pending=completionLoads.get(key);if(!pending){pending=request(url,body).finally(()=>completionLoads.delete(key));completionLoads.set(key,pending);}return pending;};
 const visualPick=signal<PasteSelection|null>(null);
 const closeVisual=()=>visualPick.set(null);
 effect(()=>{const pick=visualPick();if(pick&&pick.source!==props.draft.text)closeVisual();});
 let frozenTrigger:ReturnType<typeof detectTrigger>=null;const trigger=()=>focused()?(composition()?frozenTrigger:detectTrigger(props.draft.text,caret())):null;
 const slashTrigger=()=>{const value=trigger();return value?.mode==='slash'&&dismissed()!==`slash:${value.tokenStart}`?value:null;};
 const fileTrigger=()=>{const value=trigger();return value?.mode==='file'&&!visualPick()&&dismissed()!==String(value.tokenStart)?value:null;};
 const visualEntry=()=>fileTrigger()?.query===''&&!!props.onVisualSettings&&!props.disabled&&!attaching();
 const fileOffset=()=>visualEntry()?1:0;
 let completionKey='';effect(()=>{const current=trigger(),key=current?`${current.mode}:${current.query}`:'';if(key!==completionKey){completionKey=key;highlight.set(0);}});
 const rows=()=>{const current=fileTrigger();if(!current||fileIndexPath()!==props.workspacePath)return [];return selectBestMatches(fileIndex().flatMap(entry=>{const match=fuzzyMatchPath(current.query,entry.path,entry.kind);return match?[{entry,match}]:[];}),50,item=>({score:item.match.score,text:item.entry.path})).map(item=>item.entry);};
 const fileCount=()=>rows().length+fileOffset();
 const acceptFile=(index:number)=>{
  const current=fileTrigger();if(!current)return;
  if(visualEntry()&&index===0){
   visualPick.set({source:props.draft.text,start:current.tokenStart,end:current.tokenEnd});
   dismissed.set(String(current.tokenStart));
   return;
  }
  const entry=rows()[index-fileOffset()];if(!entry)return;
  const result=applyCompletion(props.draft.text,current,formatFileInsert(entry.path,entry.kind));change(result.value);caret.set(result.cursor);selection={start:result.cursor,end:result.cursor};dismissed.set(entry.kind==='dir'?'':String(current.tokenStart));setTimeout(()=>{if(mounted){inputRef?.focus();inputRef?.setSelection(result.cursor);}},0);
 };
 const attachVisual=async(files:Attachment[],id:string,target:PasteSelection)=>{
  const restore=visualPick()===target&&props.draft.text===target.source;
  await props.onVisualSettings?.(files,id,target);
  if(restore&&mounted&&props.draft.text!==target.source){
   const text=props.draft.text,cursor=target.end+text.length-target.source.length;
   setTimeout(()=>{if(mounted&&props.draft.text===text){inputRef?.focus();inputRef?.setSelection(cursor);}},0);
  }
 };
 const skillRows=()=>{const current=slashTrigger();if(!current)return [];const builtin=[{id:'new',name:'新建任务',description:'新建任务',builtin:true},{id:'compact',name:'压缩对话上下文',description:'压缩当前会话上下文',builtin:true},...(['agent','plan','goal'] as const).map(id=>({id:id+'-mode',name:'切换到 '+id[0].toUpperCase()+id.slice(1)+' 模式',description:'切换会话模式',builtin:true}))];const available=skillsPath()===(props.workspacePath??'')?skills().filter((skill,index,all)=>!builtin.some(command=>command.id===skill.id)&&all.findIndex(item=>item.id===skill.id)===index):[];return [...builtin,...available].flatMap(skill=>{const byId=fuzzyMatchCommand(current.query,skill.id),other=byId?null:fuzzyMatchCommand(current.query,skill.name)??(skill.description?fuzzyMatchCommand(current.query,skill.description):null),match=byId??(other?{...other,score:Math.max(0,other.score-20)}:null);return match?[{skill,match}]:[];}).sort((a,b)=>('kind' in a.skill&&a.skill.kind==='template'?0:'builtin' in a.skill?1:'kind' in a.skill&&a.skill.kind==='plugin'?2:3)-('kind' in b.skill&&b.skill.kind==='template'?0:'builtin' in b.skill?1:'kind' in b.skill&&b.skill.kind==='plugin'?2:3)||compareMatches({score:a.match.score,text:a.skill.id},{score:b.match.score,text:b.skill.id})).map(item=>item.skill);};
 const commandGroup=(item:{kind?:string;builtin?:boolean}|undefined)=>item?.builtin?'builtin':item?.kind??'skill';
 const argumentHint=(item:{id:string;argumentHint?:string})=>item.argumentHint??'';
 const acceptSkill=(index:number)=>{const current=slashTrigger(),skill=skillRows()[index];if(!current||!skill)return;const result=applyCompletion(props.draft.text,current,formatCommandInsert(skill.id));change(result.value);caret.set(result.cursor);selection={start:result.cursor,end:result.cursor};dismissed.set(`slash:${current.tokenStart}`);setTimeout(()=>{if(mounted){inputRef?.focus();inputRef?.setSelection(result.cursor);}},0);};
 effect(()=>{const current=trigger(),path=props.workspacePath??'';if(!current||current.mode!=='slash'||dismissed()===`slash:${current.tokenStart}`)return;if(skillsPath()===path&&Date.now()-skillsLoadedAt<10000)return;let active=true;void completionLoad(`skills:${path}`,'/api/composer/skills',{projectPath:path,sessionId:props.sessionId}).then(result=>{if(active&&mounted){skillsLoadedAt=Date.now();skillsPath.set(path);skills.set([...(result.templates??[]),...(result.commands??[]),...(result.skills??[])]);highlight.set(0);}}).catch(error=>{if(active&&mounted)props.onError(error instanceof Error?error.message:String(error));});return()=>{active=false;};});
 effect(()=>{const current=trigger(),path=props.workspacePath;if(!current){if(dismissed())dismissed.set('');return;}if(current.mode!=='file')return;if(dismissed()===String(current.tokenStart)||!path)return;if(fileIndexPath()===path&&Date.now()-indexLoadedAt<10000)return;let active=true;void completionLoad(`files:${path}`,'/api/composer/files',{projectPath:path,sessionId:props.sessionId}).then(result=>{if(active&&mounted){indexLoadedAt=Date.now();fileIndexPath.set(path);fileIndex.set(result.entries??[]);highlight.set(0);}}).catch(error=>{if(active&&mounted)props.onError(error instanceof Error?error.message:String(error));});return()=>{active=false;};});
 effect(()=>{if(composition()||(!fileTrigger()&&!slashTrigger())||!focused())return;const accept=()=>{if(fileTrigger())acceptFile(highlight());else acceptSkill(highlight());};const count=()=>fileTrigger()?fileCount():skillRows().length;const off=keymap.bind({...count()>0?{'up':()=>{const total=count();if(total)highlight.set((highlight()-1+total)%total);},'down':()=>{const total=count();if(total)highlight.set((highlight()+1)%total);},'tab':accept,'enter':accept}:{},'escape':()=>{const current=fileTrigger()??slashTrigger();if(current)dismissed.set(current.mode==='file'?String(current.tokenStart):`slash:${current.tokenStart}`);}},{when:'always'});return()=>off();});
 effect(()=>{if(!focused()||composition()||visualPick()||props.enterToSend===false)return;return keymap.bind('enter',()=>{if(fileTrigger()&&fileCount()){acceptFile(highlight());return;}if(slashTrigger()&&skillRows().length){acceptSkill(highlight());return;}if(!props.disabled&&(!props.busy||!!props.sessionId)&&!attaching()&&!enhancing()&&(props.draft.text.trim()||props.draft.attachments.length))void run(submit);},{when:'always'});});
 let visualRow:ViewRef|undefined,completionScroll:ScrollRef|undefined,completionOffset=0,completionRequest=0;const completionRows=new Map<number,ViewRef>();
 effect(()=>{const index=highlight(),active=!!fileTrigger()||!!slashTrigger(),offset=fileOffset();if(!active)return;const timer=setTimeout(()=>{const scroll=completionScroll,row=offset&&index===0?visualRow:completionRows.get(index-offset);if(!scroll||!row)return;const request=++completionRequest;void Promise.all([scroll.measure(),row.measure()]).then(([viewport,item])=>{if(request!==completionRequest||!viewport||!item||!trigger())return;const top=item.pagePosition.y-viewport.pagePosition.y,bottom=top+item.bounds.size.height,height=viewport.bounds.size.height;if(top<0||bottom>height)scroll.scrollTo({y:Math.max(0,completionOffset+(top<0?top:bottom-height)),animated:false});});},0);return()=>clearTimeout(timer);});
 const lineHeight=()=>nativeLineHeight()*resolveFontScale(typography());
 // GTK draws 8px above/below multiline text beyond its reported content size.
 const inputHeight=()=>Math.max(lineHeight()*3,Math.min(lineHeight()*7,contentHeight()))+(platform.os==='linux'?16:0);
 const contextKnown=()=>Number.isFinite(props.usage?.contextTokens)&&props.usage!.contextTokens!>=0&&Number.isFinite(props.usage?.contextWindow)&&props.usage!.contextWindow!>0;
 const usedPercent=()=>contextKnown()?Math.min(100,Math.round(props.usage!.contextTokens!/props.usage!.contextWindow!*100)):undefined;
 const contextPercent=()=>usedPercent()===undefined?'—':String(props.contextUsageDisplay==='used'?usedPercent():100-usedPercent()!);
 const contextCount=()=>!contextKnown()?undefined:props.contextUsageDisplay==='used'?props.usage!.contextTokens:Math.max(0,props.usage!.contextWindow!-props.usage!.contextTokens!);
 const contextAria=()=>labels.chat.usageContextAria.replace('{{state}}',props.contextUsageDisplay==='used'?labels.chat.usageContextAriaUsed:labels.chat.usageContextAriaRemaining).replace('{{percent}}',contextPercent()).replace('{{count}}',contextCount()===undefined?'—':formatContextTokens(contextCount()!));
 const usageOpen=signal(false),usageOffset=signal(0);
 const positionUsage=async(bounds:{origin:{x:number};size:{width:number}})=>{const frame=await composerRef?.measure();if(!frame||!usageOpen())return;const left=frame.pagePosition.x,right=left+frame.bounds.size.width;const offset=Math.max(left-bounds.origin.x,Math.min(0,right-(bounds.origin.x+bounds.size.width)));if(offset!==usageOffset())usageOffset.set(offset);};
 const tip=(text:string)=><Text class="rounded-md bg-foreground text-background px-2 py-1 text-xs">{text}</Text>;
 const modelProvider=(provider:any,modelId:string)=>{
  const binding=provider&&composerModelBinding(provider,modelId);
  provider=thinkingProviderForModel(provider,modelId,catalogs()[provider?.id]);
  return binding?.thinkingLevels?{...provider,supportsReasoning:binding.thinkingLevels.some((level:string)=>level!=='off'),supportedThinkingLevels:binding.thinkingLevels}:provider;
 };
 const selectModel=async(value:string)=>{
  const patch=JSON.parse(value),provider=props.providers.find(item=>item.id===patch.providerId),target=modelProvider(provider,patch.modelId);
  const thinkingLevel=props.sessionId?thinkingLevelForProvider(target,props.configuration.thinkingLevel??'off'):initialThinkingLevelForBinding(provider&&composerModelBinding(provider,patch.modelId),target?.supportedThinkingLevels);
  await props.onConfigure({...patch,thinkingLevel});
 };
 const currentSelection=():PasteSelection=>({source:props.draft.text,...selection});
 const visual=createVisualSettingPicker({
  get sessionId(){return props.sessionId;},
  get createSession(){return props.createVisualSettingsSession;},
  get disabled(){return props.disabled||attaching();},
  get shortcut(){return visualPick();},
  get shortcutWidth(){return composerWidth();},
  onShortcutClose:closeVisual,captureSelection:currentSelection,onAttach:attachVisual,
  onBusy:value=>{if(mounted)attaching.set(value);},
 });
 const change=(text:string)=>{editVersion++;undo.set(null);enhancementError.set(null);props.onChange({...props.draft,text});};
 const run=async(action:()=>Promise<void>)=>{try{await action();}catch(error){if(mounted)props.onError(error instanceof Error?error.message:String(error));}};
 const base64=(bytes:Uint8Array)=>{let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary);};
 const paste=async(event:{text:string;files:File[];uris:string[]})=>{
  if(props.disabled||attaching())return;
  const source=props.draft.text,version=editVersion,start=Math.min(selection.start,source.length),end=Math.min(selection.end,source.length);
  const preferText=!event.uris.length&&!!event.text.trim()&&event.files.every(file=>file.type.toLowerCase().startsWith('image/'));
  const text=event.text.replace(/\r\n?/g,'\n');
  const threshold=Number.isInteger(props.largePasteThreshold)&&props.largePasteThreshold!>=1&&props.largePasteThreshold!<=1000000?props.largePasteThreshold!:600;
  if((preferText||(!event.uris.length&&!event.files.length))&&Array.from(text).length<=threshold){
   if(!text)return;void request('/api/clipboard-paste',{text}).catch(()=>{});change(source.slice(0,start)+text+source.slice(end));const cursor=start+text.length;selection={start:cursor,end:cursor};setTimeout(()=>{if(mounted)inputRef?.setSelection(cursor);},0);return;
  }
  const replaced={source,start,end};
  attaching.set(true);
  try{
   if((preferText||(!event.uris.length&&!event.files.length))&&text&&props.onPasteFiles){
    await props.onPasteFiles([{name:`pasted-text-${crypto.randomUUID().slice(0,8)}.txt`,data:base64(new TextEncoder().encode(text))}],replaced);
    void request('/api/clipboard-paste',{text}).catch(()=>{});
   }else if(event.uris.length&&props.onDropFiles)await drop(event.uris,replaced);
   else if(event.files.length&&props.onPasteFiles){
    if(event.files.length>20||event.files.some(file=>file.size>64*1024*1024)||event.files.reduce((sum,file)=>sum+file.size,0)>128*1024*1024)throw Error('粘贴文件过多或过大');
    const files=await Promise.all(event.files.map(async(file,index)=>({name:file.name||`pasted-${index+1}.png`,mimeType:file.type,data:base64(new Uint8Array(await file.arrayBuffer()))})));
    await props.onPasteFiles(files,replaced);
   }
   if(mounted&&editVersion===version&&start!==end&&props.draft.text===replacePastedSelection(source,replaced)){selection={start,end:start};setTimeout(()=>{if(mounted)inputRef?.setSelection(start);},0);}
  }finally{if(mounted)attaching.set(false);}
 };
 const drop=async(uris:string[],selection?:PasteSelection)=>{
  const result=await request('/api/composer/classify',{uris});
  const directories:string[]=result.items.filter((item:any)=>item.isDirectory).map((item:any)=>item.path);
  const files:string[]=result.items.filter((item:any)=>!item.isDirectory).map((item:any)=>item.uri);
  if(directories.length)props.onDirectories?.(directories);
  if(files.length&&props.onDropFiles)await props.onDropFiles(files,selection);
 };
 const insertDirectories=()=>{
  const paths=props.directories??[];if(!paths.length)return;
  const inserted=paths.map(path=>{const normalized=path.replace(/[\\/]+$/,'');return /\s/.test(normalized)?`@"${normalized}/"`:`@${normalized}/`;}).join(' ');
  const source=props.draft.text,start=Math.min(selection.start,source.length),end=Math.min(selection.end,source.length);
  change(source.slice(0,start)+inserted+source.slice(end));props.onDirectories?.([]);const cursor=start+inserted.length;selection={start:cursor,end:cursor};setTimeout(()=>{if(mounted)inputRef?.setSelection(cursor);},0);
 };
 const models=()=>{
  const options:[string,string][]=[];
  for(const provider of props.providers.filter(item=>item.enabled&&(item.hasSecret||item.hasOauth||item.authKind==='none')))for(const model of composerModelsForProvider(provider,catalogs()[provider.id]))options.push([JSON.stringify({providerId:provider.id,modelId:model.modelId}),`${composerProviderDisplayName(provider)} · ${model.displayName}`]);
  const current=binding();if(!options.some(([id])=>id===current))options.push([current,props.modelLabel??props.configuration.modelId??'默认模型']);return options;
 };
 const binding=()=>{
  const providerId=props.configuration.providerId??props.providers.find(item=>item.id==='deckwise-managed')?.id??null;
  const modelId=props.configuration.modelId??(providerId==='deckwise-managed'?props.providers.find(item=>item.id===providerId)?.defaultModelId:null)??null;
  return JSON.stringify({providerId,modelId});
 };
 const thinkingOptions=():[string,string][]=>{
  const provider=props.providers.find(item=>item.id===props.configuration.providerId);
  const catalog=modelProvider(provider,props.configuration.modelId);
  const effective=resolveComposerThinkingProvider({provider,modelId:props.configuration.modelId,activeSession:props.configuration,catalogThinkingProvider:catalog});
  const available=providerThinkingLevels(effective);
  return (available.length?available:['off']).map(level=>[level,level]);
 };
 const managed=()=>!props.configuration.providerId||props.configuration.providerId==='deckwise-managed'
  ||props.providers.some(provider=>provider.id===props.configuration.providerId&&provider.type==='managed');
 const needsLogin=()=>managed()&&props.managedSignedOut===true;
 const modelFailure=()=>needsLogin()
  ? '当前选中的 DeckWise AI 需要登录。也可从下方模型菜单切换模型。'
  : '当前选中的模型不可用，请检查配置或从模型菜单切换。';
 const modelUnavailable=()=>props.modelReady===false&&!props.draft.text.trim().startsWith('/');
 const searchUnavailable=()=>props.draft.webSearchEnabled===true&&props.webSearchSupported===false&&!modeCommand.test(props.draft.text.trim())&&!['/new','/compact'].includes(props.draft.text.trim());
 const submit=async()=>{
  if(attaching()||props.submissionBlocked)return;const text=props.draft.text.trim(),version=editVersion,match=/^\/([^\s]+)$/.exec(text);
  if(modeCommand.test(text)||!props.draft.attachments.length&&['/new','/compact'].includes(text)){await props.onSubmit();return;}
  if(match&&!props.draft.attachments.length){
   const path=props.workspacePath??'',session=props.sessionId,unchanged=()=>mounted&&editVersion===version&&(props.workspacePath??'')===path&&props.sessionId===session;let items=skillsPath()===path?skills():[];
   attaching.set(true);
   try{
    if(!skillsLoadedAt||skillsPath()!==path||Date.now()-skillsLoadedAt>=10000){try{const result=await completionLoad(`skills:${path}`,'/api/composer/skills',{projectPath:path,sessionId:session});items=[...(result.templates??[]),...(result.commands??[]),...(result.skills??[])];}catch{if(unchanged())await props.onSubmit();return;}}
    if(!unchanged())return;
    const item=items.find(value=>value.id===match[1]);
    if(item?.kind==='plugin'){let result;try{result=await request('/api/plugins',{action:'command',id:item.id,projectPath:path});}catch(error){if(!mounted&&props.onPluginError){props.onPluginError(error instanceof Error?error.message:String(error));return;}throw error;}if(unchanged()){change('');props.onPluginResult?.(result);}else props.onPluginComplete?.(text);return;}
   }finally{if(mounted)attaching.set(false);}
   if(!unchanged())return;
  }
  if(props.modelReady===false)throw Error(modelFailure());
  if(searchUnavailable())throw Error('当前模型接口不支持联网搜索，请关闭搜索或切换模型');
  await props.onSubmit();
 };
 const transcribing=signal(false);
 const audioAttachment=(file:Attachment|string)=>/\.(wav|mp3|m4a|mp4|ogg|flac|webm)$/i.test(attachmentTarget(file).name);
 const transcribe=async(file:Attachment|string)=>{
  if(transcribing())return;
  const target=attachmentTarget(file);
  transcribing.set(true);
  try{
   const sessionId=props.sessionId??await props.createVisualSettingsSession?.();
   if(!sessionId||!mounted)return;
   const {text}=await request('/api/speech/transcribe',{sessionId,path:target.path});
   if(mounted&&props.draft.attachments.some(file=>attachmentTarget(file).path===target.path)){
    change([props.draft.text,text].filter(Boolean).join('\n'));
   }
  }finally{if(mounted)transcribing.set(false);}
 };
 const references=()=>props.draft.attachments.filter((file):file is Attachment=>typeof file!=='string');
 const enhancementDraft=()=>stripInlineComposerFileReferenceTokens(props.draft.text,references());
 const enhance=async()=>{
  if(enhancing()||props.modelReady===false)return;const source=props.draft.text,version=editVersion;enhancementError.set(null);enhancing.set(true);
  try{const result=await request('/api/composer/enhance',{draft:enhancementDraft(),sessionId:props.sessionId,...props.configuration});if(mounted&&editVersion===version){props.onChange({...props.draft,text:restoreInlineComposerFileReferenceTokens(source,result.enhancedDraft,references())});undo.set(source);}}
  catch(error){if(mounted&&editVersion===version)enhancementError.set({message:error instanceof Error?error.message:String(error),code:(error as {code?:string})?.code??'PROMPT_ENHANCEMENT_FAILED'});}
  finally{if(mounted)enhancing.set(false);}
 };
 return <View ref={ref=>{composerRef=ref;}} onLayout={event=>{const width=event.bounds.size.width;if(width>0&&width!==composerWidth())composerWidth.set(width);}} onFileDrop={event=>{if(props.disabled||attaching()||!props.onDropFiles)return;void run(async()=>{attaching.set(true);try{await drop(event.uris);}finally{if(mounted)attaching.set(false);}});}} testID="composer" class="rounded-[20px] bg-white dark:bg-[#212121] px-3 pt-2 pb-2 gap-1" style={{boxShadow:colorScheme()==='dark'?'0 3px 8px #0000000a,0 0 20px #0000000d':'0 3px 8px #00000012,0 0 20px #00000008'}}>
  <If when={(props.directories?.length??0)>0}><View class="flex-row flex-wrap items-center gap-2 px-1 py-1"><OriginalIcon name="IconFolder" size={13}/><Text class="text-xs text-muted-foreground">已拖入文件夹</Text><Button accessibilityLabel="作为项目打开" onPress={()=>void run(async()=>{for(const path of props.directories??[])await props.onOpenDirectory?.(path);props.onDirectories?.([]);})} class="rounded-md bg-secondary px-2 py-1"><Text class="text-xs text-foreground">作为项目打开</Text></Button><Button accessibilityLabel="仅引用路径" onPress={insertDirectories} class="rounded-md bg-secondary px-2 py-1"><Text class="text-xs text-foreground">仅引用路径</Text></Button><Button accessibilityLabel="关闭文件夹选择" onPress={()=>props.onDirectories?.([])} class="w-6 h-6 items-center justify-center"><OriginalIcon name="IconX" size={12}/></Button></View></If>
  <View class="flex-row flex-wrap gap-2"><Each of={props.draft.attachments}>{(file,index)=><View class="flex-row items-center gap-1 rounded-lg bg-secondary px-1 py-1"><AttachmentView compact sessionId={props.sessionId} file={attachmentTarget(file())} onOpen={props.onOpenAttachment?()=>props.onOpenAttachment?.(attachmentTarget(file())):undefined}/><If when={audioAttachment(file())}><Button accessibilityLabel={'转写音频 '+attachmentTarget(file()).name} disabled={props.disabled||transcribing()} onPress={()=>void run(()=>transcribe(file()))} class="w-7 h-7 items-center justify-center" tooltip={tip(transcribing()?'转写中…':'转写到草稿')}><OriginalIcon name="IconMic" size={14}/></Button></If><Button accessibilityLabel={'移除附件 '+attachmentTarget(file()).name} onPress={()=>{const attachment=file();props.onChange({...props.draft,text:typeof attachment==='string'||!attachment.token?props.draft.text:props.draft.text.replaceAll(attachment.token,''),attachments:props.draft.attachments.filter((_file,i)=>i!==index())});}} class="w-5 h-5 items-center justify-center"><OriginalIcon name="IconX" size={11}/></Button></View>}</Each></View>
  <Input ref={ref=>{inputRef=ref;props.setRef?.(ref);}} pasteBehavior="report" onSelectionChange={event=>{selection=event;caret.set(event.end);}} accessibilityLabel={props.home?'新任务需求':'消息'} value={props.draft.text} onChange={event=>change(props.draft.text===''?rewriteIdeographicCommaTrigger(event.value):event.value)} onPaste={event=>void run(()=>paste(event))} onFocus={()=>{focused.set(true);unbindSteer?.();unbindSteer=keymap.bind({'alt+enter':()=>{if(composing||visualPick())return;const current=fileTrigger()??slashTrigger();if(current)dismissed.set(current.mode==='file'?String(current.tokenStart):`slash:${current.tokenStart}`);if(!props.disabled&&!modelUnavailable()&&!searchUnavailable()&&(!props.busy||!!props.sessionId)&&!attaching()&&!enhancing()&&(props.draft.text.trim()||props.draft.attachments.length))void run(props.onSteer??submit);},'mod+enter':()=>{if(composing||visualPick())return;if(fileTrigger()&&fileCount()){acceptFile(highlight());return;}if(slashTrigger()&&skillRows().length){acceptSkill(highlight());return;}if(!props.disabled&&(!props.busy||!!props.sessionId)&&!attaching()&&!enhancing()&&(props.draft.text.trim()||props.draft.attachments.length))void run(submit);}},{when:'always'});}} onBlur={()=>{focused.set(false);unbindSteer?.();unbindSteer=undefined;}} onCompositionChange={event=>{if(event.composing&&!composing)frozenTrigger=trigger();composing=event.composing;composition.set(event.composing);}} onContentSizeChange={event=>{contentHeight.set(event.size.height);if(!props.draft.text&&event.size.height>0)nativeLineHeight.set(event.size.height/resolveFontScale(typography()));}} style={{height:inputHeight(),padding:0}} onSubmit={()=>{if(composing||visualPick())return;if(fileTrigger()&&fileCount()){acceptFile(highlight());return;}if(slashTrigger()&&skillRows().length){acceptSkill(highlight());return;}if(!composing&&props.enterToSend!==false&&!props.disabled&&(!props.busy||!!props.sessionId)&&!attaching()&&!enhancing()&&(props.draft.text.trim()||props.draft.attachments.length))void run(submit);}} multiline submitBehavior={props.enterToSend===false?'newline':'submit'} maxLength={2000000} placeholder={(props.home?[labels.chat.placeholderHome,labels.chat.placeholderHomeHint,labels.chat.placeholderShortcut]:[labels.chat.placeholder,labels.chat.placeholderHint,labels.chat.placeholderShortcut])[props.placeholderIndex??0]} class="border-0 bg-transparent text-[14px] text-foreground focus:ring-0"/>
  <If when={!!fileTrigger()||!!visualPick()}><Overlay anchor={inputRef} placement="top" align="start" offset={6}
    onPressOutside={()=>{if(visualPick())visual.closeShortcut();}}
    onCancel={()=>{if(visualPick())visual.closeShortcut();else{const current=fileTrigger();if(current)dismissed.set(String(current.tokenStart));}}}>
    <If when={!!visualPick()} else={<View testID="composer-file-menu" style={{width:Math.max(1,Math.min(composerWidth(),windowSize().width-24)),maxHeight:Math.max(1,Math.min(380,windowSize().height-160))}} class="rounded-xl border border-border bg-background p-2"><Scroll ref={ref=>{completionScroll=ref??undefined;completionOffset=0;}} onScroll={event=>{completionOffset=event.offset.y;}} style={{maxHeight:Math.max(1,Math.min(364,windowSize().height-176))}}><View><If when={visualEntry()}><View ref={ref=>{visualRow=ref??undefined;}}>
    <Button accessibilityLabel="从视觉设定库选图" hasPopup focusable={false} selected={highlight()===0} onPress={()=>acceptFile(0)} class="min-h-9 flex-row items-center gap-2 rounded-md px-2 selected:bg-secondary hover:bg-secondary">
      <OriginalIcon name="IconImage" size={15}/><Text class="flex-1 text-sm text-foreground">视觉设定库</Text><OriginalIcon name="IconChevronRight" size={14}/>
    </Button>
  </View></If><Each of={rows()}>{(entry,index)=><View ref={ref=>{if(ref)completionRows.set(index(),ref);else completionRows.delete(index());}}><Button tooltip={tip(entry().path)} accessibilityLabel={'引用 '+entry().path} selected={highlight()===index()+fileOffset()} onPress={()=>acceptFile(index()+fileOffset())} class="min-h-9 flex-row items-center gap-2 rounded-md px-2 selected:bg-secondary hover:bg-secondary"><OriginalIcon name={entry().kind==='dir'?'IconFolder':'IconFileText'} size={14}/><Text class="text-sm text-foreground">{entry().path.split('/').pop()}{entry().kind==='dir'?'/':''}</Text></Button></View>}</Each><If when={!props.workspacePath}><Text class="px-2 py-3 text-sm text-muted-foreground">请先选择项目</Text></If><If when={!!props.workspacePath&&fileIndexPath()===props.workspacePath&&!rows().length}><Text class="px-2 py-3 text-sm text-muted-foreground">没有匹配的文件</Text></If></View></Scroll></View>}>{visual.shortcut()}</If></Overlay></If>
  <If when={!!slashTrigger()}><Overlay anchor={inputRef} placement="top" align="start" offset={6} onCancel={()=>{const current=slashTrigger();if(current)dismissed.set(`slash:${current.tokenStart}`);}}><View testID="composer-skill-menu" style={{width:Math.max(1,Math.min(composerWidth(),windowSize().width-24)),maxHeight:Math.max(1,Math.min(380,windowSize().height-160))}} class="rounded-xl border border-border bg-background p-2"><Scroll ref={ref=>{completionScroll=ref??undefined;completionOffset=0;}} onScroll={event=>{completionOffset=event.offset.y;}} style={{maxHeight:Math.max(1,Math.min(364,windowSize().height-176))}}><View><Each of={skillRows()}>{(skill,index)=><View ref={ref=>{if(ref)completionRows.set(index(),ref);else completionRows.delete(index());}}><If when={index()===0||commandGroup(skillRows()[index()-1])!==commandGroup(skill())}><Text class="px-2 py-1 text-xs text-muted-foreground">{commandGroup(skill())==='builtin'?labels.chat.slashGroupApp:commandGroup(skill())==='template'?labels.chat.slashGroupTemplates:commandGroup(skill())==='plugin'?labels.chat.slashGroupPlugins:labels.chat.slashGroupSkills}</Text></If><Button accessibilityLabel={(commandGroup(skill())==='builtin'?'命令 ':commandGroup(skill())==='template'?'模板 ':commandGroup(skill())==='plugin'?'插件命令 ':'Skill ')+skill().id} selected={highlight()===index()} onPress={()=>acceptSkill(index())} class="min-h-9 flex-row items-center gap-2 rounded-md px-2 selected:bg-secondary hover:bg-secondary"><Text class="text-sm text-foreground">/{skill().id}</Text><If when={commandGroup(skill())==='skill'&&skill().name!==skill().id}><Text class="text-xs text-muted-foreground">{skill().name}</Text></If><If when={!!argumentHint(skill())}><Text class="text-xs text-muted-foreground">{argumentHint(skill())}</Text></If><Text class="flex-1 text-xs text-muted-foreground">{skill().description??''}</Text></Button></View>}</Each><If when={skillsPath()===(props.workspacePath??'')&&!skillRows().length}><Text class="px-2 py-3 text-sm text-muted-foreground">没有匹配的 Skill</Text></If></View></Scroll></View></Overlay></If>
  <If when={!!enhancementError()}><View class="flex-row items-center gap-2"><Text class="flex-1 text-xs text-destructive">{enhancementError()?.message} · {enhancementError()?.code}</Text><Button accessibilityLabel="关闭优化错误" onPress={()=>enhancementError.set(null)}><OriginalIcon name="IconX" size={13}/></Button></View></If>
  <View class="flex-row flex-wrap items-center gap-2">
   <Button tooltip={tip('添加附件')} testID={props.home?'home-attach':'chat-attach'} accessibilityLabel="添加附件" disabled={props.disabled||(props.busy&&!props.sessionId)||attaching()} onPress={()=>void run(async()=>{attaching.set(true);try{await props.onAttach(currentSelection());}finally{if(mounted)attaching.set(false);}})} class="h-7 w-7 items-center justify-center rounded-full hover:bg-secondary"><OriginalIcon name="IconPlus" size={15}/></Button>
   <If when={!!props.onVisualSettings}>{visual.dialog()}</If>
   <Button tooltip={tip(props.webSearchSupported===false?'当前模型接口不支持联网搜索':'允许模型联网搜索资料')} accessibilityLabel="联网搜索" selected={props.draft.webSearchEnabled===true} disabled={props.disabled||props.busy||(props.webSearchSupported===false&&!props.draft.webSearchEnabled)} onPress={()=>props.onChange({...props.draft,webSearchEnabled:!props.draft.webSearchEnabled})} class="h-7 flex-row items-center gap-1 rounded-lg px-1.5 selected:bg-secondary hover:bg-secondary"><OriginalIcon name="IconGlobe" size={14}/><Text class="text-sm text-muted-foreground">联网搜索</Text></Button>
   <View class="flex-1"/><If when={!!props.usage}><Popover open={usageOpen()} onOpenChange={event=>{usageOpen.set(event.open);if(!event.open)usageOffset.set(0);}} onPosition={event=>void positionUsage(event.bounds)} placement="top" align="end" offset={8} popupStyle={{width:Math.min(376,composerWidth()),maxHeight:Math.max(1,Math.min(560,windowSize().height-32)),transform:[{translateX:usageOffset()}]}} popupClass="rounded-xl border border-border bg-popover p-4" trigger={<Button tooltip={tip(contextAria())} accessibilityLabel={contextAria()} class={composerWidth()<=450?"min-h-6 flex-row items-center rounded-full px-[3px] hover:bg-secondary":"min-h-6 flex-row items-center gap-1.5 rounded-full pl-[5px] pr-2 hover:bg-secondary"}><Canvas style={{width:17,height:17}} draw={(cx,frame)=>{const used=props.usage?.contextTokens??0,window=props.usage?.contextWindow??0,ratio=window>0?Math.min(1,Math.max(0,used/window)):0,remaining=1-ratio,display=props.contextUsageDisplay==='used'?ratio:remaining,dark=colorScheme()==='dark';cx.lineWidth=1.8;cx.strokeStyle=dark?'#454545':'#d0d0d0';cx.beginPath();cx.arc(frame.width/2,frame.height/2,6.375,0,Math.PI*2);cx.stroke();if(contextKnown()){cx.strokeStyle=contextColor(used,window,dark);cx.lineCap='round';cx.beginPath();cx.arc(frame.width/2,frame.height/2,6.375,-Math.PI/2,-Math.PI/2+Math.PI*2*display);cx.stroke();}}}/><If when={composerWidth()>450}><Text class="text-xs font-semibold" style={{color:contextColor(props.usage?.contextTokens??0,props.usage?.contextWindow??128000,colorScheme()==='dark')}}>{contextPercent()}%</Text></If></Button>}><Scroll testID="context-usage-scroll" style={{maxHeight:Math.max(1,Math.min(528,windowSize().height-64))}} class="min-h-0"><View class="gap-3.5"><View class="flex-row justify-between"><Text class="text-lg font-semibold text-foreground">{props.contextUsageDisplay==='used'?'已用':'剩余'} {contextCount()===undefined?'—':formatContextTokens(contextCount()!)} tokens</Text><Text class="text-lg font-semibold text-foreground">{contextPercent()}%</Text></View><View class="flex-row justify-between"><Text class="text-xs text-muted-foreground">上下文窗口</Text><View class="flex-row items-center gap-3"><Text class="text-xs text-foreground">{props.usage?.contextTokens===undefined?'—':formatContextTokens(props.usage.contextTokens)} / {props.usage?.contextWindow?formatContextTokens(props.usage.contextWindow):'—'} tokens</Text><Text class="text-xs text-muted-foreground">{usedPercent()===undefined?'—':usedPercent()}%</Text></View></View><View class="gap-1"><View class="flex-row justify-between"><Text class="text-xs text-muted-foreground">本轮合计</Text><Text class="text-xs text-foreground">{props.usage?.contextTokens===undefined?'—':formatContextTokens(props.usage.contextTokens)}</Text></View><View class="flex-row justify-between"><Text class="text-xs text-muted-foreground">生成速度</Text><Text class="text-xs text-foreground">{props.usage?.throughput===undefined?'—':`${props.usage.throughputEstimated?'约 ':''}${formatContextTokens(props.usage.throughput)} tokens/s`}</Text></View></View><View class="gap-1"><If when={!!props.usage?.latest}><View class="flex-row items-start justify-between gap-3"><Text class="text-xs text-muted-foreground">模型用量</Text><View class="flex-1 flex-row flex-wrap justify-end gap-x-2.5 gap-y-0.5"><Text class="text-xs text-foreground">输入 {formatContextTokens(props.usage?.latest?.input??0)}</Text><Text class="text-xs text-foreground">输出 {formatContextTokens(props.usage?.latest?.output??0)}</Text><If when={props.usage?.latest?.cacheRead!==undefined}><Text class="text-xs text-foreground">缓存读取 {formatContextTokens(props.usage?.latest?.cacheRead??0)}</Text></If><If when={props.usage?.cacheRate!==undefined}><Text class="text-xs text-foreground">缓存命中率 {props.usage?.cacheRate}%</Text></If><If when={props.usage?.latest?.cacheWrite!==undefined}><Text class="text-xs text-foreground">缓存写入 {formatContextTokens(props.usage?.latest?.cacheWrite??0)}</Text></If><If when={props.usage?.latest?.reasoningTokens!==undefined}><Text class="text-xs text-foreground">推理 {formatContextTokens(props.usage?.latest?.reasoningTokens??0)}</Text></If></View></View></If><View class="flex-row items-start justify-between gap-3"><Text class="text-xs text-muted-foreground">工具上下文</Text><Text class="text-xs text-foreground">{props.usage?.toolCalls?`${props.usage.toolKinds} 种工具 · ${props.usage.toolCalls} 次调用 · 约 ${formatContextTokens(props.usage.toolTokens??0)} tokens`:'本轮没有调用工具'}</Text></View></View><If when={!!props.usage?.compaction}><View class="flex-row justify-between border-t border-border pt-2"><Text class="text-xs text-muted-foreground">{labels.chat.usageCompaction.replace('{{times}}',String(props.usage?.compaction?.generation??0))}</Text><Text class="text-xs text-foreground">~{formatContextTokens(props.usage?.compaction?.summaryTokens??0)}</Text></View></If></View></Scroll></Popover></If>
   <ComposerModelPicker width={composerWidth()} onOpen={()=>void loadCatalogs()} metadata={metadata} value={binding()} options={models()} providers={props.providers} thinking={props.configuration.thinkingLevel??'off'} thinkingOptions={thinkingOptions()} disabled={props.disabled||attaching()||enhancing()} onModel={selectModel} onThinking={thinkingLevel=>props.onConfigure({thinkingLevel})} onError={props.onError}/>
   <Button tooltip={tip('优化提示词')} accessibilityLabel={enhancing()?'优化中…':'优化提示词'} disabled={props.disabled||props.busy||props.modelReady===false||enhancing()||!enhancementDraft().trim()||enhancementDraft().trim().startsWith('/')} onPress={()=>void run(enhance)} class="h-7 w-7 items-center justify-center rounded-full hover:bg-secondary disabled:opacity-40"><OriginalIcon name="IconSparkles" size={15}/></Button>
   <If when={undo()!==null}><Button tooltip={tip('撤销优化')} accessibilityLabel="撤销优化" onPress={()=>{const text=undo();if(text!==null)change(text);}} class="h-7 w-7 items-center justify-center"><OriginalIcon name="IconUndo2" size={15}/></Button></If>
   <If when={props.busy&&(props.submissionBlocked||!props.sessionId||(!props.draft.text.trim()&&!props.draft.attachments.length))}><Button tooltip={tip('停止生成')} accessibilityLabel="停止任务" onPress={props.onStop} class="h-7 w-7 rounded-full bg-foreground items-center justify-center"><View class="h-2.5 w-2.5 bg-background"/></Button></If>
   <If when={!props.busy||(!props.submissionBlocked&&!!props.sessionId&&(!!props.draft.text.trim()||props.draft.attachments.length>0))}><Button tooltip={tip(props.busy?'发送后续消息 · Alt+Enter 立即转向':modelUnavailable()?modelFailure():'发送')} accessibilityLabel="发送" disabled={props.disabled||props.submissionBlocked||attaching()||enhancing()||modelUnavailable()||searchUnavailable()||(!props.draft.text.trim()&&!props.draft.attachments.length)} onPress={()=>void run(submit)} class="h-7 w-7 items-center justify-center rounded-full bg-primary disabled:opacity-40"><OriginalIcon name="IconArrowUp" size={15} inverse/></Button></If>
  </View>
 </View>;
}
