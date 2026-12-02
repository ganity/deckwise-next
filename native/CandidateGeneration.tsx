import {Image,signal,View} from 'nsh';
import type {Store} from './Desktop';
import {request} from './api';
import {Text} from './Typography';
import {Action,For,Toggle} from './ui';

type Picture={preview:string};
type VisualReview={reviewId:string;pageNumber:number;original:Picture;nativeTextless:Picture};
type StyleReview={reviewId:string;pageId:string;preview:Picture;pages:{pageId:string;pageNumber:number;locked:boolean}[]};
type LockView={revision:string|null;pageId:string;sourceSha256:string;objects:{objectId:string;index:number;eligible:boolean;locked:boolean}[];staleLocks:{objectId:string}[]};

export function CandidateGeneration(props:{s:Store;id:string;candidateId?:string;canStyle?:boolean}) {
  const visual=signal<VisualReview|null>(null),style=signal<StyleReview|null>(null),locks=signal<LockView|null>(null);
  const pages=signal<string[]>([]),busy=signal(false),approved=signal(false);
  const disabled=()=>busy()||!props.s.editorStatus().canSave||props.s.editorStatus().dirty||props.s.runningSessions()[props.id];
  const call=(action:string,args:object={})=>request('/api/editor/visual-review',{sessionId:props.id,action,...args});
  const run=(operation:()=>Promise<void>)=>void props.s.run(async()=>{
    if(disabled())return;
    busy.set(true);
    try{await operation();}finally{busy.set(false);}
  });
  const stageVisual=()=>run(async()=>{approved.set(false);visual.set(null);visual.set(await call('visual-prepare'));});
  const stageStyle=()=>run(async()=>{
    if(!props.candidateId)return;
    approved.set(false);style.set(null);
    const result:StyleReview=await call('style-prepare',{candidateId:props.candidateId});
    style.set(result);pages.set([result.pageId]);
  });
  const setLock=(objectId:string,locked:boolean)=>run(async()=>{
    const view=locks();if(!view)return;
    locks.set(await call('locks-set',{objectId,locked,pageId:view.pageId,sourceSha256:view.sourceSha256,revision:view.revision}));
    visual.set(null);style.set(null);approved.set(false);
  });
  const picture=(label:string,src:string)=><View class="gap-1"><Text class="text-xs text-muted-foreground">{label}</Text><Image accessibilityLabel={label} src={src} class="w-full h-[140px]" style={{objectFit:'contain'}}/></View>;
  return <View class="gap-2 border-b border-border pb-2">
    <View class="flex-row flex-wrap gap-2">
      <Action label="查看重做前的原图" disabled={disabled()} onPress={stageVisual}/>
      <Action label="重做时保留图片" disabled={disabled()} onPress={()=>run(async()=>locks.set(await call('locks-read')))}/>
      <If when={props.canStyle}><Action label="用候选页作为统一风格" disabled={disabled()} onPress={stageStyle}/></If>
    </View>
    <If when={!!locks()}><View class="gap-2">
      <For each={locks()?.objects??[]}>{item=><View class="flex-row items-center gap-2"><Toggle label={`保留图片 ${item.index}`} disabled={disabled()||!item.eligible&&!item.locked} checked={item.locked} onChange={value=>setLock(item.objectId,value)}/><Text class="text-xs">图片 {item.index}</Text></View>}</For>
      <For each={locks()?.staleLocks??[]}>{item=><Action label={`移除已过期的图片锁定 ${item.objectId}`} disabled={disabled()} onPress={()=>setLock(item.objectId,false)}/>}</For>
      <If when={!locks()?.objects.length&&!locks()?.staleLocks.length}><Text class="text-xs text-muted-foreground">当前页没有可保留的图片。</Text></If>
    </View></If>
    <If when={!!visual()}>{picture('当前页原图',visual()?.original.preview??'')}{picture('省略原生文字的底图',visual()?.nativeTextless.preview??'')}
      <Action label="确认原图和底图" primary disabled={disabled()||approved()} onPress={()=>run(async()=>{
        await call('visual-approve',{reviewId:visual()?.reviewId});approved.set(true);props.s.notice.set('原图已确认，可以在聊天中提出本页重做要求');
      })}/>
    </If>
    <If when={!!style()}>{picture('代表页预览',style()?.preview.preview??'')}
      <For each={style()?.pages??[]}>{page=><View class="flex-row items-center gap-2">
        <Toggle label={`选择第 ${page.pageNumber} 页换风格`} disabled={disabled()||page.locked||page.pageId===style()?.pageId} checked={pages().includes(page.pageId)}
          onChange={value=>{approved.set(false);pages.set(value?[...pages(),page.pageId]:pages().filter(id=>id!==page.pageId));}}/>
        <Text class="text-xs">第 {page.pageNumber} 页</Text>
      </View>}</For>
      <Action label="确认换风格范围" primary disabled={disabled()||approved()||pages().length<2||pages().length>20} onPress={()=>run(async()=>{
        await call('style-approve',{reviewId:style()?.reviewId,pageIds:pages()});approved.set(true);props.s.notice.set('换风格范围已确认，可以在聊天中继续生成候选');
      })}/>
    </If>
  </View>;
}
