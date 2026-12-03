import {openUrl,platform,signal,View} from 'nsh';
import {checkForUpdate,downloadUpdate,installOnQuit,shellInfo,type AppUpdate} from 'nsh/updater';
import {updateReady} from './app-update-state';
import {Input,Text,fieldSurface} from './Typography';
import {Action,Choose,Row,Section,Toggle} from './ui';
import {request,rpc} from './api';
import {labels} from './origin/labels';
import {DEFAULT_CUSTOM_PROXY_URL,normalizeNetworkProxy,settingsForInactiveProxyMode,validateNetworkProxy,type NetworkProxyMode} from '../renderer/vendor/packages/shared/src/network-proxy';
import type {CommandShellCatalog} from '../renderer/vendor/packages/shared/src/command-shells';
import app from '../nsh.json';
import type {Store} from './Desktop';

export function NetworkSettings(props:{s:Store}) {
  const copy=labels.settings;
  const saved=()=>normalizeNetworkProxy(props.s.boot().settings.networkProxy);
  const mode=signal<NetworkProxyMode>(saved().mode), url=signal(saved().url??DEFAULT_CUSTOM_PROXY_URL), bypass=signal(saved().bypass??'');
  const busy=signal(''), status=signal(''), error=signal('');
  const submit=async(action:'save'|'test')=>{
    if(busy())return;
    status.set('');error.set('');
    const current=mode();
    const draft=current==='custom'?{mode:current,url:url(),bypass:bypass()}:settingsForInactiveProxyMode(current,saved(),url(),bypass());
    const config=validateNetworkProxy(draft);
    if(!config.ok){error.set(copy.proxyInvalid);return;}
    busy.set(action);
    try{
      if(action==='test'){
        await request('/api/settings/proxy-test',{networkProxy:config.value});
        status.set(copy.proxyTestOk);
      }else{
        await rpc('settings.set',{networkProxy:config.value});
        await props.s.reload();
        status.set('设置已保存');
      }
    }catch(cause){
      error.set(cause instanceof Error?cause.message:String(cause));
    }finally{busy.set('');}
  };
  return <Section title={copy.network}>
    <Row title={copy.proxy} description="用于模型请求和由后台发出的网络请求。">
      <Choose label={copy.proxy} value={mode()} disabled={!!busy()} options={ [['system',copy.proxySystem],['direct',copy.proxyDirect],['custom',copy.proxyCustom]] } onChange={value=>{mode.set(value as NetworkProxyMode);error.set('');status.set('');}}/>
    </Row>
    <If when={mode()==='custom'}>
      <Row title={copy.proxyUrl}>
        <Input accessibilityLabel={copy.proxyUrl} value={url()} disabled={!!busy()} onChange={event=>url.set(event.value)} placeholder={copy.proxyUrlPlaceholder} class={`h-9 w-[250px] rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/>
      </Row>
      <Row title={copy.proxyBypass} description={copy.proxyBypassDesc}>
        <Input accessibilityLabel={copy.proxyBypass} value={bypass()} disabled={!!busy()} onChange={event=>bypass.set(event.value)} class={`h-9 w-[250px] rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/>
      </Row>
    </If>
    <View class="flex-row flex-wrap items-center gap-2">
      <Action label={busy()==='test'?copy.proxyTesting:copy.proxyTest} disabled={!!busy()} onPress={()=>void submit('test')}/>
      <Action label="保存网络设置" primary disabled={!!busy()} onPress={()=>void submit('save')}/>
      <If when={!!status()}><Text class="text-xs text-muted-foreground">{status()}</Text></If>
      <If when={!!error()}><Text class="text-xs text-destructive" role="alert">{error()}</Text></If>
    </View>
  </Section>;
}

export function CommandShellSettings(props:{s:Store}) {
  const copy=labels.settings;
  const catalog=signal<CommandShellCatalog|undefined>(undefined), error=signal(''), busy=signal(false);
  const load=async()=>{
    try{catalog.set(await rpc('commandShells.list'));}
    catch{error.set(copy.commandShellLoadError);}
  };
  void load();
  const update=async(id:string)=>{
    if(busy())return;
    busy.set(true);error.set('');
    try{await rpc('settings.set',{defaultCommandShell:id});await load();await props.s.reload();}
    catch(cause){error.set(cause instanceof Error?cause.message:copy.commandShellSaveError);}
    finally{busy.set(false);}
  };
  const selected=()=>catalog()?.configuredId||catalog()?.effective?.id||'';
  const available=()=>catalog()?.choices?.filter(item=>item.available)??[];
  const description=()=>{
    const current=catalog(),shell=current?.effective?.label;
    if(error())return error();
    if(!current)return copy.commandShellLoading;
    if(!shell)return copy.commandShellNoEffective;
    return current.fallback?copy.commandShellFallback.replace('{{shell}}',shell):copy.commandShellDefault.replace('{{shell}}',shell);
  };
  return <Row title={copy.commandShell} description={description()}>
    <If when={available().length>0}><Choose label={copy.commandShell} value={selected()} disabled={busy()} options={available().map(item=>[item.id,item.label])} onChange={id=>void update(id)}/></If>
    <If when={!!error()&&!catalog()}><Action label="重试读取 Shell" onPress={()=>{error.set('');void load();}}/></If>
  </Row>;
}

const update = signal<AppUpdate|null>(null);
const updateWork = signal<'checking'|'downloading'|''>('');
const updateStatus = signal('');
const updateError = signal(false);
const manualDownload = (offer:AppUpdate)=>{
  const url=new URL(offer.url);
  url.pathname=url.pathname
    .replace(/-macos-(aarch64|x86_64)\.tar\.gz$/,(_,arch)=>arch==='aarch64'?'-macos-arm64.dmg':'-macos-x64.dmg')
    .replace(/-windows-x86_64\.zip$/,'-windows-x64-Setup.exe');
  return url.href;
};
export function AboutSettings(props:{s:Store}) {
  const diagnostic=signal('');
  const check=async()=>{
    if(updateWork()||updateReady())return;
    updateWork.set('checking');updateStatus.set('');updateError.set(false);update.set(null);
    try{
      if(!props.s.boot().desktopUpdates||!shellInfo().version){
        updateStatus.set('此安装未启用应用内更新');
        return;
      }
      const offer=await checkForUpdate();
      update.set(offer);
      updateStatus.set(offer?'发现新版本 '+offer.version:'当前已是最新稳定版');
    }catch{
      updateStatus.set('无法检查更新，请稍后重试');
      updateError.set(true);
    }finally{updateWork.set('');}
  };
  const download=async()=>{
    const offer=update();
    if(!offer?.canInstall||updateWork()||updateReady())return;
    updateWork.set('downloading');updateError.set(false);updateStatus.set('正在下载更新');
    try{
      await request('/api/app/desktop-update',{action:'prepare'});
    }catch(error){
      updateStatus.set(error instanceof Error?error.message:'无法检查更新安装目录');
      updateError.set(true);updateWork.set('');return;
    }
    try{
      if(platform.os==='windows'){
        let progress=await request('/api/app/desktop-update',{action:'start',version:offer.version});
        while(progress.state==='downloading'){
          updateStatus.set('正在下载更新 '+progress.percent+'%');
          await new Promise(resolve=>setTimeout(resolve,500));
          progress=await request('/api/app/desktop-update',{action:'status'});
        }
        if(progress.state!=='ready')throw Error('更新准备失败');
      }else{
        await downloadUpdate(({received,total})=>{
          if(total)updateStatus.set('正在下载更新 '+Math.floor(received*100/total)+'%');
        });
        await installOnQuit();
      }
      updateReady.set(true);
      updateStatus.set('更新已就绪，退出应用时安装，下次打开生效');
    }catch{
      updateStatus.set('无法准备更新，请重试或手动下载安装包');
      updateError.set(true);
    }finally{updateWork.set('');}
  };
  return <Section title={app.name}>
    <Row title={labels.settings.application}><Text class="text-sm text-foreground">{app.version}</Text></Row>
    <Row title="业务内核"><Text class="text-sm text-muted-foreground">{props.s.boot().hostVersion??'—'}</Text></Row>
    <Row title={labels.settings.logs}><Action label={labels.settings.openLogs} onPress={()=>void props.s.run(()=>request('/api/app/logs',{}))}/></Row>
    <Row title="版本更新" description={updateError()?undefined:updateStatus()}>
      <Action label={updateWork()==='checking'?'检查中…':'检查更新'} disabled={!!updateWork()||updateReady()} onPress={()=>void check()}/>
      <If when={!!update()?.canInstall&&!updateReady()}>
        <Action label="下载并在退出时安装" disabled={!!updateWork()} onPress={()=>void download()}/>
      </If>
      <If when={!!update()&&!updateReady()}>
        <Action label="手动下载安装包" disabled={!!updateWork()} onPress={()=>{const offer=update();if(offer)void openUrl(manualDownload(offer));}}/>
      </If>
    </Row>
    <If when={!!update()?.notes}><Text class="text-xs text-muted-foreground">{update()?.notes}</Text></If>
    <If when={updateError()}><View role="alert"><Text class="text-xs text-destructive">{updateStatus()}</Text></View></If>
    <Row title={labels.settings.developerMode} description="显示本地业务内核的诊断信息。">
      <Toggle label={labels.settings.developerMode} checked={props.s.boot().settings.developerMode===true} onChange={enabled=>void props.s.run(async()=>{
        await rpc('settings.set',{developerMode:enabled});diagnostic.set('');await props.s.reload();
      })}/>
    </Row>
    <If when={props.s.boot().settings.developerMode===true}>
      <Row title="本地诊断" description={diagnostic()}>
        <Action label="检查业务内核" onPress={()=>void props.s.run(async()=>{await rpc('app.health');diagnostic.set('业务内核已响应');})}/>
      </Row>
    </If>
  </Section>;
}
