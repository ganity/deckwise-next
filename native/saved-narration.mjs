// A successful receipt is the only evidence that a narration was saved.
export function savedNarrationPages(entries){
 const pages=new Map();
 for(const entry of entries){
  if(entry.role!=='toolResult'||entry.isError||!['courseware_narration_propose','ppt_propose_page_narration','courseware_chat_apply_narration'].includes(entry.toolName))continue;
  try{
   const payload=JSON.parse(entry.text);
   const results=entry.toolName==='courseware_narration_propose'?payload?.savedPages:
    entry.toolName==='courseware_chat_apply_narration'?[payload]:
    payload?.kind==='page-narration'&&payload.applied===true?[{...payload,pageId:payload.baseline?.pageId}]:[];
   if(!Array.isArray(results))continue;
   for(const result of results){
    if(result?.saved!==true||result.independentAssessment===true||!Number.isSafeInteger(result.pageNumber)||result.pageNumber<1||
      typeof result.pageId!=='string'||!(/^[\w.-]{1,128}$/).test(result.pageId)||
      typeof result.teachingRevision!=='string'||!(/^[\w.-]{1,128}$/).test(result.teachingRevision))continue;
    pages.set(result.pageId,{pageId:result.pageId,pageNumber:result.pageNumber,teachingRevision:result.teachingRevision});
   }
  }catch{}
 }
 return [...pages.values()].sort((a,b)=>a.pageNumber-b.pageNumber||a.pageId.localeCompare(b.pageId));
}

export function savedNarrationKey(entries){
 const pages=savedNarrationPages(entries);
 return pages.length?JSON.stringify(pages):'';
}
