import {leafName} from '../renderer/vendor/apps/desktop/src/lib/chat-links';
import {computed,effect,Image,signal,View} from 'nsh';
import {Button} from 'nsh/base';
import {Text} from './Typography';
import {OriginalIcon} from '../DeckWiseIcon';
import {host} from './api';
export type FileTarget={path:string;name:string;kind?:string;mimeType?:string};
export const attachmentTarget=(file:FileTarget|string):FileTarget=>typeof file==='string'?{path:file,name:leafName(file)||'附件'}:file;
export function AttachmentView(props:{file:FileTarget;sessionId?:string;compact?:boolean;maxSize?:number;onOpen?:()=>void}){
 const src=signal(''),size=signal({width:0,height:0});
 const source=computed(()=>JSON.stringify({path:props.file.path,mimeType:props.file.mimeType,kind:props.file.kind,sessionId:props.sessionId}));
 effect(()=>{
  const file=JSON.parse(source()),id=file.sessionId;src.set('');if(file.kind!=='image'||!id)return;
  const controller=new AbortController();let disposed=false;
  void(async()=>{
   try{const response=await fetch(host+'/api/attachments/preview',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:id,path:file.path,mimeType:file.mimeType,action:'image'}),signal:controller.signal});
    if(!response.ok)return;const result=await response.json();if(result.kind!=='image'||!result.dataUrl)return;
    const measured=await Image.getSize(result.dataUrl);if(!disposed){size.set(measured);src.set(result.dataUrl);}
   }catch{/* Match the original file-chip fallback when a thumbnail cannot load. */}
  })();return()=>{disposed=true;controller.abort();};
 });
 const dimensions=()=>{const bound=props.maxSize??(props.compact?64:220),scale=Math.min(1,bound/Math.max(1,size().width),props.maxSize===undefined?bound/Math.max(1,size().height):1);return {width:size().width*scale,height:size().height*scale};};
 return <Button accessibilityLabel={'预览附件 '+props.file.name} disabled={!props.onOpen} tooltip={<Text class="rounded-md bg-foreground text-background px-2 py-1 text-xs">{props.file.name+' — '+props.file.path}</Text>} onPress={()=>props.onOpen?.()} class="self-start max-w-full min-w-0 rounded-md bg-muted/50 p-[3px] hover:bg-secondary">
  <If when={!!src()}><Image accessibilityLabel={'附件缩略图 '+props.file.name} src={src()} style={{...dimensions(),objectFit:'contain'}} class="rounded-sm"/></If>
  <If when={!src()}><View class="flex-row min-w-0 items-center gap-[5px] px-1 py-0.5"><OriginalIcon name={props.file.kind==='image'?'IconImage':'IconFileText'} size={13}/><Text class="max-w-[260px] truncate text-sm text-muted-foreground">{props.file.name}</Text></View></If>
 </Button>;
}
