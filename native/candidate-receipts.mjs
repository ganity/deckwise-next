const kinds={ppt_propose_page_fade:'page-fade',ppt_propose_page_redo:'page-pptx',ppt_propose_page_style_batch:'page-style-batch'};
export function candidateReceipts(entries){
 const found=new Map();
 for(const entry of entries){
  if(entry.role!=='toolResult'||entry.isError||!Object.hasOwn(kinds,entry.toolName))continue;
  try{const value=JSON.parse(entry.text);if(value.kind!==kinds[entry.toolName]||value.reviewState!=='needs-review'||value.applied!==false||value.saved!==false||
    typeof value.baseline?.sessionId!=='string'||!/^[\w.-]{1,128}$/.test(value.baseline.sessionId)||typeof value.baseline?.coursewareProjectId!=='string'||!/^[\w.-]{1,128}$/.test(value.baseline.coursewareProjectId)||
    typeof value.candidateId!=='string'||!/^[\w.-]{1,128}$/.test(value.candidateId)||!/^[a-f\d]{64}$/i.test(value.outputSha256))continue;
   found.set(value.candidateId,{candidateId:value.candidateId,kind:value.kind,projectId:value.baseline.coursewareProjectId});
  }catch{}
 }
 return [...found.values()];
}
