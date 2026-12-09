import {splitChatText} from '../renderer/vendor/apps/desktop/src/lib/chat-links.ts';
import {chatLinkTarget,workspacePptxReference} from './chat-link-target.mjs';

export function linkifyChatDocument(document,root){
 function visit(value){
  if(Array.isArray(value))return [value.flatMap(visit)];
  if(!value||typeof value!=='object')return [value];
  if(['link','image','code','codeBlock','custom'].includes(value.type))return [value];
  if(value.type==='text')return splitChatText(value.text,root).flatMap(segment=>{
   if(segment.kind==='text'){
    return segment.text.split(/(@"[^"\\/\r\n]+\.pptx")/iu).filter(Boolean).map(text=>{
     const target=workspacePptxReference(text)&&chatLinkTarget(text,root);
     return target?.kind==='file' ? {type:'link',url:text,content:[{type:'text',text}]} : {type:'text',text};
    });
   }
   const url=segment.target.kind==='url'?segment.target.url:'@"'+segment.target.path+'"';
   return {type:'link',url,content:[{type:'text',text:segment.text}]};
  });
  return [Object.fromEntries(Object.entries(value).map(([key,item])=>[key,Array.isArray(item)?item.flatMap(visit):item]))];
 }
 return visit(document)[0];
}
