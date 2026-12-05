// Browser-side adapter for the existing Office module's narrow desktop bridge.
(() => {
  let listener;
  let token;
  let connecting;
  let stopped = false;
  let unfreeze = () => {};
  let readonlyRenderer;
  function freezeEditor() {
    unfreeze();
    const blocked = ['keydown','keypress','keyup','beforeinput','input','paste','cut','drop','pointerdown','mousedown','touchstart','click'];
    const removers = [];
    const shield = document.createElement('div');
    shield.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:wait';
    document.documentElement.appendChild(shield);removers.push(()=>shield.remove());
    const visit = document => {
      const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };
      for (const type of blocked) { document.addEventListener(type,stop,true); removers.push(()=>document.removeEventListener(type,stop,true)); }
      for (const frame of document.querySelectorAll('iframe')) { try { if(frame.contentDocument)visit(frame.contentDocument); } catch {} }
    };
    visit(window.document);unfreeze=()=>{for(const remove of removers)remove();};
  }
  const endpoint = (path) => `/api/editor/${path}${path.includes("?") ? "&" : "?"}token=${token}`;
  async function imageSource({ page, selected, includeReference, art, background = false }) {
    const frame = document.querySelector('iframe[name="frameEditor"]')?.contentWindow;
    const api = frame?.editor, logic = api?.WordControl?.m_oLogicDocument;
    const current = api?.getCurrentPage?.();
    if (!logic || current !== page - 1 || api.canEdit?.() !== true) throw Error('参考页已改变');
    const width = logic.GetWidthMM(), height = logic.GetHeightMM();
    if (!selected && !background) return { width, height };
    const controller = logic.GetCurrentController(), image = controller?.selectedObjects?.[0];
    const slide=logic.Slides[current],tree=slide?.cSld?.spTree,common=frame.AscCommon;
    const raster=background?slide?.cSld?.Bg?.bgPr?.Fill?.fill?.RasterImageId:image?.blipFill?.RasterImageId;
    if(!raster)throw Error(background?'当前页没有原生图片背景':'请选择一张已嵌入 PPTX 的图片');
    if (!background && (controller?.selectedObjects?.length !== 1 || !tree?.includes(image) || image.group || image.isPlaceholder?.() ||
        image.getObjectType?.() !== frame.AscDFH?.historyitem_type_ImageShape))
      throw Error('请选择一张已嵌入 PPTX 的图片');
    const aspect = background?width/height:image.spPr?.xfrm?.extX / image.spPr?.xfrm?.extY;
    if (art) {
      if (image.Id !== art.imageId || typeof art.description !== 'string' || art.description.length > 4000 ||
          typeof image.setDescription !== 'function') throw Error('艺术字图片已改变');
      logic.StartAction(frame.AscDFH.historydescription_Presentation_AddFlowImage);
      try { image.setDescription(art.description); } finally { logic.FinalizeAction(); }
      logic.Document_UpdateInterfaceState();
      if (image.getCNvProps?.()?.descr !== art.description) throw Error('编辑器未确认艺术字内容');
    }
    const description = background?undefined:image.getCNvProps?.()?.descr;
    const selectionId = background?raster:String(image.Id);
    if (!includeReference) return { width, height, aspect, description, selectionId };
    const currentSelection=()=>api.getCurrentPage?.()===current && (background
      ? logic.Slides[current]===slide && slide.cSld.Bg?.bgPr?.Fill?.fill?.RasterImageId===raster
      : logic.GetCurrentController()?.selectedObjects?.[0]===image);
    const url = common.getFullImageSrc2(raster);
    if (!/^(blob:|data:image\/(?:png|jpeg|webp);base64,)/u.test(url) || !common.g_oDocumentUrls.getImageLocal(url))
      throw Error('无法读取所选图片，请选择已嵌入 PPTX 的图片');
    const response = await frame.fetch(url, { signal: AbortSignal.timeout(5000) });
    const blob = await response.blob();
    if (!response.ok || blob.size < 1 || blob.size > (background ? 30 : 8) * 1024 * 1024 || !currentSelection()) throw Error('图片过大或选择已改变');
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error('无法读取所选图片'));
      reader.readAsDataURL(blob);
    });
    if (!currentSelection()) throw Error('选择已改变');
    return { data, width, height, aspect, description, selectionId };
  }
  async function replaceBackground({page,png,width,height}) {
    const frame = document.querySelector('iframe[name="frameEditor"]')?.contentWindow;
    const api = frame?.editor, logic = api?.WordControl?.m_oLogicDocument;
    const common = frame?.AscCommon, slide = logic?.Slides?.[page-1];
    const background = slide?.cSld?.Bg, history = common?.History;
    const original = background?.bgPr?.Fill?.fill?.RasterImageId;
    const tree = slide?.cSld?.spTree?.slice();
    const historyIndex = history?.Index, historyPoint = history?.Points?.[historyIndex];
    const check = () => {
      if (!logic || !common || !slide || !original || !tree ||
          api.getCurrentPage?.() !== page-1 || logic.Slides[page-1] !== slide ||
          slide.cSld.Bg !== background || slide.cSld.Bg.bgPr.Fill.fill.RasterImageId !== original ||
          !history || history.Index !== historyIndex || history.Points[historyIndex] !== historyPoint ||
          tree.length !== slide.cSld.spTree.length || tree.some((item,index)=>item!==slide.cSld.spTree[index]) ||
          api.canEdit?.() !== true || logic.CanEdit?.() !== true || logic.IsMasterMode?.() !== false ||
          api.isLongAction?.() || api.isSlideShow?.() || common.CollaborativeEditing?.Get_GlobalLock() ||
          frame.AscDFH?.historydescription_Presentation_ChangeBackground === undefined ||
          common.changestype_SlideBg === undefined || logic.IsSelectionLocked(common.changestype_SlideBg,[slide]))
        throw Error('此页背景已变化，或没有可替换的场景图片背景');
    };
    check();
    if (typeof png !== 'string' || png.length > 5592440 || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/u.test(png)) throw Error('无效的背景图片');
    const local = await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('图片载入超时')),10000);
      common.sendImgUrls(api,[png],items=>{
        try {
          const path=items?.[0]?.path, name=path&&common.g_oDocumentUrls.imagePath2Local(path);
          const url=name&&common.getFullImageSrc2(name);
          if(!name||items.length!==1||common.g_oDocumentUrls.getImageLocal(url)!==name)throw Error('无法载入背景图片');
          api.ImageLoader.LoadImagesWithCallback([url],()=>{
            clearTimeout(timer);
            const image=api.ImageLoader.LoadImage(url,1)?.Image;
            if(image?.naturalWidth!==width||image?.naturalHeight!==height){reject(Error('背景图片尺寸不匹配'));return;}
            resolve(name);
          });
        } catch(error) {clearTimeout(timer);reject(error);}
      });
    });
    check();
    const next=background.createFullCopy();
    next.bgPr.Fill.fill.RasterImageId=local;
    logic.StartAction(frame.AscDFH.historydescription_Presentation_ChangeBackground);
    try {
      slide.changeBackground(next);
      logic.Recalculate({Drawings:{All:true,Map:{}}});
      logic.Document_UpdateInterfaceState();
      logic.DrawingDocument.UpdateThumbnailsAttack();
    } finally {
      logic.FinalizeAction();
    }
    if(slide.cSld.Bg!==next||tree.some((item,index)=>item!==slide.cSld.spTree[index]))
      throw Error('背景保存前检查失败');
    return {page,applied:true};
  }
  async function connect() {
    const reopenToken = window.sessionStorage.getItem('deckwise-reopen-token');
    window.sessionStorage.removeItem('deckwise-reopen-token');
    if (reopenToken) freezeEditor();
    try {
      const response = await fetch("/api/editor/connect", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ isolated: crossOriginIsolated, sharedArrayBuffer: typeof SharedArrayBuffer === "function", ...(reopenToken ? {reopenToken} : {}) }),
      });
      if (!response.ok) throw new Error(`Office connect failed (${response.status})`);
      token = (await response.json()).token;
    } catch (error) { if (reopenToken) unfreeze(); throw error; }
    void poll();
  }
  async function poll() {
    try {
      const response = await fetch(endpoint("next?catalog=1"));
      if (response.status === 403) { stopped = true; freezeEditor(); throw new Error("Host session ended; reconnect the saved courseware from the Office panel"); }
      if (!response.ok) throw new Error(`Office poll failed (${response.status})`);
      const { command, catalogCommand } = await response.json();
      if (command?.type === 'deckwise:reload') {
        const saved = command.savedDraft;
        if (saved && typeof saved.projectId === 'string') {
          try {
            const key = `maic-classroom-draft:${saved.projectId}`;
            const draft = JSON.parse(window.localStorage.getItem(key) || 'null');
            if (draft && draft.projectId === saved.projectId && draft.revision === saved.revision && draft.sourceRevision === saved.sourceRevision &&
                JSON.stringify(draft.classroom) === JSON.stringify(saved.classroom)) window.localStorage.removeItem(key);
          } catch { /* Retain a draft that cannot be compared safely. */ }
        }
        stopped = true; window.sessionStorage.setItem('deckwise-reopen-token',command.token); window.location.reload(); return;
      }
      if (command?.type === 'deckwise:freeze') {
        freezeEditor();
        await fetch(endpoint('event'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message:{type:'deckwise:frozen',id:command.id}})});
      } else if(command?.type === 'deckwise:unfreeze') unfreeze();
      if(command?.type==='deckwise:readonly-renderer'){
        const {id,url}=command.payload;
        let message;
        try{
          const source=new URL(url);
          if(readonlyRenderer||source.protocol!=='http:'||source.hostname!=='127.0.0.1'||!source.port||
            source.pathname!=='/module.html'||source.search!=='?deckwise=1')throw Error('只读课件预览连接无效');
          const frame=document.createElement('iframe');
          frame.title='只读课件预览';
          frame.setAttribute('allow','cross-origin-isolated');
          frame.setAttribute('tabindex','-1');
          frame.setAttribute('aria-hidden','true');
          frame.style.cssText='position:fixed;left:-2000px;top:0;width:1280px;height:800px;border:0;pointer-events:none';
          frame.src=source.href;
          document.documentElement.append(frame);
          readonlyRenderer={id,frame};
          message={type:command.type,payload:{id}};
        }catch(error){message={type:'document:error',payload:{message:error.message}};}
        await fetch(endpoint('event'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message:{...message,id:command.id}})});
      }else if(command?.type==='deckwise:readonly-renderer-close'&&readonlyRenderer?.id===command.payload?.id){
        readonlyRenderer.frame.remove();readonlyRenderer=undefined;
      }
      if (['deckwise:image-source','deckwise:replace-background'].includes(command?.type)) {
        const message = await (command.type==='deckwise:image-source'?imageSource(command.payload):replaceBackground(command.payload))
          .then(payload => ({ type: command.type, payload }),
          error => ({ type: 'document:error', payload: { message: error.message } }));
        await fetch(endpoint('event'), { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message: { ...message, id: command.id } }) });
      }
      if(command?.type === 'document:apply-quiz-page' && command.payload?.assetsBase64) {
        command.payload.assets=Object.fromEntries(Object.entries(command.payload.assetsBase64).map(([id,value])=>[id,Uint8Array.from(atob(value),char=>char.charCodeAt(0))]));
        delete command.payload.assetsBase64;
      }
      if(command?.type === 'document:execute-image' && typeof command.payload?.bytesBase64 === 'string') {
        command.payload.bytes=Uint8Array.from(atob(command.payload.bytesBase64),char=>char.charCodeAt(0));
        delete command.payload.bytesBase64;
      }
      if(command?.type === 'document:native-teaching' && command.payload?.routeOperation === 'adopt-audio') {
        const media = command.payload.args.command;
        media.bytes = Uint8Array.from(atob(media.bytesBase64), char => char.charCodeAt(0)).buffer;
        delete media.bytesBase64;
      }
      if (command?.type === 'document:open-buffer') {
        window.deckwiseEditorHost.usesHostTeaching = command.payload.useEmbeddedTeaching !== true;
        delete command.payload.useEmbeddedTeaching;
      }
      const result = command?.type === 'document:teaching-response' && command.payload?.result;
      if (result && typeof result.bytesBase64 === 'string') {
        const binary = atob(result.bytesBase64);
        result.bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
        delete result.bytesBase64;
      }
      if (command && !command.type.startsWith('deckwise:') && listener) listener(command);
      if (catalogCommand && listener) listener(catalogCommand);
    } catch (error) {
      console.error("DeckWise Next Office bridge", error);
    }
    if (!stopped) setTimeout(() => void poll(), 100);
  }
  window.deckwiseEditorHost = {
    usesHostTeaching: true,
    onCommand(callback) {
      listener = callback;
      connecting ??= connect();
      return () => { listener = undefined; };
    },
    sendEvent(event) {
      connecting ??= connect();
      void connecting.then(async () => {
        if (event.type === "saved") {
          const metadata = await fetch(endpoint('event'), {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'export-metadata',id:event.id,pageLineage:event.pageLineage})});
          if (!metadata.ok) {
            const message={id:event.id,type:'document:error',payload:{message:`PPTX identity failed (${metadata.status})`}};
            await fetch(endpoint('event'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message})});
            throw new Error(message.payload.message);
          }
          const response = await fetch(endpoint(`export?id=${encodeURIComponent(event.id)}`), {
            method: "POST", headers: { "content-type": "application/octet-stream" }, body: event.bytes,
          });
          if (!response.ok) throw new Error(`PPTX commit failed (${response.status})`);
        } else {
          if (event.message?.type === "document:page-preview" && event.message.payload?.png instanceof Uint8Array) {
            const bytes = event.message.payload.png;
            let binary = "";
            for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
            event = { ...event, message: { ...event.message, payload: { ...event.message.payload, png: undefined, pngBase64: btoa(binary) } } };
          }
          const response = await fetch(endpoint("event"), {
            method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(event),
          });
          if (!response.ok) throw new Error(`Office event failed (${response.status})`);
        }
      }).catch((error) => console.error("DeckWise Next Office bridge", error));
    },
  };
  window.addEventListener("pagehide", () => {
    stopped = true;
    if (token) navigator.sendBeacon(endpoint("disconnect"));
  });
})();
