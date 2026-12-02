import {buildChatTranscript} from './chat-transcript.mjs';
// Match the original inspector to the latest turn with provider usage; a new
// streaming turn without usage must not replace its tool and speed details.
export function contextInspector(usage, transcript, entries=[]) {
 if (!usage?.latest) return undefined;
 const combined=usage.previousEntries?[...new Map([...usage.previousEntries,...entries].map(entry=>[entry.id,entry])).values()].sort((a,b)=>a.id==='live-answer'?1:b.id==='live-answer'?-1:Number(a.id.split(':')[0])-Number(b.id.split(':')[0])||Number(a.id.split(':')[1])-Number(b.id.split(':')[1])):undefined;
 const turn=[...(combined?buildChatTranscript(combined):transcript)].reverse().find(row=>row.kind==='assistant-turn'&&row.usage);
 const tools=turn?.process.filter(step=>step.kind==='tool')??[];
 const names=new Set(tools.map(step=>(step.call?.name??step.entry.toolName??'').trim()));
 const length=value=>{if(typeof value==='string')return value.length;try{return JSON.stringify(value)?.length??0;}catch{return String(value).length;}};
 const toolTokens=tools.reduce((sum,step)=>sum+(step.entry.toolUsage?.totalTokens??(Math.ceil(length({tool:step.call?.name??step.entry.toolName??'',arguments:step.call?.arguments??null})/4)+Math.ceil(length(step.result??'')/4))),0);
 const output=turn?.responseOutputTokens??turn?.usage?.outputTokens,duration=turn?.durationMs;
 const input=usage.latest.input,cacheRead=usage.latest.cacheRead;
 const cacheRate=Number.isFinite(input)&&input>=0&&Number.isFinite(cacheRead)&&cacheRead>=0&&input+cacheRead>0?Math.round(cacheRead/(input+cacheRead)*100):undefined;
 return {...usage,toolCalls:tools.length,toolKinds:names.size,toolTokens,cacheRate,
  throughput:Number.isFinite(output)&&output>0&&Number.isFinite(duration)&&duration>0?Math.round(output/(duration/1000)):undefined,throughputEstimated:!!turn?.responseOutputEstimated};
}

export function formatContextTokens(tokens){
 if(tokens<1000)return String(tokens);
 const trim=value=>value.replace(/\.?0+$/,'');
 const thousands=tokens/1000;
 return Number(thousands.toFixed(1))<1000?trim(thousands.toFixed(1))+'K':trim((tokens/1000000).toFixed(2))+'M';
}

export function contextColor(used,window,dark){
 const remaining=100-Math.min(100,Math.max(0,Math.round(used/window*100)));
 return remaining<=10?(dark?'#ff6764':'#e02e2a'):remaining<=25?(dark?'#ff8549':'#e25507'):(dark?'#ffffff':'#1a1c1f');
}
