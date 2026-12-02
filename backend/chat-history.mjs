import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {projectChat,compactionSummaryTokens} from './chat-projection.mjs';
export async function deliveredReviewEvidence(conversation,active,args){
  const findingPages=new Set((args.findings??[]).map(issue=>issue.pageNumber));
  const requested=args.pageNumbers??[];
  const allowSubset=requested.every(n=>findingPages.has(n)) && requested.length===findingPages.size;
  const candidates=new Map();
  let exact, cursor;
  history: do {
    const page=await conversation.entries({order:'descending'},32,cursor,context);
    if (!active()) throw Error('审核任务已结束');
    for (const entry of page.items) {
      if (entry.kind==='pi.compaction') continue;
      for (const message of (entry.model??[]).slice().reverse()) {
        if (message.role==='user') break history;
        const batch=message.details;
        if (message.role!=='toolResult' || message.isError || batch?.phase!=='evidence' || !batch.evidenceToken ||
            !['courseware_content_review','courseware_media_prepare'].includes(message.toolName)) continue;
        const pages=batch.pageNumbers;
        if (!Array.isArray(pages) || !pages.length || !requested.every(n=>pages.includes(n)) ||
            ![...findingPages].every(n=>pages.includes(n))) continue;
        if (['sourceSha256','teachingRevision','classroomRevision','mappingRevision'].some(key=>args[key]!==undefined && args[key]!==batch[key])) continue;
        const samePages=requested.length===pages.length;
        if (requested.length && !samePages && !allowSubset) continue;
        if (args.evidenceToken===batch.evidenceToken) return batch;
        if (samePages) {
          if (!args.evidenceToken) return batch;
          exact??=batch;
          continue;
        }
        const key=[...pages].sort((a,b)=>a-b).join(',');
        if (!candidates.has(key)) candidates.set(key,batch);
      }
    }
    cursor=page.next;
  } while(cursor);
  if (exact) return exact;
  if (candidates.size>1) throw Error('请在 pageNumbers 填写本次审核的整批页码，再提交现有结论。已读取的批次为 '+[...candidates.keys()].map(key=>'['+key+']').join('、'));
  return candidates.values().next().value;
}

export async function compactions(state){
 const conversation=state.conversation;
 state.compactionIndexes??=new Map();
 let index=state.compactionIndexes.get(conversation.id);
 if(!index){index={last:0,marks:new Map(),pending:null};state.compactionIndexes.set(conversation.id,index);}
 if(index.pending){await index.pending;return index.marks;}
 index.pending=(async()=>{let cursor,last=index.last;const found=[];
  do{const page=await conversation.entries({minEntryId:index.last+1,order:'ascending'},100,cursor,context);cursor=page.next;
   for(const entry of page.items){last=Math.max(last,entry.id);if(entry.kind==='pi.compaction')found.push(entry);}
  }while(cursor);
  for(const entry of found)index.marks.set(entry.id,{generation:index.marks.size+1,summaryTokens:compactionSummaryTokens(entry)});index.last=last;
 })();
 try{await index.pending;}finally{index.pending=null;}
 return index.marks;
}
export async function history(state,{before,query,searchBefore,overrides}={}){
 const options={};
 if(before!==undefined){if(!Number.isSafeInteger(before)||before<1)throw Error('历史游标无效');options.maxEntryId=before-1;}
 if(query!==undefined){
  if(typeof query!=='string'||!query.trim()||query.length>200)throw Error('请输入有效搜索词');
  query=query.trim();
  if(searchBefore!==undefined&&!/^\d+:\d+$/.test(searchBefore))throw Error('搜索游标无效');
  const boundary=searchBefore?.split(':').map(Number);if(boundary&&boundary.some(value=>!Number.isSafeInteger(value)))throw Error('搜索游标无效');
  if(boundary)options.maxEntryId=boundary[0];
  const hits=[];let cursor,overflow=false;
  do{const page=await state.conversation.entries(options,100,cursor,context);cursor=page.next;
   for(const entry of projectChat({entries:page.items.slice().reverse(),docs:{},overrides,attachmentRefs:state.attachmentRefs}).entries.reverse()){const [id,index]=entry.id.split(':').map(Number);if(boundary&&id===boundary[0]&&index>=boundary[1])continue;if(entry.text?.toLocaleLowerCase().includes(query.toLocaleLowerCase())){if(hits.length===200){overflow=true;break;}hits.push({id:entry.id,text:entry.text.slice(0,200),role:entry.role});}}
  }while(cursor&&!overflow&&hits.length<200);
  const truncated=overflow||!!cursor;return {hits:hits.reverse(),truncated,...(truncated&&hits.length?{searchBefore:hits[0].id}:{})};
 }
 const page=await state.conversation.entries(options,50,undefined,context);
 const raw=page.items.slice().reverse();
 const compactionGenerations=raw.some(entry=>entry.kind==='pi.compaction')?await compactions(state):undefined;
 return {...projectChat({entries:raw,docs:{},overrides,attachmentRefs:state.attachmentRefs,compactionGenerations}),before:page.next?raw[0]?.id:null};
}
