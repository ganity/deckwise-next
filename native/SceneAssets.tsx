import {Input,Text,fieldSurface} from './Typography';
import { cleanup, effect, Image, platform, Scroll, signal, View, WebView, openUrl } from 'nsh';
import {Button} from 'nsh/base';
import type { Store } from './Desktop';
import {Action,For} from './ui';
import { host, request } from './api';
import {nativeWebviewSandboxAvailable} from './webview-sandbox';
import {labels} from './origin/labels';
import {sceneWorkspaceProgress,type CoursewareWorkflowView} from '../renderer/vendor/packages/shared/src/courseware-workflow';
import {sceneCoverCandidate} from '../backend/courseware-scene-cover';

const t=labels.coursewareWorkflow;
const imageStates:Record<string,string>=t.imageState;
type PhaseLabel=Extract<keyof typeof t,`phase_${string}`>;
type ActivityLabel=Extract<keyof typeof t,`activity_${string}`>;

export function SceneAssets(props:{s:Store;id:string;plan:any;compilation?:CoursewareWorkflowView['compilation'];continuing:boolean;onContinue:()=>void}) {
  const rows=signal<any[]>([]),focusedPage=signal(props.plan.pages[0]?.pageId),focusedIntent=signal<string|null>(null),preview=signal<{intentId:string;sha256:string;dataUrl:string}|null>(null),previewLoaded=signal(false),busy=signal(false),autoBusy=signal(false),listError=signal(''),previewError=signal(''),statusErrors=signal<Record<string,string>>({});let previewRequest=0;
  const reviewingCover=()=>props.s.reviewingCovers().includes(props.id);
  const blocked=()=>reviewingCover()||busy()||autoBusy()||!!props.s.runningSessions()[props.id]||props.s.sessionId()!==props.id;
  const pagesOpen=signal<boolean|null>(null),detailsOpen=signal<boolean|null>(null);
  const width=signal(0),canvasSize=signal({width:0,height:0});
  const narrow=()=>width()>0&&width()<540;
  const pagesVisible=()=>pagesOpen()??!narrow();
  const detailsVisible=()=>detailsOpen()??(width()===0||width()>=360);
  const styleInstruction=signal(''),actionError=signal('');
  const visualIntentOpen=signal(false),visualBibleOpen=signal(false),upstreamOpen=signal(false);
  const showPages=()=>{const show=!pagesVisible();pagesOpen.set(show);if(show&&narrow())detailsOpen.set(false);};
  const showDetails=()=>{const show=!detailsVisible();detailsOpen.set(show);if(show&&narrow())pagesOpen.set(false);};
  const displayedWidth=()=>Math.min(canvasSize().width,canvasSize().height*16/9);
  const thumbnails=signal<Record<string,string>>({});
  const thumbnailRequests=new Set<string>();
  const call=(action:string,args:any={})=>request('/api/scene',{sessionId:props.id,action,args});
  let disposed=false,listRequest=0,loading=false,autoPreviewKey='';let timer:ReturnType<typeof setTimeout>;const terminalTasks=new Map<string,any>();
  const coverPage=()=>props.plan.pages.find((page:any)=>!page.quiz&&!page.teaching?.question);
  const currentCover=()=>sceneCoverCandidate(props.plan,rows());
  const master=(pageId:string)=>{
    if(pageId===coverPage()?.pageId)return currentCover();
    const candidates=rows().filter(row=>row.pageId===pageId&&row.target?.kind==='visualMaster');
    return candidates.find(row=>row.selected)??candidates.findLast(row=>row.asset)??candidates.at(-1);
  };
  const thumbnailKey=(row:any)=>row?.asset&&`${row.intentId}:${row.asset.sha256}`;
  effect(()=>{
    if(!pagesVisible())return;
    const pending=props.plan.pages.map((page:any)=>master(page.pageId)).filter((row:any)=>row?.asset&&!thumbnailRequests.has(thumbnailKey(row)));
    for(const row of pending)thumbnailRequests.add(thumbnailKey(row));
    void (async()=>{
      for(const row of pending){
        if(disposed)return;
        const key=thumbnailKey(row);
        try{
          const result=await call('thumbnail',{intentId:row.intentId});
          if(!disposed&&result.intentId===row.intentId&&result.sha256===row.asset.sha256&&typeof result.dataUrl==='string')
            thumbnails.set({...thumbnails(),[key]:result.dataUrl});
        }catch{}
      }
    })();
  });
  const isCover=(row:any)=>row.pageId===coverPage()?.pageId&&row.target?.kind==='visualMaster';
  const progress=()=>{
    const cover=currentCover();
    const current=rows().filter(row=>!isCover(row)||row.intentId===cover?.intentId);
    return sceneWorkspaceProgress(props.plan,current,!!props.s.runningSessions()[props.id],props.compilation);
  };
  const reviewedCover=()=>{
    const image=preview(),cover=currentCover();
    if(image&&cover&&!cover.selected&&cover.intentId===image.intentId&&image.intentId===focused()?.intentId&&
      cover.asset?.sha256===image.sha256&&previewLoaded())return cover;
  };
  const pageIndex=()=>props.plan.pages.findIndex((page:any)=>page.pageId===focusedPage());
  const page=()=>props.plan.pages[pageIndex()]??props.plan.pages[0];
  const pageRows=()=>rows().filter(row=>row.pageId===page()?.pageId);
  const focused=()=>pageRows().find(row=>row.intentId===focusedIntent())??
    pageRows().findLast(row=>row.manualSelection&&!row.selected&&!row.masterReviewed&&row.asset)??
    master(page()?.pageId)??pageRows()[0];
  const status=(row:any)=>row.manualSelection&&!row.selected&&row.asset?(row.masterReviewed?'已采用，等待分层':'待采用'):imageStates[row.selected?'selected':row.asset?'ready':row.task?.state??row.phase]??row.task?.state??row.phase;
  const target=(row:any)=>row.target?.kind==='layer'?`${t.layer} · ${row.target.name}`:t[row.target?.kind as 'visualMaster'|'cleanPlate']??'图片';
  const previewReady=()=>!!focused()?.asset||focused()?.task?.state==='ready';
  const movePage=(step:number)=>{
    const page=props.plan.pages[pageIndex()+step];
    if(page)focus(page.pageId);
  };
  const check=()=>{if(props.s.sessionId()!==props.id||props.s.runningSessions()[props.id])throw Error('任务正在运行或已切换，请稍后重试');};
  const webviewAvailable=signal(platform.os!=='linux');
  if(platform.os==='linux')void nativeWebviewSandboxAvailable().then(available=>webviewAvailable.set(available));
  const interactiveUrl=()=>`${host}/scene-preview?session=${encodeURIComponent(props.id)}&plan=${encodeURIComponent(props.plan.sha256)}&page=${encodeURIComponent(focusedPage()??'')}`;
  const previewFocused=async()=>{
    const row=focused();
    if(!row||(!row.asset&&!(row.task?.state==='ready'))){if(autoPreviewKey){autoPreviewKey='';previewRequest++;preview.set(null);previewLoaded.set(false);}return;}
    const key=`${row.intentId}:${row.asset?.sha256??'ready'}`;
    if(autoPreviewKey===key)return;
    if(autoBusy()){previewRequest++;autoPreviewKey='';preview.set(null);previewLoaded.set(false);return;}
    autoPreviewKey=key;const requestId=++previewRequest;preview.set(null);previewLoaded.set(false);previewError.set('');autoBusy.set(true);
    try{
      const result=await call(row.asset?'preview':'archive',{intentId:row.intentId});
      if(disposed||requestId!==previewRequest||props.s.sessionId()!==props.id)return;
      const image=result.image;
      if(!image?.current||image.intentId!==row.intentId||image.planSha256!==props.plan.sha256||!image.asset?.sha256||(row.asset&&image.asset.sha256!==row.asset.sha256)||typeof result.dataUrl!=='string')throw Error('图片预览与当前规划不匹配');
      autoPreviewKey=`${image.intentId}:${image.asset.sha256}`;
      rows.set(rows().map(item=>item.intentId===image.intentId?image:item));
      previewLoaded.set(false);preview.set({intentId:image.intentId,sha256:image.asset.sha256,dataUrl:result.dataUrl});
    }catch(error){if(!disposed&&requestId===previewRequest&&props.s.sessionId()===props.id)previewError.set(error instanceof Error?error.message:String(error));}
    finally{autoBusy.set(false);if(!disposed&&requestId!==previewRequest)void previewFocused();}
  };
  const focus=(pageId:string,intentId:string|null=null)=>{focusedPage.set(pageId);focusedIntent.set(intentId);actionError.set('');upstreamOpen.set(false);autoPreviewKey='';previewRequest++;preview.set(null);previewLoaded.set(false);previewError.set('');void previewFocused();};
  const load=async()=>{
    const requestId=++listRequest,valid=()=>!disposed&&requestId===listRequest&&props.s.sessionId()===props.id;
    let result:any[];
    try{result=(await call('list')).filter((row:any)=>row.current&&row.planSha256===props.plan.sha256);}
    catch(error){if(valid())listError.set(error instanceof Error?error.message:String(error));return;}
    const failures:Record<string,string>={};
    for(let i=0;i<result.length&&valid();i++){
      const row=result[i],cached=terminalTasks.get(row.intentId);
      if(cached)result[i]={...row,task:cached};
      else if(!row.asset&&!['prepared','rejected'].includes(row.phase))try{
        const updated=await call('status',{intentId:row.intentId});if(!valid())return;
        result[i]=updated;if(updated.task&&(['failed','cancelled','archive_failed'].includes(updated.task.state)||(updated.task.state==='ready'&&updated.task.feeState==='settled')))terminalTasks.set(row.intentId,updated.task);
      }catch(error){failures[row.intentId]=error instanceof Error?error.message:String(error);}
    }
    if(valid()){rows.set(result);statusErrors.set(failures);listError.set('');void previewFocused();}
  };
  const poll=async()=>{if(!loading&&!busy()){loading=true;try{await load();}catch{}finally{loading=false;}}if(!disposed)timer=setTimeout(()=>void poll(),3000);};
  const refresh=async()=>{
    terminalTasks.clear();thumbnailRequests.clear();autoPreviewKey='';
    if(loading)return;
    loading=true;
    try{await load();}finally{loading=false;}
  };
  void props.s.run(refresh);timer=setTimeout(()=>void poll(),3000);cleanup(()=>{disposed=true;listRequest++;previewRequest++;clearTimeout(timer);});
  let pendingStyle:{instruction:string;intentId:string;requestId:string}|undefined;
  const restyle=async()=>{
    const row=reviewedCover(),instruction=styleInstruction().trim();
    if(blocked()||!row||!instruction)return;
    busy.set(true);actionError.set('');
    try{
      if(pendingStyle?.instruction!==instruction||pendingStyle.intentId!==row.intentId)
        pendingStyle={instruction,intentId:row.intentId,requestId:crypto.randomUUID()};
      await request('/api/chat/input',{sessionId:props.id,text:t.restylePrompt.replace('{{instruction}}',instruction),requestId:pendingStyle.requestId});
      styleInstruction.set('');
    }catch(error){if(!disposed)actionError.set(error instanceof Error?error.message:String(error));}
    finally{if(!disposed)busy.set(false);}
  };
  const adopt=async(row:any)=>{
    if(blocked())return;busy.set(true);actionError.set('');
    const cover=isCover(row)&&!row.manualSelection;
    if(cover)props.s.reviewingCovers.set([...props.s.reviewingCovers(),props.id]);
    try {
      if(isCover(row)&&!row.manualSelection&&reviewedCover()?.intentId!==row.intentId)throw Error('请先查看当前封面图片');
      const previous=rows().find(peer=>peer.current&&peer.selected&&peer.pageId===row.pageId&&JSON.stringify(peer.target)===JSON.stringify(row.target));
      listRequest++;const next=await call('adopt',{intentId:row.intentId,expectedSelectedIntentId:previous?.intentId??null});
      if(disposed||props.s.sessionId()!==props.id)return;
      rows.set(next.filter((item:any)=>item.current&&item.planSha256===props.plan.sha256));
      if(row.manualSelection){
        check();
        await request('/api/chat/input',{sessionId:props.id,text:'我已采用第 '+(props.plan.pages.findIndex((item:any)=>item.pageId===row.pageId)+1)+' 页的候选图（'+row.intentId+'）。只完善此候选图的分层，保留其他页面。',requestId:crypto.randomUUID()});
      }else if(isCover(row)){
        check();
        try{await request('/api/chat/input',{sessionId:props.id,text:labels.coursewareWorkflow.stylePrompt,requestId:crypto.randomUUID()});}
        catch(error){throw Error('画风已确认，继续任务失败；请使用“继续生成”恢复。'+(error instanceof Error?error.message:String(error)));}
      }
    }catch(error){
      const message=error instanceof Error?error.message:String(error);
      if(!disposed)actionError.set(message);
      if(cover)props.s.showToast(message,'error');
    }finally{
      if(cover)props.s.reviewingCovers.set(props.s.reviewingCovers().filter(id=>id!==props.id));
      if(!disposed)busy.set(false);
    }
  };
  const background=signal<any>(null);
  let backgroundRevision=0;
  const loadBackground=async(pageId:string)=>{
    const revision=++backgroundRevision;
    const result=await call('background',{planSha256:props.plan.sha256,pageId});
    if(!disposed&&revision===backgroundRevision&&pageId===focusedPage())background.set(result);
  };
  effect(()=>{
    const pageId=focusedPage();
    if(!pageId)return;
    backgroundRevision++;
    background.set(null);
    if(!props.s.runningSessions()[props.id])void loadBackground(pageId).catch(()=>{});
  });
  const undoBackground=async()=>{
    const pageId=focusedPage(),expected=background()?.selected?.id;
    if(!pageId||!expected||blocked())return;
    await call('undoBackground',{planSha256:props.plan.sha256,pageId,expected});
    await loadBackground(pageId);
  };
  const visiblePreview=()=>preview()?.intentId===focused()?.intentId&&preview()?.sha256===focused()?.asset?.sha256?preview():null;
  const visibleBackground=()=>!focusedIntent()&&!(focused()?.asset&&!focused()?.selected)&&background()?.preview;
  const panelError=()=>actionError()||listError()||previewError()||
    (props.compilation?.planSha256===props.plan.sha256?props.compilation?.message:undefined);
  const actions=()=> <View class="gap-2 border-t border-border p-3" testID="scene-review-actions">
    <If when={!!background()?.selected}>
      <If when={!visibleBackground()}><Image src={background()?.preview??''} class="h-[100px] w-full" style={{objectFit:'contain'}} accessibilityLabel="采用原图后的页面背景预览"/></If>
      <Text class="text-xs text-muted-foreground">{'原图背景 · '+background()?.selected?.name}</Text>
      <Action label="撤销背景更换" disabled={blocked()} onPress={()=>void props.s.run(undoBackground)}/>
    </If>
    <If when={!!focused()?.manualSelection&&!focused()?.selected&&!!visiblePreview()&&previewLoaded()}>
      <Action label="采用本页候选图" primary disabled={blocked()} onPress={()=>void adopt(focused())}/>
    </If>
    <If when={!!reviewedCover()&&!focused()?.manualSelection}>
      <Action label={reviewingCover()?'正在核对封面…':t.confirmStyle} primary disabled={blocked()||props.continuing} onPress={()=>{const row=reviewedCover();if(row)void adopt(row);}}/>
      <Text class="text-xs text-muted-foreground">{t.styleInstruction}</Text>
      <Input accessibilityLabel={t.styleInstruction} value={styleInstruction()} onChange={event=>styleInstruction.set(event.value)}
        multiline submitBehavior="newline" maxLength={2000} disabled={blocked()} class={`h-14 rounded-md px-2 py-1 text-xs text-foreground ${fieldSurface}`}/>
      <Action label={t.restyle} disabled={blocked()||!styleInstruction().trim()} onPress={()=>void restyle()}/>
    </If>
    <If when={progress().activity!=='review'&&progress().phase!=='style'&&!props.s.runningSessions()[props.id]}>
      <Action label={t.resume} disabled={blocked()||props.continuing} onPress={props.onContinue}/>
    </If>
  </View>;

  return <View testID="scene-preview-workspace" class="flex-1 min-h-0 min-w-0 bg-background"
    onLayout={event=>{const next=event.bounds.size.width;if(next>0&&next!==width())width.set(next);}}>
    <View class="min-h-11 flex-row flex-wrap items-center gap-1 border-b border-border px-2 py-1">
      <Text class="min-w-0 flex-1 text-sm font-medium text-foreground" style={{numberOfLines:1}}>{t.imagePreview}</Text>
      <Action label={t.imagePages} text="页面" selected={pagesVisible()} onPress={showPages}/>
      <Action label={detailsVisible()?'隐藏页面详情':'显示页面详情'} text="详情" selected={detailsVisible()} onPress={showDetails}/>
      <Action label="刷新图片状态" text="刷新" disabled={autoBusy()} onPress={()=>void props.s.run(refresh)}/>
    </View>
    <View class="flex-1 min-h-0 min-w-0 flex-row">
      <If when={pagesVisible()}>
        <View testID="scene-preview-pages" class="min-h-0 shrink-0 border-r border-border bg-muted/40" style={{width:width()>=780?150:108}}>
          <Text class="border-b border-border p-2 text-xs text-muted-foreground">{props.plan.pages.length} 页</Text>
          <Scroll class="flex-1 min-h-0">
            <View class="gap-1 p-1.5">
              <For each={props.plan.pages}>{(item:any,index:number)=><Button
                accessibilityLabel={`${index+1}. ${item.title}`} selected={focusedPage()===item.pageId}
                onPress={()=>focus(item.pageId)} class="min-w-0 gap-1 rounded-md border border-transparent p-1.5 selected:border-foreground/25 selected:bg-background">
                <View class="h-12 w-full items-center justify-center overflow-hidden rounded border border-border bg-background">
                  <If when={!!thumbnails()[thumbnailKey(master(item.pageId))]} else={<Text class="text-sm text-muted-foreground">{index+1}</Text>}>
                    <Image src={thumbnails()[thumbnailKey(master(item.pageId))]} class="h-full w-full" style={{objectFit:'contain'}}/>
                  </If>
                </View>
                <Text class="text-xs text-foreground" style={{numberOfLines:2}}>{item.title}</Text>
                <Text class="text-xs text-muted-foreground" style={{numberOfLines:2}}>{item.quiz?t.quizTemplate:item.teaching?.question?t.checkpointTemplate:master(item.pageId)?status(master(item.pageId)):t.imageNotPrepared}</Text>
              </Button>}</For>
            </View>
          </Scroll>
        </View>
      </If>
      <View class="flex-1 min-h-0 min-w-0 bg-muted/40">
        <View class="h-10 shrink-0 flex-row items-center justify-center gap-2 border-b border-border bg-background px-1">
          <Action label={t.previousPage} text="‹" disabled={pageIndex()<=0} onPress={()=>movePage(-1)}/>
          <Text class="text-xs text-foreground">{pageIndex()+1} / {props.plan.pages.length}</Text>
          <Action label={t.nextPage} text="›" disabled={pageIndex()>=props.plan.pages.length-1} onPress={()=>movePage(1)}/>
        </View>
        <View class="flex-1 min-h-0 min-w-0 items-center justify-center px-2 py-1">
          <View class="w-full flex-1 min-h-0 min-w-0 items-center justify-center" onLayout={event=>{
            const {width,height}=event.bounds.size, before=canvasSize();
            if(width!==before.width||height!==before.height)canvasSize.set({width,height});
          }}>
            <If when={displayedWidth()>0}>
              <View testID="scene-preview-stage" class="items-center justify-center overflow-hidden rounded-md border border-border bg-background"
                style={{width:displayedWidth(),height:displayedWidth()*9/16}}>
                <If when={!!page()?.quiz||!!page()?.teaching?.question}>
                  <If when={webviewAvailable()}><WebView src={interactiveUrl()} class="h-full w-full"/></If>
                  <If when={!webviewAvailable()}><Action label="在浏览器中预览互动页面" onPress={()=>void props.s.run(()=>openUrl(interactiveUrl()))}/></If>
                </If>
                <If when={!page()?.quiz&&!page()?.teaching?.question}>
                  <If when={!!visibleBackground()}><Image src={visibleBackground()} class="h-full w-full" style={{objectFit:'contain'}} accessibilityLabel="采用原图后的页面背景预览"/></If>
                  <For each={!visibleBackground()&&visiblePreview()?[visiblePreview()!]:[]}>{image=><Image src={image.dataUrl}
                    onLoad={()=>{if(preview()===image)previewLoaded.set(true);}}
                    onError={()=>{if(preview()===image){previewLoaded.set(false);preview.set(null);previewError.set(t.previewLoadFailed);}}}
                    class="h-full w-full" style={{objectFit:'contain'}} accessibilityLabel={t.previewAlt}/>}</For>
                  <If when={!visibleBackground()&&!visiblePreview()}>
                    <View class="items-center gap-2 p-2">
                      <Text class="text-center text-xs text-muted-foreground">{previewError()?t.previewLoadFailed:previewReady()?t.loadingPreview:focused()?status(focused()):t.imageNotPrepared}</Text>
                      <If when={!!previewError()}><Action label={t.retryPreview} disabled={autoBusy()} onPress={()=>void props.s.run(refresh)}/></If>
                    </View>
                  </If>
                </If>
              </View>
            </If>
          </View>
          <Text class="mt-1 text-center text-sm font-medium text-foreground" style={{numberOfLines:2}}>{page()?.title}</Text>
          <If when={!!focused()}><Text class="text-xs text-muted-foreground">{target(focused())}</Text></If>
        </View>
        <View class="shrink-0 gap-1 border-t border-border bg-background p-2">
          <Text class="text-xs font-medium text-foreground">{t[`phase_${progress().phase}` as PhaseLabel]} · {t.pageProgress.replace('{{count}}',String(progress().imageCount)).replaceAll('{{total}}',String(progress().total)).replace('{{assets}}',String(progress().assetPages))}</Text>
          <Text class="text-xs text-muted-foreground" style={{numberOfLines:2}}>{t[`activity_${progress().activity}` as ActivityLabel]}</Text>
          <Text class="text-xs text-muted-foreground" style={{numberOfLines:2}}>{t.readOnlyImages}</Text>
          <If when={progress().phase==='style'&&focused()?.intentId!==currentCover()?.intentId}><Action label={t.openCover} onPress={()=>focus(coverPage().pageId)}/></If>
          <If when={!detailsVisible()&&!!panelError()}><Text class="text-xs text-destructive" style={{numberOfLines:2}}>{panelError()}</Text></If>
        </View>
        <If when={!detailsVisible()}>{actions()}</If>
      </View>
      <If when={detailsVisible()}>
        <View testID="scene-preview-details" class="min-h-0 shrink-0 border-l border-border bg-muted/40" style={{width:width()>=780?230:width()>=360?170:136}}>
          <Text class="border-b border-border p-2 text-xs font-medium text-foreground">{t.imageDetails}</Text>
          <Scroll class="flex-1 min-h-0">
            <View class="gap-2 p-3">
              <If when={!!panelError()}><Text class="text-xs text-destructive">{panelError()}</Text></If>
              <For each={pageRows()}>{row=><View class="gap-1">
                <Button accessibilityLabel={target(row)} selected={focused()?.intentId===row.intentId}
                  onPress={()=>focus(page().pageId,row.intentId)} class="items-start gap-1 rounded-md border border-border bg-background p-2 selected:border-foreground/25">
                  <Text class="text-xs font-medium text-foreground">{target(row)}</Text>
                  <Text class="text-xs text-muted-foreground">{status(row)}</Text>
                </Button>
                <If when={!!statusErrors()[row.intentId]}><Text class="text-xs text-destructive">{statusErrors()[row.intentId].includes('COURSEWARE_MEDIA_LEGACY_TASK_UNAVAILABLE')?t.legacyImageTaskUnavailable:t.imageStatusFailed.replace('{{error}}',statusErrors()[row.intentId])}</Text></If>
              </View>}</For>
              <If when={!!focused()?.task?.errorCode}><Text class="text-xs text-destructive">{focused()?.task?.errorCode}</Text></If>
              <If when={!!focused()?.task?.upstreamResponse}>
                <Action label={`HTTP ${focused()?.task?.upstreamResponse.status}${focused()?.task?.upstreamResponse.requestId?' · '+focused()?.task?.upstreamResponse.requestId:''}`} selected={upstreamOpen()} onPress={()=>upstreamOpen.set(!upstreamOpen())}/>
                <If when={upstreamOpen()}><Text class="text-xs text-muted-foreground">{focused()?.task?.upstreamResponse.body}</Text></If>
              </If>
              <If when={focused()?.target?.kind!=='layer'&&!!page()?.visibleText?.length}>
                <View class="gap-1 border-b border-border pb-2">
                  <Text class="text-xs font-medium text-foreground">{t.pageText}</Text>
                  <For each={page()?.visibleText??[]}>{text=><Text class="text-xs text-foreground">{String(text)}</Text>}</For>
                  <Text class="text-xs text-muted-foreground">{t.pageTextHint}</Text>
                </View>
              </If>
              <If when={!!page()?.visualIntent}>
                <Action label={labels.panel.scenePlan.visualIntent} selected={visualIntentOpen()} onPress={()=>visualIntentOpen.set(!visualIntentOpen())}/>
                <If when={visualIntentOpen()}><Text class="text-xs text-muted-foreground">{page()?.visualIntent}</Text></If>
              </If>
              <If when={!!props.plan.visualBible}>
                <Action label={t.visualBible} selected={visualBibleOpen()} onPress={()=>visualBibleOpen.set(!visualBibleOpen())}/>
                <If when={visualBibleOpen()}><For each={Object.values(props.plan.visualBible)}>{text=><Text class="text-xs text-muted-foreground">{String(text)}</Text>}</For></If>
              </If>
            </View>
          </Scroll>
          {actions()}
        </View>
      </If>
    </View>
  </View>;
}
