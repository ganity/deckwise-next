import { AsyncLocalStorage } from 'node:async_hooks';

import { pickLocalPaths } from './file-picker.mjs';
import { createHtmlPreview } from './html-preview.mjs';
import { fork } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { root, localPath } from './core.mjs';
import { PluginRuntime } from './domain.mjs';
import { isActiveInProject } from '../renderer/vendor/packages/shared/src/activation.ts';
import { ClipboardHistory } from './vendor/main/clipboard-history.ts';
import {PluginBrowser} from './plugin-browser.mjs';

/** Original plugin broker, transported over Node IPC rather than Electron utilityProcess. */
export class Plugins {
  loaded=new Map();errors=new Map();events=[];children=new Set();workspaces=new Map();scopes=new Map();workspace=null;panels=new Map();openingPanels=new Map();panelWorkspace=new AsyncLocalStorage();
  constructor(core,directory,openExternal,clipboard,hostVersion){
    this.core=core;
    this.directory=directory;
    this.browser=new PluginBrowser({directory,scope:()=>this.panelWorkspace.getStore(),
      preview:(id,path)=>this.previewHtml(id,path),resolveSvg:(id,path)=>this.resolveBrowserSvg(id,path),external:openExternal,
      show:async(sessionId,workspace)=>{
        const pluginId='pi.browser',viewId='browser';
        const panel=[...this.panels.values()].find(panel=>panel.pluginId===pluginId&&panel.viewId===viewId&&panel.sessionId===sessionId);
        const active=panel?.result??await this.openView(pluginId,viewId,workspace,sessionId);
        if(this.panels.get(JSON.stringify([pluginId,workspace??'',viewId,sessionId]))?.result===active)
          this.events.push({...active,type:'view',viewId,sessionId});
      },
      changed:state=>{for(const panel of this.panels.values())if(panel.pluginId==='pi.browser'&&panel.sessionId===state.sessionId)panel.preview.emit('browser:state',state);}});
    const history=this.clipboardHistory=new ClipboardHistory();
    const unsupported=name=>async()=>{throw Error(`NSH 尚不支持此插件能力：${name}`);};
    this.runtime=new PluginRuntime({hostEntry:join(root,'backend/vendor/main/plugin-host-process.mjs'),browser:this.browser,getWorkspacePath:()=>this.panelWorkspace.getStore()?.workspace??this.workspace,getWorkspacePathForSession:id=>this.workspaces.get(id),getAppVersion:()=>hostVersion??'0.1.0',getLocale:()=>this.locale??'zh-CN',
      openPanel:async panel=>{
        if(panel.pluginId==='pi.file-manager'){this.events.push({type:'panel',pluginId:panel.pluginId,title:panel.title});return;}
        const loaded=this.runtime.getLoaded(panel.pluginId);
        const workspace=this.panelWorkspace.getStore()?.workspace??this.workspace;
        await this.openPanel(loaded,panel.htmlPath,panel.title,workspace,'ui.panel');
      },closePanel:async id=>this.closePluginPanels(id),
      showToast:(message,level)=>this.events.push({type:'toast',message,level}),notify:input=>this.events.push({type:'toast',message:`${input.title}${input.body?`: ${input.body}`:''}`}),
      pickDirectory:async()=>{const [directory]=await pickLocalPaths({folders:true,multiple:false});return directory??null;},
      readClipboard:clipboard?()=>clipboard.request('read'):unsupported('clipboard.read'),writeClipboard:clipboard?async text=>{await clipboard.request('write',text);history.recordText(text);}:unsupported('clipboard.write'),readClipboardHistory:async()=>history.getHistory(),openExternal:openExternal??unsupported('shell.openExternal'),
      spawnProcess:({pluginId,entry,pluginPath})=>{
        const child=fork(join(root,'backend/vendor/main/plugin-host-process.mjs'),[],{cwd:pluginPath,env:{PATH:process.env.PATH,TMPDIR:join(root,'.tools/tmp'),PI_DESKTOP_DATA_DIR:directory},execArgv:[],serialization:'advanced',stdio:['ignore','ignore','ignore','ipc']});this.children.add(child);child.once('exit',()=>this.children.delete(child));
        const requests=new Map();
        return {
          postMessage:message=>{
            const scope=this.panelWorkspace.getStore();
            if(message.t==='call'&&scope){
              const id=message.id;
              const timer=setTimeout(()=>requests.delete(id),60_000);timer.unref();
              requests.set(id,{scope,timer});
              child.send({...message,workspaceRequestId:id});
            }else child.send(message);
          },
          onMessage:handler=>child.on('message',message=>{
            if(message?.t==='res'){clearTimeout(requests.get(message.id)?.timer);requests.delete(message.id);}
            if(message?.t==='call'&&message.workspaceRequestId){
              const request=requests.get(message.workspaceRequestId);
              if(!request){child.send({t:'res',id:message.id,ok:false,error:{code:'NOT_FOUND',message:'插件操作已结束'}});return;}
              this.panelWorkspace.run(request.scope,()=>handler(message));
            }else handler(message);
          }),
          onExit:handler=>child.on('exit',handler),kill:()=>child.kill('SIGTERM'),
        };
      },
    });
  }
  async refresh(takeEvents=true,workspace=this.workspace){
    const previous=this.refreshing??Promise.resolve();
    const current=previous.catch(()=>{}).then(async()=>this.state(await this.loadPlugins(),workspace,takeEvents));
    this.refreshing=current;
    try{return await current;}finally{if(this.refreshing===current)this.refreshing=undefined;}
  }
  async loadPlugins(){
    const {plugins}=await this.core.call('plugins.list');
    this.scopes=new Map(plugins.map(plugin=>[plugin.id,plugin.scope]));
    for(const [id] of this.loaded)if(!plugins.some(plugin=>plugin.id===id&&plugin.enabled)){this.closePluginPanels(id);await this.runtime.unload(id);this.loaded.delete(id);this.errors.delete(id);}
    for(const plugin of plugins.filter(plugin=>plugin.enabled)){
      const permissions=(await this.core.call('plugins.getPermissions',{id:plugin.id}));
      const grants=permissions.grantedPermissions??permissions.granted??permissions.permissions??plugin.permissions??[];
      const fingerprint=JSON.stringify([plugin.path,grants]);if(this.loaded.get(plugin.id)===fingerprint)continue;
      try{this.closePluginPanels(plugin.id);const path=await localPath(plugin.path,this.directory);await this.runtime.loadFromPath(path,grants);this.loaded.set(plugin.id,fingerprint);this.errors.delete(plugin.id);}
      catch(error){this.errors.set(plugin.id,error.message);}
    }
    return plugins;
  }
  state(plugins=[],workspace=this.workspace,takeEvents=true){return {plugins:plugins.map(plugin=>({...plugin,runtimeError:this.errors.get(plugin.id)??null,loaded:this.loaded.has(plugin.id)})),commands:this.runtime.getCommands().filter(command=>this.active(command.pluginId,workspace)).map(({run,...command})=>command),tools:this.tools(workspace).map(({execute,...tool})=>tool),events:takeEvents?this.events.splice(0):[]};}
  views(workspace){
    return this.runtime.listLoaded().flatMap(loaded=>{
      const pluginId=loaded.manifest.id;
      if(!loaded.permissions.has('ui.view')||!this.active(pluginId,workspace))return [];
      return (loaded.manifest.contributes?.views??[]).map(view=>({
        pluginId,viewId:view.id,title:typeof view.title==='string'?view.title:view.title?.[this.locale??'zh-CN']??view.title?.en??view.id,
      }));
    });
  }
  async openView(pluginId,viewId,workspace,sessionId){
    const loaded=this.runtime.getLoaded(pluginId);
    const view=this.views(workspace).find(view=>view.pluginId===pluginId&&view.viewId===viewId);
    const entry=loaded?.manifest.contributes?.views?.find(item=>item.id===viewId)?.entry;
    if(!view||!entry)throw Error('插件视图不存在或当前项目未启用');
    return this.openPanel(loaded,resolve(loaded.path,entry),view.title,workspace,'ui.view',viewId,sessionId);
  }
  async openPanel(loaded,entry,title,workspace,permission,viewId,sessionId=this.panelWorkspace.getStore()?.sessionId){
    const pluginId=loaded?.manifest.id;
    if(!pluginId||!loaded.permissions.has(permission)||!this.active(pluginId,workspace))throw Error('插件面板当前不可用');
    const key=JSON.stringify([pluginId,workspace??'',viewId??null,sessionId??null]);
    const generation=Symbol();
    this.openingPanels.set(key,generation);
    let preview;
    try{
      preview=await createHtmlPreview(loaded.path,entry,{browser:pluginId==='pi.browser',acceptFiles:loaded.permissions.has('fs.read'),invoke:async(channel,payload,droppedPath)=>{
        if(this.panels.get(key)?.preview!==preview||this.runtime.getLoaded(pluginId)!==loaded||!this.active(pluginId,workspace))throw Error('插件面板已关闭');
        return this.panelWorkspace.run({workspace:workspace??'',sessionId},()=>this.runtime.invokePanelBridge(pluginId,channel,payload,{droppedPath}));
      }});
      if(this.openingPanels.get(key)!==generation||this.runtime.getLoaded(pluginId)!==loaded||!this.active(pluginId,workspace))throw Error('插件面板已更新');
      this.panels.get(key)?.preview.close();
      const result={type:'panel',pluginId,title,url:preview.url};
      this.panels.set(key,{preview,pluginId,result,workspace,viewId,sessionId});
      if(!viewId)this.events.push(result);
      return result;
    }catch(error){preview?.close();throw error;}
    finally{if(this.openingPanels.get(key)===generation)this.openingPanels.delete(key);}
  }
  closePluginPanels(pluginId,url){
    for(const [key,panel] of this.panels){
      if(panel.pluginId!==pluginId||(url&&panel.preview.url!==url))continue;
      panel.preview.close();this.panels.delete(key);
      if(pluginId==='pi.browser'&&panel.sessionId)void this.browser.closeGuest(panel.sessionId).catch(()=>{});
      this.events=this.events.filter(event=>event.url!==panel.preview.url);
      this.events.push({type:'panel-closed',pluginId,url:panel.preview.url});
    }
    if(!url)for(const key of this.openingPanels.keys())if(JSON.parse(key)[0]===pluginId)this.openingPanels.delete(key);
  }
  setWorkspace(workspace){
    if(this.workspace===workspace)return;
    this.workspace=workspace;
    const info=workspace?{path:workspace,name:basename(workspace)}:null;
    for(const panel of this.panels.values())
      if(!panel.viewId&&panel.workspace===workspace)panel.preview.emit('workspace:changed',info);
  }
  updateAppearance(settings){
    const theme=settings.theme??'system';
    const appearance={theme,base:theme==='light'||theme==='dark'?theme:'system',locale:settings.language??'zh-CN',pluginTheme:null};
    for(const panel of this.panels.values())panel.preview.emit('appearance:changed',appearance);
    this.runtime.broadcastEvent('appearance:changed',[appearance]);
  }
  async bind(id,workspace){this.workspaces.set(id,workspace);this.setWorkspace(workspace);}
  active(pluginId,workspace){return isActiveInProject({enabled:true,scope:this.scopes.get(pluginId)},workspace);}
  tools(workspace){return this.runtime.getTools().filter(tool=>this.active(tool.pluginId,workspace));}
  runTool(tool,args,options,workspace){return this.panelWorkspace.run({workspace,sessionId:options.sessionId,toolPlugin:tool.pluginId},()=>tool.execute(args,options));}
  async command(id,workspace){this.setWorkspace(workspace??null);const command=this.runtime.getCommands().find(command=>command.id===id&&this.active(command.pluginId,workspace));if(!command)throw Error('插件命令不存在或已停用');await this.panelWorkspace.run({workspace:workspace??''},()=>command.run());return this.state([],workspace);}
  async close(){if(this.refreshing)await this.refreshing.catch(()=>{});for(const {pluginId} of this.panels.values())this.closePluginPanels(pluginId);await this.runtime.disposeAll();await this.browser.close();for(const child of this.children)child.kill('SIGTERM');}
}
