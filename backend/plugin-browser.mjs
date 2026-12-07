import {EventEmitter} from 'node:events';
import {access,mkdir,writeFile} from 'node:fs/promises';
import {join,posix,win32} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright-core';
import {BrowserCdp} from './vendor/main/browser-cdp.ts';
import {normalizeBrowserUrl} from '../native/browser-url.mjs';
import {screenshotSvg} from './plugin-browser-svg.mjs';

export function browserExecutables(platform=process.platform,env=process.env,home=homedir()) {
  if(platform==='darwin'){
    return ['/Applications',posix.join(home,'Applications')].flatMap(directory=>
      ['Google Chrome','Chromium','Microsoft Edge'].map(name=>posix.join(directory,name+'.app','Contents','MacOS',name)));
  }
  if(platform==='win32'){
    const roots=[env.ProgramFiles??env.PROGRAMFILES,env['ProgramFiles(x86)']??env['PROGRAMFILES(X86)'],env.LOCALAPPDATA].filter(Boolean);
    return ['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe']
      .flatMap(relative=>roots.map(root=>win32.join(root,relative)));
  }
  return ['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'];
}

export class PluginBrowser {
  guests=new Map();
  bounds=new Map();
  launch;
  sequence=0;
  constructor({directory,scope,preview,resolveSvg,changed,show,external}) {
    Object.assign(this,{directory,scope,preview,resolveSvg,changed,show,external});
  }
  async browser() {
    this.launch??=(async()=>{
      for(const executablePath of browserExecutables()){
        if(!await access(executablePath).then(()=>true,()=>false))continue;
        return chromium.launch({executablePath,headless:true,chromiumSandbox:true,timeout:10000});
      }
      throw Error(process.platform==='linux'?'需要安装 Chrome 或 Chromium 才能使用浏览器插件':'需要安装 Chrome、Chromium 或 Microsoft Edge 才能使用浏览器插件');
    })();
    try{return await this.launch;}
    catch(error){this.launch=undefined;throw error;}
  }
  key(id){return id??this.scope()?.sessionId??'browser';}
  existing(id){return this.guests.get(this.key(id));}
  async create(key) {
    const browser=await this.browser(),context=await browser.newContext({viewport:this.bounds.get(key)??{width:1024,height:720},acceptDownloads:false});
    try{
      const page=await context.newPage(),cdp=await context.newCDPSession(page);
      const emitter=new EventEmitter(),controller=new BrowserCdp();
      const target={
        id:++this.sequence,isDestroyed:()=>page.isClosed(),
        getURL:()=>page.url(),getTitle:()=>state.title,
        capturePage:async()=>{
          const image=await page.screenshot({type:'jpeg',timeout:10000});
          return {toJPEG:()=>image};
        },
        debugger:{
          attach(){},detach(){emitter.emit('detach');},isAttached:()=>!page.isClosed(),
          on:(...args)=>emitter.on(...args),off:(...args)=>emitter.off(...args),
          sendCommand:(method,params)=>cdp.send(method,params),
        },
      };
      const state={sessionId:key,url:'',title:'',isLoading:false,canGoBack:false,canGoForward:false};
      for(const name of ['Page.frameStartedNavigating','Page.frameNavigated','Page.navigatedWithinDocument','Runtime.consoleAPICalled','Console.messageAdded'])
        cdp.on(name,params=>emitter.emit('message',null,name,params));
      page.on('framenavigated',frame=>{if(frame===page.mainFrame())void this.update({page,cdp,state}).catch(()=>{});});
      page.on('load',()=>void this.update({page,cdp,state}).catch(()=>{}));
      return {page,cdp,state,controller,target,context};
    }catch(error){await context.close();throw error;}
  }
  async guest(id) {
    const key=this.key(id);
    let pending=this.guests.get(key);
    if(!pending){
      if(this.guests.size>=8)throw Error('请先关闭一个浏览器预览');
      pending=this.create(key);this.guests.set(key,pending);
    }
    try{return await pending;}
    catch(error){if(this.guests.get(key)===pending)this.guests.delete(key);throw error;}
  }
  async update({page,cdp,state}) {
    if(page.isClosed())return;
    const [{currentIndex,entries},title]=await Promise.all([cdp.send('Page.getNavigationHistory'),page.title()]);
    Object.assign(state,{url:page.url()==='about:blank'?'':page.url(),title,canGoBack:currentIndex>0,canGoForward:currentIndex<entries.length-1});
    this.changed({...state});
  }
  async navigate(input,sessionId) {
    const key=this.key(sessionId);
    const requested=input.path ? await this.preview(key,input.path) : normalizeBrowserUrl(input.url??'');
    if(!requested)throw Error('请输入有效的 HTTP 或 HTTPS 网址');
    const url=new URL(requested);
    if(url.username||url.password)throw Error('浏览器网址不能包含凭据');
    let guest;
    try{guest=await this.guest(key);}
    catch(error){this.changed({sessionId:key,loadError:error.message});throw error;}
    const navigation=Symbol();
    guest.navigation=navigation;
    guest.state.isLoading=true;delete guest.state.loadError;
    this.changed({...guest.state});
    try{
      await guest.page.goto(url.href,{waitUntil:'domcontentloaded',timeout:18000});
      if(guest.navigation===navigation&&this.scope()?.toolPlugin==='pi.browser')await this.show(key,this.scope().workspace);
    }
    catch(error){if(guest.navigation===navigation)guest.state.loadError=error.message;throw error;}
    finally{if(guest.navigation===navigation){guest.state.isLoading=false;await this.update(guest).catch(()=>{});}}
    return {...guest.state};
  }
  action(action) {
    void (async()=>{
      const guest=await this.existing();if(!guest)return;
      const {page,cdp}=guest,options={waitUntil:'domcontentloaded',timeout:12000};
      if(action==='back')await page.goBack(options);
      if(action==='forward')await page.goForward(options);
      if(action==='reload')await page.reload(options);
      if(action==='stop')await cdp.send('Page.stopLoading');
      await this.update(guest);
    })().catch(()=>{});
  }
  setBounds(_pluginId,hole) {
    if(!hole||!Number.isFinite(hole.width)||!Number.isFinite(hole.height))return null;
    const width=Math.min(1920,Math.round(hole.width)),height=Math.min(1200,Math.round(hole.height));
    if(width<240||height<160)return null;
    const key=this.key();
    this.bounds.set(key,{width,height});
    void this.existing(key)?.then(({page})=>{
      const current=page.viewportSize();
      if(current?.width!==width||current.height!==height)return page.setViewportSize({width,height});
    }).catch(()=>{});
    return {...hole,width,height};
  }
  setVisible() {}
  async getState(){return (await this.existing())?.state??null;}
  openExternal(){void this.getState().then(state=>{if(state?.url&&normalizeBrowserUrl(state.url))return this.external(state.url);}).catch(()=>{});}
  async current(id) {
    const guest=await this.existing(id);
    if(!guest||!guest.state.url||guest.state.loadError)throw Error('请先打开浏览器页面');
    return guest;
  }
  async snapshot(){const {controller,target}=await this.current();return controller.snapshot(target);}
  async screenshot(input={},id) {
    let data,type='jpeg';
    if(input.path){
      const {path,workspace}=await this.resolveSvg(this.key(id),input.path);
      const page=await (await this.browser()).newPage();
      try{data=Buffer.from(await screenshotSvg(page,path,workspace),'base64');type='png';}
      finally{await page.close();}
    }else{
      const {controller,target}=await this.current(id);
      const shot=await controller.screenshot(target,input);
      data=Buffer.from(shot.data,'base64');type=shot.mimeType==='image/png'?'png':'jpeg';
    }
    const directory=join(this.directory,'scratch',this.key(id));
    await mkdir(directory,{recursive:true});
    const path=join(directory,`browser-screenshot-${randomUUID()}.${type==='jpeg'?'jpg':type}`);
    await writeFile(path,data,{flag:'wx',mode:0o600});
    return {mimeType:`image/${type}`,data:data.toString('base64'),path};
  }
  async click({uid,selector}) {
    const {page,controller,target}=await this.current();
    if(selector)await page.locator(`css=${selector}`).first().click({timeout:10000});
    else await controller.click(target,uid??'');
  }
  async fill({uid,selector},text) {
    const {page,controller,target}=await this.current();
    if(selector)await page.locator(`css=${selector}`).first().fill(text,{timeout:10000});
    else await controller.fill(target,uid??'',text);
  }
  async evaluate(expression){const {controller,target}=await this.current();return controller.evaluate(target,expression);}
  async console(limit){const {controller}=await this.current();return controller.console(limit);}
  async cdp(method,params){const {controller,target}=await this.current();return controller.send(target,method,params);}
  async closeGuest(id) {
    const key=this.key(id),pending=this.guests.get(key);
    this.guests.delete(key);
    this.bounds.delete(key);
    const guest=await pending?.catch(()=>null);
    await guest?.context.close();
  }
  async close() {
    await Promise.allSettled([...this.guests.keys()].map(key=>this.closeGuest(key)));
    const browser=await this.launch?.catch(()=>null);await browser?.close();this.launch=undefined;
  }
}
