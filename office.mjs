import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { assertPptEditorCommandResponse, coursewareTeachingProgress, hasEmbeddedTeaching, isCoursewareProject, readNativeTeachingPackage, savedTeachingProgress, sourcePreviewTarget, captureSourcePagePreview } from './backend/domain.mjs';
import { nativeTeachingBridge } from './backend/native-teaching-bridge.mjs';
import { optimizeOfficeLessonPlayback } from './backend/office-lesson-playback.mjs';
import teachingCopy from './backend/office-teaching-copy-bundle.json' with {type:'json'};

// The fixed WiseOffice build also uses this predicate to select object mapping, playback, and undo.
const embeddedTeachingMode = 'function Ls(){return Fs().length>0}';
const activeTeachingMode = 'function Ls(){return !window.deckwiseEditorHost?.usesHostTeaching&&Fs().length>0}';
const sourceShapeTree = 'identityCaptured:n.Slides.every(e=>(e.cSld?.spTree??[]).every(e=>To(e)!==void 0))';
const openedSourceShapes = 'for(let r of t.cSld?.spTree??[]){let t=r.getUniNvProps';
const savedShapeLineage = 'r=n.map(t=>(t.cSld?.spTree??[]).map(t=>({...e.shapes.get(t)';
const committedSourceShapes = 'for(let r of e.cSld?.spTree??[]){let e=r.getUniNvProps';
const playbackGuard = '||!!le||!h.length||u||!!_e';
const playbackButton = 'let r=je(e,n);r.dataset.previewCommand=t';
const pageLoading = 'xe(n),p=t,c=!0,m||Ae(';
const loadTeachingPage = 'await v;try{let g=w.then(';
const sidebarRefresh = 'let t=xo.getContext(e),n=Ls()?Rs():void 0;if(n&&m';
const sidebarRefreshStart = 'refresh:()=>{if(!(a||!o&&!s)){if(mt(),';
const configureSidebar = 'Z9.theme&&document.documentElement.setAttribute(`data-ran-theme`,Z9.theme),Z9.teachingOpen!==void 0&&W9?.setOpen(Z9.teachingOpen)';
const retryPageForMedia = 'if(D.length&&r&&!Ee()&&!_e&&!l&&!le&&!F&&!ve&&!M?.contains(N?.activeElement??null)){Ae(`${R(`teachingMediaReload`)}…`),await He(xo.getContext(e),n,!1);return}';
// Saving during media adoption may refresh the sidebar before its busy flag clears.
const sidebarOperationComplete = 'ge=void 0,n===x&&Pe()}};function Ne()';
const skipEmptyLessonPage = 'if(!h.length)continue;let t=!1,a=new Promise';
const embeddedOpen = 'if(Ls()&&!e.startsWith(`editor-image:`)){let t=await ac(e,n,r.page??1);if(t&&!t.value?.nativeService)return t.value}return new Promise';
const quizPlaybackMode = 'onMode(e){_()&&(ue=e,Ne())}';
const classroomEditorKey = '`${e.projectId}:${e.sourceRevision}:${e.revision}`)}))},dispose()';
const classroomViewEffect = '}},[e,x]);let M=d?.scenes.find(e=>e.id===p)';
const quizSaveTarget = 'if(a.readOnly||a.page!==i||a.editGeneration!==r)throw Error(`Quiz target changed; refresh before saving`)';
const quizSaveReadback = 'if(t.getContext(n).editGeneration!==r)throw Error(`Quiz page changed during image preparation`)';
const sidebarCss = '.deckwise-teaching-sidebar[hidden] { display:none; }';
const legacyTeachingEnglish = {
  previewPreparing: 'Preparing the slideshow…',
  previewReadingContent: 'Loading questions for this slide…',
  previewReadingMedia: 'Preparing narration and media…',
  previewStarting: 'Starting the slideshow…',
  speechRegenerate: 'Regenerate audio',
  ttsNoModels: 'No narration service is available. Ask your administrator to configure one.',
  ttsBusy: 'Generating narration…',
  speechReady: 'Audio ready',
  ttsFailed: 'Audio generation failed. Try again.',
  ttsUnknown: 'Submission is unconfirmed. Checking its status will not submit it again or create a new charge.',
  ttsInsufficientPoints: 'Insufficient points. Add points and try again.',
  speechGenerate: 'Generate audio',
};
// The pinned module predates the localized teaching copy in Document.
function localizeTeachingModule(source) {
  const start=source.indexOf('`MAIC 课堂互动`');
  const last='`PPT 正在自动保存，完成后将同步教学时间轴。`';
  const end=source.indexOf(last,start)+last.length;
  if(start<0||end<=start)throw Error('WiseOffice 教学文案入口需要随内嵌模块更新');
  const literals=Object.keys(teachingCopy).sort((a,b)=>b.length-a.length)
    .map(value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
  const teaching=source.slice(start,end).replace(new RegExp(literals.join('|'),'g'),message=>{
    const [en,zh]=teachingCopy[message];
    return `(deckwiseEditorUsesEnglish ? ${en} : ${zh})`;
  }).replace(/\bH6\.(\w+)/g,(expression,key)=>Object.hasOwn(legacyTeachingEnglish,key)
    ?`(deckwiseEditorUsesEnglish ? ${JSON.stringify(legacyTeachingEnglish[key])} : ${expression})`
    :expression);
  return 'const deckwiseEditorUsesEnglish = new URLSearchParams(location.search).get("locale")?.split("-")[0] === "en";\n'
    +source.slice(0,start)+teaching+source.slice(end);
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".woff2": "font/woff2", ".woff": "font/woff", ".jpg": "image/jpeg", ".ico": "image/x-icon" };

export function sendOfficeAsset(request,response,path) {
  const compressed = path.endsWith(".wasm.br");
  response.writeHead(200, { "content-type": compressed ? "application/wasm" : MIME[extname(path)] ?? "application/octet-stream", ...(compressed ? { "content-encoding": "br" } : {}) });
  if (request.method === "HEAD") response.end();
  else createReadStream(path).on("error", () => response.destroy()).pipe(response);
}

const catalogOperations = new Set(['tts:models', 'tts:list', 'media:list']);

export function createOffice({ rootDir, sourceRoot = rootDir, dataDir, readOnly = false, sourcePath, expectedSha256, documentId = "demo", projectId = "deckwise-next", commitExport, nativeTeaching, savedTeaching, imported = false, useEmbeddedTeaching = imported, editorImages = false, initialTheme = 'light', readonlyOrigin, onSave, beforeConnect, background = false }) {
  const assets = resolve(rootDir, "resources/wiseoffice");
  const sourceFile = resolve(rootDir, sourcePath ?? process.env.DECKWISE_NEXT_PPTX ?? "fixtures/demo.pptx");
  const sourceRelative = relative(sourceRoot, sourceFile);
  if (!sourceRelative || isAbsolute(sourceRelative) || sourceRelative === ".." || sourceRelative.startsWith(".." + sep) || extname(sourceFile).toLowerCase() !== ".pptx") throw new Error("Office source must be a project-local PPTX copy");
  const savedFile = resolve(dataDir, "edited.pptx");
  let moduleCode;
  let sourceTeachingIntegration;
  const pending = new Map();
  const consumedRequests = new Set();
  const queue = [];
  const catalogQueue = [];
  const catalogRequest = new AsyncLocalStorage();
  let client;
  let ready = false;
  let failure = "";
  let lastSaved = null;
  let confirmedSaveId;
  let lastEnvironment = null;
  let sourceSha256;
  let savedSnapshotPath = sourceFile;
  let savedRevision = 0;
  let dirty = false;
  let saving;
  let saveIntent;
  let unconfirmedSave;
  let classroomSave;
  let frozen = false;
  let reopeningToken;
  let reopeningPage;
  let reopeningSha256;
  let teachingOpen = !background;
  let theme = initialTheme === 'dark' ? 'dark' : 'light';
  let themeQueue = Promise.resolve();
  let imageService, invalidateFade;
  let imageMetadata = 'null';
  const exportMetadata = new Map();
  let teachingProgress;
  let teachingProject;
  let teachingCarrier;
  let embeddedTeaching = false;
  let teachingRequestSequence = 0;
  const teaching = nativeTeaching && nativeTeachingBridge(async payload => {
    const owner = client;
    const sequence = catalogRequest.getStore() ? undefined : ++teachingRequestSequence;
    const result = await nativeTeaching(payload);
    const project = result?.project ?? teachingProject;
    if (client === owner && sequence === teachingRequestSequence &&
        isCoursewareProject(project) && project.source.sha256 === sourceSha256) {
      const assessment = result?.assessment ?? result?.embeddedAssessment ?? result?.savedClassroom ??
        (payload.operation?.startsWith('classroom:') ? result?.view ?? (result?.classroom ? result : undefined) : undefined);
      if (!embeddedTeaching || assessment) {
        teachingProject = project;
        if (assessment || isCoursewareProject(result?.project))
          teachingProgress = { sha256: sourceSha256, value: savedTeachingProgress(teachingCarrier?.pages.length === project.pages.length
            ? { ...project, pages: project.pages.map((page, index) => ({ ...page,
                actions: ['quiz', 'interactive'].includes(assessment?.classroom?.scenes[index]?.content.type)
                  ? [] : teachingCarrier.pages[index].actions })) } : project, assessment) };
      }
    }
    if (!result?.savedClassroom) return result;
    const { savedClassroom: _savedClassroom, ...response } = result;
    return response;
  }, (id, payload) => {
    const commands = catalogRequest.getStore() ? catalogQueue : queue;
    commands.push({type:'document:teaching-response', id, payload});
  }, () => client);

  function status() {
    const connected = Boolean(client && Date.now() - client.seen < 2000);
    return { sourcePath:sourceFile, connected, ready: ready && connected && !frozen, nativeTeaching: Boolean(connected && !frozen && teaching?.isReady()), teachingOpen, teachingProgress: !dirty && !saving && !frozen && teachingProgress?.sha256 === sourceSha256 ? teachingProgress?.value : undefined, dirty, saving: Boolean(saving), pendingSaveId: unconfirmedSave?.id, confirmedSaveId, readOnly, savedRevision, canSave: ready && connected && !frozen && !readOnly && !saving && !unconfirmedSave, failure, lastSaved, environment: client?.environment ?? lastEnvironment };
  }

  function disconnect() {
    invalidateFade?.();
    imageService?.clear(); imageMetadata = 'null';
    teaching?.close();
    teachingProgress = undefined;
    teachingProject = undefined;
    unconfirmedSave = undefined;
    saveIntent = undefined;
    exportMetadata.clear();
    teachingCarrier = undefined;
    classroomSave = undefined;
    for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error("Editor disconnected; do not replay uncertain edits")); }
    pending.clear(); consumedRequests.clear(); queue.length = 0; catalogQueue.length = 0; ready = false; client = undefined;
  }

  function command(type, payload, responseType, id = randomUUID()) {
    if (!client) return Promise.reject(new Error("Open the Office panel first"));
    if (pending.has(id)) return Promise.reject(new Error("Editor request is already pending"));
    const catalogRead = type === 'document:get-context' || (type === 'document:native-teaching' &&
      payload.operation === 'route' && ['open', 'media:list'].includes(payload.routeOperation));
    const commands = catalogRead && catalogRequest.getStore() ? catalogQueue : queue;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        const queued = commands.findIndex((item) => item.id === id);
        if (queued >= 0) commands.splice(queued, 1);
        reject(Object.assign(new Error(`Office request timed out (${type}); inspect its result before retrying`), {code:"OFFICE_TIMEOUT"}));
      }, 60_000);
      pending.set(id, { responseType, resolve, reject, timer });
      commands.push({ type, payload, id });
    });
  }

  function settle(id, type, value) {
    const item = pending.get(id);
    if (!item || (type !== item.responseType && type !== "document:error")) return;
    clearTimeout(item.timer);
    pending.delete(id);
    if (type === "document:error") item.reject(new Error(value?.message ?? "Office request failed"));
    else item.resolve(value);
  }

  function consumeRequest(input) {
    if(typeof input.requestId!=='string'||!input.requestId)throw Error('编辑器请求编号无效');
    if(consumedRequests.has(input.requestId))throw Error('编辑器请求已使用，请勿重复执行');
    if(consumedRequests.size>=4096)throw Error('编辑器请求已达上限，请重新打开课件');
    consumedRequests.add(input.requestId);
  }
  function checkResult(input,response) {
    if(!response||['projectId','documentId','sessionId','requestId','editGeneration','tool'].some(key=>response[key]!==input[key]))throw Error('编辑器返回结果与请求不匹配');
    return response;
  }

  async function context() {
    const owner=client, binding = owner?.binding;
    if (!binding) throw new Error("Editor disconnected");
    const result = await command("document:get-context", binding, "document:context");
    if(owner!==client)throw new Error("Editor session changed");
    for (const key of ["projectId", "documentId", "sessionId"]) {
      if (result[key] !== binding[key]) throw new Error("Editor session changed");
    }
    return result;
  }

  async function reviewedContext() {
    if(!imageService || catalogRequest.getStore())return context();
    const owner=client, binding=owner?.binding;
    if (!binding) throw Error('Editor disconnected');
    const asset=await imageService?.metadata() ?? null;
    if(owner!==client)throw Error('Editor session changed');
    const metadata=JSON.stringify(asset);
    if(metadata!==imageMetadata){
      const updated=await command('document:review-image',{binding,asset},'document:context');
      if(owner!==client||['projectId','documentId','sessionId'].some(key=>updated[key]!==binding[key]))throw Error('Editor session changed');
      imageMetadata=metadata;
    }
    if(owner!==client)throw Error('Editor session changed');
    const result=await context();
    if(owner!==client||['projectId','documentId','sessionId'].some(key=>result[key]!==binding[key]))throw Error('Editor session changed');
    return result;
  }

  async function execute(tool, input, canDispatch=()=>true, page) {
    if (!status().ready) throw new Error(failure || "Office is not ready");
    const current = await context();
    const capability = current.capabilities?.find((item) => item.name === tool);
    if (!capability || (tool !== "get_presentation_text" && current.readOnly)) throw new Error(`Native capability unavailable: ${tool}`);
    if (!canDispatch() || page!==undefined && current.page!==page) throw Error('编辑目标页或会话已改变');
    const requestId = randomUUID();
    const result = await command("document:execute", {
      projectId: current.projectId, documentId: current.documentId, sessionId: current.sessionId,
      requestId, editGeneration: current.editGeneration, tool, input,
    }, "document:command-result", requestId);
    const validStatus = tool === "get_presentation_text" ? ["sent", "verified"].includes(result.status) : result.status === "verified";
    if (result.requestId !== requestId || result.tool !== tool || result.editGeneration !== current.editGeneration || !validStatus ||
        ["projectId", "documentId", "sessionId"].some((key) => result[key] !== current[key])) throw new Error("Unverified native command result");
    return result;
  }

  async function savedResult(id) {
    const receipt=lastSaved;
    if (receipt?.saveRequestId!==id) {
      if (unconfirmedSave?.id===id) throw pendingSaveError(unconfirmedSave);
      throw Object.assign(Error('当前课件未找到该保存凭证，请核对课件文件与编辑器状态'),{code:'OFFICE_RECEIPT_UNKNOWN'});
    }
    if (createHash('sha256').update(await readFile(commitExport ? receipt.file : savedFile)).digest('hex')!==receipt.sha256)
      throw Error('保存凭证与当前课件不匹配，请重新读取课件');
    return unconfirmedSave?.id===id ? {...receipt,editorSyncPending:true} : receipt;
  }

  function save() {
    if (frozen) return Promise.reject(new Error('课件正在重新打开'));
    if (readOnly) return Promise.reject(new Error('只读课件不能保存'));
    if (saving) return saving;
    if (unconfirmedSave) return Promise.reject(pendingSaveError(unconfirmedSave));
    // Exporting a clean document can change its bytes and invalidate the classroom binding.
    if (commitExport && ready && client && !dirty && lastSaved?.sha256 === sourceSha256) {
      const receipt = lastSaved;
      return readFile(sourceFile).then(bytes=>{
        if (createHash('sha256').update(bytes).digest('hex') !== receipt.sha256)
          throw Error('课件源文件已改变，请重新打开');
        return receipt;
      });
    }
    invalidateFade?.();
    onSave?.();
    saving = saveOnce().finally(() => { saving = undefined; });
    return saving;
  }
  function pendingSaveError(intent) {
    const message = intent.receipt ? '课件文件已保存，编辑器尚未确认是否还有手工修改' :
      intent.failed ? '上次保存失败，等待编辑器解除保存状态' : '保存待确认，正在等待原请求的 PPTX 上传';
    return Object.assign(Error(message), {code:'OFFICE_SAVE_PENDING',saveRequestId:intent.id});
  }

  function releaseIntent(intent) {
    if (saveIntent === intent) saveIntent = undefined;
    exportMetadata.delete(intent.id);
  }

  function rejectExport(intent) {
    releaseIntent(intent);
    if (intent.owner !== client) return;
    intent.failed = true;
    unconfirmedSave = intent;
    void command('document:commit-save',{success:false},'document:save-committed',intent.id)
      .then(result=>{if(unconfirmedSave===intent && result.success===false)unconfirmedSave=undefined;})
      .catch(()=>{});
  }

  async function confirmExport(intent, receipt) {
    releaseIntent(intent);
    if (client!==intent.owner) throw Error('课件已写入，编辑器会话已切换');
    sourceSha256 = receipt.sha256; savedSnapshotPath = commitExport ? sourceFile : savedFile; savedRevision++;
    classroomSave = undefined;
    intent.receipt = receipt;
    unconfirmedSave = intent;
    try {
      const result=await command("document:commit-save",{success:true},"document:save-committed",intent.id);
      if(result.success!==true||typeof result.dirty!=='boolean')throw Error('编辑器未确认保存');
      if (client===intent.owner) { dirty=Boolean(result.dirty); confirmedSaveId=intent.id; unconfirmedSave=undefined; }
      return receipt;
    } catch (error) {
      if (createHash('sha256').update(await readFile(commitExport ? receipt.file : savedFile)).digest('hex')!==receipt.sha256) throw error;
      return {...receipt,editorSyncPending:true};
    }
  }

  async function saveOnce() {
    const intent = saveIntent = {id:randomUUID(), owner:client, sent:false, exporting:undefined, failed:false, receipt:undefined};
    let receipt;
    try {
      receipt = await command("document:save", { targetExt: "PPTX", requireHostCommit: true }, "saved", intent.id);
    } catch (error) {
      if (!intent.exporting && error.code === 'OFFICE_TIMEOUT' && client===intent.owner) {
        if (intent.sent) {
          unconfirmedSave = intent;
          throw pendingSaveError(intent);
        }
        releaseIntent(intent);
        throw Object.assign(Error('保存指令未送达，可重试当前保存'),{code:'OFFICE_SAVE_UNDELIVERED'});
      }
      if (!intent.exporting) {
        if (intent.sent) rejectExport(intent); else releaseIntent(intent);
        throw error;
      }
      try { receipt = await intent.exporting; }
      catch (exportError) { rejectExport(intent); throw exportError; }
    }
    return confirmExport(intent,receipt);
  }

  async function initialize() {
    const session = client;
    try {
      await command("document:configure-ui", { theme, teachingOpen }, "document:ui-configured");
      savedSnapshotPath = commitExport ? sourceFile : savedFile;
      const bytes = await readFile(savedSnapshotPath).catch((error) => {
        if (error.code !== "ENOENT") throw error;
        savedSnapshotPath = sourceFile;
        return readFile(sourceFile);
      });
      const openedSha256 = createHash('sha256').update(bytes).digest('hex');
      const expected = session.reopening ? reopeningSha256 ?? expectedSha256 : expectedSha256;
      if (expected && openedSha256 !== expected) throw new Error('候选课件内容已变化，请重新审阅');
      const nativeCarrier = await readNativeTeachingPackage(bytes);
      const carrier = useEmbeddedTeaching ? nativeCarrier : undefined;
      const saved = hasEmbeddedTeaching(carrier) ? await savedTeaching?.() : undefined;
      if (client !== session) return;
      if (sourceSha256 && sourceSha256 !== openedSha256) savedRevision++;
      sourceSha256 = openedSha256; dirty = false;
      embeddedTeaching = hasEmbeddedTeaching(carrier, saved?.source.sha256 === openedSha256 ? saved : undefined);
      if (commitExport && hasEmbeddedTeaching(nativeCarrier) && (!useEmbeddedTeaching || embeddedTeaching))
        lastSaved = { file: sourceFile, bytes: bytes.length, sha256: openedSha256 };
      else lastSaved = null;
      teachingCarrier = embeddedTeaching ? carrier : undefined;
      if (embeddedTeaching) teachingProgress = { sha256: sourceSha256, value: coursewareTeachingProgress(carrier) };
      await command("document:open-buffer", {
        fileName: basename(sourceFile), base64: bytes.toString("base64"), editorBinding: client.binding,
        ...(embeddedTeaching ? { useEmbeddedTeaching: true } : {}),
        ...(readOnly ? { readonly: true } : {}), trackPageLineage: true,
      }, "document:opened");
      const deadline = Date.now() + 60_000;
      while (true) {
        try {
          await context();
          if (client !== session) return;
          if (session.reopening && reopeningPage) await command('document:configure-ui',{page:reopeningPage},'document:ui-configured');
          if (client !== session) return;
          ready = true; frozen = false;
          if (session.reopening) { reopeningPage=undefined; queue.push({type:'deckwise:unfreeze'}); }
          if (teaching && !readOnly) queue.push({type:'document:teaching-enable', payload:{binding:session.binding, nativeTeaching:embeddedTeaching, editorImages}, id:randomUUID()});
          break;
        } catch (error) {
          if (!/not ready|still loading/.test(error.message) || Date.now() >= deadline) throw error;
          await delay(200);
        }
      }
    } catch (error) {
      if (client === session) { ready = false; failure = error.message; if(session.reopening)queue.push({type:'deckwise:unfreeze'}); }
    }
  }

  async function body(request, limit = 16_384) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > limit) throw new Error("Editor payload too large");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function handle(request, response, sendJson) {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname === "/api/editor/connect" && request.method === "POST") {
      const environment = JSON.parse((await body(request)).toString("utf8") || "{}");
      const pendingWrite = beforeConnect?.();
      if (pendingWrite) await pendingWrite;
      if (frozen && (!reopeningToken || environment.reopenToken !== reopeningToken)) return sendJson(response, 409, { error: '课件正在重新打开' });
      if (client && !frozen && Date.now() - client.seen < 2000) return sendJson(response, 409, { error: "A demo editor is already connected" });
      const reopening=Boolean(reopeningToken && environment.reopenToken===reopeningToken);
      disconnect(); failure = ""; frozen = false; reopeningToken = undefined;
      const token = randomUUID();
      client = { token, reopening, seen: Date.now(), binding: { projectId, documentId, sessionId: token },
        environment: { isolated: environment.isolated === true, sharedArrayBuffer: environment.sharedArrayBuffer === true, userAgent: request.headers["user-agent"] ?? "" } };
      lastEnvironment = client.environment;
      return sendJson(response, 200, { token });
    }
    if (['/api/editor/disconnect','/api/editor/next','/api/editor/event','/api/editor/export'].includes(url.pathname)) {
      if (!client || url.searchParams.get("token") !== client.token) return sendJson(response, 403, { error: "Unknown editor session" });
      client.seen = Date.now();
      if (url.pathname === "/api/editor/disconnect" && request.method === "POST") { if(!frozen)disconnect(); return sendJson(response, 200, { ok: true }); }
      if (url.pathname === "/api/editor/next" && request.method === "GET") {
        const separateCatalog = url.searchParams.get('catalog') === '1';
        const next = queue.shift() ?? (separateCatalog ? undefined : catalogQueue.shift());
        const catalogCommand = separateCatalog ? catalogQueue.shift() : undefined;
        if(next?.type==='document:save'&&next.id===saveIntent?.id)saveIntent.sent=true;
        return sendJson(response,200,{command:next??null,...(catalogCommand ? {catalogCommand} : {})});
      }
      if (url.pathname === "/api/editor/event" && request.method === "POST") {
        if (frozen) return sendJson(response, 409, { error: '课件正在重新打开' });
        // Original classroom validation allows 24 million UTF-16 characters; UTF-8 can use three bytes per character.
        const event = JSON.parse((await body(request, 72_001_024)).toString("utf8"));
        const message = event.message;
        if (['document:ui-changed','document:ui-configured'].includes(message?.type) && typeof message.payload?.teachingOpen === 'boolean') teachingOpen = message.payload.teachingOpen;
        if (event.type === "save-requested") void save().catch((error) => { failure = error.message; });
        else if (message?.type === "document:ready") void initialize();
        else if (message?.type === 'document:teaching-ready' && teaching && ready) teaching.ready();
        else if (message?.type === 'document:teaching-request' && teaching && ready && !readOnly) {
          // The sidebar can ask for its first page before its separate ready event arrives.
          teaching.ready();
          const isCatalog = catalogOperations.has(message.payload?.operation);
          void catalogRequest.run(isCatalog, () => teaching.receive(message.id, message.payload, client));
        }
        else if (event.type === 'export-metadata') {
          if (!saveIntent?.sent || saveIntent.id!==event.id || saveIntent.owner!==client || saveIntent.exporting) throw new Error('没有匹配的保存请求');
          exportMetadata.set(event.id,event.pageLineage);
        }
        else if (message?.type === "document:dirty-changed") { dirty = Boolean(message.payload?.dirty); if(dirty)invalidateFade?.(); }
        else if (message?.type==='saved') throw Error('保存回执必须由 Host 写入 PPTX 后产生');
        else if (message?.type==='document:save-committed' && unconfirmedSave && message.id===unconfirmedSave.id && !pending.has(message.id)) {
          if ((unconfirmedSave.receipt || unconfirmedSave.failed) && message.payload?.success===Boolean(unconfirmedSave.receipt) && typeof message.payload?.dirty==='boolean') {
            dirty=Boolean(message.payload.dirty); if (unconfirmedSave.receipt) confirmedSaveId=message.id; unconfirmedSave=undefined;
          }
        }
        else if (message?.type==='document:error' && saveIntent?.id===message.id && unconfirmedSave===saveIntent && !saveIntent.exporting) {
          failure=message.payload?.message ?? 'PPTX 导出失败'; rejectExport(saveIntent);
        }
        else if (message?.id) settle(message.id, message.type, message.payload);
        return sendJson(response, 200, { ok: true });
      }
      if (url.pathname === "/api/editor/export" && request.method === "POST") {
        const id = url.searchParams.get("id");
        const intent=saveIntent;
        if (!intent?.sent || intent.id!==id || intent.owner!==client || intent.exporting) return sendJson(response, 409, { error: "No matching save intent" });
        intent.exporting=(async()=>{
          const bytes = await body(request, 50_000_000);
          if (bytes.length < 1000 || bytes.readUInt32LE(0) !== 0x04034b50) throw new Error("Invalid PPTX export");
          const owner = intent.owner;
          const carrier = embeddedTeaching && await readNativeTeachingPackage(bytes);
          if (embeddedTeaching && !carrier) throw Error('PPTX 导出缺少内嵌教学数据');
          if (owner !== client) throw Error('保存过程中编辑器已切换');
          if (commitExport) await commitExport({bytes,sourcePath:sourceFile,sourceSha256,binding:owner.binding,saveRequestId:id,lineage:exportMetadata.get(id),...(classroomSave?{classroomSave}:{})});
          else { const temporary = `${savedFile}.${id}.tmp`; await writeFile(temporary,bytes,{flag:'wx'}); await rename(temporary,savedFile); }
          lastSaved = { saveRequestId:id, file: commitExport ? sourceFile : 'edited.pptx', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
          if (carrier && owner === client) { teachingCarrier = carrier; teachingProgress = { sha256: lastSaved.sha256, value: coursewareTeachingProgress(carrier) }; }
          return lastSaved;
        })();
        try {
          const receipt=await intent.exporting;
          if (unconfirmedSave===intent) void confirmExport(intent,receipt).catch(error=>{failure=error.message;});
          else settle(id,'saved',receipt);
        } catch (error) {
          if (unconfirmedSave===intent) { failure=error.message; rejectExport(intent); }
          else settle(id,'document:error',{message:error.message});
          throw error;
        }
        return sendJson(response, 200, { ok: true });
      }
      return sendJson(response, 404, { error: "Editor route not found" });
    }
    if (!["GET", "HEAD"].includes(request.method)) return false;
    if (url.pathname === "/integration/office-host.js") {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(await readFile(resolve(rootDir, "office-host.js")));
      return true;
    }
    if (['/.deckwise/teaching-preview.mjs','/deckwise-runtime/teaching-preview.mjs'].includes(url.pathname)) {
      response.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});
      response.end(await readFile(resolve(rootDir,'.tools/business/teaching-preview.mjs')));return true;
    }
    let path;
    try {
      const decoded = decodeURIComponent(url.pathname);
      path = await realpath(resolve(assets, `.${decoded}`));
      if (!path.startsWith(assets + sep) || !(await stat(path)).isFile()) return false;
    } catch { return false; }
    if (url.pathname === "/module.html") {
      const html = (await readFile(path, "utf8")).replace("<head>", '<head><script src="/integration/office-host.js"></script>');
      if(readonlyOrigin&&!/^http:\/\/127\.0\.0\.1:\d+$/.test(readonlyOrigin))throw Error('只读预览来源无效');
      response.writeHead(200, { "content-type": "text/html; charset=utf-8",...(readonlyOrigin?{'permissions-policy':`cross-origin-isolated=(self "${readonlyOrigin}")`}:{}) });
      response.end(request.method === "HEAD" ? undefined : readonlyOrigin?html.replace("frame-src 'self' blob:;",`frame-src 'self' blob: ${readonlyOrigin};`):html);
    } else {
      if (nativeTeaching && /^\/assets\/module-[\w-]+\.js$/.test(url.pathname)) {
        sourceTeachingIntegration ??= readFile(resolve(assets, 'deckwise-maic-integration.json'), 'utf8').then(
          text => JSON.parse(text).teachingIntegration === 'source',
          error => { if (error.code === 'ENOENT') return false; throw error; },
        );
        if (await sourceTeachingIntegration) {
          response.writeHead(200, {'content-type':'text/javascript', 'cache-control':'no-store'});
          response.end(request.method === 'HEAD' ? undefined : await readFile(path));
          return true;
        }
        if (!moduleCode) {
          const source = await readFile(path, 'utf8');
          if ([embeddedTeachingMode,sourceShapeTree,openedSourceShapes,savedShapeLineage,committedSourceShapes,playbackGuard,playbackButton,pageLoading,loadTeachingPage,sidebarRefreshStart,sidebarRefresh,configureSidebar,retryPageForMedia,sidebarOperationComplete,skipEmptyLessonPage,embeddedOpen,quizPlaybackMode,classroomEditorKey,classroomViewEffect,quizSaveTarget,quizSaveReadback,sidebarCss].some(marker=>source.split(marker).length !== 2))
            throw Error('WiseOffice 教学入口需要随内嵌模块更新');
          // Canonical Quiz pages can have assessment content without a native speech action.
          moduleCode = 'import {primeTeachingPlayback} from "/deckwise-runtime/teaching-preview.mjs?v=5";\n' + source.replace(embeddedTeachingMode, activeTeachingMode)
            .replace(sourceShapeTree,sourceShapeTree.replace('(e.cSld?.spTree??[])','vs(e.cSld?.spTree??[])'))
            .replace(openedSourceShapes,openedSourceShapes.replace('of t.cSld?.spTree??[]','of vs(t.cSld?.spTree??[])'))
            .replace(savedShapeLineage,savedShapeLineage.replace('(t.cSld?.spTree??[])','vs(t.cSld?.spTree??[])'))
            .replace(committedSourceShapes,committedSourceShapes.replace('of e.cSld?.spTree??[]','of vs(e.cSld?.spTree??[])'))
            .replace(playbackGuard,'||!!le||(e.dataset.previewCommand!==`lesson`&&!h.length&&!m.assessment&&!m.embeddedAssessment)||u||!!_e')
            .replace(playbackButton,'let r=je(e,()=>{if(t===`play`||t===`show`||t===`lesson`)primeTeachingPlayback();n()});r.dataset.previewCommand=t')
            .replace(skipEmptyLessonPage,'if(!h.length&&!m.assessment&&!m.embeddedAssessment)continue;let t=!1,a=new Promise')
            .replace(embeddedOpen,'if(Ls()&&e!==`lesson:prepare`&&!e.startsWith(`editor-image:`)){let native=await ac(e,n,r.page??1);if(native&&!native.value?.nativeService){if(e!==`open`)return native.value;let host=await new Promise((resolve,reject)=>{let id=crypto.randomUUID(),timer=setTimeout(()=>{Se.delete(id);reject(Error(`Teaching request timed out`))},6e4);Se.set(id,{resolve,reject,timer});t(`document:teaching-request`,{operation:e,args:n,context:r},id)});if(host?.project?.source?.sha256!==native.value?.project?.source?.sha256||host.pageNumber!==native.value.pageNumber||host.project.pages.length!==native.value.project.pages.length)throw Error(`Native assessment source changed; reload teaching`);return {...native.value,...(host.assessment?{assessment:host.assessment}:{}),...(host.embeddedAssessment?{embeddedAssessment:host.embeddedAssessment}:{})}}}return new Promise')
            .replace(quizPlaybackMode,'onMode(e){if(_()){ue=e;if(e===`playing`&&k)Ae(deckwiseEditorUsesEnglish ? `Playing the question audio.` : `正在播放题目语音`);Ne()}}')
            .replace(quizSaveTarget,quizSaveTarget.replace('a.page!==i','a.page!==(e.selectedPage??i)'))
            .replace(quizSaveReadback,quizSaveReadback.replace('t.getContext(n).editGeneration!==r','t.getContext(n).editGeneration!==r||t.getContext(n).page!==(e.selectedPage??i)'))
            // Acknowledged saves update the classroom version without remounting its undo stack.
            .replace(classroomEditorKey,'e.projectId)}))},dispose()')
            .replace(classroomViewEffect,`}},[e,x]);
              const classroomVersion=view=>view&&JSON.stringify([view.projectId,view.sourceRevision,view.revision]);
              const navigationVersion=classroomVersion(a), observedVersion=(0,B.useRef)(navigationVersion);
              (0,B.useEffect)(()=>{
                if(!r||!navigationVersion||!l||y||observedVersion.current===navigationVersion)return;
                observedVersion.current=navigationVersion;
                if(navigationVersion!==classroomVersion(l))S(value=>value+1);
              },[r,navigationVersion,l,y]);
              let M=d?.scenes.find(e=>e.id===p)`)
            .replace(pageLoading,'xe(n),p=t,c=!0,Pe(),m||Ae(')
            // Show the saved narration while the Host resolves the editable view and any assessment.
            .replace(loadTeachingPage,`await v;
              if(!n&&!o&&!a&&u===x&&Ls()){
                try{
                  const local=(await ac("open",{},t.page??1))?.value;
                  const current=xo.getContext(e);
                  if(!a&&u===x&&current.page===t.page&&local?.pageNumber===t.page){
                    const page=local.project.pages.find(page=>page.pageId===local.pageId);
                    const narration=local.assessment||local.embeddedAssessment
                      ? []
                      : page?.actions.filter(action=>action.type==="speech")??[];
                    m=narration.length?local:null;
                    h=structuredClone(narration);
                    g=JSON.stringify(h);
                    E=null;
                    _=null;
                    b=y="";
                    lt();
                  }
                }catch{/* The authoritative read reports errors. */}
              }
              try{let g=w.then(`)
            // Hidden native WebViews can retain "visible" document state with a zero-sized viewport.
            .replace(sidebarRefreshStart,'refresh:()=>{if(!innerWidth||!innerHeight)return;if(!(a||!o&&!s)){if(mt(),')
            .replace(sidebarRefresh,`let t=xo.getContext(e),n=Ls()?Rs():void 0;
              if(c&&p?.page===t.page)return;
              if(p?.page===t.page&&(l&&I||ve||le||ue===\`waiting_interaction\`)){if(l&&I)p=t;return}
              if(n&&m`)
            .replace(configureSidebar,`t.theme!==void 0&&document.documentElement.getAttribute("data-ran-theme")!==t.theme&&
              document.documentElement.setAttribute("data-ran-theme",t.theme),
              t.teachingOpen!==void 0&&W9?.setOpen(t.teachingOpen)`)
            // Catalog failures already have their own status and do not invalidate the page.
            .replace(retryPageForMedia,'')
            .replace(sidebarOperationComplete,'ge=void 0,!a&&Pe()}};function Ne()')
            .replace(sidebarCss,sidebarCss+'\n[data-teaching-quiz] [data-classroom-instant-layout] .grid { grid-template-columns:minmax(0,1fr)!important; }');
          moduleCode = localizeTeachingModule(optimizeOfficeLessonPlayback(moduleCode));
        }
        response.writeHead(200, {'content-type':'text/javascript', 'cache-control':'no-store'});
        response.end(request.method === 'HEAD' ? undefined : moduleCode);
        return true;
      }
      sendOfficeAsset(request,response,path);
    }
    return true;
  }

  async function renderSavedPages(page, modes, signal, assertCurrent) {
    if(!readOnly||!status().ready||dirty||saving)throw Error('请从已保存课件开启只读预览');
    const owner=client,current=await context();
    const target=sourcePreviewTarget(current,sourceSha256,page);
    const previews=[];
    for(const omit of modes){
      signal.throwIfAborted();await assertCurrent();
      const {pngBase64,...result}=await command('document:render-page-preview',{binding:owner.binding,editGeneration:current.editGeneration,page,...(omit?{omitNativeText:true}:{})},'document:page-preview');
      await assertCurrent();signal.throwIfAborted();
      if(owner!==client||typeof pngBase64!=='string'||pngBase64.length>12*1024*1024)throw Error('只读预览已变化');
      previews.push(await captureSourcePagePreview({...result,png:Buffer.from(pngBase64,'base64')},target,omit,signal));
    }
    const after=await context();
    if(owner!==client||after.editGeneration!==current.editGeneration||
      JSON.stringify(sourcePreviewTarget(after,sourceSha256,page))!==JSON.stringify(target))throw Error('只读预览已变化');
    return {previews,pageCount:current.pageLineage.openedPageTokens.length};
  }

  return {
    handle, status, save, savedResult, getContext:reviewedContext,
    async openReadonlyRenderer(url,id) {
      if(readOnly||!status().ready)throw Error('请先打开源课件');
      const receipt=await command('deckwise:readonly-renderer',{url,id},'deckwise:readonly-renderer');
      if(receipt?.id!==id)throw Error('只读渲染器连接错误');
    },
    closeReadonlyRenderer(id) {
      if(client)queue.push({type:'deckwise:readonly-renderer-close',payload:{id}});
    },
    async renderSavedPage(page,signal,assertCurrent) {
      return (await renderSavedPages(page,[false],signal,assertCurrent)).previews[0];
    },
    async renderSavedPagePair(page,signal,assertCurrent) {
      const {previews:[normal,textless],pageCount}=await renderSavedPages(page,[false,true],signal,assertCurrent);
      if(normal.image.width!==textless.image.width||normal.image.height!==textless.image.height)throw Error('只读预览已变化');
      return {normal,textless,pageCount};
    },
    async nativeTeachingRoute(operation,args,page,canDispatch) {
      const owner=client;
      // A sibling page's autosave is transient, not a lost narration target.
      while(saving)await saving;
      if(!ready||frozen||!teaching?.isReady()||readOnly||owner!==client||!owner||!canDispatch()||!Number.isSafeInteger(page)||page<1||page>100||
        !['open','notes-context','narration-context','narration-visual','write','adopt-audio','assessment-insert','media:list'].includes(operation))throw Error('当前原生教学页不可用');
      // A delayed heartbeat is not a disconnect; verify the same client with a real request.
      const before=await context();
      while(saving)await saving;
      if(owner!==client||!canDispatch())throw Error('编辑器会话已改变');
      if(!status().nativeTeaching||saving)throw Error('当前原生教学页不可用');
      if(operation==='adopt-audio'){
        const {bytes,...metadata}=args.command;
        args={...args,command:{...metadata,bytesBase64:Buffer.from(bytes).toString('base64')}};
      }
      const result=await command('document:native-teaching',{binding:owner.binding,operation:'route',routeOperation:operation,args,page},'document:native-teaching-result');
      if(owner===client&&['write','adopt-audio','assessment-insert'].includes(operation)&&result?.routed)dirty=true;
      if(owner!==client||!canDispatch())throw Error('编辑器会话已改变');
      if(!result?.routed)return undefined;
      const project = result.routed.value?.project;
      if (operation === 'open' && Array.isArray(project?.pages)) {
        result.routed.value.project = { ...project, pages: project.pages.map(
          ({ assessmentKind: _assessmentKind, manualAssessment: _manualAssessment, ...page }) => page) };
      }
      return operation==='narration-context'?{value:{...result.routed.value,editor:before}}:result.routed;
    },
    usesEmbeddedTeaching: () => embeddedTeaching,
    setFadeInvalidator(callback) { invalidateFade=callback; },
    setImageService(service) { imageService=service; },
    async reviewImageTarget(asset,target) {
      const owner=client, binding=owner?.binding;
      if(!binding)throw Error('Editor disconnected');
      const result=await command('document:review-image-target',{binding,asset,target},'document:image-target-reviewed');
      if(owner!==client||['projectId','documentId','sessionId'].some(key=>result[key]!==binding[key])||result.page!==target.page||result.readOnly)throw Error('图片目标已改变');
      imageMetadata=JSON.stringify(asset);
      return result;
    },
    async imageSource(expected, selected, includeReference = selected, background = false) {
      const owner = client;
      const assertTarget = async () => {
        const current = await context();
        if (owner !== client || current.readOnly || ['projectId','documentId','sessionId','page','editGeneration'].some(key => current[key] !== expected[key]))
          throw Error('图片目标已改变');
      };
      await assertTarget();
      const result = await command('deckwise:image-source', { page: expected.page, selected, includeReference, background }, 'deckwise:image-source');
      await assertTarget();
      if (![result.width, result.height].every(value => Number.isFinite(value) && value > 0)) throw Error('幻灯片尺寸无效');
      return result;
    },
    async replaceSceneBackground(expected, bytes, size, check) {
      if (bytes.length>4*1024*1024 || dirty || saving || !status().ready) throw Error('请先保存目标页，背景 PNG 上限为 4 MB');
      const owner=client,current=await context();
      if(owner!==client||current.readOnly||['projectId','documentId','sessionId','page','editGeneration'].some(key=>current[key]!==expected[key]))
        throw Error('背景目标页已改变');
      await check();
      const result=await command('deckwise:replace-background',{page:current.page,...size,
        png:'data:image/png;base64,'+bytes.toString('base64')},'deckwise:replace-background');
      if(owner!==client||result?.page!==current.page||result.applied!==true)throw Error('背景修改结果待确认');
      dirty=true;
      return {page:current.page};
    },
    async applyGeneratedImage(expected, asset, bytes, operation, check, description, selectionId) {
      if (operation !== 'insert' && operation !== 'replace') throw Error('图片操作无效');
      const owner = client;
      const sameTarget = (current, generation = expected.editGeneration) => owner === client && !current.readOnly &&
        current.editGeneration === generation && ['projectId','documentId','sessionId','page'].every(key => current[key] === expected[key]);
      const current = await context();
      if (!status().ready || !sameTarget(current)) throw Error('生成图片的目标页已改变');
      let placement = {};
      if (operation === 'insert') {
        const { width, height } = await this.imageSource(current, false);
        const scale = Math.min(width * 0.55 / asset.width, height * 0.32 / asset.height);
        const widthMm = asset.width * scale, heightMm = asset.height * scale;
        placement = { xMm: (width - widthMm) / 2, yMm: (height - heightMm) / 2, widthMm, heightMm };
      }
      await check();
      const reviewed = await this.reviewImageTarget(asset, { page: current.page, editGeneration: current.editGeneration, operation });
      const tool = operation === 'replace' ? 'replace_slide_image_from_asset' : 'insert_slide_image_from_asset';
      if (!sameTarget(reviewed, reviewed.editGeneration) || !reviewed.capabilities.some(item => item.name === tool))
        throw Error(operation === 'replace' ? '请在幻灯片上选中要替换的图片' : '请先取消幻灯片上的选择，再插入图片');
      await check();
      if (selectionId!==undefined&&(await this.imageSource(reviewed,true,false)).selectionId!==selectionId)
        throw Error('当前选中的图片已改变');
      if (!sameTarget(await context(), reviewed.editGeneration)) throw Error('生成图片的目标页已改变');
      const input = { ...owner.binding, requestId: randomUUID(), editGeneration: reviewed.editGeneration, tool,
        input: { assetId: asset.assetId, ...placement } };
      consumeRequest(input);
      const result = await command('document:execute-image', { command: input, bytesBase64: bytes.toString('base64') }, 'document:command-result', input.requestId);
      assertPptEditorCommandResponse(input, result);
      if (result.status !== 'verified' || result.result.page !== expected.page || result.result.sha256 !== asset.sha256)
        throw Error('编辑器未确认图片已插入');
      dirty = true;
      if (description) {
        await check();
        const taggedTarget = await context();
        if (!sameTarget(taggedTarget, taggedTarget.editGeneration)) throw Error('艺术字图片已插入，编辑器选择已改变');
        const tagged = await command('deckwise:image-source', { page: expected.page, selected: true,
          art: { imageId: result.result.imageId, description } }, 'deckwise:image-source');
        if (tagged.description !== description) throw Error('编辑器未确认艺术字内容');
      }
      return { page: expected.page };
    },
    async configureTheme(value) {
      if (value !== 'light' && value !== 'dark') throw Error('编辑器主题无效');
      theme = value;
      if (!client) return;
      const owner = client;
      const next = themeQueue.then(() => owner === client ? command('document:configure-ui', {theme:value}, 'document:ui-configured') : undefined);
      themeQueue = next.catch(() => {});
      await next;
    },
    async configureTeaching(open) {
      if (typeof open !== 'boolean' || !status().nativeTeaching) throw Error('教学侧栏尚未就绪');
      await command('document:configure-ui',{teachingOpen:open},'document:ui-configured');
      teachingOpen=open;
      return status();
    },
    async freezeForSourceAdoption(expected,originalContext) {
      if (!status().ready || readOnly || dirty || saving || classroomSave || sourceSha256!==expected.sha256 ||
          ['projectId','documentId','sessionId'].some(key=>client?.binding[key]!==expected[key])) throw Error('课件已改变，请重新打开');
      const owner=client;
      try {
        await command('deckwise:freeze',{},'deckwise:frozen');
        const current=await context();
        if (owner!==client || dirty || saving || current.page!==originalContext.page || current.editGeneration!==originalContext.editGeneration ||
            sourceSha256!==expected.sha256 || ['projectId','documentId','sessionId'].some(key=>client?.binding[key]!==expected[key])) throw Error('课件已改变，请重新打开');
        frozen=true;teaching?.close();
      } catch(error) { if(client===owner)queue.push({type:'deckwise:unfreeze'});throw error; }
    },
    async reopenAfterAdoption(path,page,savedDraft,sha256) {
      if (!frozen || path!==sourceFile || !client) throw Error('课件重开目标已改变');
      reopeningPage=page;
      reopeningSha256=sha256;
      const previous=client;reopeningToken=randomUUID();queue.push({type:'deckwise:reload',token:reopeningToken,savedDraft});
      const deadline=Date.now()+120_000;
      while(Date.now()<deadline){if(client!==previous && status().ready)return;if(failure)throw Error(failure);await delay(100);}
      throw Error('课件重新打开超时，请关闭后重新打开');
    },
    async configurePage(page) {
      if (!Number.isSafeInteger(page) || page<1 || !status().ready) throw Error('课件页面不可用');
      await command('document:configure-ui',{page},'document:ui-configured');
    },
    async applyClassroomPage(expected,payload,saveInput) {
      if (!status().ready || dirty || saving || classroomSave || !client || sourceSha256!==expected.sha256 ||
          ['projectId','documentId','sessionId'].some(key=>client.binding[key]!==expected[key])) throw Error('Quiz 保存目标已改变，请刷新');
      const assetsBase64=Object.fromEntries(Object.entries(payload.assets ?? {}).map(([id,bytes])=>[id,Buffer.from(bytes).toString('base64')]));
      const result=await command('document:apply-quiz-page',{...payload,assets:undefined,assetsBase64},'document:command-result');
      if (!result || result.applied!==true || result.page!==payload.page || result.editGeneration!==payload.editGeneration ||
          ['projectId','documentId','sessionId'].some(key=>result[key]!==expected[key])) throw Error('Quiz 更新未得到编辑器确认');
      classroomSave=saveInput;dirty=true;
      await save();classroomSave=undefined;
    },
    binding:()=>client?.binding && {...client.binding},
    sourceHash:()=>sourceSha256,
    savedPptxSnapshot() {
      if (!status().ready || readOnly || saving || !sourceSha256) throw Error('请先打开可编辑的 PPTX 并完成保存');
      return {path:savedSnapshotPath,revision:savedRevision,sha256:sourceSha256};
    },
    async ensureSaved() {
      if (!status().ready || readOnly) throw Error('请先打开可编辑课件');
      while (saving || dirty) await (saving ?? save());
    },
    async dispatch(input, canDispatch=()=>true) {
      if(input.tool==='set_slide_fade')throw Error('渐隐需要先检查保存的课件');
      const owner=client;
      if(!owner||['projectId','documentId','sessionId'].some(key=>input[key]!==owner.binding[key]))throw Error('编辑器会话已改变');
      consumeRequest(input);
      const current=await context();
      if(owner!==client)throw Error('编辑器会话已改变');
      if(['projectId','documentId','sessionId'].some(key=>input[key]!==current[key]) || input.editGeneration!==current.editGeneration)throw new Error('编辑器上下文已改变，请重新读取');
      if(!current.capabilities?.some(capability=>capability.name===input.tool) || (current.readOnly&&input.tool!=='get_presentation_text'))throw new Error('编辑器未开放此能力');
      if(!canDispatch())throw new Error('PPT 操作已取消或编辑器已切换');
      let type='document:execute',payload=input;
      if(['replace_slide_image_from_asset','insert_slide_image_from_asset'].includes(input.tool)) {
        if(!imageService)throw Error('图片尚未审阅');
        const image=await imageService.load(input.input?.assetId,input);
        image.assertCurrent();
        if(!canDispatch()||owner!==client||JSON.stringify(image.asset)!==imageMetadata)throw Error('图片审阅已过期');
        type='document:execute-image';payload={command:input,bytesBase64:Buffer.from(image.bytes).toString('base64')};
      }
      const response=await command(type,payload,'document:command-result',input.requestId);
      return checkResult(input,response);
    },
    async reviewFade(authorization) {
      const current=await context();
      if(current.editGeneration!==authorization.editGeneration||current.page!==authorization.page||`sha256:${sourceSha256}`!==authorization.sourceHash||dirty||saving)throw Error('渐隐检查已过期');
      return command('document:review-fade',{binding:client.binding,authorization},'document:context');
    },
    async executeFade(input,authorization,_workspace,assertCurrent,canDispatch,signal) {
      if(input.tool!=='set_slide_fade'||input.editGeneration!==authorization.editGeneration||['projectId','documentId','sessionId'].some(key=>client?.binding[key]!==input[key]))throw Error('渐隐目标已改变');
      consumeRequest(input);
      await assertCurrent();signal?.throwIfAborted();
      if(!canDispatch()||dirty||saving||`sha256:${sourceSha256}`!==authorization.sourceHash||['projectId','documentId','sessionId'].some(key=>client?.binding[key]!==input[key]))throw Error('渐隐目标已改变');
      return checkResult(input,await command('document:execute-fade',{command:input,authorization},'document:command-result',input.requestId));
    },
    async preview(page, expected) {
      if ((!readOnly && !expected) || !status().ready || !Number.isSafeInteger(page) || page < 1 || page > 100) throw new Error("Preview requires a ready document and a valid page");
      const owner = client;
      const current = await context();
      if (expected && ['documentId','sessionId','projectId','editGeneration','page'].some(key => expected[key] !== current[key])) throw Error('参考页已改变');
      const result = await command("document:render-page-preview", { binding: client.binding, editGeneration: current.editGeneration, page }, "document:page-preview");
      const bytes = Buffer.from(result.pngBase64 ?? "", "base64");
      if (owner !== client || result.page !== page || result.mime !== "image/png" || bytes.length < 33 || bytes.length > 8 * 1024 * 1024 || bytes.readUInt32BE(0) !== 0x89504e47) throw new Error("Invalid page preview");
      return { page, sourceSha256: result.sourceSha256, pageToken: result.pageToken, bytes };
    },
    readText: async () => (await execute("get_presentation_text", { maxChars: 8000 })).result,
    async addText(text,canDispatch,page) {
      const session = client;
      const result = await execute("add_slide_text", { text },canDispatch,page);
      if (client !== session) throw new Error("Editor session changed before save; inspect the edit before retrying");
      const receipt = await save();
      return { ...result.result, saved: receipt };
    },
    close: disconnect,
  };
}
