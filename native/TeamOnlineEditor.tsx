import {cleanup, openUrl, platform, signal, View, WebView} from 'nsh';
import type {CoursewareTeamProject} from '../renderer/vendor/packages/shared/src/courseware-contract';
import {request} from './api';
import {Text} from './Typography';
import {Action, DesktopDialog, Empty} from './ui';
import {nativeWebviewSandboxAvailable} from './webview-sandbox';

type Launch = {url:string;token:string;readOnly:boolean;nativeWebview?:{testOnlySandboxBypass?:boolean}};
const release = (token:string) => request('/api/team/online',{action:'close',token}).catch(()=>{});
const openErrors:Record<string,string>={
  COURSEWARE_ONLINE_PLATFORM_46402:'课件还没有保存稿。请课件所有者从原任务保存课件和讲解词，再重新归属团队。',
  COURSEWARE_ONLINE_PLATFORM_46501:'课件还没有保存稿。请课件所有者从原任务保存课件和讲解词，再重新归属团队。',
  COURSEWARE_ONLINE_PLATFORM_46504:'服务端正在确认上次编辑的保存结果，请稍后重试。',
  COURSEWARE_ONLINE_PLATFORM_46505:'上次编辑保存失败，请课件所有者检查服务器保存稿。',
  COURSEWARE_ONLINE_PLATFORM_46506:'服务器发现保存稿冲突，请课件所有者检查服务器保存稿。',
  COURSEWARE_ONLINE_PLATFORM_46901:'课件正在进行保存核对，请稍后再打开。',
  COURSEWARE_ONLINE_PLATFORM_46800:'课件正在进行保存核对，请稍后再打开。',
  COURSEWARE_ONLINE_PLATFORM_46100:'课件访问权限已变化，请刷新团队目录。',
  COURSEWARE_ONLINE_PLATFORM_46200:'编辑会话已变化，请重新打开课件。',
};

export function TeamOnlineEditor(props:{project:CoursewareTeamProject;onClose:()=>void}) {
  const launch=signal<Launch|null>(null),loading=signal(false),embedded=signal(false),error=signal('');
  const title=props.project.title?.trim()||'团队课件';
  let disposed=false, token:string|undefined;
  cleanup(()=>{disposed=true;if(token)void release(token);});
  const open=async(inBrowser=false)=>{
    if(loading())return;
    error.set('');loading.set(true);launch.set(null);
    try {
      if(token){await release(token);token=undefined;}
      if(disposed)return;
      const result:Launch=await request('/api/team/online',{action:'open',projectId:props.project.projectId});
      if(disposed){await release(result.token);return;}
      token=result.token;
      const url=new URL(result.url);
      if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.username||url.password||url.search||url.hash||
          url.pathname!=='/online-editor/'+result.token+'/')throw Error('在线编辑入口无效');
      const available=platform.os!=='linux'||result.nativeWebview?.testOnlySandboxBypass===true||await nativeWebviewSandboxAvailable();
      if(disposed)return;
      embedded.set(available&&!inBrowser);launch.set(result);
      if(inBrowser)await openUrl(result.url);
    }catch(cause){
      const message=cause instanceof Error?cause.message:String(cause);
      if(!disposed)error.set(openErrors[message]??message);
    }
    finally{if(!disposed)loading.set(false);}
  };
  void open();
  return <DesktopDialog id="team-online-editor" title={title} onDismiss={props.onClose} width={1280} height={860}
    class="rounded-xl border border-border bg-background" backdropClass="bg-black/50">
    <View class="h-12 flex-row items-center px-3 gap-2 border-b border-border">
      <Text class="flex-1 text-sm font-semibold text-foreground">{title}</Text>
      <If when={launch()?.readOnly||props.project.role==='VIEWER'}><Text class="text-xs text-muted-foreground">只读</Text></If>
      <Action label="关闭在线课件" onPress={props.onClose}/>
    </View>
    <If when={loading()}><Empty title="正在打开在线课件…"/></If>
    <If when={!!error()}><Empty title="打开在线课件失败" description={error()}><Action label="重新打开在线课件" onPress={()=>void open()}/></Empty></If>
    <If when={!!launch()&&embedded()&&!error()}>
      <WebView src={launch()!.url} allowNavigation={['127.0.0.1']} incognito class="flex-1 min-h-0" onError={event=>error.set(event.message)}/>
    </If>
    <If when={!!launch()&&!embedded()&&!error()}>
      <Empty title="在浏览器打开在线课件" description="当前系统的内嵌浏览器不可用。请保持此窗口打开。">
        <Action label="在浏览器打开在线课件" onPress={()=>void open(true)}/>
      </Empty>
    </If>
  </DesktopDialog>;
}
