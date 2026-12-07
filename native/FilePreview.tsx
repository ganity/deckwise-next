import {attachmentLinkTarget} from './chat-link-target.mjs';
import {computed,effect,Image,Scroll,signal,View,WebView,platform} from 'nsh';
import {Button,Editor,TextView as MarkdownView} from 'nsh/base';
import {Input,Text,TextView,fieldSurface} from './Typography';
import {Action,Empty} from './ui';
import {host,request} from './api';
import {AttachmentView,type FileTarget} from './AttachmentView';
export function FilePreview(props:{sessionId:string;file:FileTarget;onOpen:(file:FileTarget)=>void;onOpenUrl:(url:string)=>void}){
 const result=signal<any>(null),error=signal(''),openError=signal(''),opening=signal(false),revision=signal(0),page=signal(1),zoom=signal(1),loaded=signal(0),imageSize=signal({width:1,height:1}),viewport=signal({width:300,height:450});
  const jump=signal('');
 const jumpToPage=()=>{
  const value=Number(jump().trim());
  if(Number.isInteger(value)&&value>=1&&value<=(result()?.pages??0)){
   jump.set('');
   page.set(value);
  }
 };
 const scaledPage=computed(()=>{const size=imageSize(),box=viewport(),scale=Math.min(box.width/size.width,box.height/size.height)*zoom();return {width:size.width*scale,height:size.height*scale};});
 const source=computed(()=>JSON.stringify({sessionId:props.sessionId,path:props.file.path,name:props.file.name,mimeType:props.file.mimeType}));
 const localTarget=(url:string)=>attachmentLinkTarget(props.file.path,url);
 const openLink=(url:string)=>{if(/^https?:\/\//i.test(url)){props.onOpenUrl(url);return;}const file=localTarget(url);if(file)props.onOpen(file);};
 const openFile=async()=>{if(opening())return;opening.set(true);openError.set('');try{await request('/api/attachments/open',{sessionId:props.sessionId,path:props.file.path});}catch(cause){openError.set(cause instanceof Error?cause.message:String(cause));}finally{opening.set(false);}};
 const markdown=computed(()=>{
  const links:Record<string,{src:string;target:string}>={};let index=0;
  const visit=(value:any,target?:string):any=>{
   if(Array.isArray(value))return value.map(item=>visit(item,target));
   if(!value||typeof value!=='object')return value;
   if(value.type==='image'&&target){const key=`deckwise-linked-image:${index++}`;links[key]={src:value.src,target};return {...value,src:key};}
   const next=value.type==='link'?value.url:target;
   return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,visit(item,next)]));
  };
  return {document:visit(MarkdownView.parse(result()?.content??'',{html:false})),links};
 });
 effect(()=>{source();page.set(1);jump.set('');zoom.set(1);openError.set('');});
 effect(()=>{
  revision();const currentPage=page();const file=JSON.parse(source()),id=file.sessionId,controller=new AbortController();let disposed=false,viewerToken:string|undefined;
  const releaseViewer=()=>{if(viewerToken){void request('/api/attachments/preview/close',{token:viewerToken}).catch(()=>{});viewerToken=undefined;}};result.set(null);error.set('');loaded.set(0);
  void(async()=>{try{
   const officeViewer=(platform.os==='windows'||platform.os==='macos')&&
    (file.mimeType==='application/pdf'||/\.(pdf|docx?|pptx?|xlsx?|odt|odp|ods)$/i.test(file.name||file.path));
   const response=await fetch(host+'/api/attachments/preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:id,path:file.path,name:file.name,mimeType:file.mimeType,action:'file',page:currentPage,officeViewer}),signal:officeViewer?undefined:controller.signal});
   const data=await response.json();if(!response.ok)throw Error(data.error??'无法打开附件');
   if(data.kind==='officeViewer'){viewerToken=data.token;if(disposed){releaseViewer();return;}}
   if(data.kind==='image'||data.kind==='document'){const measured=await Image.getSize(data.dataUrl);if(!disposed)imageSize.set(measured);}
   if(!disposed)result.set(data);
  }catch(cause){if(!disposed)error.set(cause instanceof Error?cause.message:String(cause));}})();
  return()=>{disposed=true;controller.abort();releaseViewer();};
 });
 return <View testID="attachment-preview" class="flex-1 min-w-0 min-h-0">
  <View class="min-h-12 border-b border-border px-4 py-3 gap-1"><Text class="text-sm font-medium text-foreground">{props.file.name}</Text><Text class="text-xs text-muted-foreground">{props.file.path}</Text><If when={!!result()}><Text class="text-xs text-muted-foreground">只读 · {result()?.size??0} 字节</Text></If></View>
  <If when={!!error()}><Empty title="无法预览附件" description={error()}><Action label="重试预览" onPress={()=>revision.set(revision()+1)}/><Action label={opening()?'正在打开…':'用系统应用打开'} disabled={opening()} onPress={()=>void openFile()}/><If when={!!openError()}><Text class="text-sm text-destructive">{openError()}</Text></If></Empty></If>
  <If when={!result()&&!error()}><Empty title="正在读取附件…"/></If>
  <If when={result()?.kind==='image'}><Image src={result().dataUrl} accessibilityLabel={'附件预览 '+props.file.name} class="flex-1 w-full" style={{objectFit:'contain'}}/></If>
  <If when={result()?.kind==='officeViewer'}><Action label="用系统应用打开" disabled={opening()} onPress={()=>void openFile()}/><If when={!!openError()}><Text class="text-sm text-destructive">{openError()}</Text></If><WebView src={result()?.url} class="flex-1 w-full min-h-0" onError={event=>{error.set(event.message);result.set(null);}}/></If>
  <If when={result()?.kind==='document'}><View class="min-h-11 px-4 py-2 flex-row flex-wrap items-center gap-2 border-b border-border"><Action label="上一页" disabled={page()<=1} onPress={()=>page.set(page()-1)}/><Text class="text-xs text-foreground">{page()} / {result()?.pages} 页</Text><Action label="下一页" disabled={page()>=(result()?.pages??0)} onPress={()=>page.set(page()+1)}/><Input accessibilityLabel="跳转到页码" value={jump()} placeholder="页码" onChange={event=>jump.set(event.value)} onSubmit={jumpToPage} class={`h-7 w-14 rounded-md px-2 text-xs text-foreground ${fieldSurface}`}/><Action label="缩小文档" disabled={zoom()<=1} onPress={()=>zoom.set(Math.max(1,zoom()-0.5))}/><Action label="放大文档" disabled={zoom()>=3} onPress={()=>zoom.set(Math.min(3,zoom()+0.5))}/></View><View class="flex-1 min-h-0" onLayout={event=>{if(event.bounds.size.width>0&&event.bounds.size.height>0)viewport.set(event.bounds.size);}}><If when={zoom()===1}><Image src={result().dataUrl} accessibilityLabel={'文档第 '+page()+' 页'} onLoad={()=>loaded.set(page())} onError={event=>error.set(event.message)} class="flex-1 w-full" style={{objectFit:'contain'}}/></If><If when={zoom()>1}><Scroll horizontal class="flex-1 min-h-0"><Scroll style={{width:Math.max(viewport().width,scaledPage().width)}} class="flex-1"><Image src={result().dataUrl} accessibilityLabel={'文档第 '+page()+' 页'} onLoad={()=>loaded.set(page())} onError={event=>error.set(event.message)} style={{width:scaledPage().width,height:scaledPage().height,objectFit:'contain'}}/></Scroll></Scroll></If></View></If>
  <If when={loaded()===page()&&result()?.kind==='document'}><Text accessibilityLabel="文档页面已显示" class="text-xs text-muted-foreground self-center">第 {page()} 页已加载</Text></If>
  <If when={result()?.kind==='text'&&/\.(md|markdown)$/i.test(props.file.name)}><Scroll testID="attachment-text-preview" class="flex-1 min-h-0" onLayout={event=>{if(event.bounds.size.width>0)viewport.set(event.bounds.size);}}><View class="p-4"><TextView document={markdown().document} selectable onLinkPress={event=>openLink(event.url)} renderImage={image=>{const linked=markdown().links[image.src],src=linked?.src??image.src,target=linked?.target??src;return /^https?:\/\//i.test(src)?<RemoteMarkdownImage src={src} alt={image.alt} maxSize={Math.min(560,Math.max(1,viewport().width-32))} onOpen={()=>openLink(target)}/>:<If when={!!localTarget(src)}><AttachmentView sessionId={props.sessionId} maxSize={Math.min(560,Math.max(1,viewport().width-32))} file={{...localTarget(src)!,name:image.alt||localTarget(src)!.name,kind:'image'}} onOpen={()=>openLink(target)}/></If>;}} class="text-foreground"/></View></Scroll></If>
  <If when={result()?.kind==='text'&&!/\.(md|markdown)$/i.test(props.file.name)}><Editor testID="attachment-text-preview" readOnly value={result().content} language={props.file.name.split('.').pop()?.toLowerCase()} softWrap class="flex-1 min-h-0"/></If>
  <If when={result()&&!['image','text','document','officeViewer'].includes(result().kind)}><Empty title="将使用系统默认应用打开" description={result().kind==='tooLarge'?'文件过大，无法预览':'二进制文件，无法预览'}><If when={!!openError()}><Text class="text-sm text-destructive">{openError()}</Text></If><Action label={opening()?'正在打开…':'打开文件'} disabled={opening()} onPress={()=>void openFile()}/></Empty></If>
 </View>;
}

function RemoteMarkdownImage(props:{src:string;alt?:string;maxSize:number;onOpen:()=>void}){
 const size=signal({width:220,height:140});
 effect(()=>{let live=true;void Image.getSize(props.src).then(value=>{if(live)size.set(value);}).catch(()=>{});return()=>{live=false;};});
 const dimensions=()=>{const value=size(),scale=Math.min(1,props.maxSize/Math.max(1,value.width));return {width:value.width*scale,height:value.height*scale};};
 return <Button accessibilityLabel={'打开图片 '+(props.alt||props.src)} onPress={props.onOpen}><Image src={props.src} accessibilityLabel={props.alt||'图片'} style={{...dimensions(),objectFit:'contain'}}/></Button>;
}
