import { EditorImageGenerator } from './EditorImageGenerator';
import {cleanup,effect,Image,signal,View} from 'nsh';
import {Text} from './Typography';
import {Action,Choose,Toggle} from './ui';
import {request} from './api';
import type {Store} from './Desktop';

export function ImageReview({s,id,close}:{s:Store;id:string;close:()=>void}) {
  const source=signal('team'),operation=signal('replace'),items=signal<any[]>([]),intent=signal(''),review=signal<any>(null),confirmed=signal(false),approved=signal(false),busy=signal(false);
  let generation=0,disposed=false,clearing=Promise.resolve();
  const call=(action:string,args:any={})=>request('/api/editor/image',{sessionId:id,action,...args});
  const clear=()=>{generation++;review.set(null);confirmed.set(false);approved.set(false);clearing=clearing.then(()=>call('clear')).then(()=>{},()=>{});};
  let wasReady=Boolean(s.editorStatus().ready);
  effect(()=>{const ready=Boolean(s.editorStatus().ready);if(wasReady&&!ready)clear();wasReady=ready;});
  cleanup(()=>{disposed=true;clear();});
  const prepare=async(args:any)=>{if(busy())return;clear();const current=++generation;busy.set(true);try{await clearing;if(disposed||current!==generation)return;const result=await call('prepare',args);if(!disposed&&current===generation)review.set(result);}finally{if(!disposed)busy.set(false);}};
  const refresh=async()=>{if(busy())return;clear();const current=++generation;busy.set(true);try{const result=await request('/api/canvas/media',{sessionId:id,kind:'image',action:'list',args:{}});if(!disposed&&current===generation){items.set(result.filter((item:any)=>item.asset));intent.set('');}}finally{if(!disposed)busy.set(false);}};
  const team=()=>s.edit('选择团队图片',[{id:'projectId',label:'团队项目 ID',required:true},{id:'assetId',label:'图片素材 ID',required:true}],async value=>prepare({source:'team',projectId:value.projectId.trim(),assetId:value.assetId.trim()}));
  return <View class="p-3 gap-2" testID="image-review">
    <View class="flex-row items-center"><Text class="text-sm font-semibold text-foreground flex-1">图片素材</Text><Action label="关闭图片素材" onPress={close}/></View>
    <Choose label="图片来源" disabled={busy()} value={source()} options={[["team","团队素材"],["canvas","画布图片"]]} onChange={value=>{clear();source.set(value);}}/>
    <If when={source()==='canvas'}>
      <Action label="刷新画布图片" disabled={busy()} onPress={()=>void s.run(refresh)}/>
      <Choose label="选择画布图片" disabled={busy()} value={intent()} options={items().map((item:any)=>[item.intentId,item.draft?.title??item.intentId])} onChange={value=>{clear();intent.set(value);}}/>
      <Choose label="图片操作" disabled={busy()} value={operation()} options={[["insert","插入图片"],["replace","替换图片"]]} onChange={value=>{clear();operation.set(value);}}/>
      <Text class="text-xs text-muted-foreground">先在编辑器中选择目标页；替换时还需选中图片。</Text>
      <Action label="预览画布图片" disabled={busy()||!intent()||!s.editorStatus().ready} onPress={()=>void s.run(()=>prepare({source:'canvas',intentId:intent(),operation:operation()}))}/>
    </If>
    <If when={source()==='team'}><Action label="选择团队图片" disabled={busy()||!s.editorStatus().ready} onPress={team}/></If>
    <If when={!!review()}>
      <Image src={review()?.preview??''} class="w-full h-[180px]" style={{objectFit:'contain'}}/>
      <Text class="text-xs text-foreground">{review()?.asset?.width} × {review()?.asset?.height} · {Math.ceil((review()?.asset?.byteLength??0)/1024)} KB</Text>
      <If when={!!review()?.target}><Text class="text-xs text-foreground">第 {review()?.target?.page} 页 · {review()?.target?.operation==='insert'?'插入':'替换'}</Text></If>
      <View class="flex-row items-center gap-2"><Toggle label="确认图片" disabled={busy()||approved()} checked={confirmed()} onChange={value=>confirmed.set(value)}/><Text class="text-xs text-foreground">我已检查图片和目标</Text></View>
      <Action label="确认使用图片" primary disabled={busy()||!confirmed()||approved()} onPress={()=>void s.run(async()=>{busy.set(true);try{const current=generation;await call('approve',{reviewId:review().reviewId});if(!disposed&&current===generation)approved.set(true);}finally{if(!disposed)busy.set(false);}})}/>
      <If when={approved()}><Text class="text-xs text-foreground">图片已确认，请在 Chat 中要求插入或替换。素材 ID：{review()?.asset?.assetId}</Text></If>
    </If>
    <EditorImageGenerator s={s} id={id}/>
  </View>;
}
