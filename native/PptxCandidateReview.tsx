import {cleanup,effect,openUrl,platform,signal,View,WebView} from 'nsh';
import {Text} from './Typography';
import {Action,Choose,For,Toggle} from './ui';
import {request} from './api';
import type {Store} from './Desktop';
import {CandidateGeneration} from './CandidateGeneration';
import {nativeWebviewSandboxAvailable} from './webview-sandbox';

export function PptxCandidateReview({s,id,close}:{s:Store;id:string;close:()=>void}) {
  const review=signal<any>(null),bindings=signal<Record<string,string>>({}),confirmed=signal(false),effectsConfirmed=signal(false),busy=signal(false);
  const preview=signal<{id:string;url:string}|null>(null);
  let mounted=true;
  const call=(action:string,args:any={})=>request('/api/editor/candidate',{sessionId:id,action,...args});
  effect(()=>{const target=s.candidateTarget();if(target?.sessionId!==id||!s.editorStatus().ready)return;s.candidateTarget.set(null);void s.run(async()=>{review.set(await call('review',{candidateId:target.candidateId}));bindings.set({});confirmed.set(false);effectsConfirmed.set(false);});});
  cleanup(()=>{mounted=false;if(review()?.reviewId)void call('close-preview',{reviewId:review().reviewId}).catch(()=>{});});
  const select=()=>s.edit('审阅 PPTX 候选',[{id:'candidateId',label:'Chat 回执中的候选编号',required:true}],async value=>{
    review.set(await call('review',{candidateId:value.candidateId.trim()}));bindings.set({});confirmed.set(false);effectsConfirmed.set(false);
  });
  const effectBindings=()=>(review()?.effectTargets??[]).map((target:any)=>({pageIndex:target.pageIndex,objectId:target.objectId,targetIndex:Number(bindings()[JSON.stringify([target.pageId,target.objectId])]??0)}));
  const effectsValid=()=>effectBindings().every((binding:any)=>binding.targetIndex>0&&['text','shape','image'].includes(review()?.effectPages?.[binding.pageIndex]?.objects[binding.targetIndex-1]?.kind??''))&&new Set(effectBindings().map((binding:any)=>JSON.stringify([binding.pageIndex,binding.targetIndex]))).size===effectBindings().length;
  const finish=()=>{s.resolvedCandidates.set({...s.resolvedCandidates(),[id]:[...(s.resolvedCandidates()[id]??[]),review().candidateId]});review.set(null);};
  const adopt=async()=>{if(busy())return;busy.set(true);try{await call('adopt',{reviewId:review().reviewId,effectBindings:effectBindings()});finish();s.notice.set('候选已采用');}finally{busy.set(false);}};
  const openPreview=async()=>{
    const id=review()?.reviewId;
    if(!id||busy()||review()?.stale)return;
    busy.set(true);
    try{
      const result=await call('preview',{reviewId:id});
      const embedded=platform.os!=='linux'||result.nativeWebview?.testOnlySandboxBypass===true||await nativeWebviewSandboxAvailable();
      if(!mounted||review()?.reviewId!==id)return;
      if(embedded)preview.set({id,url:result.url});
      else await openUrl(result.url);
    }finally{if(mounted)busy.set(false);}
  };
  return <View class="p-3 gap-2" testID="pptx-candidate-review">
    <View class="flex-row items-center"><Text class="text-sm font-semibold text-foreground flex-1">PPTX 候选</Text><Action label="关闭候选审阅" onPress={close}/></View>
    <CandidateGeneration s={s} id={id} candidateId={review()?.candidateId} canStyle={review()?.kind==='page-pptx'&&!review()?.stale}/>
    <Action label="输入候选编号" disabled={!s.editorStatus().ready} onPress={select}/>
    <If when={!!review()}>
      <Text class="text-xs text-foreground">类型：{review()?.kind}</Text>
      <For each={review()?.targetPages??[]}>{(page:any)=><Text class="text-xs text-foreground">目标：第 {page.pageNumber} 页</Text>}</For>
      <Text class="text-xs text-foreground">来源校验：{review()?.lineageVerified?'已验证':'未验证'}</Text>
      <If when={review()?.projectId?.startsWith('portable-')}><Text class="text-xs text-destructive">便携课件暂不支持采用候选；仍可预览或拒绝。</Text></If>
      <If when={review()?.stale}><Text class="text-xs text-destructive">来源或教学版本已变更，请重新生成候选。</Text></If>
      <For each={review()?.effectCues??[]}>{(cue:any)=><Text class="text-xs text-foreground">第 {cue.pageNumber} 页 · {cue.effect} · {cue.atMs}–{cue.endMs} 毫秒</Text>}</For>
      <For each={review()?.effectTargets??[]}>{(target:any)=>{const key=JSON.stringify([target.pageId,target.objectId]);return <View class="gap-1"><Text class="text-xs text-foreground">第 {target.pageIndex+1} 页原对象 {target.index}</Text><Choose label={'选择第 '+(target.pageIndex+1)+' 页目标对象 '+target.index} value={bindings()[key]??''} options={(review()?.effectPages?.[target.pageIndex]?.objects??[]).filter((object:any)=>['text','shape','image'].includes(object.kind)).map((object:any)=>[String(object.index),`${object.kind} ${object.index}`])} onChange={value=>{bindings.set({...bindings(),[key]:value});effectsConfirmed.set(false);confirmed.set(false);}}/></View>;}}</For>
      <If when={(review()?.effectTargets??[]).length>0}><View class="flex-row items-center gap-2"><Toggle label="确认效果对象绑定" checked={effectsConfirmed()} onChange={value=>effectsConfirmed.set(value)}/><Text class="text-xs text-foreground">我已检查效果对象绑定</Text></View></If>
      <Action label="预览候选" disabled={busy()||review()?.stale} onPress={()=>void s.run(openPreview)}/>
      <If when={!!preview()&&preview()?.id===review()?.reviewId}><WebView testID="pptx-candidate-preview" src={preview()?.url??''} style={{height:360}}/></If>
      <View class="flex-row items-center gap-2"><Toggle label="确认检查候选" disabled={busy()||review()?.stale||!review()?.lineageVerified} checked={confirmed()} onChange={value=>confirmed.set(value)}/><Text class="text-xs text-foreground">我已检查候选页面</Text></View>
      <Action label="采用候选" primary disabled={busy()||review()?.projectId?.startsWith('portable-')||!confirmed()||review()?.stale||!review()?.lineageVerified||!effectsValid()||((review()?.effectTargets??[]).length>0&&!effectsConfirmed())} onPress={()=>void s.run(adopt)}/>
      <Action label="拒绝候选" disabled={busy()} onPress={()=>void s.run(async()=>{await call('reject',{reviewId:review().reviewId});finish();})}/>
    </If>
  </View>;
}
