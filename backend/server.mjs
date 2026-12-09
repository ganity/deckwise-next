import {sceneBackgroundPreview} from './scene-backgrounds.mjs';
import {canvasMxapi} from './canvas-mxapi.mjs';
import {canvasVideo} from './canvas-video.mjs';
import {creativeChat} from './creative-chat.mjs';
import {SkillRunner,inspectSkillPackage} from './skill-runner.mjs';
import { portableExports } from './portable-exports.mjs';
import { pickLocalPaths, pickerJobs } from './file-picker.mjs';
import { listInstalledFonts } from './vendor/main/system-fonts.ts';
import { synthesizeSpeech, transcribeAttachment } from './speech.mjs';
import { visualLibrary } from './visual-library.mjs';
import { editorRefinementReference, imageThumbnail, prepareCanvasImageForSlide, prepareGeneratedEditorImage } from './editor-image-pixels.mjs';
import {inspectPresentation,presentationSlide,previewProjectPath,PresentationRequests} from './presentation.mjs';
import {mergeBuiltinSkills} from './courseware-skill.mjs';
import {pruneDocumentPreviews} from './document-preview.mjs';
import {openAttachmentOffice} from './attachment-office.mjs';
import {createHtmlPreview} from './html-preview.mjs';
import { recordPastedImages } from './clipboard-images.mjs';
import {loadComposerTemplates} from './vendor/agent-runtime/prompt-templates.ts';
import {probeWebviewSandbox} from './webview-platform.mjs';
import {PROMPT_ENHANCEMENT_SYSTEM_PROMPT,PROMPT_ENHANCEMENT_USER_PREFIX,VIDEO_PROMPT_ENHANCEMENT_SYSTEM_PROMPT} from './composer-prompts.mjs';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, stat, writeFile, rename, rm } from 'node:fs/promises';
import { join, basename, dirname, isAbsolute, relative, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { BusinessCore, root, localPath as resolveLocalPath, projectPathKey, within } from './core.mjs';
import * as domain from './domain.mjs';
import { Agents } from './agents.mjs';
import { createOffice } from '../office.mjs';
import { nativeSaver } from './native-save.mjs';
import { createTeachingHandler } from './native-teaching-handler.mjs';
import { BackgroundCourseware } from './background-courseware.mjs';
import { openOfficeSurface } from './office-surface.mjs';
import { probeMedia } from './media-codec.mjs';
import { ScheduledRunner } from './scheduled.mjs';
import { Plugins } from './plugins.mjs';
import { ClipboardBridge } from './clipboard-bridge.mjs';
import {composerPicker,previewAttachment,resolveAttachment,resolveChatReference,pasteComposerFiles,classifyComposerDrop} from './composer.mjs';
import {restoreTeachingHistory} from './teaching-history-restore.mjs';
import {resolveModels} from './models.mjs';
import {managedAccessToken} from '../model.mjs';
import {managedCatalog,managedProviderId} from './managed-models.mjs';
import {listProviderModels,testProviderConnection,modelsDev} from './provider-models.mjs';
import {modelConfigImport} from './model-config-import.mjs';
import {teamAssignment} from './team-assignment.mjs';
import {createTeamOnline,teamOnlineDeployment} from './team-online.mjs';
import {fixedCourseware} from './fixed-courseware.mjs';
import {VendorOAuth} from './vendor-oauth.ts';
import {DEFAULT_SKILL_SOURCES} from '../native/origin/skill-market-defaults.ts';
import {normalizeNetworkProxy, snapshotProxyEnv, restoreProxyEnv, validateNetworkProxy} from '../renderer/vendor/packages/shared/src/network-proxy.ts';
import QRCode from './node_modules/qrcode/lib/index.js';

const execute = promisify(execFile);
const startupProxyEnv = snapshotProxyEnv(process.env);
const classroomFontRoot = join(root,'renderer/vendor/packages/courseware-runtime/assets/courseware-fonts');
const classroomFontTypes = new Map([['css','text/css; charset=utf-8'],['woff2','font/woff2'],['woff','font/woff'],['ttf','font/ttf']]);
const allowed = new Set([
  'settings.get','settings.set','commandShells.list','app.getOnboarding','projects.list','projects.remove','workspace.get','workspace.set','workspace.clear',
  'project.groups.list','project.group.create','project.group.update','project.group.rename','project.group.memory.get','project.group.memory.set',
  'project.group.instructions.get','project.group.instructions.set','project.memory.get','project.memory.set',
  'session.list','session.get','session.rename','session.delete','session.configure',
  'search.sessions','search.context',
  'providers.list','providers.get','providers.create','providers.update','providers.delete','providers.listModels','providers.setSecret','providers.testConnection','providers.modelCatalogStatus','providers.refreshModelCatalog',
  'skills.list','skills.read','skills.create','skills.update','skills.remove','skills.setEnabled','skills.setScope','skills.transfer',
  'agents.list','agents.read','agents.create','agents.update','agents.remove','agents.setEnabled',
  'mcp.list','mcp.upsert','mcp.remove','mcp.setEnabled','mcp.setScope','mcp.transfer',
  'market.search','market.getDetail','market.install','plugins.installFromPath','plugins.list','plugins.enable','plugins.disable','plugins.getPermissions','plugins.grantPermissions','plugins.revokePermissions',
  'scheduled.list','scheduled.create','scheduled.update','scheduled.delete','scheduled.listRuns',
  'plans.pending','plans.resolve','review.list',
  'courseware.task.get','courseware.task.updateEducation','courseware.story.get','courseware.story.decide',
  'courseware.sceneImage.list','courseware.sceneImage.get','courseware.sceneImage.reject',
  'courseware.project.get','courseware.project.context','courseware.classroom.get',
  'courseware.mediaCanvas.get','courseware.mediaCanvas.set','courseware.mediaCanvas.editDraft',
  'app.health','app.getVersion',
]);
async function checkPaths(value, localPath) {
  if (!value || typeof value !== 'object') return;
  for (const [key, entry] of Object.entries(value)) {
    if (['projectPath','workspacePath','path','sourcePath'].includes(key) && typeof entry === 'string' && entry) await localPath(entry);
    else if (key === 'folders' && Array.isArray(entry)) for (const folder of entry) await localPath(folder);
    else if (typeof entry === 'object') await checkPaths(entry, localPath);
  }
}
const send = (response, status, value) => { response.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' }); response.end(JSON.stringify(value)); return true; };
async function body(request,limit=2097152) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('需要 application/json');
  const chunks = []; let bytes = 0;
  for await (const chunk of request) { bytes += chunk.length; if (bytes > limit) throw new Error('请求过大'); chunks.push(chunk); }
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('需要对象参数');
  return input;
}

export async function openSystemFile(path,platform=process.platform,run=execute){
 const command=platform==='darwin'?'open':platform==='linux'?'xdg-open':platform==='win32'?'rundll32.exe':null;
 if(!command)throw Error('当前系统不支持打开文件');
 await run(command,platform==='win32'?['url.dll,FileProtocolHandler',path]:[path],{timeout:10000});
}

function defaultDataDirectory() {
  if (process.env.DECKWISE_NEXT_DATA_DIR) return resolve(root, process.env.DECKWISE_NEXT_DATA_DIR);
  const legacy=join(root,'data','native');
  if (!existsSync(legacy)) {
    if (process.platform==='darwin') return join(homedir(),'Library','Application Support','DeckWise Next');
    if (process.platform==='win32') return join(process.env.LOCALAPPDATA||join(homedir(),'AppData','Local'),'DeckWise Next');
  }
  return legacy;
}

export async function startServer({ port = Number(process.env.DECKWISE_NEXT_PORT ?? 8795), directory = defaultDataDirectory(), installRoot, windowsUpdate, pickFiles, pickFolders = pickLocalPaths, openFile = openSystemFile, oauthModels, scanModelConfigs, scanSessions = domain.scanAllSources } = {}) {
  process.env.DECKWISE_PPTX_WORKER = join(root,'.tools/business/pptx-worker/pptx-worker.mjs');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const installDirectory = installRoot && await realpath(installRoot);
  const desktopUpdates = !!installDirectory && !within(installDirectory, await realpath(directory));
  directory=await realpath(directory);
  const grantsFile=join(directory,'selected-project-roots.json');
  let projectRoots=new Set(),grantWrites=Promise.resolve();
  try {
    const saved=JSON.parse(await readFile(grantsFile,'utf8'));
    if(!Array.isArray(saved)||!saved.every(path=>typeof path==='string'&&isAbsolute(path)))throw new SyntaxError('项目目录授权记录无效');
    projectRoots=new Set(saved);
  }catch(error){
    if(error instanceof SyntaxError)console.warn('项目目录授权记录损坏，请重新选择外部项目文件夹');
    else if(error.code!=='ENOENT')throw error;
  }
  const localPath=value=>resolveLocalPath(value,directory,projectRoots);
  const pickedFolders=new Set(),cloneParents=new Set();
  async function syncProjectRoots(paths=[]){
    const write=grantWrites.then(async()=>{
      const next=new Set(projectRoots);
      for(const path of paths)if(!within(root,path)&&!within(directory,path))next.add(path);
      if(!next.size)return;
      const {projects}=await core.call('projects.list');
      const {groups}=await core.call('project.groups.list');
      const registered=new Set([...projects.map(project=>project.path),...groups.flatMap(group=>group.roots.map(root=>root.path))]
        .map(projectPathKey));
      for(const path of next)if(!registered.has(projectPathKey(path)))next.delete(path);
      if(next.size===projectRoots.size&&[...next].every(path=>projectRoots.has(path)))return;
      const temporary=grantsFile+'.'+randomUUID()+'.tmp';
      try{await writeFile(temporary,JSON.stringify([...next]),{flag:'wx',mode:0o600});await rename(temporary,grantsFile);projectRoots=next;}
      finally{await rm(temporary,{force:true});}
    });
    grantWrites=write.catch(()=>{});await write;
  }
  async function selectedPath(value,selected){
    const path=await realpath(resolve(root,value));
    return selected.has(path)?path:localPath(path);
  }
  const sortValues=['recent','oldest','name','created'],sortPath=join(directory,'session-sort.json');
  let sessionSort='recent',sortWrites=Promise.resolve();
  try{const saved=JSON.parse(await readFile(sortPath,'utf8'));if(sortValues.includes(saved.sort))sessionSort=saved.sort;}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
  const sidebarPath=join(directory,'session-sidebar.json');let sessionSidebar={sessions:{},projects:{},showArchived:false},sidebarWrites=Promise.resolve();
  try{const saved=JSON.parse(await readFile(sidebarPath,'utf8'));if(saved&&typeof saved.sessions==='object'&&!Array.isArray(saved.sessions)&&saved.sessions)sessionSidebar={sessions:saved.sessions,projects:saved.projects&&typeof saved.projects==='object'&&!Array.isArray(saved.projects)?saved.projects:{},showArchived:saved.showArchived===true};}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
  const widthPath=join(directory,'work-panel-width.json');let workPanelWidth=null,widthWrites=Promise.resolve();
  try{const saved=JSON.parse(await readFile(widthPath,'utf8'));if(Number.isSafeInteger(saved.width)&&saved.width>=1)workPanelWidth=saved.width;}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
  const core = new BusinessCore(join(directory,'core'));try{await core.start();await syncProjectRoots();}catch(error){await core.close();throw error;}
  const hostVersion=(await core.call('app.getVersion')).version, hostInstance=randomUUID();
  let proxyMode='system';
  const applyNetworkSettings=value=>{
    const network=normalizeNetworkProxy(value);
    domain.applyNodeNetworkProxy(network);
    domain.setAppProxyMode(network.mode);
    if(network.mode==='system')restoreProxyEnv(startupProxyEnv,process.env);
    proxyMode=network.mode;
  };
  const storedProxy=(await core.call('settings.get')).networkProxy;
  if(storedProxy?.mode&&storedProxy.mode!=='system')applyNetworkSettings(storedProxy);
  const importModels=modelConfigImport(core,scanModelConfigs);
  let sessionScan=0, scannedSessions=new Map();
  const auth = new domain.DesktopAuthSession({ dataDir: directory, mediaRelayHost: core, onChanged() {}, log() {} });
  try{await auth.restore();}catch(error){auth.dispose();await core.close();throw error;}
  const mxapiCanvas = canvasMxapi(directory,auth,core);
  const videoCanvas = canvasVideo(directory,auth,core,domain.videoRequestHash);
  const builtInProvider = managedCatalog(auth);
  const modelDefaults = async settings => {
    if (settings.defaultProviderId && settings.defaultProviderId !== managedProviderId) return settings;
    if (settings.defaultProviderId && settings.defaultModelId) return settings;
    const provider = await builtInProvider(settings);
    return {...settings, defaultProviderId: provider.id, defaultModelId: provider.defaultModelId};
  };
  const picker=composerPicker(directory,pickFiles);
  const scriptPicker=pickerJobs(async ()=>{
    const [path]=await (pickFiles??pickLocalPaths)({multiple:false});
    if(!path)return {canceled:true};
    const info=await stat(path);
    if(!info.isFile() || !/\.(txt|md)$/i.test(path) || info.size>2*1024*1024)throw Error('SCRIPT_INVALID');
    const bytes=await readFile(path);
    if(bytes.length>2*1024*1024)throw Error('SCRIPT_TOO_LARGE');
    return {name:basename(path),pages:domain.parseGenerationScript(new TextDecoder('utf-8',{fatal:true}).decode(bytes))};
  },'讲解词选择器');
  const folderPicker=pickerJobs(async input=>{
    const paths=await pickFolders({folders:true,multiple:input.multiple===true});
    const folders=await Promise.all(paths.map(async path=>{
      const folder=await realpath(path);
      if(!(await stat(folder)).isDirectory())throw Error('请选择文件夹');
      return folder;
    }));
    const selected=input.cloneParent===true?cloneParents:pickedFolders;
    for(const folder of folders)selected.add(folder);
    return {folders};
  },'项目文件夹选择器');
  const sceneAdoptions = new Map();
  const nativeWebview=process.env.DECKWISE_TEST_UNSANDBOXED_WEBKIT==='1'?{available:true,testOnlySandboxBypass:true}:await probeWebviewSandbox();
  process.env.DECKWISE_PPT_MASTER_SKILL_ROOT??=join(root,'.tools/ppt-master');
  const pptPreview=new domain.PptPreviewController(),presentationRequests=new PresentationRequests(pptPreview);
  const documentViews=new Map();
  const htmlPreviews=new Map(),htmlPreviewEpochs=new Map();
  const classroomPreviews = new Map();
  const previewUrl=preview=>{
    if(classroomPreviews.size>=4)classroomPreviews.delete(classroomPreviews.keys().next().value);
    const token=randomUUID();classroomPreviews.set(token,preview);
    return {url:`http://127.0.0.1:${server.address().port}/classroom-preview?token=${token}`};
  };
  let importJob, startingImport=false;
  const teachingReads=new Map();
  let office, officeSession, editorImages, inspector, inspectionCleanup, candidateHandler, candidatePreview, openingPreviewId, previewGeneration=0, adoptionBusy=false;
  let openingSourceWrite;
  let renderEditor;
  const officeSurfaces = new Set();
  let desktopSeen = 0, desktopWebviewAvailable = false, reviewQueue = Promise.resolve();
  function mountOffice(url) {
    if (Date.now() - desktopSeen > 5000) throw Error('桌面应用未连接后台编辑服务');
    if (!desktopWebviewAvailable) throw Error('桌面应用无法启动 WebKit 沙箱。请检查应用的 AppArmor 权限，或在系统浏览器中打开课件。');
    officeSurfaces.add(url);
    return () => officeSurfaces.delete(url);
  }
  const serveReadonly=async(req,res,server,editor)=>{try{
    const port=server.address()?.port,origin=req.headers.origin;
    if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host)||origin&&![`http://127.0.0.1:${port}`,`http://localhost:${port}`].includes(origin))return send(res,403,{error:'只接受本机请求'});
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    if(path.startsWith('/online-editor/'))return await teamOnline.serve(req,res,path);
    if(!editor)return send(res,404,{error:'没有活动的只读预览'});
    res.setHeader('cross-origin-opener-policy','same-origin');res.setHeader('cross-origin-embedder-policy','require-corp');res.setHeader('cross-origin-resource-policy','cross-origin');
    if(req.url==='/health')return send(res,200,editor.status());
    if(!await editor.handle(req,res,send))send(res,404,{error:'未找到预览资源'});
  }catch(error){if(!res.headersSent)send(res,400,{error:error.message});else res.destroy();}};
  const renderServer=createServer((req,res)=>void serveReadonly(req,res,renderServer,renderEditor));
  const renderOrigin=()=>`http://127.0.0.1:${renderServer.address().port}`;
  let teamDeployment;
  try {teamDeployment=teamOnlineDeployment();} catch(error) {console.warn(error.message);}
  const teamOnline=createTeamOnline({auth,origin:renderOrigin,send,body,deployment:teamDeployment});
  const closeCandidatePreview=async()=>{previewGeneration++;openingPreviewId=undefined;const previous=candidatePreview;candidatePreview=undefined;await previous?.close();};
  async function readonlyOffice(preview,mode='external') {
    const source=await localPath(preview.path);
    const parent=join(directory,'candidate-previews');await mkdir(parent,{recursive:true,mode:0o700});
    const dir=await mkdtemp(join(parent,'preview-'));
    const sourceRoot=dirname(source);
    const editor=createOffice({rootDir:root,sourceRoot,dataDir:dir,sourcePath:source,readOnly:true,expectedSha256:preview.sha256,documentId:preview.candidateId});
    if(mode==='background'){
      let unmount;
      const close=async()=>{editor.close();await unmount?.();await rm(dir,{recursive:true,force:true});};
      try{unmount=await openOfficeSurface(editor,mountOffice,send);return {editor,close};}
      catch(error){await close();throw error;}
    }
    if(mode==='embedded'){
      if(renderEditor){await rm(dir,{recursive:true,force:true});throw Error('已有只读课件正在渲染');}
      renderEditor=editor;
      const close=async()=>{if(renderEditor===editor)renderEditor=undefined;editor.close();await rm(dir,{recursive:true,force:true});};
      return {editor,close,url:renderOrigin()+'/module.html?deckwise=1'};
    }
    const previewServer=createServer((req,res)=>void serveReadonly(req,res,previewServer,editor));
    const close=async()=>{editor.close();previewServer.close();previewServer.closeAllConnections();await rm(dir,{recursive:true,force:true});};
    try{await new Promise((resolve,reject)=>{previewServer.once('error',reject);previewServer.listen(0,'127.0.0.1',resolve);});}
    catch(error){await close();throw error;}
    return {editor,close,url:`http://127.0.0.1:${previewServer.address().port}/module.html?deckwise=1`};
  }
  async function openCandidatePreview(preview,reviewId) {
    await closeCandidatePreview();
    const generation=previewGeneration;openingPreviewId=reviewId;
    try{
      const view=await readonlyOffice(preview);
      if(generation!==previewGeneration){await view.close();throw Error('候选审阅已改变');}
      candidatePreview={...view,reviewId};return view.url;
    }finally{if(generation===previewGeneration)openingPreviewId=undefined;}
  }
  async function renderSourcePage(owner,{snapshot,page,signal,assertCurrent}){
    signal.throwIfAborted();await assertCurrent();
    const id=randomUUID(),path=await localPath(snapshot.sourcePath);
    const renderer=await readonlyOffice({path,sha256:snapshot.sha256,candidateId:id},'embedded');
    const close=()=>void renderer.close().catch(()=>{});
    signal.addEventListener('abort',close,{once:true});
    try{
      signal.throwIfAborted();
      await owner.openReadonlyRenderer(renderer.url,id);
      while(!renderer.editor.status().ready){
        signal.throwIfAborted();await assertCurrent();
        const failure=renderer.editor.status().failure;if(failure)throw Error(failure);
        await delay(200,undefined,{signal});
      }
      return await renderer.editor.renderSavedPagePair(page,signal,assertCurrent);
    }finally{
      signal.removeEventListener('abort',close);owner.closeReadonlyRenderer(id);await renderer.close();
    }
  }
  async function openSavedReviewPreview(source, check){
    const previous=reviewQueue, released=Promise.withResolvers();
    reviewQueue=released.promise;
    await previous;
    let preview;
    const close=async()=>{try{await preview?.close();}finally{released.resolve();}};
    try{
      await check();
      preview=await readonlyOffice({path:source.path,sha256:source.project.source.sha256,candidateId:randomUUID()},'background');
      const signal=AbortSignal.timeout(60_000);
      while(!preview.editor.status().ready){
        await check();
        const failure=preview.editor.status().failure;if(failure)throw Error(failure);
        await delay(125,undefined,{signal});
      }
      return {page:async page=>{
        const {image}=await preview.editor.renderSavedPage(page,AbortSignal.timeout(30_000),check);
        return `data:image/png;base64,${image.bytes.toString('base64')}`;
      },close};
    }catch(error){await close();throw error;}
  }
  const clipboard=new ClipboardBridge();
  const plugins=new Plugins(core,directory,openFile,clipboard,hostVersion);
  plugins.locale=(await core.call('settings.get')).language??'zh-CN';
  const oauthEvents=new Map();
  const vendorOAuth=new VendorOAuth({
    call:(method,params)=>core.call(method,params),createModels:oauthModels,
    openExternal:async url=>{const target=new URL(url);if(target.protocol!=='https:'||target.username||target.password)throw Error('授权地址无效');await openFile(target.href);},
    emit:event=>{
      const events=oauthEvents.get(event.loginId)??[];
      events.push(event);oauthEvents.set(event.loginId,events);
      if(['done','error','cancelled'].includes(event.kind))setTimeout(()=>oauthEvents.delete(event.loginId),300000).unref();
    },
  });
  const agents = new Agents(core, auth, directory, id => {
    if (!office || officeSession !== id) throw new Error('请在当前会话打开已绑定的课件'); return office;
  },plugins,vendorOAuth,localPath);
  const creative=creativeChat(directory,auth,core,{video:videoCanvas,music:mxapiCanvas,owner:id=>agents.get(id)});
  agents.creative=creative;
  let creativeSaveOwner;
  const creativeSave=pickerJobs(async ({sessionId,key,candidateId})=>{
    const scope=creative.authorize(sessionId,true);
    await creative.chat(sessionId);
    const order=creative.round(sessionId,key)?.order;
    if(!order)throw Error('这轮没有可保存的作品');
    const paths=await pickFolders({folders:true,multiple:false});
    if(!paths.length)return {cancelled:true};
    const folder=await realpath(paths[0]);
    scope.principal.assertCurrent();
    await creative.chat(sessionId);
    let bytes, extension, fileKey=order.key;
    if(order.kind==='image'){
      const owner=await agents.get(sessionId), args={sessionId,intentId:key};
      await creative.archivedImage(sessionId,key);
      const image=await owner.canvasImages.preview(args);
      extension={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[image.image.asset.mimeType];
      bytes=Buffer.from(image.dataUrl.split(',',2)[1],'base64');
    }else if(order.kind==='video'){
      ({bytes}=await videoCanvas.run(sessionId,'archive',{key}));
      extension='mp4';
    }else{
      const saved=(await mxapiCanvas.run(sessionId,'list')).find(job=>job.key===candidateId&&job.order?.sourceKey===key);
      if(!saved)throw Error('请先完成该候选的格式导出');
      const audio=await mxapiCanvas.run(sessionId,'archive',{key:saved.key});
      bytes=Buffer.from(audio.dataUrl.split(',',2)[1],'base64');
      extension=saved.order.format;
      fileKey=saved.key;
    }
    scope.principal.assertCurrent();
    if(!bytes?.length||!['png','jpg','webp','mp4','mp3','m4a','wav'].includes(extension))throw Error('作品文件不可用');
    const target=join(folder,'DeckWise-'+fileKey+'.'+extension);
    const temporary=join(folder,'.deckwise-'+randomUUID()+'.tmp');
    try {
      await writeFile(temporary,bytes,{mode:0o600,flag:'wx'});
      scope.principal.assertCurrent();
      await domain.publishNewFile(temporary,target);
    } catch(error) {
      if(error.code==='EEXIST')throw Error('目标文件已存在，请选择其他文件夹');
      throw error;
    } finally {
      await rm(temporary,{force:true});
    }
    return {path:target};
  },'作品保存');
  const exports=portableExports(directory);
  const portableImport=pickerJobs(async ({sessionId})=>{
    const session=await sessionOf(sessionId);
    const workspace=await realpath(session.projectPath);
    const checkTask=async()=>{
      const {task}=await core.call('courseware.task.get',{sessionId});
      if(session.mode!=='agent'||task?.taskType!=='import'||task.importPath)throw Error('请选择尚未绑定课件的导入任务');
    };
    await checkTask();
    const folders=await pickFolders({folders:true,multiple:false});
    if(!folders.length)return {canceled:true};
    if(folders.length!==1)throw Error('请选择一个课件备份文件夹');
    const backup=await realpath(folders[0]);
    if(within(backup,workspace))throw Error('请选择备份文件夹以外的项目作为恢复位置');
    await checkTask();
    let jobId,terminal=false,restored=false;
    try {
      const {path,sha256,commitId}=await core.call('courseware.project.prepareOpen',{sessionId,backupPath:backup});
      const bytes=await domain.readLiveSource(workspace,path);
      if(domain.sourceHash(bytes)!==sha256)throw Error('导入副本已改变');
      const revision=await domain.adoptionRevision(workspace,path,bytes);
      ({jobId}=await core.call('courseware.parseStart',{sessionId,path:revision.documentPath}));
      for(;;){
        const status=await core.call('courseware.parseStatus',{jobId});
        if(status.status==='RUNNING'){await delay(250);continue;}
        terminal=true;
        if(status.status!=='SUCCEEDED')throw Error(status.message??'备份课件解析失败');
        break;
      }
      const result=await core.call('courseware.project.restore',{sessionId,jobId,sourcePath:backup,workingCopyPath:path,backupCommitId:commitId});
      restored=true;
      return {jobId,pages:result.project.pages.length,path};
    } finally {
      try {
        if(jobId){
          if(!terminal){
            await core.call('courseware.parseCancel',{jobId});
            while((await core.call('courseware.parseStatus',{jobId})).status==='RUNNING')await delay(100);
          }
          await core.call('courseware.parseRelease',{jobId});
        }
      } finally {
        if(!restored)await core.call('courseware.project.discardImport',{sessionId});
      }
    }
  },'恢复课件整包');
  async function startImport(sessionId,sourcePath,{sourceName,expectedHash}={}) {
    const session = await sessionOf(sessionId); if (session.mode !== 'agent') throw new Error('只读会话不能导入');
    if(startingImport)throw Error('已有课件正在准备导入，请稍后重试');
    startingImport=true;
    try{
      const {task}=await core.call('courseware.task.get',{sessionId:session.id});
      if(task?.taskType!=='import'||task.importPath)throw Error('请选择尚未绑定课件的导入任务');
      const source=await localPath(sourcePath);
      if(!/\.pptx$/i.test(sourceName??source)||(await stat(source)).size>50000000)throw Error('只支持 50 MB 内的 PPTX');
      const previous=importJob;
      if(previous){
        if(previous.opening)throw Error('已有导入正在处理，请稍后重试');
        const status=await core.call('courseware.parseStatus',{jobId:previous.jobId});
        if(sourceName&&previous.sessionId===sessionId&&previous.source===source&&['RUNNING','SUCCEEDED'].includes(status.status))
          return {jobId:previous.jobId,path:previous.path};
        if(status.status==='RUNNING')throw Error('已有课件正在解析，请稍后重试');
        await core.call('courseware.parseRelease',{jobId:previous.jobId});
        importJob=undefined;
      }
      const path=await domain.importCoursewarePptx(session.projectPath,source,sourceName,expectedHash);
      const bytes=await domain.readLiveSource(session.projectPath,path);
      const revision=await domain.adoptionRevision(session.projectPath,path,bytes);
      const parsed=await core.call('courseware.parseStart',{sessionId:session.id,path:revision.documentPath});
      importJob={sessionId:session.id,jobId:parsed.jobId,path,source,sha256:domain.sourceHash(bytes),opening:false};
      return {path,...parsed};
    }finally{startingImport=false;}
  }
  async function finishImport(sessionId,jobId) {
    const job=importJob;
    if(!job||job.sessionId!==sessionId||job.jobId!==jobId||job.opening||startingImport)throw Error('此解析任务与当前导入不匹配');
    job.opening=true;
    try{
      const session=await sessionOf(sessionId);
      if(session.mode!=='agent')throw Error('只读会话不能导入');
      const status=await core.call('courseware.parseStatus',{jobId});
      if(status.status!=='SUCCEEDED')throw Error('课件解析尚未成功');
      if(domain.sourceHash(await domain.readLiveSource(session.projectPath,job.path))!==job.sha256)throw Error('导入课件已修改，请重新选择 PPTX');
      await core.call('courseware.project.attach',{sessionId,jobId,sourcePath:job.path});
      const result=await core.call('courseware.project.openSaved',{sessionId,jobId});
      await core.call('courseware.task.attachImport',{sessionId,path:job.path});
      await core.call('courseware.parseRelease',{jobId}).catch(()=>{});
      importJob=undefined;
      return result;
    }finally{job.opening=false;}
  }
  agents.importChatCourseware=async(sessionId,file,signal)=>{
    signal?.throwIfAborted();
    const {jobId}=await startImport(sessionId,file.path,{sourceName:file.name,expectedHash:file.sha256});
    const deadline=Date.now()+120000;
    for(;;){
      signal?.throwIfAborted();
      const status=await core.call('courseware.parseStatus',{jobId});
      if(status.status==='SUCCEEDED'){
        await finishImport(sessionId,jobId);
        return {imported:true,pages:status.summary?.pages,next:'读取 courseware_workflow_get，按老师所需继续补讲解、配音或互动。'};
      }
      if(status.status!=='RUNNING'||Date.now()>deadline)throw Error(status.message??'课件解析未完成，请重试');
      await new Promise(resolve=>setTimeout(resolve,250));
    }
  };
  const skillRunner=agents.skillRunner=new SkillRunner(directory);
  const skillInstall=pickerJobs(({skill,runtime,revision})=>skillRunner.install(skill,runtime,revision),'Skill 环境安装');
  const skillImport=pickerJobs(async ({folder,scope})=>{
    const paths=await (folder?pickFolders:pickFiles??pickLocalPaths)({multiple:false,...(folder?{folders:true}:{})});
    if(!paths.length)return {canceled:true};
    if(paths.length!==1||(!folder&&!/\.(md|markdown)$/iu.test(paths[0])))throw Error('请选择一个 Markdown 文件或 Skill 文件夹');
    const path=await realpath(paths[0]),info=await stat(path);
    if(folder?!info.isDirectory():!info.isFile())throw Error(folder?'请选择 Skill 文件夹':'请选择一个 Markdown 文件');
    if(folder)await inspectSkillPackage({path:join(path,'SKILL.md')},{manifest:false});
    return core.call('skills.import',{path,...scope});
  },'Skill 导入选择器');
  agents.openSavedReviewPreview = openSavedReviewPreview;
  const fixed=fixedCourseware({domain,core,auth,outputDirectory:join(directory,'courseware-builds'),sessionOf,getState:id=>agents.get(id),assertIdle:async session=>{
    if(session.mode!=='agent'||!session.projectPath)throw Error('请在可编辑课件任务中构建固定课堂');
    if(agents.sessions.get(session.id)?.busy)throw Error('请等待当前课件任务完成');
    if(officeSession===session.id&&(office.status().dirty||office.status().saving))throw Error('请先保存当前课件');
  }});
  agents.liveClassroomWriter = id => officeSession === id ? candidateHandler?.writeClassroom : undefined;
  agents.commitSpeechAnimations = async (id, source, commit) => {
    const editor=office;
    if(editor?.status().sourcePath!==source.path)return await commit();
    // This already holds the saved-project slot. Never wait for an editor transition that may need it.
    if(adoptionBusy)throw Error('课件正在切换或保存，请稍后同步原生动画');
    adoptionBusy=true;
    try{
      if(officeSession!==id)throw Error('课件已在其他会话打开，请回到拥有课件的会话处理');
      const binding=editor.binding();
      if(!binding){
        openingSourceWrite=commit();
        return await openingSourceWrite;
      }
      const status=editor.status();
      if(!status.ready||status.dirty||status.saving||editor.sourceHash()!==source.sha256)
        throw Error('请先保存或重新打开当前课件，再同步原生动画');
      const current=await editor.getContext();
      await editor.freezeForSourceAdoption({...binding,sha256:source.sha256},current);
      try{
        inspector?.stop();
        await commit();
      }finally{
        if(office===editor&&editor.binding()){
          const actual=domain.sourceHash(await domain.readLiveSource(source.workspace,source.path));
          if(actual!==source.sha256&&actual!==source.outputSha256)throw Error('课件文件已变化，请重新打开');
          await editor.reopenAfterAdoption(source.path,current.page,undefined,actual);
        }
      }
    }finally{
      openingSourceWrite=undefined;
      adoptionBusy=false;
    }
  };
  const decodePortable=async(bytes,mime)=>{const value=await probeMedia(join(directory,'media-tmp'),bytes,mime==='video/mp4');return typeof value==='number'?{durationMs:value}:value;};
  const backgroundCourseware = new BackgroundCourseware({ domain, core, directory, resolvePath:localPath, mount: mountOffice,
    visible: () => office && { editor: office, sessionId: officeSession, handler: candidateHandler }, readonlyOrigin: renderOrigin,
    createHandler: options => createTeachingHandler({ domain, core, auth, agents, renderSourcePage, decodePortable, ...options }) });
  const assignTeam=teamAssignment({auth,core,sessionOf,visibleEditor:backgroundCourseware.visible,
    isBusy:id=>Boolean(agents.sessions.get(id)?.busy),
    readSourceHash:async(workspace,source)=>domain.sourceHash(await domain.readLiveSource(workspace,source)),
    prepareTeamSource:async(id,sha256,check,projectId)=>{
      const prepared=await backgroundCourseware.execute(id,sha256,()=>{check();return true;},
        handler=>handler.prepareTeamSource(projectId),true,true);
      if(!prepared)throw Error('找不到可同步的已保存课件');
    }});
  async function adoptCanvasMedia(editor,{sourceId,key,kind,page,editGeneration,owns,check}) {
    const video=kind==='video';
    const archived=video?await videoCanvas.run(sourceId,'archive',{key}):await mxapiCanvas.run(sourceId,'archive',{key});
    if(!video&&!archived.fileName.endsWith('.mp3'))throw Error('课件内嵌音乐使用 MP3。可以在这里试听或取回其他格式。');
    const bytes=video?archived.bytes:Buffer.from(archived.dataUrl.split(',',2)[1],'base64');
    const described=await probeMedia(join(directory,'media-tmp'),bytes,video);
    const durationMs=video?described.durationMs:described;
    const sha256=createHash('sha256').update(bytes).digest('hex');
    const assetId=`${video?'video':'music'}-${sha256}`;
    await check();
    const current=await editor.getContext();
    if(current.page!==page||current.editGeneration!==editGeneration)throw Error('目标幻灯片已变化，请重新选择');
    const route=async(operation,args={})=>(await editor.nativeTeachingRoute(operation,args,page,owns))?.value;
    let view=await route('open');
    const lesson=view?.project.pages[page-1];
    if(!lesson||lesson.pageId!==view.pageId||view.readOnly||lesson.locked||view.assessment)
      throw Error('选中的教学页不接受媒体编辑');
    const actionId=`canvas-${key}`;
    const field=video?'videoAssetId':'audioAssetId';
    const existing=lesson.actions.find(action=>action.id===actionId);
    if(existing?.[field]===assetId){
      await editor.ensureSaved();
      return {saved:true,page};
    }
    if(existing&&existing.type!=='video_slot')throw Error('此素材位置已更新，请检查当前页');
    if(video&&!existing){
      view=await route('write',{viewId:view.viewId,expectedTeachingRevision:view.project.teachingRevision,
        expectedEditGeneration:editGeneration,actions:[...lesson.actions,{id:actionId,type:'video_slot',prompt:'画布视频'}]});
      if(!view)throw Error('编辑器没有确认视频位置');
    }
    const verified=await route('adopt-audio',{viewId:view.viewId,expectedTeachingRevision:view.project.teachingRevision,
      command:{kind,actionId,assetId,mimeType:video?'video/mp4':'audio/mpeg',sha256,durationMs,bytes:Uint8Array.from(bytes).buffer}});
    if(!verified?.project.pages[page-1]?.actions.some(action=>action.id===actionId&&action[field]===assetId))
      throw Error('编辑器没有确认素材采用');
    await editor.save();
    return {saved:true,page};
  }
  let creativeAdoptOwner;
  const creativeAdopt=pickerJobs(({sessionId,...input})=>adoptCreative(sessionId,input),'采用作品');
  async function creativeTarget(sourceId,targetId) {
    const scope=creative.authorize(sourceId,true);
    await creative.check(scope);
    await sessionOf(targetId);
    const target=await backgroundCourseware.target(targetId);
    if(!target)throw Error('请选择已有可编辑 PPTX 的课件');
    const bound=await core.call('courseware.mediaRelay.scope',{sessionId:targetId});
    if(scope.team&&scope.team!==bound.teamProjectId)throw Error('团队作品只能用于所属团队的课件');
    scope.principal.assertCurrent();
    return {sourceSha256:domain.sourceHash(await domain.readLiveSource(target.workspace,target.source))};
  }
  async function adoptCreative(sourceId,input) {
    const {targetId,key,kind,page,sourceSha256,operation}=input;
    if(!['image','video','music'].includes(kind)||!Number.isSafeInteger(page)||page<1||
        typeof sourceSha256!=='string'||!/^[a-f0-9]{64}$/u.test(sourceSha256))throw Error('无效的课件采用请求');
    if((await creativeTarget(sourceId,targetId)).sourceSha256!==sourceSha256)
      throw Error('课件文件已变化，请重新选择目标页');
    const scope=creative.authorize(sourceId,true), principal=scope.principal;
    const owns=()=>{try{principal.assertCurrent();return !agents.sessions.get(targetId)?.busy;}catch{return false;}};
    const check=async()=>{
      if(!owns())throw Error('课件有任务正在运行，或当前账户已改变');
      await creative.check(scope);
    };
    const round=creative.round(sourceId,key);
    if(kind!=='music'&&round?.order?.kind!==kind)throw Error('找不到指定的作品版本');
    if(kind==='music'&&!(await mxapiCanvas.run(sourceId,'list')).some(job=>job.key===key&&job.order?.format==='mp3'&&job.state==='ready'))
      throw Error('请先取得此候选的 MP3 文件');
    const result=await backgroundCourseware.execute(targetId,sourceSha256,owns,async (_handler,editor)=>{
      await check();
      if(editor.status().dirty||editor.status().saving)throw Error('请先保存当前课件');
      if((await editor.getContext()).page!==page)await editor.configurePage(page);
      const target=await editor.getContext();
      if(target.page!==page||target.readOnly)throw Error('选中的幻灯片不可用');
      if(kind!=='image'){
        if(!editor.usesEmbeddedTeaching())throw Error('请在支持原生教学媒体的课件中采用素材');
        return adoptCanvasMedia(editor,{sourceId,key,kind,page,editGeneration:target.editGeneration,owns,check});
      }
      if(!['insert','background'].includes(operation))throw Error('无效的图片操作');
      const owner=await agents.get(sourceId);
      await creative.archivedImage(sourceId,key);
      const image=await owner.canvasImages.preview({sessionId:sourceId,intentId:key});
      const {bytes,width,height}=await prepareCanvasImageForSlide(Buffer.from(image.dataUrl.split(',',2)[1],'base64'));
      await check();
      if(operation==='background'){
        await editor.replaceSceneBackground(target,bytes,{width,height},check);
      }else{
        const sha256=createHash('sha256').update(bytes).digest('hex');
        await editor.applyGeneratedImage(target,{assetId:'creative-'+key,mime:'image/png',width,height,sha256,byteLength:bytes.length},bytes,'insert',check);
      }
      await check();
      await editor.save();
      return {saved:true,page};
    },true,kind==='image');
    if(!result)throw Error('这个课件当前无法采用所选素材');
    return result;
  }
  agents.withNativeCourseware = backgroundCourseware.execute.bind(backgroundCourseware);
  const deliverySource = async sessionId => {
    const session = await sessionOf(sessionId), { task } = await core.call('courseware.task.get', { sessionId });
    const path = task?.importPath ?? task?.generatedPath;
    if (session.mode !== 'agent' || !session.projectPath || !(task?.canonicalProjectId || path))
      throw Error('请先打开已保存的原生课件或课堂');
    const state = await agents.get(sessionId);
    if (path && !task.canonicalProjectId) {
      if (officeSession === sessionId && (office.status().dirty || office.status().saving)) throw Error('请先保存当前幻灯片');
      const bytes = await domain.readLiveSource(session.projectPath, path);
      const carrier = await domain.readNativeTeachingPackage(bytes);
      if (task.nativeDocumentId && carrier?.documentId !== task.nativeDocumentId) throw Error('已保存课件的教学身份已改变');
      // Script-driven decks and imports carry their teaching in the PPTX.
      if ((task.importPath || task.scriptPages) && domain.hasEmbeddedTeaching(carrier)) {
        const sha256 = domain.sourceHash(bytes);
        const projectId = `office-${domain.jobIdFor(session.projectPath, path)}`;
        const {project} = await core.call('courseware.project.get', {sessionId, projectId});
        if (domain.hasEmbeddedTeaching(carrier, project?.source.sha256 === sha256 ? project : undefined)) {
          const converter = domain.sourceHash(await readFile(join(root, '.tools/business/pptx-worker/manifest.json')));
          return { state, sha256, workspace: session.projectPath, source: {
            documentId: carrier.documentId, fingerprint: domain.coursewareDeliveryFingerprint(sha256, converter),
          } };
        }
      }
    }
    const view = await state.classroom.open({ sessionId });
    if (!view.classroom || !view.revision) throw Error('请先保存课堂');
    const legacyNative = !!path && view.projectId.startsWith('office-');
    let documentId = task.nativeDocumentId ?? task.canonicalProjectId;
    let converter = '';
    if (legacyNative) {
      if (officeSession === sessionId && (office.status().dirty || office.status().saving)) throw Error('请先保存当前幻灯片');
      const bytes = await domain.readLiveSource(session.projectPath, path);
      documentId ??= view.projectId;
      const { project: saved } = await core.call('courseware.project.get', { sessionId, projectId: view.projectId });
      if (view.sourceRevision !== saved?.source.revision || saved?.source.sha256 !== domain.sourceHash(bytes))
        throw Error('课件版本已改变，请刷新课堂');
      converter = domain.sourceHash(await readFile(join(root, '.tools/business/pptx-worker/manifest.json')));
    }
    if (!documentId) throw Error('当前课件尚未绑定发布文档');
    const fingerprint = domain.coursewareDeliveryFingerprint(JSON.stringify([view.revision, view.sourceRevision]), converter);
    return { state, view, legacyNative, workspace: session.projectPath, source: { documentId, fingerprint } };
  };
  const delivery = new domain.CoursewareDelivery({ host: () => core, principal: () => auth.getCoursewarePrincipal(),
    current: async id => (await deliverySource(id)).source,
    archive: async (sessionId, reviewedWarningCodes) => {
      const { state, view, sha256, legacyNative, workspace, source } = await deliverySource(sessionId);
      for (const scene of view?.classroom.scenes ?? []) {
        if (scene.metadata?.nativeTeachingSyncPending) throw Error('请先同步原生教学动作');
        if (scene.actions?.some(action => action.type === 'speech' && action.text.trim() && !action.audioUrl))
          throw Error('请先生成全部课堂讲解音频');
      }
      if (sha256 || legacyNative) {
        const bytes = await state.narration.withSaved(sessionId, undefined, saved => {
          if (sha256 && saved.project.source.sha256 !== sha256) throw Error('课件版本已改变，请刷新课堂');
          return domain.exportNativeDelivery({ sessionId, workspace, saved, reviewedWarningCodes, legacyTeaching: legacyNative, assertOwner: async () => {
            if (officeSession === sessionId && (office.status().dirty || office.status().saving)) throw Error('请先保存当前幻灯片');
            if (view) {
              const current = await core.call('courseware.classroom.get', { sessionId, projectId: view.projectId });
              if (current.revision !== view.revision || current.sourceRevision !== view.sourceRevision) throw Error('课堂已改变，请重新同步');
            }
          } });
        });
        return { bytes, source };
      }
      const { bytes } = await state.classroom.export({ sessionId, projectId: view.projectId, expectedRevision: view.revision, expectedSourceRevision: view.sourceRevision });
      return { bytes: Buffer.from(bytes), source };
    }, upload: bytes => auth.uploadCoursewareDelivery(bytes), request: (action, args) => auth.coursewareDeliveryRequest(action, args),
  });
  agents.previewPresentation=async(id,path)=>{
    const session=await sessionOf(id);
    if(officeSession===id&&office)throw Error('请在 Office 中编辑当前课件，不要重新打开旧页面');
    const checked=await inspectPresentation(domain,session,{},[],path);
    if(!checked.project?.hasSvg||checked.project.qualityIssue)throw Error(checked.project?.qualityIssue??'尚无可预览页面');
    const planPath=join(session.projectPath,path,'presentation-plan.json');
    const plan=JSON.parse(await readFile(planPath,'utf8'));
    if(plan.version!==1||!Array.isArray(plan.pages))throw Error('课件规划无效，无法进行导出前视觉审核');
    const agent=await agents.get(id);
    const fingerprint=await agent.reviewPresentationSource({workspace:session.projectPath,sessionId:id,projectPath:path,pages:plan.pages,check(){}});
    agent.presentationVisualReview={path,pages:plan.pages,fingerprint};
    await pptPreview.open(session.projectPath,path);return {projectPath:path,ready:true,visualReview:'passed',reviewedPages:plan.pages.filter(p=>!p.quiz&&!p.teaching.question).map(p=>p.pageNumber)};
  };
  const presentationChecks=new WeakMap();
  async function chatState(id, entriesVersion) {
    const chat=await agents.state(id);
    const latest=chat.entries.at(-1)?.id;
    const editor=officeSession===id?office.status():{ready:false,connected:false};
    const {task}=chat.session.projectPath?await core.call('courseware.task.get',{sessionId:id}):{};
    if(task?.taskType==='plain'&&!task.generatedPath&&!editor.ready&&latest) {
      const state=await agents.get(id);
      const key=`${state.conversation.id}:${latest}`;
      if(presentationChecks.get(state)!==key){
        presentationChecks.set(state,key);
        void (async()=>{
          const {path,project}=await inspectPresentation(domain,chat.session,task,chat.entries);
          if(!path||!project?.hasSvg||project.pptxPath||state.presentationPreview?.path===path)return;
          await pptPreview.open(chat.session.projectPath,path);
          const {slides}=await pptPreview.request(chat.session.projectPath,path,{route:'/api/slides'});
          if(slides.some(slide=>slide.ok)&&presentationChecks.get(state)===key&&state.presentationPreview?.path!==path&&officeSession!==id)
            state.presentationPreview={path,requestId:randomUUID()};
        })().catch(()=>{});
      }
      // A preview service may need to start. Keep the Chat status poll responsive.
      chat.presentationPreview=state.presentationPreview;
    }
    let workflowReview;
    if((task?.storyFirst||task?.taskType==='scene')&&!task.generatedPath&&!task.importPath&&!task.canonicalProjectId) {
      const state=await agents.get(id);
      // An incomplete draft is reported by the workflow panel. Chat still needs to poll.
      const view=await state.workflow.read(id).catch(()=>null);
      const {story,plan}=view??{};
      if(story?.draft&&story.sha256&&story.approvedSha256!==story.sha256)
        workflowReview={key:`story:${story.sha256}`,label:'审阅故事方案'};
      else if(plan?.sha256)
        workflowReview=plan.approvedSha256===plan.sha256
          ? {key:`assets:${plan.sha256}`,label:'查看页面和图片'}
          : {key:`plan:${plan.sha256}`,label:'审阅课件规划'};
    }
    if(!workflowReview&&task?.chatMaterials)workflowReview={key:'task-from-chat',label:'打开课件工作台'};
    const hidden=backgroundCourseware.worker;
    const confirmedSaveId=editor.confirmedSaveId ?? (hidden?.sessionId===id ? hidden.editor.status().confirmedSaveId : undefined);
    const snapshot={...chat,taskType:task?.taskType,workflowReview,editor,confirmedSaveId,stages:core.progress.activeStages(id)};
    const liveEntry=latest==='live-answer'?chat.entries.at(-1):undefined;
    const settled=liveEntry?chat.entries.slice(0,-1):chat.entries;
    const version=createHash('sha256').update(JSON.stringify([chat.revisions.active,chat.before,settled,chat.usage.previousEntries])).digest('hex');
    if(entriesVersion!==version)return {...snapshot,entriesVersion:version};
    const {previousEntries,...usage}=snapshot.usage;
    return {...snapshot,entries:undefined,usage,entriesVersion:version,liveEntry};
  }
  await agents.restoreSidebarOutcomes((await core.call('session.list')).sessions??[]);
  const scheduled=new ScheduledRunner(core,agents,directory);await scheduled.start();
  async function sessionOf(id) {
    const scope=creative.authorize(id);
    if(scope)await creative.check(scope);
    const { session } = await core.call('session.get', { id, messageLimit: 1 });
    if (!session) throw new Error('会话不存在'); if (session.projectPath) await localPath(session.projectPath); return session;
  }
  async function fileSession(id) {
    const session=await sessionOf(id);
    if(!session.projectPath)return session;
    const {groups}=await core.call('project.groups.list');
    const group=groups?.find(group=>group.roots?.some(root=>root.path===session.projectPath));
    if(!group)return session;
    const roots=[...group.roots].sort((a,b)=>a.position-b.position);
    const projectRoots=await Promise.all(roots.map(async root=>({path:await localPath(root.path),name:root.name,primary:root.path===group.primaryPath})));
    return {...session,projectRoots};
  }
  async function resolveFilePreview(session,path) {
    const result=await resolveChatReference(directory,session,path);
    const previewRoot=(session.projectRoots??(session.projectPath?[{path:session.projectPath}]:[]))
      .find(project=>within(project.path,result.path))?.path;
    if(!previewRoot||!/\.html?$/i.test(result.path))return result;
    if(closing)throw Error('服务正在关闭');
    const epoch=(htmlPreviewEpochs.get(session.id)??0)+1;
    htmlPreviewEpochs.set(session.id,epoch);
    const preview=await createHtmlPreview(previewRoot,result.path);
    if(closing||htmlPreviewEpochs.get(session.id)!==epoch){
      preview.close();
      throw Error('预览请求已被替换');
    }
    htmlPreviews.get(session.id)?.close();
    htmlPreviews.set(session.id,preview);
    return {...result,previewUrl:preview.url};
  }
  agents.previewHtml=async(id,path)=>{
    const result=await resolveFilePreview(await fileSession(id),path);
    if(!result.previewUrl)throw Error('请选择项目中的 HTML 文件');
    return {url:result.previewUrl,name:result.name};
  };
  plugins.previewHtml=async(id,path)=>(await agents.previewHtml(id,path)).url;
  plugins.resolveBrowserSvg=async(id,ref)=>{
    const session=await fileSession(id),{path}=await resolveChatReference(directory,session,ref);
    const workspace=(session.projectRoots??(session.projectPath?[{path:session.projectPath}]:[])).find(root=>within(root.path,path))?.path;
    if(!workspace)throw Error('SVG 必须在当前项目内');
    return {workspace,path};
  };
  async function call(method, params = {}) {
    if(method.startsWith('session.')&&params.id){
      const scope=creative.authorize(params.id);
      if(scope)await creative.check(scope);
    }
    if (!allowed.has(method)) throw new Error(`未开放的业务接口：${method}`);
    if(method==='settings.set'&&params.networkProxy!==undefined){
      const proxy=validateNetworkProxy(params.networkProxy);
      if(!proxy.ok)throw Error(proxy.error);
      params={...params,networkProxy:proxy.value};
    }
    if(method==='settings.set'){
      for(const model of [params.defaultSceneMasterModel,params.defaultSceneLayerModel])
        if(model!==undefined && model!=='@pool' && (typeof model!=='string' || !/^(?!\.{1,2}$)[A-Za-z0-9._-]{1,128}$/u.test(model)))
          throw Error('无效的场景模型 ID');
    }
    if(method==='settings.set'&&params.managedContextWindow!==undefined&&(!Number.isSafeInteger(params.managedContextWindow)||params.managedContextWindow<1))throw Error('上下文窗口必须是正整数');
    if(['project.group.update','project.group.create'].includes(method)&&Array.isArray(params.folders)){
      const folders=await Promise.all(params.folders.map(path=>selectedPath(path,pickedFolders)));
      await checkPaths({...params,folders:undefined},localPath);
      params={...params,folders};
    }else if(method==='projects.remove'){
      // The project row can outlive a disconnected drive. Removing it only changes app data.
      const {projects}=await core.call('projects.list');
      const key=projectPathKey(params.path);
      const project=projects.find(project=>projectPathKey(project.path)===key);
      if(project)params={path:project.path};
      else await checkPaths(params,localPath);
    }else await checkPaths(params,localPath);
    const session=params.sessionId?await sessionOf(params.sessionId):undefined;
    if(method==='courseware.task.updateEducation'&&params.importedSourcePath){
      if(session?.mode!=='agent')throw Error('只读会话不能修改教学对象');
      if(agents.sessions.has(session.id)&&(await agents.state(session.id)).busy)throw Error('请先等待当前课件任务结束，再修改教学对象');
    }
    if(method==='plans.resolve')return agents.resolvePlan(params.sessionId,params);
    if (method === 'session.delete' && agents.sessions.has(params.id)) {
      if ((await agents.state(params.id)).busy) throw new Error('请先停止任务再删除会话');
      const active = agents.sessions.get(params.id); await active.harness.close((await import('@earendil-works/chord/context')).BACKGROUND_CONTEXT); agents.sessions.delete(params.id);
      await plugins.browser.closeGuest(params.id);
    }
    if(method==='session.configure'&&agents.sessions.has(params.id)&&(await agents.state(params.id)).busy)throw Error('请先停止任务再更改会话设置');
    if (method === 'providers.list') {
      const [stored, settings] = await Promise.all([core.call(method, params), core.call('settings.get')]);
      return {...stored, providers: [await builtInProvider(settings), ...stored.providers.filter(provider => provider.id !== managedProviderId)]};
    }
    if (method === 'providers.modelCatalogStatus' || method === 'providers.refreshModelCatalog') {
      await modelsDev.loadLocal();
      const refreshed = method === 'providers.refreshModelCatalog' ? await modelsDev.refresh() : undefined;
      const {source,modelCount,fetchedAt,lastError}=modelsDev.getStatus();
      return {refreshed,status:{source,modelCount,fetchedAt,...(refreshed===false?{lastError}:{})}};
    }
    if ((method === 'providers.listModels' && params.providerId === managedProviderId) || (method === 'providers.get' && params.id === managedProviderId)) {
      const provider = await builtInProvider(await core.call('settings.get'), params.source === 'cache');
      if (method === 'providers.get') return {provider};
      return {models: provider.models.map(model => ({modelId: model.id, providerId: provider.id, displayName: model.alias,
        contextWindow: model.contextWindow, maxTokens: model.maxTokens, capabilities: ['text', 'reasoning', 'vision'], source: 'discovered'}))};
    }
    const result=method==='providers.listModels'?await listProviderModels(core,params,vendorOAuth)
      :method==='providers.testConnection'?await testProviderConnection(core,params.id,vendorOAuth):await core.call(method,params);
    if(['project.group.update','project.group.create','projects.remove'].includes(method)){
      await syncProjectRoots(params.folders);
      for(const folder of params.folders??[params.path])pickedFolders.delete(folder);
    }
    if(method==='session.list')result.sessions=creative.projectList(result.sessions??[]);
    if(method==='search.sessions')result.hits=result.hits.filter(hit=>!creative.hasSession(hit.session.id));
    if(method==='projects.list')result.projects=result.projects.filter(project=>!within(join(directory,'creative'),project.path));
    if(method==='project.groups.list')result.groups=result.groups.filter(group=>!within(join(directory,'creative'),group.primaryPath));
    if(method==='settings.set'&&params.networkProxy!==undefined)applyNetworkSettings((await core.call('settings.get')).networkProxy);
    if(method==='settings.set'&&typeof params.language==='string')plugins.locale=params.language;
    if(method==='settings.set'&&(params.theme!==undefined||params.language!==undefined))plugins.updateAppearance(await core.call('settings.get'));
    if(method==='session.delete'){agents.restoredOutcomes.delete(params.id);htmlPreviewEpochs.set(params.id,(htmlPreviewEpochs.get(params.id)??0)+1);htmlPreviews.get(params.id)?.close();htmlPreviews.delete(params.id);}
    if(/^(plugins\.(enable|disable|grantPermissions|revokePermissions)|market\.install)$/.test(method))await plugins.refresh(false);
    if(method==='session.configure'&&agents.sessions.has(params.id))await agents.sessions.get(params.id).configure((await core.call('session.get',{id:params.id})).session);
    return result;
  }
  const server = createServer(async (request, response) => {
    let ownsAdoptionFence=false;
    try {
      const address = server.address(), boundPort = address?.port;
      if (![`127.0.0.1:${boundPort}`,`localhost:${boundPort}`].includes(request.headers.host)) return send(response,403,{error:'只接受本机请求'});
      const origin = request.headers.origin;
      const uiPort=Number(process.env.DECKWISE_NEXT_UI_PORT??8792);
      if (origin && ![`http://127.0.0.1:${boundPort}`,`http://localhost:${boundPort}`,`http://127.0.0.1:${uiPort}`,`http://localhost:${uiPort}`].includes(origin)) return send(response,403,{error:'Origin 不允许'});
      if (origin) { response.setHeader('access-control-allow-origin',origin); response.setHeader('vary','Origin'); response.setHeader('access-control-allow-methods','GET, POST, OPTIONS'); response.setHeader('access-control-allow-headers','content-type'); }
      response.setHeader('cross-origin-opener-policy','same-origin'); response.setHeader('cross-origin-embedder-policy','require-corp'); response.setHeader('cross-origin-resource-policy','cross-origin');
      if (request.method === 'OPTIONS') return send(response,200,{});
      const url = new URL(request.url,'http://127.0.0.1');
      if (request.method === 'GET' && url.pathname === '/api/desktop/office-surfaces') {
        if (origin || request.headers['sec-fetch-mode']) return send(response,403,{error:'仅供本机桌面应用调用'});
        // GTK can have a different AppArmor profile from the Bun Host.
        const capability=url.searchParams.get('webview');
        desktopWebviewAvailable=capability==='ready'||nativeWebview.testOnlySandboxBypass===true;
        desktopSeen=Date.now();
        response.setHeader('cache-control','no-store');
        return send(response,200,{
          urls:desktopWebviewAvailable?[...officeSurfaces]:[],
          testOnlySandboxBypass:nativeWebview.testOnlySandboxBypass,
        });
      }
      if (request.method === 'GET' && url.pathname === '/classroom-preview') {
        if (!classroomPreviews.has(url.searchParams.get('token'))) return send(response,404,{error:'请从课件打开课堂播放'});
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; media-src blob:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
        });
        response.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>课堂播放</title><link rel="stylesheet" href="/classroom-preview/preview.css"><div id="error" role="alert"></div><div id="root"></div><script type="module" src="/classroom-preview/preview.js"></script></html>');
        return;
      }
      if (request.method === 'GET' && ['/classroom-preview/preview.js','/classroom-preview/preview.css'].includes(url.pathname)) {
        const file = basename(url.pathname);
        const bytes = await readFile(join(root,'.tools/business/classroom-preview',file));
        response.writeHead(200,{'content-type':file.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8'});
        response.end(bytes);
        return;
      }
      if (request.method === 'GET' && url.pathname.startsWith('/courseware-fonts/')) {
        const font = /^\/courseware-fonts\/(fonts\/(?:@[a-z0-9-]+\/)?[a-z0-9-]+\/(?:files\/)?[a-z0-9_-]+\.(css|woff2|woff|ttf))$/i.exec(url.pathname);
        if (!font) return send(response,404,{error:'未找到课件字体'});
        const file = await realpath(join(classroomFontRoot,font[1])).catch(()=>null);
        if (!file || !within(classroomFontRoot,file)) return send(response,404,{error:'未找到课件字体'});
        const bytes = await readFile(file);
        response.writeHead(200,{'content-type':classroomFontTypes.get(font[2].toLowerCase()),'cache-control':'public, max-age=3600'});
        response.end(bytes);
        return;
      }
      const classroomResource = /^\/classroom-preview\/data\/([\da-f-]{36})(?:\/([^/]+))?$/.exec(url.pathname);
      if (request.method === 'GET' && classroomResource) {
        const preview = classroomPreviews.get(classroomResource[1]);
        if (!preview) return send(response,404,{error:'请重新打开课堂播放'});
        response.setHeader('cache-control','no-store');
        response.setHeader('cross-origin-resource-policy','same-origin');
        if (!classroomResource[2]) {
          await preview.assertCurrent();
          return send(response,200,preview.team?{team:preview.team}:preview.fixedBuildId?{fixedBuildId:preview.fixedBuildId}:{classroom:preview.classroom,revision:preview.revision});
        }
        const asset=decodeURIComponent(classroomResource[2]);
        await preview.assertCurrent();
        const bytes=preview.fixedBuildId&&asset==='fixed-package'?preview.readPackage():await preview.readAsset(asset);
        await preview.assertCurrent();
        response.writeHead(200,{'content-type':'application/octet-stream','x-content-type-options':'nosniff'});
        response.end(bytes);
        return;
      }
      if(request.method==='GET'&&url.pathname==='/scene-preview'){
        response.removeHeader('cross-origin-embedder-policy');
        response.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'"});
        response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/scene-preview/preview.css"></head><body style="margin:0"><div id="root"></div><script type="module" src="/scene-preview/preview.js"></script></body></html>');return;
      }
      if(request.method==='GET'&&['/scene-preview/preview.js','/scene-preview/preview.css'].includes(url.pathname)){
        const file=url.pathname.endsWith('.js')?'preview.js':'preview.css';
        const bytes=await readFile(join(root,'.tools/business/scene-preview',file));
        response.writeHead(200,{'content-type':file.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8','cache-control':'no-store'});response.end(bytes);return;
      }
      if (request.method === 'GET' && url.pathname === '/health') return send(response,200,{ok:true,stack:'NSH + Pi Durable',core:await core.call('app.health')});
      if (request.method === 'GET' && url.pathname === '/api/plugin-clipboard') return send(response,200,{operation:clipboard.take()});
      if (request.method === 'GET' && url.pathname === '/api/plugin-events') return send(response,200,{events:plugins.events.splice(0)});
      if (request.method === 'GET' && url.pathname === '/api/fonts') {
        return send(response,200,await listInstalledFonts());
      }
      if (request.method === 'GET' && url.pathname === '/api/bootstrap') {
        const methods = ['settings.get','projects.list','project.groups.list','session.list','providers.list','workspace.get','app.getOnboarding'];
        const results = await Promise.all(methods.map(method => call(method)));
        const data=Object.assign({},...results.slice(1,-1));
        const names=new Map((data.groups??[]).filter(group=>!group.legacy).map(group=>[group.primaryPath,group.name]));
        data.projects=(data.projects??[]).map(project=>({...project,name:sessionSidebar.projects[project.path]?.name??names.get(project.path)??project.name}));
        const managedModelReady=process.env.DECKWISE_NEXT_MODEL_MODE==='faux'||auth.getState().status==='authenticated'||await managedAccessToken().then(()=>true,()=>false);
        const settings = await modelDefaults(results[0]);
        return send(response,200,{settings,hostVersion,hostInstance,desktopUpdates,systemLanguage:Intl.DateTimeFormat().resolvedOptions().locale,...data,managedModelReady,managedSearchSupported:process.env.DECKWISE_NEXT_MODEL_MODE!=='faux',onboarding:results.at(-1),auth:auth.getState(),sessionSort,workPanelWidth,sessionSidebar});
      }
      if (request.method === 'GET' && url.pathname === '/api/billing/balance') {
        return send(response,200,await auth.billingBalance());
      }
      if (request.method === 'GET' && url.pathname === '/api/auth/qr.png') {
        const state = auth.getState(); if (state.status !== 'waitingForScan') throw new Error('请先获取二维码');
        const bytes = await QRCode.toBuffer(state.qrCodeText,{width:256,margin:2}); response.writeHead(200,{'content-type':'image/png','cache-control':'no-store'}); response.end(bytes); return;
      }
      if (request.method === 'GET' && url.pathname === '/api/chat/sidebar-status') return send(response,200,await agents.sidebarStatus());
      if (request.method === 'GET' && ['/api/chat/state','/api/chat/history','/api/workflow'].includes(url.pathname)){
        const scope=creative.authorize(url.searchParams.get('id'));
        if(scope)await creative.check(scope);
      }
      if (request.method === 'GET' && url.pathname === '/api/chat/state') return send(response,200,await chatState(url.searchParams.get('id'),url.searchParams.get('entriesVersion')));
      if (request.method === 'GET' && url.pathname === '/api/chat/history') return send(response,200,await agents.history(url.searchParams.get('id'),{...(url.searchParams.has('before')?{before:Number(url.searchParams.get('before'))}:{}),...(url.searchParams.has('query')?{query:url.searchParams.get('query')}:{}) ,...(url.searchParams.has('searchBefore')?{searchBefore:url.searchParams.get('searchBefore')}:{})}));
      if(request.method==='GET'&&url.pathname==='/presentation.html'){
        await sessionOf(url.searchParams.get('session'));
        response.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
        response.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/presentation/tokens.css"><link rel="stylesheet" href="/presentation/presentation.css"><style>html,body,#root{height:100%;margin:0}body{font-family:system-ui;background:var(--ds-bg-primary);color:var(--ds-text-primary)}button,input,textarea,select{font:inherit}*{box-sizing:border-box}</style><div id="root"></div><script type="module" src="/presentation/presentation.js"></script></html>');return;
      }
      if(request.method==='GET'&&['/presentation/presentation.js','/presentation/presentation.css','/presentation/tokens.css'].includes(url.pathname)){
        response.writeHead(200,{'content-type':url.pathname.endsWith('.js')?'text/javascript':'text/css','cache-control':'no-store'});response.end(await readFile(join(root,'.tools/business',url.pathname.slice(1))));return;
      }
      if (request.method === 'GET' && url.pathname === '/api/workflow') return send(response,200,await agents.workflow(url.searchParams.get('id')));
      if (office && await office.handle(request,response,send)) return;
      if (request.method !== 'POST' || !url.pathname.startsWith('/api/')) return send(response,404,{error:'接口不存在'});
      const input = await body(request,url.pathname==='/api/composer/paste'?180*1024*1024:['/api/chat/input','/api/chat/revise','/api/composer/enhance'].includes(url.pathname)?16*1024*1024:undefined);
      if(adoptionBusy)throw Error('课件正在采用候选或恢复，请稍后重试');
      if(['/api/editor/open','/api/editor/close','/api/canvas/adopt'].includes(url.pathname)||
          (url.pathname==='/api/editor/candidate'&&input.action==='adopt')||
          (url.pathname==='/api/editor/image'&&input.action==='applyCanvas')){adoptionBusy=true;ownsAdoptionFence=true;}
      if(input.sessionId){
        const session=await sessionOf(input.sessionId);
        const reads={
          '/api/teaching':['context','narration-context','history','candidates','review','media-context'],
          '/api/classroom':['open','export','previewAudio','play'],
          '/api/teaching/tts':['models','list','status'],
          '/api/scene':['models','list','status','preview','thumbnail','adoptStatus'],
          '/api/editor/import-narration':[],
          '/api/canvas':['get'],
          '/api/canvas/media':['models','list','status','exportStatus','preview','referencePreview'],
          '/api/canvas/mxapi':['models','list','status','archive','preview'],
          '/api/canvas/video':['models','list','status','archive'],
          '/api/canvas/adopt':[],
        };
        if(session.mode!=='agent'&&reads[url.pathname]&&!reads[url.pathname].includes(input.action))throw Error('只读会话不能修改课件或生成媒体');
      }
      let result;
      switch (url.pathname) {
        case '/api/plugin-clipboard': result={accepted:clipboard.complete(input.id,input.value,input.error)};break;
        case '/api/clipboard-paste': if(typeof input.text!=='string')throw Error('text must be a string');plugins.clipboardHistory.recordText(input.text);result={ok:true};break;
        case '/api/session/sidebar': {
          if(input.id!==undefined){
            if(typeof input.id!=='string')throw Error('任务状态无效');await sessionOf(input.id);
            if(input.key==='readOutcome'){
              if(!Number.isSafeInteger(input.value?.id)||!Number.isSafeInteger(input.value?.conversationId))throw Error('任务结果无效');
              input.value={id:input.value.id,conversationId:input.value.conversationId};
            }else if(!['pinned','archived'].includes(input.key)||typeof input.value!=='boolean')throw Error('任务状态无效');
          }
          else if(input.projectPath!==undefined){
            if(typeof input.projectPath!=='string'||!(await core.call('projects.list')).projects.some(project=>project.path===input.projectPath))throw Error('项目状态无效');
            if(input.key==='name'){if(typeof input.value!=='string'||!input.value.trim()||Array.from(input.value.trim()).length>80)throw Error('项目名称须为 1 到 80 个字符');input.value=input.value.trim();}
            else if(!['collapsed','pinned','archived'].includes(input.key)||typeof input.value!=='boolean')throw Error('项目状态无效');
          }
          else if(input.key!=='showArchived'||typeof input.value!=='boolean')throw Error('任务状态无效');
          const next=sidebarWrites.then(async()=>{if(input.key==='readOutcome'){const current=(await agents.sidebarStatus())[input.id]?.latest;if(!current||input.value.id!==current.id||input.value.conversationId!==current.conversationId)throw Error('任务结果已改变');}const updated=input.id!==undefined?{...sessionSidebar,sessions:{...sessionSidebar.sessions,[input.id]:{...sessionSidebar.sessions[input.id],[input.key]:input.value}}}:input.projectPath!==undefined?{...sessionSidebar,projects:{...sessionSidebar.projects,[input.projectPath]:{...sessionSidebar.projects[input.projectPath],[input.key]:input.value}}}:{...sessionSidebar,showArchived:input.value};const temporary=sidebarPath+'.'+randomUUID()+'.tmp';try{await writeFile(temporary,JSON.stringify(updated),{mode:0o600,flag:'wx'});await rename(temporary,sidebarPath);sessionSidebar=updated;}catch(error){await rm(temporary,{force:true});throw error;}});sidebarWrites=next.catch(()=>{});await next;result=sessionSidebar;break;
        }
        case '/api/work-panel/width': {
          if(!Number.isSafeInteger(input.width)||input.width<1)throw Error('工作面板宽度无效');
          const width=input.width;const next=widthWrites.then(async()=>{const temporary=widthPath+'.'+randomUUID()+'.tmp';try{await writeFile(temporary,JSON.stringify({width}),{mode:0o600,flag:'wx'});await rename(temporary,widthPath);workPanelWidth=width;}catch(error){await rm(temporary,{force:true});throw error;}});widthWrites=next.catch(()=>{});await next;result={width};break;
        }
        case '/api/session/sort': {
          if(!sortValues.includes(input.sort))throw Error('任务排序无效');
          const sort=input.sort;const next=sortWrites.then(async()=>{const temporary=sortPath+'.'+randomUUID()+'.tmp';try{await writeFile(temporary,JSON.stringify({sort}),{mode:0o600,flag:'wx'});await rename(temporary,sortPath);sessionSort=sort;}catch(error){await rm(temporary,{force:true});throw error;}});sortWrites=next.catch(()=>{});await next;result={sort};break;
        }
        case '/api/rpc': result = await call(input.method,input.params); break;
        case '/api/project/pick-folders': result=await folderPicker.pick(input);break;
        case '/api/project/pick-folders/start': result=folderPicker.start(input);break;
        case '/api/project/pick-folders/status': result=folderPicker.status(input.requestId);break;
        case '/api/project/create': {
          const source=input.source??'empty';
          if(!['empty','local','git'].includes(source))throw Error('项目来源无效');
          const clone=source==='git'&&typeof input.url==='string'?domain.parseGitCloneUrl(input.url):null;
          if(source==='git'&&!clone)throw Error('请输入有效的 Git 仓库地址');
          const name=(typeof input.name==='string'?input.name.trim():'')||clone?.name;
          if(!name||Array.from(name).length>80||/[\\/\x00]/.test(name)||['.','..'].includes(name))throw Error('项目名无效');
          if(source==='empty'){
            if(process.platform==='win32'&&(/[<>:"|?*\x01-\x1f]/.test(name)||/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *\./i.test(name)))throw Error('项目名称含有 Windows 不支持的字符或保留名称');
            const path=join(directory,'projects',`${name}-${randomUUID().slice(0,8)}`);
            await mkdir(path,{recursive:true});
            result=await core.call('projects.create',{path});
          }else{
            if(source==='local'&&(!Array.isArray(input.folders)||!input.folders.length||input.folders.length>20))throw Error('请选择 1 到 20 个文件夹');
            const folders=source==='local'?await Promise.all(input.folders.map(path=>selectedPath(path,pickedFolders))):
              [await domain.cloneGitRepository({url:clone.url,parentPath:await selectedPath(input.parentPath,cloneParents)})];
            const {group}=await core.call('project.group.create',{name,folders});
            await syncProjectRoots(folders);
            for(const folder of folders)pickedFolders.delete(folder);
            if(source==='git')cloneParents.delete(input.parentPath);
            const {projects}=await core.call('projects.list');
            result={group,project:{...projects.find(project=>project.path===group.primaryPath),path:group.primaryPath,name}};
          }
          await core.call('workspace.set',{path:result.project.path});break;
        }
        case '/api/project/open': {
          const path=await selectedPath(input.path,pickedFolders);if(!(await stat(path)).isDirectory())throw Error('请选择文件夹');
          const {projects}=await core.call('projects.list');
          if(!projects.some(project=>projectPathKey(project.path)===projectPathKey(path)))await core.call('projects.create',{path});
          await syncProjectRoots([path]);pickedFolders.delete(path);
          result=await core.call('workspace.set',{path});break;
        }
        case '/api/courseware/script/pick/start': result=scriptPicker.start();break;
        case '/api/courseware/script/pick/status': result=scriptPicker.status(input.requestId);break;
        case '/api/session/create': {
          if(input.scriptPages!==undefined && (input.conversationOnly || input.storyFirst || !['plain','scene'].includes(input.taskType) || !domain.isGenerationScript(input.scriptPages)))
            throw Error('逐页讲解词仅适用于普通 PPT 和场景课件，请检查正文分页');
          const projectPath = await localPath(input.projectPath);
          const useDefault=input.providerId===undefined||input.providerId==='default';
          const stored=await core.call('settings.get');
          const settings=useDefault?await modelDefaults(stored):stored;
          const providerId=useDefault?settings.defaultProviderId:input.providerId||null,modelId=input.modelId||(useDefault?settings.defaultModelId:null);
          const mode=input.mode??settings.defaultMode;
          result = await core.call('session.create',{title:input.title || '新建任务',mode:['agent','chat','plan','goal'].includes(mode)?mode:'agent',permissionMode:input.permissionMode??settings.defaultPermissionMode??'auto',projectPath,providerId,modelId});
          result=await core.call('session.configure',{id:result.session.id,mode:result.session.mode,providerId,modelId,...(input.thinkingLevel!==undefined?{thinkingLevel:input.thinkingLevel}:{}),permissionMode:input.permissionMode??settings.defaultPermissionMode??'inherit'});
          if(input.activateWorkspace!==false)await core.call('workspace.set',{path:projectPath});
          if(!input.conversationOnly){
            const {task}=await core.call('courseware.task.set',{
              sessionId:result.session.id,taskType:input.taskType??'scene',educationContext:input.educationContext??{},
              storyFirst:input.taskType!=='import'&&input.storyFirst===true,scriptPages:input.scriptPages,
              ...(input.creation?{creation:{...input.creation,usesDefaultModel:useDefault}}:{}),
            });
            result.session.taskType=task.taskType;
          }
          break;
        }
        case '/api/composer/visual-settings': {
          if (input.action === 'attach') await sessionOf(input.sessionId);
          result = await visualLibrary(auth, directory, input.sessionId, input);
          break;
        }
        case '/api/composer/classify': result={items:await classifyComposerDrop(input.uris)};break;
        case '/api/composer/files': {
          const path=await localPath(input.projectPath);if(!(await stat(path)).isDirectory())throw Error('请选择项目文件夹');
          if(input.sessionId&&projectPathKey((await sessionOf(input.sessionId)).projectPath)!==projectPathKey(path))throw Error('工作区与会话不匹配');
          result=await domain.getWorkspaceFileIndex(path);break;
        }
        case '/api/composer/skills': {
          const projectPath=input.projectPath?await localPath(input.projectPath):undefined;if(projectPath&&!(await stat(projectPath)).isDirectory())throw Error('请选择项目文件夹');
          if(input.sessionId&&projectPathKey((await sessionOf(input.sessionId)).projectPath||undefined)!==projectPathKey(projectPath))throw Error('工作区与会话不匹配');
          const [active,loaded]=await Promise.all([core.call('skills.active',{projectPath}),loadComposerTemplates(projectPath)]);result={skills:mergeBuiltinSkills(active.skills??[],projectPath).map(({id,name,description})=>({id,name,description})),templates:loaded.templates.map(({name,description,argumentHint})=>({id:name,name,description,argumentHint,kind:'template'})),commands:plugins.runtime.getCommands().filter(command=>plugins.active(command.pluginId,projectPath)).map(({id,title,category})=>({id,name:title,description:category,kind:'plugin'}))};break;
        }
        case '/api/composer/drop': await sessionOf(input.sessionId);result=await picker.drop(input.sessionId,input.uris);break;
        case '/api/composer/paste': await sessionOf(input.sessionId);result=await pasteComposerFiles(directory,input.sessionId,input.files);await recordPastedImages(plugins.clipboardHistory,input.files);break;
        case '/api/composer/pick': result=await picker.pick();break;
        case '/api/composer/pick/start': result=picker.start();break;
        case '/api/composer/pick/status': result=picker.status(input.requestId);break;
        case '/api/chat/resolve-file': result=await resolveFilePreview(await fileSession(input.sessionId),input.path);break;
        case '/api/attachments/preview': {
          const session=await fileSession(input.sessionId);
          result=await previewAttachment(directory,session,input,input.officeViewer===true?async(target,extension)=>{
            const view=await openAttachmentOffice(target,extension,async()=>resolveAttachment(directory,await fileSession(session.id),input.path));
            if(documentViews.size>=16){const oldest=documentViews.keys().next().value;documentViews.get(oldest).close();documentViews.delete(oldest);}
            documentViews.set(view.token,view);return {kind:view.kind,size:view.size,url:view.url,token:view.token};
          }:undefined);break;
        }
        case '/api/attachments/preview/close': {
          documentViews.get(input.token)?.close();documentViews.delete(input.token);result={ok:true};break;
        }
        case '/api/attachments/open': await openFile(await resolveAttachment(directory,await fileSession(input.sessionId),input.path));result={ok:true};break;
        case '/api/composer/import': await sessionOf(input.sessionId);result=await picker.import(input.sessionId,input.token);break;
        case '/api/speech/transcribe': result=await transcribeAttachment(core,directory,await fileSession(input.sessionId),input.path);break;
        case '/api/speech/synthesize': result=await synthesizeSpeech(core,directory,await fileSession(input.sessionId),input.text);break;
        case '/api/composer/enhance': {
          const video=input.purpose==='video';
          if(typeof input.draft!=='string'||!input.draft.trim()||input.draft.length>(video?4000:2000000)||input.draft.trim().startsWith('/'))throw Error('请输入需要优化的草稿');
          const session=input.sessionId?await sessionOf(input.sessionId):{};
          const settings=await modelDefaults(await core.call('settings.get'));
          const binding={...session,providerId:input.providerId===undefined?session.providerId??settings.defaultProviderId:input.providerId,modelId:input.modelId===undefined?session.modelId??settings.defaultModelId:input.modelId};
          const selected=await resolveModels(core,auth,binding);
          if(!selected.model)throw Object.assign(Error('模拟模型不执行提示词优化'),{code:'PROMPT_ENHANCEMENT_UNAVAILABLE'});
          if(!await selected.isReady())throw Object.assign(Error('请先配置可用模型'),{code:'MODEL_NOT_CONFIGURED'});
          const response=await selected.models.complete(selected.model,{systemPrompt:video?VIDEO_PROMPT_ENHANCEMENT_SYSTEM_PROMPT:PROMPT_ENHANCEMENT_SYSTEM_PROMPT,messages:[{role:'user',content:PROMPT_ENHANCEMENT_USER_PREFIX+input.draft,timestamp:Date.now()}]},{maxTokens:4096});
          if(['error','aborted'].includes(response.stopReason))throw Object.assign(Error(response.errorMessage??'提示词优化失败'),{code:'PROMPT_ENHANCEMENT_FAILED'});
          const enhancedDraft=response.content.filter(part=>part.type==='text').map(part=>part.text).join('').trim();
          if(!enhancedDraft)throw Object.assign(Error('模型没有返回优化结果'),{code:'PROMPT_ENHANCEMENT_EMPTY'});
          if(video){
            const references=text=>(text.match(/@(?:图片|视频|音频)[0-9]+/gu)??[]).sort().join(' ');
            if(enhancedDraft.length>4000)throw Error('优化结果超过 4000 字，请缩短提示词后重试');
            if(references(enhancedDraft)!==references(input.draft))throw Error('优化结果改动了素材引用，请重试');
          }
          result={enhancedDraft};break;
        }
        case '/api/chat/input': await sessionOf(input.sessionId); result = await agents.submit(input.sessionId,input); break;
        case '/api/chat/answer': await sessionOf(input.sessionId); result=await agents.answer(input.sessionId,input);break;
        case '/api/chat/revise': result=await agents.revise(input.sessionId,input);break;
        case '/api/chat/fork': result=await agents.fork(input.sessionId,input);break;
        case '/api/chat/queue': await sessionOf(input.sessionId); result=await agents.queueAction(input.sessionId,input); break;
        case '/api/chat/stop': result = await agents.abort(input.sessionId); break;
        case '/api/chat/candidate-status': {
          await sessionOf(input.sessionId);
          if(!Array.isArray(input.candidates)||input.candidates.length>100||input.candidates.some(item=>!item||typeof item!=='object'||!['candidateId','projectId'].every(key=>typeof item[key]==='string'&&/^[\w.-]{1,128}$/.test(item[key]))))throw Error('候选列表无效');
          const candidates=[];
          for(const item of input.candidates){try{const candidate=await core.call('courseware.sourceCandidate.get',{sessionId:input.sessionId,projectId:item.projectId,candidateId:item.candidateId});if(candidate.candidateId===item.candidateId&&candidate.projectId===item.projectId)candidates.push({candidateId:item.candidateId,status:candidate.status});}catch(error){if(error.data?.errorCode!=='COURSEWARE_NOT_FOUND')throw error;}}
          result={candidates};break;
        }
        case '/api/permissions/resolve': result=await agents.permissions.resolve(input.sessionId,input.requestId,input.decision);break;
        case '/api/chat/compact': result={taskId:await (await agents.get(input.sessionId)).conversation.compact(input.instructions,(await import('@earendil-works/chord/context')).BACKGROUND_CONTEXT)};break;
        case '/api/chat/compact/status': {
          if(!Number.isSafeInteger(input.taskId)||input.taskId<=0)throw Error('压缩任务编号无效');
          const state=await agents.get(input.sessionId),task=await state.harness.getTask(input.taskId,(await import('@earendil-works/chord/context')).BACKGROUND_CONTEXT);
          if(!task||task.kind!=='pi.compaction'||task.conversationId!==state.conversation.id)throw Error('压缩任务不存在或不属于当前会话');
          if(task.state.status!=='terminal')result={status:'running'};
          else {const outcome=task.state.outcome;result=outcome.status==='completed'?{status:'completed',compacted:!!(outcome.result?.entryId||outcome.result?.submissionId)}:{status:outcome.status,error:outcome.error?.message??outcome.reason??'压缩未完成'};}
          break;
        }
        case '/api/plan/approve': {
          const state = await agents.get(input.sessionId);
          const conversation = state.conversation;
          const host = agents.visualHost(input.sessionId, state);
          result = await domain.approveSceneCourseDraft(host, {sessionId:input.sessionId, sha256:input.sha256}, async (sessionId, ids) => {
            await domain.resolveChatSettingImages(directory, host, sessionId, ids, () => {
              if (state.conversation !== conversation) throw Error('课件会话版本已改变');
            });
          }, state.workflow.checkPresentationCounts);
          break;
        }
        case '/api/scene/layer-models':
          result=(await auth.coursewareMedia.getLayerModels()).map(({model,displayName})=>({model,displayName}));
          break;
        case '/api/scene/master-models':
          result=(await auth.coursewareMedia.getImageModels()).map(({model,displayName})=>({model,displayName}));
          break;
        case '/api/scene': {
          const state = await agents.get(input.sessionId);
          if(input.action==='adoptStart'||input.action==='adoptStatus'){
            const {requestId,...args}=input.args??{};
            if(typeof requestId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(requestId))throw Error('图片确认请求无效');
            const key=input.sessionId+':'+requestId;
            let job=sceneAdoptions.get(key);
            if(input.action==='adoptStart'){
              const signature=JSON.stringify(args);
              if(job&&job.signature!==signature)throw Error('图片确认请求内容已改变');
              if(!job){
                for(const [oldKey,old]of sceneAdoptions)if(!old.pending&&sceneAdoptions.size>=128)sceneAdoptions.delete(oldKey);
                if(sceneAdoptions.size>=128)throw Error('图片确认任务过多，请稍后重试');
                job={signature,pending:true};sceneAdoptions.set(key,job);
                void state.images.adopt({sessionId:input.sessionId,...args}).then(
                  value=>{job.result=value;job.pending=false;},
                  error=>{job.error=error instanceof Error?error.message:String(error);job.code=error?.code;job.pending=false;});
              }
              result={requestId};
            }else{
              if(!job)throw Error('图片确认请求已失效，请刷新图片状态');
              if(job.error)throw Object.assign(Error(job.error),{code:job.code});
              result=job.pending?{pending:true}:{pending:false,result:job.result};
            }
            break;
          }
          if(input.action==='background'){
            const {planSha256,pageId}=input.args??{};
            if(!/^scene-\d{3}$/u.test(pageId))throw Error('无效目标页');
            const history=await state.sceneBackgrounds.get(planSha256);
            if(!history[pageId]?.length){result={selected:null,canUndo:false};break;}
            const scope={sessionId:input.sessionId};
            const rowsForPage=(await state.images.list(scope)).filter(row=>row.current&&row.selected&&row.asset&&row.planSha256===planSha256&&row.pageId===pageId);
            const selected=state.sceneBackgrounds.selected(history,planSha256,rowsForPage)[pageId];
            if(!selected){result={selected:null,canUndo:false};break;}
            const image=await state.sceneBackgrounds.image(selected.id);
            const base=rowsForPage.find(row=>row.target.kind==='cleanPlate')?.asset;
            const layers=rowsForPage.filter(row=>row.target.kind==='layer'&&row.asset.normalizedBoundingBox);
            const preview=await sceneBackgroundPreview(image.bytes,base,layers,async intentId=>{
              const layer=await state.images.preview({...scope,intentId});
              if(!layer.image.current||!layer.image.selected)throw Error('场景图层已变化，请刷新');
              return Buffer.from(layer.dataUrl.split(',')[1],'base64');
            });
            result={selected,canUndo:true,preview};
            break;
          }
          if(input.action==='undoBackground'){
            if((await agents.state(input.sessionId)).busy)throw Error('请先等待当前任务完成');
            const {planSha256,pageId,expected}=input.args??{};
            result=await state.changeSceneBackground({planSha256,pageId,expected},()=>!state.busy);
            break;
          }
          if(input.action==='thumbnail'){
            const {image,dataUrl}=await state.images.preview({sessionId:input.sessionId,intentId:input.args?.intentId});
            result={intentId:image.intentId,sha256:image.asset.sha256,dataUrl:await imageThumbnail(dataUrl)};
            break;
          }
          if (!['models','list','prepare','quote','submitConfirmed','status','archive','adopt','retry','fallback','preview'].includes(input.action) || typeof state.images[input.action] !== 'function') throw new Error('图片操作无效');
          result = await state.images[input.action]({sessionId:input.sessionId,...input.args}); break;
        }
        case '/api/teaching': {
          const state=await agents.get(input.sessionId);
          if(input.action==='context'){
            const id=input.sessionId;
            if(!teachingReads.has(id)){
              const read=state.narration.withSaved(id,undefined,async saved=>({project:saved.project}),true);
              teachingReads.set(id,read);
            }
            const read=teachingReads.get(id);
            try{result=await read;}finally{if(teachingReads.get(id)===read)teachingReads.delete(id);}
          }
          else if(['write','write-narration','restore-history','lock','confirm','history','candidates'].includes(input.action)) result=await state.narration.withSaved(input.sessionId,undefined,async saved=>{
            if(input.action==='history'){
              const history=await core.call('courseware.teachingHistory.list',{sessionId:input.sessionId,jobId:saved.jobId});
              if(!domain.isCoursewareTeachingHistory(history)||history.entries.some(entry=>saved.project.pages.some(page=>page.pageId===entry.pageId)))throw Error('教学历史无效');
              return history;
            }
            if(input.action==='candidates'){
              const ids=new Set();const collect=value=>{if(!value||typeof value!=='object')return;if(typeof value.candidateId==='string')ids.add(value.candidateId);for(const item of Object.values(value))collect(item);};
              for(const entry of (await agents.state(input.sessionId)).entries)try{collect(JSON.parse(entry.text));}catch{}
              const candidates=[];for(const candidateId of [...ids].slice(-100))try{candidates.push(await core.call('courseware.narrationCandidate.get',{sessionId:input.sessionId,projectId:saved.project.projectId,candidateId}));}catch{}
              return {candidates};
            }
            const session=await sessionOf(input.sessionId);if(session.mode!=='agent')throw Error('只读会话不能修改教学');
            const {pageId,expectedTeachingRevision,expectedSourceRevision,actions,locked,edits}=input.args??{};
            if(saved.project.source.revision!==expectedSourceRevision||saved.project.teachingRevision!==expectedTeachingRevision)throw Error('教学版本已改变，请刷新后编辑');
            const identity={projectId:saved.project.projectId,pageId,expectedSourceRevision,expectedTeachingRevision};
            let nextActions=actions;
            if(input.action==='restore-history'){
              const history=await core.call('courseware.teachingHistory.list',{sessionId:input.sessionId,jobId:saved.jobId});
              if(!domain.isCoursewareTeachingHistory(history))throw Error('教学历史无效');
              nextActions=restoreTeachingHistory(saved.project,history,pageId,input.args.historyPageId,input.args.historyRevision);
            }
            if(input.action==='write-narration'){
              const page=saved.project.pages.find(page=>page.pageId===pageId);
              if(!page||page.locked||!edits||typeof edits!=='object'||Array.isArray(edits))throw Error('讲解页面不可编辑');
              const speeches=page.actions.filter(action=>action.type==='speech');
              const keys=speeches.length?speeches.map(action=>action.id):['new'];
              if(Object.keys(edits).length!==keys.length||keys.some(key=>!Object.hasOwn(edits,key)||typeof edits[key]!=='string'||!edits[key].trim()||edits[key].length>32000))throw Error('讲解内容无效');
              nextActions=speeches.length?page.actions.map(action=>action.type==='speech'?domain.replaceNarrationText(action,edits[action.id]):action):[...page.actions,{id:randomUUID(),type:'speech',text:edits.new,source:'external'}];
            }
            const method=input.action==='lock'?'courseware.teaching.setLock':input.action==='confirm'?'courseware.teaching.confirm':'courseware.teaching.write';
            return core.call(method,['write','write-narration','restore-history'].includes(input.action)?{sessionId:input.sessionId,write:{...identity,actions:nextActions}}:{sessionId:input.sessionId,...identity,...(input.action==='lock'?{locked}:{})});
          });
          else if(input.action==='narration') result=await state.narration.execute(input.sessionId,'courseware_narration_propose',input.args,()=>true);
          else if(input.action==='narration-context') result=await state.narration.execute(input.sessionId,'courseware_narration_context',input.args??{},()=>true);
          else if(input.action==='review') result=await state.narration.review({...input.args,sessionId:input.sessionId});
          else if(input.action==='decide') result=await state.narration.decide(input.args);
          else if(input.action==='media-context') result=await state.workflow.execute(input.sessionId,'courseware_media_context',{},()=>true);
          else if(input.action==='content-review') result=await state.workflow.contentReview(input.args??{},()=>true);
          else if(input.action==='question-audio') result=await state.workflow.execute(input.sessionId,'courseware_question_audio_prepare',{},()=>true);
          else if(input.action==='media-prepare') result=await state.workflow.media.execute(input.sessionId,'courseware_media_prepare',input.args,()=>true);
          else if(input.action==='media-refresh') result=await state.workflow.media.execute(input.sessionId,'courseware_media_refresh',input.args,()=>true);
          else throw new Error('无效教学操作');
          break;
        }
        case '/api/teaching/tts': {
          const state=await agents.get(input.sessionId);state.savedTts??=new Map();
          if(!['models','prepare','list','quote','submitConfirmed','status','archive','adopt'].includes(input.action))throw Error('无效语音操作');
          result=await state.narration.withSaved(input.sessionId,undefined,async saved=>{
            const {pageNumber,expectedTeachingRevision,...args}=input.args??{};
            if(expectedTeachingRevision!==saved.project.teachingRevision)throw Error('教学版本已改变，请刷新');
            const bound=domain.savedMediaPage(saved,input.sessionId,pageNumber);let entry=state.savedTts.get(pageNumber);
            if(!entry){entry={};entry.service=new domain.CoursewareTtsCoordinator({ttsContext:args=>entry.bound.ttsContext(args)},auth,bytes=>agents.decodeAudio(bytes));state.savedTts.set(pageNumber,entry);}
            entry.bound=bound;
            return entry.service[input.action]({...bound.input(),...args});
          });break;
        }
        case '/api/classroom': {
          const state=await agents.get(input.sessionId);
          if (input.action === 'play') {
            const preview = await state.classroom.preview({ ...input.args, sessionId: input.sessionId });
            result={...previewUrl(preview),nativeWebview};
            break;
          }
          if(input.action==='initialize'){
            const session=await sessionOf(input.sessionId);
            result=await state.narration.withSaved(input.sessionId,undefined,saved=>domain.refreshNativeMaicClassroom({host:core,sessionId:input.sessionId,projectId:saved.project.projectId,jobId:saved.jobId,workspace:session.projectPath,sourceBytes:saved.bytes,initialize:true,assertCurrent:saved.check}));break;
          }
          if (!['open','create','write','image','reference','export','previewAudio'].includes(input.action)) throw new Error('无效课堂操作');
          const args={...input.args,sessionId:input.sessionId};
          if(input.action==='image'&&Object.hasOwn(args,'pickerToken')){
            args.dataUrl=await picker.readImage(args.pickerToken);
            delete args.pickerToken;
          }
          result=input.action==='write'?await state.classroom.write(args,true):await state.classroom[input.action](args);
          if (result.classroom) {
            const { task } = await core.call('courseware.task.get', { sessionId: input.sessionId });
            result.deliveryAvailable = !!(task?.canonicalProjectId || task?.generatedPath || task?.importPath);
          }
          if(input.action==='export'){
            const session=await sessionOf(input.sessionId);const path=join(session.projectPath,'.deckwise-ppt/exports',result.fileName);await mkdir(dirname(path),{recursive:true});await writeFile(path,Buffer.from(result.bytes),{mode:0o600});result={path,fileName:result.fileName};
          }else if(input.action==='previewAudio')result={dataUrl:`data:${result.mimeType};base64,${Buffer.from(result.bytes).toString('base64')}`};
          break;
        }
        case '/api/classroom/fixed': {
          if(!input.sessionId)throw Error('需要选择课件任务');
          const value=await fixed(input);
          result=input.action==='play'?{...previewUrl(value),nativeWebview}:value;
          break;
        }
        case '/api/classroom/delivery': result=await delivery.execute(input);break;
        case '/api/team/online': {
          if(input.action==='open')result={...await teamOnline.open(input.projectId),nativeWebview};
          else if(input.action==='close'){teamOnline.close(input.token);result={closed:true};}
          else throw Error('无效在线课件操作');
          break;
        }
        case '/api/team/groups': {
          result=await auth.coursewareMedia.coursewareGroups(input);
          break;
        }
        case '/api/team/courseware-assignment': result=await assignTeam(input);break;
        case '/api/team': {
          const principal=auth.getCoursewarePrincipal();
          if(input.action==='list')result={projects:await auth.coursewareMedia.getTeamProjects()};
          else if(input.action==='play'){
            if(!['shared','formal'].includes(input.channel))throw Error('无效团队课件频道');
            const playback=await auth.coursewareMedia.getTeamFixedPlayback(input.projectId,input.channel);
            principal.assertCurrent();
            const {buildId,snapshotId,packageSha256}=playback.pointer;
            const {build,manifestSha256,expiresAt,files}=playback.fixedBuild;
            result=previewUrl({team:{expected:{buildId,snapshotId,packageSha256},
              selection:{build,manifestSha256,expiresAt,files:files.map(({file})=>({file,downloadUrl:''}))}},
              assertCurrent:()=>principal.assertCurrent(),readAsset:path=>auth.coursewareMedia.downloadTeamFixedFile(playback,path)});
          }
          else if(input.action==='members')result={members:await auth.coursewareMedia.getTeamMembers(input.projectId)};
          else if(input.action==='create'){
            if(input.title!==undefined&&typeof input.title!=='string')throw Error('课件名称无效');
            result={projectId:await auth.coursewareMedia.createTeamProject(input.title)};
          }
          else if(input.action==='search'){
            if(typeof input.query!=='string')throw Error('成员搜索词无效');
            result={members:await auth.coursewareMedia.searchTeamMember(input.projectId,input.query)};
          }
          else if(input.action==='grant'){await auth.coursewareMedia.grantTeamMember(input.projectId,input.userId,input.role);result={saved:true};}
          else if(input.action==='revoke'){await auth.coursewareMedia.revokeTeamMember(input.projectId,input.userId);result={removed:true};}
          else throw new Error('无效团队操作');
          principal.assertCurrent();
          break;
        }
        case '/api/plugin-views': {
          const session=await sessionOf(input.sessionId);
          await plugins.refresh(false,session.projectPath);
          result=input.action==='list'?{views:plugins.views(session.projectPath)}
            :input.action==='open'?await plugins.openView(input.pluginId,input.viewId,session.projectPath,session.id):null;
          if(!result)throw Error('插件视图请求无效');
          break;
        }
        case '/api/plugin-panel/close': {
          if(typeof input.pluginId!=='string'||typeof input.url!=='string'||!input.url)throw Error('插件面板请求无效');
          plugins.closePluginPanels(input.pluginId,input.url);result={closed:true};break;
        }
        case '/api/plugins': {
          const workspace=input.projectPath?await localPath(input.projectPath):undefined;
          plugins.setWorkspace(workspace??null);const current=await plugins.refresh(input.action!=='command');
          result=input.action==='command'?await plugins.command(input.id,workspace):current;break;
        }
        case '/api/creative/creative-save/start': {
          const scope=creative.authorize(input.sessionId,true);
          result=creativeSave.start(input);
          creativeSaveOwner={principal:scope.principal.key,sessionId:input.sessionId,requestId:result.requestId};
          break;
        }
        case '/api/creative/creative-save/status': {
          if(!creativeSaveOwner||input.requestId!==creativeSaveOwner.requestId||auth.getCoursewarePrincipal().key!==creativeSaveOwner.principal)
            throw Error('作品保存请求已失效');
          await creative.check(creative.authorize(creativeSaveOwner.sessionId,true));
          result=creativeSave.status(input.requestId);break;
        }
        case '/api/creative': {
          if(input.action==='list'){result={sessions:await creative.list()};break;}
          if(input.action==='create'){
            result=await creative.create(input,await modelDefaults(await core.call('settings.get')));
            break;
          }
          const id=input.sessionId;
          const scope=creative.authorize(id,true);
          const chatId=await creative.chat(id,!['send','draft'].includes(input.action));
          if(input.action==='history'){
            result={rounds:creative.rounds(id,input.before),...(input.chatBefore?await agents.history(chatId,{before:input.chatBefore}):{})};
          }else if(input.action==='open'||input.action==='state'){
            const state=await agents.state(chatId);
            if(!state.busy)creative.resume(id);
            result={rounds:creative.rounds(id),draft:creative.draft(id),busy:state.busy,
              entries:state.entries.filter(entry=>['user','assistant'].includes(entry.role)),chatBefore:state.before};
          }else if(input.action==='draft'){
            result=creative.draft(id,input.draft);
          }else if(input.action==='send'){
            const {text,prompt,mode,model,source,natural,durationSeconds,ratio,instrumental,lyrics,extendVideo,editVideo,
              imageParameters,resolution,frameRoles,videoOptionsSelected,count,agentSettings,agentModel}=input;
            if(mode==='agent'&&(natural!==true||count!==undefined||agentModel!=null&&
                (!agentModel||typeof agentModel.providerId!=='string'||typeof agentModel.modelId!=='string'||!agentModel.modelId.trim()||agentModel.modelId.length>256)))
              throw Error('无效的 Agent 设置');
            if(extendVideo&&(mode!=='video'||!source||natural))throw Error('续长需要指定原视频');
            if(editVideo&&(mode!=='video'||!source||natural||extendVideo))throw Error('编辑需要指定原视频');
            const references=(input.references??[]).map(({assetId,revision,kind,label,durationMs,number,role})=>({assetId,revision,kind,label,durationMs,number,role}));
            const snapshot={text,prompt,mode,model,source,natural,durationSeconds,ratio,instrumental,lyrics,extendVideo,editVideo,
              imageParameters,resolution,frameRoles,videoOptionsSelected,references,
              ...(mode==='agent'?{agentSettings,agentModel}:{})};
            const proposal={kind:mode,source,action:extendVideo?'extend':source?'edit':'new'};
            if(count!==undefined&&count!==1){
              await creative.generateBatch(id,input.requestId,snapshot,count,proposal);
              result={ok:true};
            }else{
              creative.remember(id,input.requestId,snapshot);
              if(natural){
                const binding=mode==='agent'?agentModel:null;
                const state=await agents.get(chatId);
                if(mode==='agent'||state.creativeAgentModel){
                  let next=binding;
                  if(!next){
                    const defaults=await modelDefaults(await core.call('settings.get'));
                    next={providerId:defaults.defaultProviderId,modelId:defaults.defaultModelId};
                  }
                  if(binding&&binding.providerId!==managedProviderId){
                    const {provider}=await core.call('providers.get',{id:binding.providerId});
                    if(!provider?.enabled)throw Error('所选对话模型的服务商不可用');
                  }
                  scope.principal.assertCurrent();
                  if(state.session.providerId!==next.providerId||state.session.modelId!==next.modelId)
                    await state.configure({...state.session,...next,thinkingLevel:'off'});
                  state.creativeAgentModel=mode==='agent';
                }
                scope.principal.assertCurrent();
                result=await agents.submit(chatId,{text,requestId:input.requestId,creativeRequestId:input.requestId});
              }else result=await creative.generate(id,input.requestId,proposal);
            }
          }else if(input.action==='image-jobs'){
            result=await creative.imageJobs(id,input.keys);
          }else if(input.action==='thumbnail'){
            if(creative.round(id,input.key)?.order?.kind!=='image')throw Error('找不到所选图片');
            const image=await creative.archivedImage(id,input.key);
            if(!image.asset)throw Error('图片尚未完成');
            const owner=await agents.get(id);
            const {dataUrl}=await owner.canvasImages.preview({sessionId:id,intentId:input.key});
            const decoded=await domain.nativeImage.createFromBuffer(Buffer.from(dataUrl.split(',',2)[1],'base64'));
            const size=decoded.getSize();
            const width=Math.min(size.width,640);
            const thumb=decoded.resize({width,height:Math.max(1,Math.round(width*size.height/size.width))});
            result={dataUrl:'data:image/png;base64,'+thumb.toPNG().toString('base64')};
          }else if(input.action==='image'){
            if(creative.round(id,input.key)?.order?.kind!=='image')throw Error('找不到所选图片');
            result=await creative.archivedImage(id,input.key);
          }else if(input.action==='targets'){
            const scope=creative.authorize(id,true);
            const {sessions}=await core.call('session.list');
            const targets=await Promise.all(creative.projectList(sessions).filter(session=>session.mode==='agent').map(async session=>{
              const target=await backgroundCourseware.target(session.id).catch(()=>null);
              if(!target)return null;
              if(scope.team&&(await core.call('courseware.mediaRelay.scope',{sessionId:session.id})).teamProjectId!==scope.team)return null;
              if(['video','music'].includes(input.kind)){
                const accepts=await backgroundCourseware.supportsEmbeddedMedia(target,await domain.readLiveSource(target.workspace,target.source)).catch(()=>false);
                if(!accepts)return null;
              }
              return {id:session.id,title:session.title};
            }));
            scope.principal.assertCurrent();
            result={targets:targets.filter(Boolean)};
          }else if(input.action==='target'){
            result=await creativeTarget(id,input.targetId);
          }else if(input.action==='adopt-start'){
            const scope=creative.authorize(id,true);
            result=creativeAdopt.start(input);
            creativeAdoptOwner={principal:scope.principal.key,sessionId:id,requestId:result.requestId};
          }else if(input.action==='adopt-status'){
            const scope=creative.authorize(id,true);
            if(!creativeAdoptOwner||id!==creativeAdoptOwner.sessionId||input.requestId!==creativeAdoptOwner.requestId||
                scope.principal.key!==creativeAdoptOwner.principal)throw Error('作品采用请求已失效');
            result=creativeAdopt.status(input.requestId);
          }else if(input.action==='choose'){
            result=await creative.choose(id,input.key,input.number);
          }else if(input.action==='retry'){
            const round=creative.round(id,input.key);
            if(!round?.proposal)throw Error('找不到本轮生成要求');
            if(round.order?.submitted)result=round.order;
            else{
              if(!round.error||round.errorCode)throw Error(round.error??'订单正在处理，请稍后查询');
              result=await creative.generate(id,input.key,JSON.parse(round.proposal));
            }
          }else throw Error('无效创作操作');
          break;
        }
        case '/api/canvas/chat': {
          const {sessionId, action} = input;
          await sessionOf(sessionId);
          if (action === 'draft') {
            result = await core.call('courseware.mediaCanvas.chat.draft', {sessionId, draft: input.draft});
            break;
          }
          if (!['open', 'state', 'send', 'stop', 'history'].includes(action)) throw Error('无效画布对话操作');
          const chat = await core.call('courseware.mediaCanvas.chat.open', {sessionId});
          if (action === 'open') result = chat;
          if (action === 'state') {
            const state = await agents.state(chat.id);
            result = {entries: state.entries.filter(entry => ['user', 'assistant'].includes(entry.role)), busy: state.busy, failure: state.failure, before: state.before};
          }
          if (action === 'history') {
            const page = await agents.history(chat.id, {before: Number(input.before)});
            result = {entries: page.entries.filter(entry => ['user', 'assistant'].includes(entry.role)), before: page.before};
          }
          if (action === 'stop') result = await agents.abort(chat.id);
          if (action === 'send') {
            result = await agents.submit(chat.id, {text: input.text, requestId: input.requestId});
          }
          break;
        }
        case '/api/canvas/adopt': {
          const {sessionId,key,kind,page,editGeneration}=input;
          if(input.sourceSessionId&&input.sourceSessionId!==sessionId)throw Error('请从创作页选择作品和目标课件');
          if (!['music','video'].includes(kind)||!Number.isSafeInteger(page)||page<1)
            throw Error('无效的素材采用请求');
          const editor=office, principal=auth.getCoursewarePrincipal();
          const owns=()=>office===editor&&officeSession===sessionId;
          const check=async()=>{
            principal.assertCurrent();
            if(!owns()||!editor?.status().ready||(await sessionOf(sessionId)).mode!=='agent'||(await agents.state(sessionId)).busy||!owns())
              throw Error('请打开当前任务的可编辑课件并等待任务完成');
          };
          result=await backgroundCourseware.serial(async()=>{
            await check();
            const target=await editor.getContext();
            if(target.page!==page||target.editGeneration!==editGeneration||target.readOnly)
              throw Error('目标幻灯片已变化，请重新选择');
            if(!editor.usesEmbeddedTeaching())throw Error('请在支持原生教学媒体的课件中采用素材');
            return adoptCanvasMedia(editor,{sourceId:sessionId,key,kind,page,editGeneration,owns,check});
          });
          break;
        }
        case '/api/canvas/video': {
          if(creative.hasSession(input.sessionId)&&['submit','submitConfirmed','exportSubmitConfirmed'].includes(input.action))creative.allowNewOrders();
          await sessionOf(input.sessionId);
          await core.call('courseware.mediaCanvas.get',{sessionId:input.sessionId,projectId:'canvas:'+input.sessionId});
          result=await videoCanvas.run(input.sessionId,input.action,input.args);
          if(input.action==='archive')result={dataUrl:`data:video/mp4;base64,${result.bytes.toString('base64')}`};
          break;
        }
        case '/api/canvas/mxapi': {
          if(creative.hasSession(input.sessionId)&&['submit','submitConfirmed','exportSubmitConfirmed'].includes(input.action))creative.allowNewOrders();
          await sessionOf(input.sessionId);
          await core.call('courseware.mediaCanvas.get',{sessionId:input.sessionId,projectId:'canvas:'+input.sessionId});
          result=await mxapiCanvas.run(input.sessionId,input.action,input.args);
          break;
        }
        case '/api/canvas/media': {
          if(creative.hasSession(input.sessionId)&&['submit','submitConfirmed','exportSubmitConfirmed'].includes(input.action))creative.allowNewOrders();
          const state=await agents.get(input.sessionId),service=input.kind==='image'?state.canvasImages:input.kind==='music'?state.canvasMusic:null;
          if(!service||!['models','estimate','prepare','list','quote','submitConfirmed','status','archive','restore','preview','referencePreview','exportPrepare','exportQuote','exportSubmitConfirmed','exportStatus','exportArchive','adopt'].includes(input.action)||typeof service[input.action]!=='function')throw Error('无效画布媒体操作');
          if(input.kind==='music'&&!['list','status','preview','exportStatus','exportArchive','adopt'].includes(input.action))
            throw Error('请通过画布的 MXAPI 音乐入口发起新订单');
          if(input.kind==='music'&&input.action==='adopt'){
            result=await state.narration.withSaved(input.sessionId,undefined,async saved=>{
              if(!Number.isInteger(input.args?.pageNumber)||input.args.pageNumber<1||saved.project.teachingRevision!==input.args.expectedTeachingRevision)throw Error('教学页面已变化，请重新选择采用位置');
              const bound=domain.savedMediaPage(saved,input.sessionId,input.args.pageNumber);
              const music=new domain.CoursewareCanvasMusic(()=>core,()=>input.sessionId,()=>state.busy,auth,{teaching:bound,decodeAudio:bytes=>agents.decodeAudio(bytes)});
              return music.adopt({sessionId:input.sessionId,intentId:input.args.intentId,...bound.input()});
            });break;
          }
          result=await service[input.action]({...input.args,sessionId:input.sessionId});break;
        }
        case '/api/canvas': {
          const state=await agents.get(input.sessionId);
          if(!['get','set','editDraft'].includes(input.action))throw new Error('无效画布操作');
          result=await state.canvas.run(input.sessionId,input.action,input.args??{});break;
        }
        case '/api/review': {
          const session=await sessionOf(input.sessionId);
          const {stdout}=await execute('git',['diff','--no-ext-diff','--no-textconv','HEAD','--'],{cwd:session.projectPath,timeout:20000,maxBuffer:2097152});result={diff:stdout};break;
        }
        case '/api/scheduled/run': {
          result=await scheduled.run(input.id);break;
        }
        case '/api/presentation': {
          const session=await sessionOf(input.sessionId);
          if(input.action==='inspect'){
            const view=await agents.workflow(input.sessionId),chat=await agents.state(input.sessionId);
            result=await inspectPresentation(domain,session,view.task,chat.entries);break;
          }
          const projectPath=await previewProjectPath(session.projectPath,input.path);
          if(input.action==='open'){
            if(input.slide!==undefined)await presentationSlide(session.projectPath,projectPath,input.slide);
            const query=new URLSearchParams({session:session.id,path:projectPath,theme:input.theme==='dark'?'dark':'light'});
            if(input.slide)query.set('slide',input.slide);
            result={...await pptPreview.open(session.projectPath,projectPath),url:`http://127.0.0.1:${boundPort}/presentation.html?${query}`,nativeWebview};
          }
          else if(input.action==='status')result=await presentationRequests.status(session.projectPath,projectPath);
          else if(input.action==='request')result=await presentationRequests.request(session,projectPath,{route:input.route,method:input.method,body:input.body});
          else throw Error('未知课件预览操作');
          break;
        }
        case '/api/fs/list': {
          const session = await sessionOf(input.sessionId); result = {entries:await domain.listDir(session.projectPath,input.path ?? '')}; break;
        }
        case '/api/fs/read': {
          const session = await sessionOf(input.sessionId); result = await domain.readWorkspaceFile(session.projectPath,input.path);
          if(result.kind==='text')result.sha256=createHash('sha256').update(result.content).digest('hex');
          if(/\.svg$/i.test(input.path)&&result.kind==='image'&&result.size<=524288){
            const content=Buffer.from(result.dataUrl.split(',')[1],'base64').toString('utf8');
            result={...result,kind:'text',content,sha256:createHash('sha256').update(content).digest('hex')};
          }
          break;
        }
        case '/api/fs/write': {
          const session = await sessionOf(input.sessionId); if (session.mode !== 'agent') throw new Error('只读会话不能保存文件');
          if (!/\.(md|json|txt|svg|css|ts|tsx|js|html)$/i.test(input.path) || typeof input.content !== 'string' || Buffer.byteLength(input.content)>1048576) throw new Error('请选择 1 MiB 内的文本文件');
          const path = await domain.resolveRealPathForCreateWithinRoot(session.projectPath,input.path); if (!path) throw new Error('文件超出工作区');
          if(input.expectedSha256){const current=createHash('sha256').update(await readFile(path)).digest('hex');if(current!==input.expectedSha256)throw Error('文件已被其他操作修改，请重新打开后编辑');}
          if(input.createOnly){await mkdir(dirname(path),{recursive:true});await writeFile(path,input.content,{flag:'wx',mode:0o600});result={saved:true};break;}
          await mkdir(dirname(path),{recursive:true}); const temporary=path+'.'+randomUUID()+'.tmp'; await writeFile(temporary,input.content,{flag:'wx',mode:0o600}); await rename(temporary,path); result={saved:true}; break;
        }
        case '/api/import/sessions/scan': {
          const scan=++sessionScan;
          const found=await scanSessions();
          if(scan!==sessionScan)throw Error('扫描结果已更新，请重新扫描');
          const entries=found.map(item=>[randomUUID(),item]);
          scannedSessions=new Map(entries);
          result={sessions:entries.map(([id,item])=>({id,source:item.source,title:item.title,updatedAt:item.updatedAt,messageCount:item.messageCount}))};
          break;
        }
        case '/api/import/session': {
          const projectPath=await localPath(input.projectPath);
          const candidate=scannedSessions.get(input.candidateId);
          if(input.candidateId!==undefined&&!candidate)throw Error('请从本次扫描结果中选择会话');
          if(candidate&&!(await core.call('projects.list')).projects.some(project=>projectPathKey(project.path)===projectPathKey(projectPath)))throw Error('请选择现有项目');
          const path=candidate?await realpath(candidate.filePath):await localPath(input.path);
          const source=candidate?.source??input.source, info=await stat(path);
          if(!['codex','pi','claude-code','opencode'].includes(source)||!info.isFile()||info.size>8*1024*1024)throw Error('请选择支持的 8 MiB 内会话文件');
          const digest=createHash('sha256').update(JSON.stringify([projectPath,source])).update(await readFile(path)).digest('hex');
          const now=new Date().toISOString();
          const imported=await domain.convertSession({
            source,externalId:digest.slice(0,32),title:candidate?.title||input.title||basename(path),projectPath,
            model:candidate?.model??null,createdAt:candidate?.createdAt??now,updatedAt:candidate?.updatedAt??now,
            messageCount:candidate?.messageCount??null,filePath:path,
          });
          imported.session={...imported.session,id:'import-'+digest.slice(0,32),projectPath,providerId:null,modelId:null,mode:'agent'};
          if(!imported.messages.length)throw Error('此文件没有可导入的对话消息');
          // Create task metadata before indexing historical messages: Host protects
          // task type once a conversation contains messages.
          const receipt=await core.call('session.import',{...imported,messages:[]});await core.call('courseware.task.set',{sessionId:imported.session.id,taskType:'plain',educationContext:{}});
          const state=await agents.get(imported.session.id);
          for(const [index,message]of imported.messages.entries()){
            const timestamp=Date.parse(message.createdAt)||Date.now();const content=typeof message.content==='string'?message.content:JSON.stringify(message.content);
            const model=message.role==='assistant'?{role:'assistant',content:[{type:'text',text:content}],api:'openai-responses',provider:'import',model:'historical',usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:'stop',timestamp}:{role:'user',content:message.role==='user'?content:'[历史工具记录，只供参考，不执行] '+content,timestamp};
            await state.conversation.submit({type:'write',requestId:'history-'+index,entry:{kind:'deckwise.import',model:[model],data:{source,originalRole:message.role}}},(await import('@earendil-works/chord/context')).BACKGROUND_CONTEXT);
          }
          result={sessionId:imported.session.id,messages:imported.messages.length,imported:receipt.imported};break;
        }
        case '/api/import': result=await startImport(input.sessionId,input.path);break;
        case '/api/import/portable': result=await portableImport.pick(input);break;
        case '/api/import/portable/start': result=portableImport.start(input);break;
        case '/api/import/portable/status': result=portableImport.status(input.requestId);break;
        case '/api/import/status': result=await core.call('courseware.parseStatus',{jobId:input.jobId});break;
        case '/api/import/open': result=await finishImport(input.sessionId,input.jobId);break;
        case '/api/editor/open': {
          result=await backgroundCourseware.transition(async()=>{
          const officeUrl=new URL(`http://127.0.0.1:${boundPort}/module.html?deckwise=1`);
          if(typeof input.locale==='string'&&/^[a-z]{2}(?:-[A-Z]{2})?$/.test(input.locale))officeUrl.searchParams.set('locale',input.locale);
          if(agents.sessions.get(input.sessionId)?.shells.size)throw Error('课件脚本仍在运行，请等待或停止后打开编辑器');
          const session=await sessionOf(input.sessionId); const {task}=await core.call('courseware.task.get',{sessionId:input.sessionId});
          let requested=task?.importPath ?? task?.generatedPath ?? input.path;
          if(!requested&&task?.taskType==='plain'){
            const presentation=await inspectPresentation(domain,session,{},(await agents.state(session.id)).entries);
            if(!presentation.project?.pptxPath||presentation.project.needsPptxRegeneration||presentation.project.qualityIssue)throw Error('请先完成页面检查并生成最新 PPT');
            requested=join(session.projectPath,presentation.project.pptxPath);
          }
          if(typeof requested!=='string'||!requested)throw Error(task?.taskType==='scene'
            ? '场景课件尚未登记，请返回对话继续生成课件' : '请先在当前课件任务中生成或导入 PPTX');
          const lexical=resolve(root,requested);if(!within(session.projectPath,lexical))throw Error('课件不属于当前项目');
          const source=await domain.resolveRealPathForCreateWithinRoot(session.projectPath,relative(session.projectPath,lexical));
          if(!source||!within(session.projectPath,source))throw Error('课件不属于当前项目');
          if(backgroundCourseware.worker?.source===source)throw Error('后台课件正在处理，请稍后重试切换编辑器；任务会继续运行');
          if (officeSession===input.sessionId && office?.status().ready) return {url:officeUrl.href,source,nativeWebview};
          if (office?.status().dirty || office?.status().saving) throw new Error('请先保存当前课件再切换编辑器');
          const recovery=new domain.CoursewareSourceAdoption(null,null,()=>core,async()=>session.projectPath,()=>input.sessionId,()=>{});
          await recovery.beforeOpen(session.projectPath,relative(session.projectPath,source),input.sessionId);
          if(await localPath(source)!==source)throw Error('课件路径已改变');
          await closeCandidatePreview();inspector?.stop();office?.close(); const dataDir=join(directory,'editors',input.sessionId);await mkdir(dataDir,{recursive:true});
          let editor, teachingHandler;
          const nativeTeaching=payload=>teachingHandler(payload);
          const documentId=domain.jobIdFor(session.projectPath,source);
          const savedTeaching=async()=> (await core.call('courseware.project.get',{sessionId:input.sessionId,projectId:`office-${documentId}`})).project;
          editor=createOffice({rootDir:root,sourceRoot:session.projectPath,dataDir,sourcePath:source,documentId,projectId:createHash('sha256').update(session.projectPath).digest('hex'),readOnly:session.mode!=='agent',commitExport:nativeSaver(core,input.sessionId,session.projectPath),nativeTeaching,savedTeaching,imported:!!task?.importPath,useEmbeddedTeaching:!!(task?.importPath||task?.scriptPages),editorImages:true,readonlyOrigin:renderOrigin(),initialTheme:input.theme,onSave:()=>inspector?.stop(),beforeConnect:()=>Promise.all([openingSourceWrite?.catch(()=>{}),!editor.binding()&&backgroundCourseware.pendingSessions.has(input.sessionId)?backgroundCourseware.queue:undefined])});
          office=editor; officeSession=input.sessionId;
          editorImages = domain.createEditorImageHandler(auth, () => editor.getContext(), () => office === editor ? officeSession : null);
          inspector=new domain.PptxInspector();inspectionCleanup=undefined;
          const imageOperations = editorImages;
          const handleEmbeddedImage = async (operation, args, target) => {
            const check = async () => {
              if (office !== editor || officeSession !== input.sessionId || !editor.status().ready ||
                  (await sessionOf(input.sessionId)).mode !== 'agent' || (await agents.state(input.sessionId)).busy ||
                  office !== editor || officeSession !== input.sessionId) throw Error('请在当前会话打开可编辑的幻灯片并等待任务完成');
            };
            if (!['editor-image:models','editor-image:quote','editor-image:submit','editor-image:status'].includes(operation))
              throw Error('图片生成操作无效');
            await check();
            return imageOperations(operation, args, target);
          };
          teachingHandler=createTeachingHandler({domain,core,auth,agents,sessionId:input.sessionId,workspace:session.projectPath,sourcePath:source,editor,editorImages:handleEmbeddedImage,renderSourcePage,isCurrent:()=>office===editor&&officeSession===input.sessionId,decodePortable});
          editor.stagePageFade=canDispatch=>teachingHandler.stagePageFade(canDispatch);
          editor.fadeContext=(context,canDispatch)=>teachingHandler.fadeContext(context,canDispatch);
          editor.fadeExecute=(command,canDispatch)=>teachingHandler.fadeExecute(command,canDispatch);
          editor.clearFade=()=>teachingHandler.clearFade();
          editor.setFadeInvalidator(()=>teachingHandler.invalidateFade());
          editor.setImageService({metadata:()=>teachingHandler.imageMetadata(),load:(assetId,command)=>teachingHandler.imageLoad(assetId,command),clear:()=>teachingHandler.imageClear()});
          editor.writePageNarration=(instruction,canDispatch)=>teachingHandler.writePageNarration(instruction,canDispatch);
          editor.generateNativeNarration=(args,canDispatch,readTurnId)=>teachingHandler.generateNativeNarration(args,canDispatch,readTurnId);
          editor.importNativeMaterials=teachingHandler.importNativeMaterials;
          editor.nativeChatAudio=teachingHandler.nativeChatAudio;
          editor.nativeChatSlot=teachingHandler.nativeChatSlot;
          editor.insertNativeActivity=teachingHandler.insertNativeActivity;
          editor.runCandidateTool=(name,args,canDispatch)=>teachingHandler.runCandidateTool(name,args,canDispatch);
          candidateHandler=teachingHandler;
          return {url:officeUrl.href,source,nativeWebview};
          },[input.sessionId,officeSession]);
          break;
        }
        case '/api/editor/save': if (officeSession!==input.sessionId) throw new Error('编辑器会话不一致');inspector?.stop();result=await office.save();break;
        case '/api/editor/page': if (officeSession!==input.sessionId || !office) throw new Error('编辑器会话不一致');await office.configurePage(input.page);result={ok:true};break;
        case '/api/editor/inspect': {
          if (officeSession!==input.sessionId || !office || !inspector) throw new Error('编辑器会话不一致');
          if(input.action==='start'){
            const owner=inspector, editor=office;
            if(inspectionCleanup)await inspectionCleanup;
            if(owner!==inspector||editor!==office||officeSession!==input.sessionId)throw Error('编辑器会话已改变');
            result=inspector.start(core,office.savedPptxSnapshot());
          }
          else if(input.action==='status')result=inspector.status({checkId:input.checkId});
          else if(input.action==='cancel'){
            const owner=inspector, checkId=input.checkId;
            result=owner.cancel({checkId});
            if(result.status==='RUNNING')inspectionCleanup=(async()=>{
              while(owner.status({checkId}).status==='RUNNING')await new Promise(resolve=>setTimeout(resolve,100));
            })();
          }
          else throw Error('未知检查操作');
          break;
        }
        case '/api/editor/copy-project/status': {
          const session=await sessionOf(input.sessionId);
          result=await exports.status(session.id,session.projectPath);
          if(input.requestId&&result.requestId!==input.requestId)throw Error('当前任务已有更新的导出记录');
          break;
        }
        case '/api/editor/copy-project/start':
        case '/api/editor/copy-project': {
          const session=await sessionOf(input.sessionId),handler=candidateHandler;
          if(officeSession!==session.id||!handler||office?.status().readOnly)
            throw Error('请先打开可编辑的课件');
          const state=await exports.start(session.id,session.projectPath,input.requestId??randomUUID(),id=>handler.copyProject(id));
          result=state;
          if(url.pathname==='/api/editor/copy-project'){
            while(result.status==='running'){await delay(250);result=await exports.status(session.id,session.projectPath);}
            if(result.status==='failed')throw Error(result.error);
          }
          break;
        }
        case '/api/editor/teaching-view': {
          const editor=office;
          const handler=candidateHandler, initial=editor?.status();
          const owns=()=>{
            const status=editor?.status();
            return office===editor&&officeSession===input.sessionId&&status?.ready&&
              !status.dirty&&!status.saving&&status.savedRevision===initial?.savedRevision;
          };
          if(!owns())throw Error('请先打开并保存当前课件');
          if(initial.nativeTeaching&&!initial.readOnly) {
            const current=await editor.getContext();
            const native=await editor.nativeTeachingRoute('open',{},current.page??1,owns);
            result=native?.value;
          }
          result??=await handler.openTeaching();
          if(!owns())throw Error('编辑器会话已改变，请重新读取教学');
          break;
        }
        case '/api/editor/import-narration': {
          const {sessionId,action,source,text,baseline}=input;
          const editor=office, handler=candidateHandler, initial=editor?.status();
          const owns=()=>{
            const status=editor?.status();
            return office===editor&&officeSession===sessionId&&status?.ready&&!status.readOnly&&
              !status.dirty&&!status.saving&&status.savedRevision===initial?.savedRevision;
          };
          const {task}=await core.call('courseware.task.get',{sessionId});
          if(task?.taskType!=='import'||!task.importPath||!owns())throw Error('请先打开并保存已导入的课件');
          if(agents.sessions.get(sessionId)?.busy)throw Error('请等待当前课件任务完成');
          if(!['preview','save'].includes(action)||!['notes','external'].includes(source))throw Error('讲解来源无效');
          const current=await editor.getContext();
          const page=current.page;
          const embedded=editor.usesEmbeddedTeaching();
          const notes=action==='preview'&&source==='notes';
          const native=embedded&&(await editor.nativeTeachingRoute(notes?'notes-context':'open',{},page,owns))?.value;
          if(embedded&&!native)throw Error('无法读取原生教学数据');
          const captured=embedded?(notes?native:{view:native}):notes?await handler.previewNotes():{view:await handler.openTeaching()};
          const {view}=captured;
          const target=view.project.pages[page-1];
          if(!owns()||!target||target.pageId!==view.pageId||target.locked||target.actions.length)
            throw Error('当前页已变化、已锁定或已有教学内容');
          const expected={pageId:target.pageId,pageNumber:page,sourceSha256:view.project.source.sha256,
            teachingRevision:view.project.teachingRevision,editGeneration:current.editGeneration};
          const latest=await editor.getContext();
          if(!owns()||latest.page!==page||latest.editGeneration!==current.editGeneration)throw Error('当前页已变化，请重新读取');
          if(action==='preview'){
            if(notes&&(typeof captured.text!=='string'||!captured.text.trim()||captured.text.length>2500))throw Error('原 PPT 当前页没有可用备注');
            result={baseline:expected,text:notes?captured.text:''};
            break;
          }
          if(!baseline||Object.keys(baseline).length!==Object.keys(expected).length||
              Object.keys(expected).some(key=>baseline[key]!==expected[key])||typeof text!=='string'||!text.trim()||text.length>2500)
            throw Error('讲解或页面版本已变化，请重新预览');
          const args={viewId:view.viewId,expectedTeachingRevision:view.project.teachingRevision,
            actions:[{id:randomUUID(),type:'speech',text,source}]};
          if(embedded){
            const saved=await editor.nativeTeachingRoute('write',{...args,expectedEditGeneration:current.editGeneration},page,()=>
              office===editor&&officeSession===sessionId&&editor.status().savedRevision===initial.savedRevision);
            if(!saved?.value)throw Error('讲解未写入原生课件');
            await editor.save();
          }else await handler.saveImportedNarration(args);
          result={saved:true,pageNumber:page};
          break;
        }
        case '/api/editor/teaching': if (officeSession!==input.sessionId || !office) throw new Error('编辑器会话不一致');result=await office.configureTeaching(input.open);break;
        case '/api/editor/ai-image': {
          const editor = office, handler = editorImages, id = input.sessionId;
          const check = async () => {
            if (office !== editor || officeSession !== id || !editor?.status().ready ||
                (await sessionOf(id)).mode !== 'agent' || (await agents.state(id)).busy ||
                office !== editor || officeSession !== id) throw Error('请在当前会话打开可编辑的幻灯片并等待任务完成');
          };
          await check();
          const target = await editor.getContext();
          const args = { ...input.args };
          if (input.action === 'selected-art') {
            const { description } = await editor.imageSource(target, true, false);
            let art;
            try { if (description?.length <= 4000) art = JSON.parse(description); } catch {}
            if (art && ['ocean','space','fabric','blocks'].includes(art.style)) art.style = 'kg-' + art.style;
            if (art?.schema !== 'deckwise-art-text/1' || typeof art.text !== 'string' ||
                [...art.text].length > 80 || typeof art.instruction !== 'string' || art.instruction.length > 600 ||
                typeof art.model !== 'string' || !Object.hasOwn(domain.artStyles, art.style))
              throw Error('请选择保存过 AI 艺术字的图片');
            result = { text: art.text, instruction: art.instruction, style: art.style, model: art.model };
            break;
          }
          if (input.action === 'quote') {
            if (!['image','art','art-edit','redraw'].includes(args.mode)) throw Error('图片生成类型无效');
            if (typeof args.prompt !== 'string' || args.prompt.length > 4000) throw Error('图片要求过长');
            const art = args.mode === 'art' || args.mode === 'art-edit';
            const replace = args.mode === 'redraw' || args.mode === 'art-edit';
            const refine = typeof args.refinement === 'string' ? args.refinement.trim() : '';
            if (refine && (!art || typeof args.previousId !== 'string' || refine.length > 600)) throw Error('请选择有效的艺术字预览并填写修改要求');
            delete args.reference;
            if (args.referencePath !== undefined) {
              const path = await resolveAttachment(directory, await sessionOf(id), args.referencePath);
              if ((await stat(path)).size > 8 * 1024 * 1024) throw Error('参考图超过 8 MB');
              const bytes = await readFile(path);
              const mime = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg' : 'image/png';
              args.reference = `data:${mime};base64,${bytes.toString('base64')}`;
            }
            const selected = replace ? await editor.imageSource(target, true, !refine && args.useSelection === true) : undefined;
            if (selected?.data) {
              if (!/^data:image\/(?:png|jpeg|webp);base64,/.test(selected.data)) throw Error('所选图片需要为 PNG、JPEG 或 WebP');
              args.reference = selected.data.startsWith('data:image/webp;') ? await editorRefinementReference(selected.data) : selected.data;
            }
            args.placement = replace ? 'replace' : 'insert';
            let description;
            if (art) {
              if (typeof args.text !== 'string' || !args.text.trim() || [...args.text].length > 80 || args.text.split('\n').length > 4)
                throw Error('请输入 1–80 字、最多 4 行的艺术字文案');
              if (!Object.hasOwn(domain.artStyles,args.style) || args.prompt.length > 600 || args.style === 'custom' && !args.prompt.trim())
                throw Error('请选择风格或填写自定义风格要求');
              if (refine) {
                const previous = await handler('editor-image:status', { id: args.previousId }, target);
                if (previous?.state !== 'ready' || !previous.image) throw Error('艺术字预览已失效');
                args.reference = await editorRefinementReference(previous.image);
              } else if (args.style === 'course') {
                const { bytes } = await editor.preview(target.page,target);
                args.reference = `data:image/png;base64,${bytes.toString('base64')}`;
              }
              description = JSON.stringify({ schema: 'deckwise-art-text/1', text: args.text.trim(), style: args.style,
                instruction: args.prompt.trim(), model: args.model });
              args.prompt = domain.artTextPrompt(args.text.trim(),args.style,args.prompt.trim(),!!args.reference,refine);
            } else if (args.mode === 'redraw') {
              args.prompt += '\nCreate one standalone foreground asset. Preserve the subject, outlines and unchanged text. Use a flat solid chroma magenta #FF00FF background for removal. Do not use magenta in the subject. Omit unrelated text, objects, and scenery.';
            }
            if (replace && (!Number.isFinite(selected.aspect) || selected.aspect <= 0)) throw Error('所选图片尺寸无效');
            await check();
            result = await handler('editor-image:quote', args, target, undefined,
              bytes => prepareGeneratedEditorImage(bytes, art ? 'art' : args.mode, selected?.aspect), description);
            break;
          }
          const principal = auth.getCoursewarePrincipal();
          if (input.action === 'insert') {
            result = await handler('editor-image:insert', args, target, async (generated, placement, description) => {
              await check();
              principal.assertCurrent();
              const decoded = await domain.nativeImage.createFromBuffer(Buffer.from(generated.image.split(',')[1], 'base64'));
              const size = decoded.getSize(), scale = Math.min(1, 1280 / Math.max(size.width, size.height));
              const resized = scale < 1 ? decoded.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) }) : decoded;
              const bytes = resized.toPNG();
              if (bytes.length > 4 * 1024 * 1024) throw Error('生成图转换后超过编辑器的 4 MB 插入限制');
              return editor.applyGeneratedImage(target, { assetId: 'generated-' + randomUUID(), mime: 'image/png', ...resized.getSize(),
                sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length }, bytes, placement, async () => {
                await check();
                principal.assertCurrent();
              }, description);
            });
          } else {
            if (!['models','submit','status'].includes(input.action)) throw Error('图片生成操作无效');
            result = await handler('editor-image:' + input.action, args, target);
          }
          break;
        }
        case '/api/editor/image': {
          if(officeSession!==input.sessionId||!office||!candidateHandler)throw Error('编辑器会话不一致');
          // Clearing an authorization must also work while a chat turn is running.
          if(input.action==='clear'){candidateHandler.imageClear();result={ok:true};break;}
          if((await sessionOf(input.sessionId)).mode!=='agent'||(await agents.state(input.sessionId)).busy)throw Error('请先等待当前任务完成');
          if(input.action==='target'){const ctx=await office.getContext();result={page:ctx.page,editGeneration:ctx.editGeneration};}
          else if(input.action==='prepare')result=await candidateHandler.imagePrepare(input.source==='canvas'?{intentId:input.intentId,operation:input.operation}:{projectId:input.projectId,assetId:input.assetId});
          else if(input.action==='approve')result=await candidateHandler.imageApprove(input.reviewId);
          else if(input.action==='applyCanvas'){
            const editor=office, handler=candidateHandler, sessionId=input.sessionId;
            const initial=await editor.getContext();
            const check=async()=>{
              if(office!==editor||handler!==candidateHandler||officeSession!==sessionId||
                  (await sessionOf(sessionId)).mode!=='agent'||(await agents.state(sessionId)).busy||
                  office!==editor||handler!==candidateHandler)throw Error('课件编辑器或任务已改变');
            };
            if(initial.page!==input.page||initial.editGeneration!==input.editGeneration)throw Error('目标幻灯片已变化，请重新选择');
            const approved=await handler.imagePrepare({intentId:input.intentId,operation:'insert'});
            if(approved.target?.page!==initial.page)throw Error('目标幻灯片已变化，请重新选择');
            const bytes=Buffer.from(approved.preview.slice(approved.preview.indexOf(',')+1),'base64');
            try{
              await editor.applyGeneratedImage(initial,approved.asset,bytes,'insert',check);
              await check();
              await editor.save();
              result={saved:true,page:initial.page};
            }finally{handler.imageClear();}
          }
          else throw Error('无效图片审阅操作');
          break;
        }
        case '/api/editor/candidate': {
          if(officeSession!==input.sessionId || !office || !candidateHandler)throw Error('编辑器会话不一致');
          if((await sessionOf(input.sessionId)).mode!=='agent')throw Error('只读会话不能审阅候选');
          if((await agents.state(input.sessionId)).busy)throw Error('请先等待当前任务完成');
          if(input.action==='generate-fade'){result=await candidateHandler.stagePageFade();}
          else if(input.action==='review'){await closeCandidatePreview();result=await candidateHandler.reviewPptxCandidate(input.candidateId);}
          else if(input.action==='preview'){const generation=previewGeneration,handler=candidateHandler;openingPreviewId=input.reviewId;let preview;try{preview=await handler.previewPptxCandidate(input.reviewId);}catch(error){if(generation===previewGeneration)openingPreviewId=undefined;throw error;}if(generation!==previewGeneration||handler!==candidateHandler)throw Error('候选审阅已改变');result={url:await openCandidatePreview(preview,input.reviewId),nativeWebview};}
          else if(input.action==='close-preview'){if(typeof input.reviewId!=='string'||!input.reviewId)throw Error('无效候选审阅');if(candidatePreview?.reviewId===input.reviewId||openingPreviewId===input.reviewId)await closeCandidatePreview();result={ok:true};}
          else if(input.action==='reject'){await closeCandidatePreview();await candidateHandler.rejectPptxCandidate(input.reviewId);result={ok:true};}
          else if(input.action==='adopt'){
            if(typeof input.reviewId!=='string'||(input.effectBindings!==undefined&&(!Array.isArray(input.effectBindings)||input.effectBindings.length>20000)))throw Error('无效候选采纳请求');
            const handler=candidateHandler;
            result=await backgroundCourseware.serial(async()=>{
              if(handler!==candidateHandler||officeSession!==input.sessionId)throw Error('课件编辑器会话已改变');
              await closeCandidatePreview();inspector?.stop();await handler.adoptPptxCandidate(input.reviewId,input.effectBindings);
              return {ok:true};
            });
          }
          else throw Error('无效候选操作');
          break;
        }
        case '/api/editor/visual-review': {
          const session=await sessionOf(input.sessionId);
          const handler=candidateHandler;
          if(officeSession!==session.id||!handler||session.mode!=='agent')throw Error('请在当前会话打开可编辑课件');
          if(input.action!=='clear'&&((await agents.state(session.id)).busy||handler!==candidateHandler||office.status().dirty||office.status().saving))
            throw Error('请先保存课件并等待当前任务完成');
          result=await handler.visualReview(input.action,input);
          break;
        }
        case '/api/editor/theme': if (officeSession!==input.sessionId || !office) throw new Error('编辑器会话不一致');await office.configureTheme(input.theme);result={ok:true};break;
        case '/api/editor/close': {
          result=await backgroundCourseware.transition(async()=>{
          if(officeSession!==input.sessionId||!office)return {closed:true};
          if(office.status().saving)throw Error('课件正在保存，请稍后再切换');
          if(office.status().dirty){if(input.save!==true)throw Error('课件尚未保存');await office.save();}
          // Keep the WebView alive until the paired save has acknowledged its receipt.
          if(office.status().dirty||office.status().saving)throw Error('课件仍有未保存修改，请重试保存');
          await closeCandidatePreview();inspector?.stop();inspector=undefined;office.close();office=undefined;officeSession=undefined;candidateHandler=undefined;return {closed:true};
          },[input.sessionId,officeSession]);
          break;
        }
        case '/api/settings/proxy-test': {
          const proxy=validateNetworkProxy(input.networkProxy);
          if(!proxy.ok)throw Error(proxy.error);
          try{await domain.testProxyConnection(proxy.value,'https://github.com/robots.txt');}
          catch{throw Error('无法通过此网络配置连接 GitHub');}
          result={ok:true};break;
        }
        case '/api/app/logs': await openFile(core.directory);result={ok:true};break;
        case '/api/app/desktop-update': {
          if (!desktopUpdates || origin || request.headers['sec-fetch-mode']) {
            return send(response,403,{error:'此安装不支持应用内更新'});
          }
          if (input.action === 'prepare' || input.action === 'start') {
            const [{projects}, {groups}] = await Promise.all([core.call('projects.list'), core.call('project.groups.list')]);
            const paths = [...projects.map(project=>project.path), ...groups.flatMap(group=>group.roots.map(root=>root.path))];
            if (paths.some(path=>within(installDirectory,path))) {
              throw Error('安装目录中有课件项目，请先将项目移到安装目录之外再更新');
            }
          }
          if (input.action === 'prepare') result = {ok:true};
          else if (input.action === 'start' && windowsUpdate) result = await windowsUpdate.start(directory,input.version);
          else if (input.action === 'status' && windowsUpdate) result = windowsUpdate.status();
          else throw Error('无效的更新操作');
          break;
        }
        case '/api/auth/start': result=await auth.startQrLogin();break;
        case '/api/auth/poll': result=await auth.pollQrLogin(input.ticket);break;
        case '/api/auth/logout': result=await auth.logout();break;
        case '/api/providers/import': result=await importModels(input);break;
        case '/api/providers/oauth': {
          if(input.action==='list')result={vendors:await vendorOAuth.listVendors()};
          else if(input.action==='start')result=await vendorOAuth.start(input.vendorId);
          else if(input.action==='events'){
            const events=oauthEvents.get(input.loginId)??[];
            const cursor=Number.isSafeInteger(input.cursor)&&input.cursor>=0?input.cursor:0;
            result={events:events.slice(cursor),cursor:events.length};
          }else if(input.action==='respond'){
            if(input.value!==undefined&&(typeof input.value!=='string'||input.value.length>65536))throw Error('授权回复无效');
            result={accepted:vendorOAuth.respond(input)};
          }else if(input.action==='cancel')result={accepted:vendorOAuth.cancel(input.loginId)};
          else if(input.action==='delete'){await vendorOAuth.deleteAccount(input.providerId);result={ok:true};}
          else throw Error('无效账户操作');
          break;
        }
        case '/api/skills/local/import/status': result=skillImport.status(input.requestId);break;
        case '/api/skills/local/import/start':
        case '/api/skills/local': {
          if(!['global','project'].includes(input.level))throw Error('Skill 作用域无效');
          let projectPath;
          if(input.level==='project'){
            projectPath=await localPath(input.projectPath);
            if(!(await core.call('projects.list')).projects.some(project=>projectPathKey(project.path)===projectPathKey(projectPath)))throw Error('请选择已打开的项目');
          }
          const scope={level:input.level,...(projectPath?{projectPath}:{})};
          if(input.action==='import'||input.action==='import-folder'){
            const options={folder:input.action==='import-folder',scope};
            result=url.pathname.endsWith('/start')?skillImport.start(options):await skillImport.pick(options);
          }else if(url.pathname==='/api/skills/local'&&['reveal','runtime-status','runtime-install','runtime-install-status'].includes(input.action)){
            const {skills}=await core.call('skills.list',scope);
            const skill=skills.find(item=>item.id===input.id);
            if(!skill)throw Error('找不到 Skill');
            if(input.action==='runtime-status')result=await skillRunner.status(skill);
            else if(input.action==='runtime-install')result=skillInstall.start({skill,runtime:input.runtime,revision:input.revision});
            else if(input.action==='runtime-install-status')result=skillInstall.status(input.requestId);
            else {await openFile(dirname(await localPath(skill.path)));result={ok:true};}
          }else throw Error('无效 Skill 文件操作');
          break;
        }
        case '/api/market': {
          const settings=await core.call('settings.get');
          const query=String(input.query??'').toLowerCase();
          const builtin=input.kind==='skills'?domain.validateSkillCatalogFile(domain.BUILTIN_SKILL_CATALOG).catalog.skills:domain.validateMcpCatalogFile(domain.BUILTIN_MCP_CATALOG).catalog.servers;
          const remote=input.remote===true?(input.kind==='skills'?await domain.searchSkillMarket(query,Array.isArray(settings.skillMarketSources) ? settings.skillMarketSources.filter(source=>source&&typeof source.url==='string'&&typeof source.name==='string') : DEFAULT_SKILL_SOURCES):await domain.searchMcpMarket(query,settings.mcpMarketSources??[domain.DEFAULT_MARKET_SOURCE])):{entries:[],failedSources:[]};
          const entries=[...builtin.filter(entry=>(entry.name+' '+entry.description).toLowerCase().includes(query))];
          for(const entry of remote.entries??remote.servers??[])if(!entries.some(item=>item.id===entry.id))entries.push(entry);
          result={...remote,entries};break;
        }
        case '/api/market/skill': {
          const document=await domain.fetchSkillMarketDocument(input.entry);
          result=domain.assembleSkillInstall(document,input.entry);if(result.tooLarge)throw new Error('Skill 文档超过大小限制');break;
        }
        case '/api/market/mcp': {
          result=domain.resolveCatalogEntry(input.entry,input.values??{});break;
        }
        case '/api/mcp/test': {
          const session=await sessionOf(input.sessionId);const state=await agents.get(session.id);
          state.mcp.setRecords((await core.call('mcp.list',{level:input.level??'global',projectPath:session.projectPath})).servers??[]);
          result=await state.mcp.test(input.id);break;
        }
        case '/api/pulls': {
          const session=await sessionOf(input.sessionId);const {stdout}=await execute('gh',['pr','list','--limit','30','--json','number,title,url,author,headRefName,baseRefName,updatedAt,isDraft'],{cwd:session.projectPath,timeout:20000,maxBuffer:1048576});result={pulls:JSON.parse(stdout)};break;
        }
        default: return send(response,404,{error:'接口不存在'});
      }
      return send(response,200,result);
    } catch(error) { if (!response.headersSent) send(response,400,{error:error.message,code:error.data?.errorCode??error.code}); else response.destroy(); }
    finally {if(ownsAdoptionFence)adoptionBusy=false;}
  });
  let closing;
  const close=()=>closing??= (async()=>{clipboard.close();scheduled.stop();teamOnline.dispose();auth.dispose();if(proxyMode!=='system')applyNetworkSettings({mode:'system'});for(const view of documentViews.values())view.close();documentViews.clear();for(const preview of htmlPreviews.values())preview.close();htmlPreviews.clear();htmlPreviewEpochs.clear();await closeCandidatePreview();office?.close();renderEditor?.close();if(renderServer.listening)renderServer.close();renderServer.closeAllConnections();if(server.listening)server.close();server.closeAllConnections();await agents.close();await backgroundCourseware.close();await plugins.close();await vendorOAuth.close();await creative.close();mxapiCanvas.close();videoCanvas.close();await core.close();})();
  try{
    await new Promise((resolve,reject)=>{renderServer.once('error',reject);renderServer.listen(0,'127.0.0.1',resolve);});
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  }
  catch(error){await close();throw error;}
  const address=server.address();const url=`http://127.0.0.1:${address.port}`;
  void pruneDocumentPreviews(directory).catch(error=>console.warn('清理附件预览缓存失败',error.message));
  void plugins.refresh(false).catch(error=>console.error('插件初始化失败:',error));
  void core.call('plans.queuedExecutions').then(({executions})=>{
    for(const execution of executions)agents.startApprovedPlan(execution);
  }).catch(error=>{if(!agents.stopped)console.error('加载已批准的提案失败:',error.message);});
  return {url,core,agents,server,close};
}
if (import.meta.url===pathToFileURL(process.argv[1]??'').href) {
  const app=await startServer();console.log(`DeckWise native business Host ready at ${app.url}`);
  for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>void app.close().then(()=>process.exit()));
}
