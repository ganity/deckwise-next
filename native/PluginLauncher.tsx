import {Text,Input,fieldSurface} from './Typography';
import { cleanup, openUrl, platform, Scroll, signal, View, WebView } from 'nsh';
import { nativeWebviewSandboxAvailable } from './webview-sandbox';

import type { Store } from './Desktop';
import { Action, DesktopDialog, Empty, For, Row, Section } from './ui';
import { request, rpc } from './api';
export type PluginPanelEvent={pluginId:string;title:string;url:string};
export function handlePluginResult(s:Store,result:any){
  for(const event of result.events??[]){
    if(event.type==='view'){
      if(typeof event.url!=='string'||!/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]{36}\//.test(event.url))continue;
      const id=event.sessionId,key='plugin-view:'+JSON.stringify([event.pluginId,event.viewId]);
      s.pluginTabs.set({...s.pluginTabs(),[id]:{...s.pluginTabs()[id],[key]:event}});
      if(s.sessionId()===id)void s.run(()=>s.openPanel(key));
    }else if(event.type==='panel'){
      if(event.pluginId==='pi.file-manager'){s.go('files');continue;}
      if(typeof event.url!=='string'||!/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9-]{36}\//.test(event.url))continue;
      const previous=s.pluginWindow();
      if(previous&&previous.url!==event.url)void request('/api/plugin-panel/close',previous).catch(()=>{});
      s.pluginWindow.set(event);
    }else if(event.type==='panel-closed'){
      if(event.url===s.pluginWindow()?.url)s.pluginWindow.set(null);
      for(const [id,tabs] of Object.entries(s.pluginTabs())){
        const key=Object.keys(tabs).find(tab=>tabs[tab].url===event.url);
        if(key)s.pluginTabs.set({...s.pluginTabs(),[id]:{...tabs,[key]:{...tabs[key],url:''}}});
      }
    }else if(event.type==='toast'&&event.message)s.showToast(event.message,event.level);
  }
}
export function PluginSurface(props:{url:string}){
  const available=signal(platform.os!=='linux'),checked=signal(platform.os!=='linux'),failure=signal('');
  let disposed=false;
  if(!checked())void nativeWebviewSandboxAvailable().then(value=>{if(!disposed){available.set(value);checked.set(true);}});
  cleanup(()=>{disposed=true;});
  return <View class="flex-1 min-h-0">
    <If when={!props.url}><Empty title="插件视图已关闭" description="请从添加工具重新打开。"/></If>
    <If when={!!props.url&&available()}><WebView src={props.url} class="flex-1 min-h-0" onError={event=>failure.set(event.message)}/></If>
    <If when={!!props.url&&checked()&&!available()}><Empty title="插件面板已就绪" description="当前系统的 WebKit 沙箱不可用。"><Action label="在浏览器打开面板" onPress={()=>void openUrl(props.url)}/></Empty></If>
    <If when={!!failure()}><Text class="px-4 text-xs text-destructive">{failure()}</Text></If>
  </View>;
}

export function PluginWindow(props:{s:Store;panel:PluginPanelEvent}){
  const close=()=>{
    const {pluginId,url}=props.panel;
    props.s.pluginWindow.set(null);
    void props.s.run(()=>request('/api/plugin-panel/close',{pluginId,url}));
  };
  return <DesktopDialog id="plugin-launcher" title="插件" onDismiss={close} width={850} height={680} class="rounded-xl bg-background border border-border" backdropClass="bg-black/40">
    <View class="h-12 flex-row items-center gap-3 px-4 border-b border-border">
      <Text class="flex-1 text-sm font-semibold text-foreground">{props.panel.title}</Text>
      <Action label="关闭插件面板" onPress={close}/>
    </View>
    <PluginSurface url={props.panel.url}/>
  </DesktopDialog>;
}
export function PluginLauncher({s,market}:{s:Store;market:boolean}) {
  const query=signal(''),plugins=signal<any[]>([]),commands=signal<any[]>([]);
  const load=async()=>{if(market){plugins.set((await rpc('market.search',{query:query()})).plugins);return;}const value=await request('/api/plugins',{action:'list',projectPath:s.selectedProject()||undefined});plugins.set(value.plugins);commands.set(value.commands);if(value.events?.length)handlePluginResult(s,value);};void s.run(load);
  return <Scroll class="flex-1"><View class="max-w-[1000px] w-full self-center px-8 py-6 gap-3"><Section title={market?'插件市场':'插件启动器'}><View class="flex-row gap-2"><Input accessibilityLabel="查找插件" placeholder="名称或命令…" value={query()} onChange={event=>query.set(event.value)} class={`h-9 flex-1 rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/><Action label="搜索插件" onPress={()=>void s.run(load)}/></View>
    <If when={!market}><Row title="文件管理器" description="原生文件、图片与文本编辑"><Action label="打开文件管理" onPress={()=>s.go('files')}/></Row><For each={commands().filter(command=>!query()||command.title.includes(query()))}>{(command:any)=><Row title={command.title} description={command.pluginId}><Action label="运行命令" onPress={()=>void s.run(async()=>{const result=await request('/api/plugins',{action:'command',id:command.id,projectPath:s.selectedProject()||undefined});handlePluginResult(s,result);})}/></Row>}</For></If>
    <For each={plugins().filter(plugin=>!query()||(plugin.name+' '+plugin.description).toLowerCase().includes(query().toLowerCase()))}>{(plugin:any)=><Row title={plugin.name} description={plugin.limitation??plugin.runtimeError??`${plugin.version} · ${plugin.description??''}`}><If when={market}><Action label="安装插件" onPress={()=>s.edit('安装插件',[{id:'permissions',label:'授予权限（每行一个）',value:(plugin.permissions??[]).join('\n'),multiline:true}],async value=>{await rpc('market.install',{id:plugin.id,version:plugin.version,enable:false,grantedPermissions:value.permissions.split('\n').filter(Boolean)});s.notice.set('已安装；检查后可在插件页启用。')},'安装默认不启用。HTML 窗口和 Electron 专有能力需要原生适配。')}/></If><If when={!market}><Text class="text-xs text-muted-foreground">{plugin.loaded?'运行中':plugin.enabled?'加载失败':'已停用'}</Text></If></Row>}</For>
  </Section></View></Scroll>;
}
