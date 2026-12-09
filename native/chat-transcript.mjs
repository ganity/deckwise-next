import {buildTranscriptEntries,assistantTurnContent,assistantTurnUsage,assistantTurnResponseDuration,assistantTurnResponseOutputTokens,assistantTurnResponseOutputIsEstimated,isTurnThinking,visibleProcessSteps,hasFailedProcessTool,resolveThinkingDisplayMode,turnProcessTiming} from './origin/transcript.js';

function musicFailure(step) {
 if (step.entry.role !== 'toolResult' || !['courseware_media_prepare','courseware_media_refresh'].includes(step.entry.toolName)) return;
 try {
  const {media} = JSON.parse(step.result);
  if (['music','music-export'].includes(media?.operation) && media.task?.state === 'failed' && typeof media.task.errorMessage === 'string')
   return media.task.errorMessage;
 } catch { /* Older tool results can contain plain text. */ }
}

// Adapt transport fragments to the original turn projection without changing the durable transcript.
export function buildChatTranscript(entries,{busy=false,thinkingDisplayMode,confirmedSaveId}={}){
 const mode=resolveThinkingDisplayMode(thinkingDisplayMode),results=new Map(),awaiting=new Map(),matched=new Set();
 const verifiedSaves=new Set(confirmedSaveId?[confirmedSaveId]:[]),waitingSaves=new Map();
 for(const entry of entries){
  if(entry.role!=='toolResult'||entry.toolName!=='ppt_save'||entry.isError)continue;
  let value;
  try{value=JSON.parse(entry.text);}catch{continue;}
  if(typeof value?.saveRequestId!=='string')continue;
  if(value.code==='OFFICE_SAVE_PENDING'||value.editorSyncPending===true)waitingSaves.set(entry,value.saveRequestId);
  else if(/^[a-f0-9]{64}$/.test(value.sha256))verifiedSaves.add(value.saveRequestId);
 }
 for(const entry of entries){
  for(const call of entry.calls??[])awaiting.set(call.id,call);
  if(entry.role==='toolResult'&&awaiting.has(entry.callId)){results.set(awaiting.get(entry.callId),entry);matched.add(entry);awaiting.delete(entry.callId);}
 }
 const ui=entry=>({id:entry.id,role:entry.role,content:entry.text??'',thinking:entry.thinking,error:entry.error,status:entry.id==='live-answer'?'streaming':'complete',createdAt:Number.isFinite(entry.timestamp)?new Date(entry.timestamp).toISOString():'',responseDurationMs:entry.durationMs,responseOutputTokens:entry.responseOutputTokens,usage:entry.usage?{inputTokens:entry.usage.input??0,outputTokens:entry.usage.output??0,totalTokens:entry.usage.totalTokens??0}:undefined,source:entry});
 const tool=(entry,call,result)=>{
  const settled=result??(!call?entry:undefined),duration=settled?.durationMs,completed=settled?.timestamp;
  const timed=Number.isFinite(completed)&&Number.isFinite(duration)&&duration>=0;
  return {...ui(result??entry),...(timed?{createdAt:new Date(completed-duration).toISOString(),toolCompletedAt:new Date(completed).toISOString()}:{}),id:call?(entry.generationId??entry.id)+':tool:'+call.id:entry.id,role:'tool',content:result?.text??(call?call.output??'':entry.text??''),thinking:undefined,error:undefined,toolName:call?.name??entry.toolName,toolCallId:call?.id??entry.callId,toolArgs:call?.arguments,toolDurationMs:duration,toolStatus:result?.isError||(!call&&entry.isError)?'error':result?'complete':call?.status??'complete',isError:result?.isError??entry.isError,source:result??entry,requestSource:call?entry:undefined,call};
 };
 const messages=entries.flatMap(entry=>{
  if(entry.role==='toolResult')return matched.has(entry)?[]:[tool(entry)];
  return [ui(entry),...(entry.calls??[]).map(call=>tool(entry,call,results.get(call)))];
 });
 const grouped=buildTranscriptEntries(messages).entries;
 let anchor='history';
 return grouped.map((entry,index)=>{
  if(entry.kind==='message'){anchor=entry.message.id;return {kind:'message',id:entry.message.id,entry:entry.message.source};}
  const active=busy&&index===grouped.length-1;
  const process=entry.parts.filter(part=>part.kind==='activity');
  const responses=entry.parts.filter(part=>part.kind==='message');
  const timing=turnProcessTiming(entry.parts);
  const activity=part=>part.items.map(item=>({kind:item.kind,id:item.kind==='thinking'?'thinking:'+(item.message.source.generationId??item.message.id):item.message.id,entry:item.message.source,call:item.message.call,status:waitingSaves.has(item.message.source)?(verifiedSaves.has(waitingSaves.get(item.message.source))?'recovered':'awaitingConfirmation'):item.message.toolStatus,result:item.message.content}));
  const all=entry.parts.flatMap(part=>part.kind==='message'?[part.message]:part.items.map(item=>item.message.requestSource??item.message.source).filter(source=>source.role==='assistant').map(ui));
  const unique=[...new Map(all.map(message=>[message.id,message])).values()];
  const metadata={parts:unique.map(message=>({kind:'message',message}))};
  const steps=process.flatMap(activity);
  return {kind:'assistant-turn',id:'turn:'+anchor,process:steps,musicFailures:[...new Set(steps.map(musicFailure).filter(Boolean))],responses:responses.map(part=>part.message.source),content:assistantTurnContent(entry),actionId:[...unique].reverse().find(message=>message.content.trim())?.id,modelId:[...unique].reverse().find(message=>message.source.modelId)?.source.modelId,usage:assistantTurnUsage(metadata),durationMs:assistantTurnResponseDuration(metadata),responseOutputTokens:assistantTurnResponseOutputTokens(metadata),responseOutputEstimated:assistantTurnResponseOutputIsEstimated(metadata),...timing,active,thinking:isTurnThinking(entry.parts,active),failed:hasFailedProcessTool(process),awaitingConfirmation:steps.some(step=>step.status==='awaitingConfirmation'),steps:visibleProcessSteps(process,mode,active),mode};
 });
}
