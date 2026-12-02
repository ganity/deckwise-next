import {splitChatText} from '../renderer/vendor/apps/desktop/src/lib/chat-links.ts';

export function linkifyChatDocument(document,root){
 function visit(value){
  if(Array.isArray(value))return value.flatMap(visit);
  if(!value||typeof value!=='object')return [value];
  if(['link','image','code','codeBlock','custom'].includes(value.type))return [value];
  if(value.type==='text')return splitChatText(value.text,root).map(segment=>{
   if(segment.kind==='text')return {type:'text',text:segment.text};
   const url=segment.target.kind==='url'?segment.target.url:'@"'+segment.target.path+'"';
   return {type:'link',url,content:[{type:'text',text:segment.text}]};
  });
  return [Object.fromEntries(Object.entries(value).map(([key,item])=>[key,Array.isArray(item)?item.flatMap(visit):item]))];
 }
 return visit(document)[0];
}
