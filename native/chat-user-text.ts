import {splitChatText} from '../renderer/vendor/apps/desktop/src/lib/chat-links';
import type {TextViewDocument,TextViewInline} from 'nsh/base';

export function chatUserText(text:string,root?:string):TextViewDocument {
 const content:TextViewInline[]=splitChatText(text,root).map(segment=>{
  if(segment.kind==='text')return {type:'text',text:segment.text};
  if(segment.target.kind==='url')return {type:'link',url:segment.target.url,content:[{type:'text',text:segment.text}]};
  return {type:'custom',name:'file-ref',attributes:{path:segment.target.path,label:segment.label},text:segment.text};
 });
 return {blocks:[{type:'paragraph',content}]};
}
