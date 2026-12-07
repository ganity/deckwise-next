import {hasReportedUsage} from './context-usage.mjs';
const parts=message=>Array.isArray(message?.content)?message.content:[];
const textOf=message=>typeof message?.content==='string'?message.content:parts(message).filter(part=>part.type==='text').map(part=>part.text).join('\n');
const estimatedOutput=message=>{if(message.stopReason!=='aborted'||(message.usage?.output??0)>0)return undefined;const visible=(parts(message).filter(part=>part.type==='thinking'&&!part.redacted).map(part=>part.thinking).join('\n')+textOf(message)).trim();return visible?Math.max(1,Math.ceil(Array.from(visible).length/4)):undefined;};
const compactionSummary=text=>text.match(/<summary>\n([\s\S]*)\n<\/summary>\s*$/)?.[1];
export const compactionSummaryTokens=entry=>{const text=textOf(entry.model?.[0]);return Math.ceil((compactionSummary(text)??text).length/4);};
function projectCompaction(entry,generation){
 const text=textOf(entry.model?.[0]),summary=compactionSummary(text);
 return {id:`${entry.id}:0`,role:'system',text:'上下文已压缩',compaction:true,
  summaryTokens:generation?.summaryTokens??Math.ceil((summary??text).length/4),
  ...(summary?.trim()?{compactionSummary:summary}:{}),
  ...(generation?{compactionGeneration:generation.generation}:{})};
}

function invalidArgumentFields(entry,message){
 const error=entry.kind==='pi.tool-result'&&message.isError&&entry.data?.diagnostics?.find(item=>item.code==='invalid_arguments');
 if(!error||typeof error.message!=='string')return undefined;
 const fields=Array.from(error.message.split('\n\nReceived arguments:')[0].matchAll(/^\s*- ([A-Za-z][A-Za-z0-9_.]*):/gm),match=>match[1]);
 return [...new Set(fields.filter(field=>field!=='root'))].slice(0,20);
}

// Keep published thinking and tool lifecycle data; opaque signatures never reach the UI.
export function projectChat(view){
 const live=view.docs?.['pi.live'];
 const project=(message,id,data,generationId,argumentFields)=>({id,role:message.role,text:message.role==='user'&&data?data.text:
  message.role==='toolResult'&&message.details&&['courseware_media_context','courseware_narration_context'].includes(message.toolName)?JSON.stringify(message.details):textOf(message),
  ...(message.role==='assistant'&&generationId!==undefined?{generationId}:{}),
  ...(Number.isFinite(message.timestamp)?{timestamp:message.timestamp}:{}),
  ...(data?{attachments:data.attachments?.map(file=>typeof file==='string'?(view.attachmentRefs?.[file]??file):{...file,ref:view.attachmentRefs?.[file.ref]??file.ref}),steering:data.mode==='steer',...(data.creativeRequestId?{creativeRequestId:data.creativeRequestId}:{})}:{}),
  ...(message.role==='assistant'?{thinking:parts(message).filter(part=>part.type==='thinking'&&!part.redacted).map(part=>part.thinking).join('\n'),calls:parts(message).filter(part=>part.type==='toolCall').map(part=>({id:part.id,name:part.name,arguments:part.arguments})),modelId:message.model,usage:hasReportedUsage(message)?message.usage:undefined,durationMs:message.durationMs,responseOutputTokens:message.responseOutputTokens??estimatedOutput(message),error:message.errorMessage}:{}),
  ...(message.role==='toolResult'?{toolName:message.toolName,callId:message.toolCallId,isError:message.isError,invalidArgumentFields:argumentFields,durationMs:message.durationMs,...(message.toolUsage?{toolUsage:message.toolUsage}:{})}:{}),
 });
 const edits=new Map(view.entries.filter(entry=>entry.kind==='deckwise.revision').map(entry=>[entry.data.target,entry.data.text]));
 // Pi Durable writes onYield continuations as task-owned pi.user entries.
 const entries=view.entries.filter(entry=>entry.kind!=='pi.user'||entry.byTaskId===undefined)
  .flatMap(entry=>entry.kind==='deckwise.answer'?[{id:`${entry.id}:0`,role:'user',text:view.answersOnly?(entry.data.answers??[]).flat().filter(Boolean).join('\n'):entry.data.text}]:entry.kind==='pi.compaction'?[projectCompaction(entry,view.compactionGenerations?.get(entry.id))]:((entry.model??[]).map((message,index)=>project(message,`${entry.id}:${index}`,message.role==='user'&&entry.kind==='deckwise.user'?{...entry.data,text:view.overrides?.[entry.id]??edits.get(entry.id)??entry.data.text}:undefined,entry.byTaskId,invalidArgumentFields(entry,message)))));
 if(live?.generation?.message)entries.push(project(live.generation.message,'live-answer',undefined,live.run?.taskId));
 const pending=new Map();
 for(const entry of entries){
  for(const call of entry.calls??[]){call.status='pending';pending.set(call.id,call);}
  if(entry.role==='toolResult'){const call=pending.get(entry.callId);if(call)call.status='done';pending.delete(entry.callId);}
 }
 for(const call of pending.values()){const slot=live?.tools?.find(slot=>slot.callId===call.id);call.status=slot?.status??'pending';call.output=slot?.output;}
 const queued=(view.docs?.['pi.inbox']?.items??[]).filter(item=>item.mode!=='write'&&item.entry?.kind==='deckwise.user').map(item=>({id:item.id,mode:item.mode,...item.entry.data}));
 return {entries:entries.filter(entry=>entry.role==='toolResult'||entry.text||entry.thinking||entry.calls?.length||entry.attachments?.length||entry.error),queued,runId:live?.run?.first??live?.run?.taskId??null};
}
