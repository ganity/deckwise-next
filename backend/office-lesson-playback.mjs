function holdLessonFrame(cover, slide) {
  const source = slide?.canvas.querySelector('canvas');
  if (!source?.width || !source.height) return;
  const frame = cover.ownerDocument.createElement('canvas');
  frame.width = source.width;
  frame.height = source.height;
  const context = frame.getContext('2d');
  if (!context) return;
  context.drawImage(source, 0, 0);
  frame.setAttribute('aria-hidden', 'true');
  frame.dataset.teachingLessonFrame = '';
  frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;object-position:top;pointer-events:none;';
  cover.querySelector('[data-teaching-lesson-frame]')?.remove();
  cover.prepend(frame);
  cover.style.zIndex = '10001';
  cover.style.alignItems = 'end';
  cover.style.justifyContent = 'start';
  cover.querySelector('button')?.focus();
}

function releaseLessonFrame(doc) {
  const frame = doc.querySelector('[data-teaching-lesson-frame]');
  if (!frame) return;
  frame.parentElement.style.zIndex = '9999';
  frame.remove();
}

function preloadLessonMedia(run, teaching, readMedia) {
  const assets = new Map();
  run.media = { page: run.page + 1, revision: teaching.revision, assets };
  let remaining = 16 * 1024 * 1024;
  for (const action of teaching.pages[run.page]?.actions ?? []) {
    const id = action.audioAssetId ?? action.videoAssetId;
    if (typeof id !== 'string' || assets.has(id)) continue;
    const item = teaching.media.find(asset => asset.id === id);
    if (!item || item.byteLength > remaining) continue;
    remaining -= item.byteLength;
    assets.set(id, readMedia(id).catch(() => undefined));
  }
}

// shortcut: these hooks match the pinned WiseOffice bundle, remove them when the editor pin includes the source fix.
export function optimizeOfficeLessonPlayback(source) {
  const patches = [
    ['ve=null,ye=!1,I=!1,be,xe=e=>{', 've=null,ye=!1,I=!1,be,deckwiseLessonCatalogsDeferred=false,xe=e=>{'],
    ['me++,le?.dispose(),le=null,de=null;let t=ve;', 'if(e&&ve){if(e.continuous)e.cover.querySelector("button")?.focus();else holdLessonFrame(e.cover,ve)}me++,le?.dispose(),le=null,de=null;let t=ve;'],
    ['||Ls()&&o&&m?.project.teachingRevision===_.project.teachingRevision)', '||Ls()&&o&&m?.project.teachingRevision===_.project.teachingRevision&&(!deckwiseLessonCatalogsDeferred||n))'],
    ['let S=m.viewId,C=await Promise.allSettled', 'if(n&&_e===n){deckwiseLessonCatalogsDeferred=true;return}deckwiseLessonCatalogsDeferred=false;let S=m.viewId,C=await Promise.allSettled'],
    ['let t=await Oe(e.assessmentSpeech?', 'let media=t?.media;let cached=!e.assessmentSpeech&&media?.page===m.pageNumber&&media.revision===m.project.teachingRevision?await media.assets.get(e.audioAssetId??e.videoAssetId):undefined;if(!_())return;let tAudio=cached?{bytes:await cached.arrayBuffer(),mimeType:cached.type}:t?.continuous&&!e.assessmentSpeech?(await ac(e.type===`speech`?`tts:preview`:`media:preview`,{...ke(),actionId:e.id},m.pageNumber)).value:await Oe(e.assessmentSpeech?'],
    ['if(y+=t.bytes.byteLength,y>268435456)', 'if(y+=tAudio.bytes.byteLength,y>268435456)'],
    ['new Blob([t.bytes],{type:t.mimeType}));pe.push(n)', 'new Blob([tAudio.bytes],{type:tAudio.mimeType}));pe.push(n)'],
    ['j.remove(),e.onReady())', 'j.remove(),releaseLessonFrame(e.doc),e.onReady())'],
    ['g.append(_,b),g.addEventListener', 'g.style.padding="12px";g.style.gap="8px";_.style.cssText=b.style.cssText="position:relative;background:#1c2027;color:#fff;border:1px solid #424750;border-radius:6px;padding:6px 9px;";g.append(_,b),g.addEventListener'],
    ['let c=await a;if(c)throw c;x.finishPage=void 0', 'if(Ls()&&x.page<x.total)setTimeout(()=>{if(_e!==x||x.page!==r||x.navigating||!ve)return;try{const saved=Rs();if(saved?.revision===o)preloadLessonMedia(x,saved,qs)}catch{}},0);let c=await a;if(c)throw c;x.finishPage=void 0'],
    ['finally{Pe()}};function $e(t,n)', 'finally{if(!_e&&deckwiseLessonCatalogsDeferred&&!a&&!c&&m&&!Ee()&&!y&&!k)await He(xo.getContext(e));Pe()}};function $e(t,n)'],
    ["function p8(e,t,n,r){", "function p8(e,t,n,r,retainedCanvas){"],
    ["let a=f8(e,!0);", "let a=f8(e,!0,\"bound\",retainedCanvas);"],
    ["function dTe(e,t,n,r){if(f8(e,!0,`native`).effects", "function dTe(e,t,n,r,retainedCanvas){if(f8(e,!0,`native`,retainedCanvas).effects"],
    ["try{i=p8(e,t,n,r)}", "try{i=p8(e,t,n,r,retainedCanvas)}"],
    ["dTe(m.pageNumber,c,m.teachingObjects??[],n)", "dTe(m.pageNumber,c,m.teachingObjects??[],n,t?.retained?.canvas)"],
    ["function f8(e,t=!1,n=`bound`)", "function f8(e,t=!1,n=`bound`,retainedCanvas)"],
    ["||!o||i.isSlideShow?.()||!a?.IsMainSeqFinished", "||!o||(i.isSlideShow?.()&&(!retainedCanvas||a?.DemonstrationDiv!==retainedCanvas))||!a?.IsMainSeqFinished"],
    ["f8(e.page,e.generatedMotions,t&&!n?`bound`:`native`)", "f8(e.page,e.generatedMotions,t&&!n?`bound`:`native`,e.retained?.canvas)"],
    ["let f=e.doc.createElement(`section`);f.dataset.teachingSlideshow", "let f=e.retained?.surface??e.doc.createElement(`section`);f.removeAttribute(\"data-exit-hidden\");f.dataset.teachingSlideshow"],
    ["let p=e.doc.createElement(`div`);p.id=`deckwise-teaching-show-", "let p=e.retained?.canvas??e.doc.createElement(`div`);p.id||=`deckwise-teaching-show-"],
    ["f.append(p,m),e.doc.body.append(f);let g=", "if(!e.retained){f.append(p);e.doc.body.append(f)}f.append(m);let g="],
    ["let le=()=>{if(!C){C=!0,clearTimeout(_)", "const close=()=>{try{if(i.Mode&&i.DemonstrationDiv===p)r.EndDemonstration()}finally{f.remove()}};let le=(retain=false)=>{if(!C){C=!0,clearTimeout(_)"],
    ["try{i.Mode&&i.DemonstrationDiv===p&&r.EndDemonstration()}finally{u?.(),n?.restore(),f.remove()}", "try{if(!retain)close()}finally{u?.(),n?.restore(),m.remove(),h.remove()}"],
    ["n?.install(),r.StartDemonstration(p.id,e.page-1),", "n?.install(),e.retained?r.DemonstrationGoToSlide(e.page-1):r.StartDemonstration(p.id,e.page-1),"],
    ["resume:ne,dispose:le}}function p8", "resume:ne,close,dispose:le}}function p8"],
    ["deckwiseLessonCatalogsDeferred=false,xe=e=>{", "deckwiseLessonCatalogsDeferred=false,deckwiseSelectPlaybackPage=next=>{m=next;h=structuredClone(Te().actions);g=JSON.stringify(h)},xe=e=>{const retained=_e!==e?_e?.retained:undefined;if(_e!==e)_e?.restorePage?.();"],
    ["try{t?.dispose()}finally{ye=n}fe?.remove()", "try{if(t&&e?.continuous){t.dispose(true);e.retained=t}else t?.dispose();retained?.close()}finally{ye=n}fe?.remove()"],
    ["let{effects:e,slide:t}=f8(m.pageNumber)", "let{effects:e,slide:t}=f8(m.pageNumber,false,\"bound\",_e?.retained?.canvas)"],
    ["Ze=(e=!1,t)=>Me(async()=>{if(u)", "Ze=(e=!1,t)=>Me(async()=>{if(u&&!t?.retained)"],
    ["n!==he||u||a)return;if(!m||y)", "n!==he||(u&&!t?.retained)||a)return;if(!m||y)"],
    ["ve=uTe({doc:N,page:m.pageNumber,timelineStepCount:h", "const retained=_e?.retained;ve=uTe({doc:N,page:m.pageNumber,retained,timelineStepCount:h"],
    ["Ae(e.message,!0))}})}finally{ye=!1}let e=ve.controls", "Ae(e.message,!0))}});if(retained){_e.retained=undefined;releaseLessonFrame(N)}}finally{ye=!1}let e=ve.controls"],
    ["};try{xe(x);for(let r=t;", "};try{xe(x);if(Ls()&&!Ce.size&&typeof n.DemonstrationGoToSlide===\"function\"){_.textContent=deckwiseEditorUsesEnglish?\"Preparing the full lesson…\":\"正在准备整课…\";x.continuous=(await Oe(\"lesson:prepare\",{sourceSha256:i}).catch(()=>null))?.continuous===true;C();if(x.continuous){const original=m;x.restorePage=()=>deckwiseSelectPlaybackPage(original)}}for(let r=t;"],
    ["try{n.goToPage(r-1);let t=xo.getContext(e);", "try{if(x.continuous){const next=(await ac(\"open\",{},r))?.value;C();if(!next||next.pageId!==s[r-1]||next.project.source?.sha256!==i||next.project.teachingRevision!==o)throw Error(deckwiseEditorUsesEnglish?\"The presentation changed during playback.\":\"整课放映来源已变化\");if(Ce.has(next.pageId))throw Error(deckwiseEditorUsesEnglish?\"Unsaved teaching draft.\":\"存在未保存的教学草稿\");deckwiseSelectPlaybackPage(next)}else{n.goToPage(r-1);let t=xo.getContext(e);"],
    ["存在未保存的教学草稿；整课放映已停止`)}finally{x.navigating=!1}", "存在未保存的教学草稿；整课放映已停止`)}}finally{x.navigating=!1}"],
    ["let t=!1,a=new Promise(e=>{x.finishPage=n=>{t=!0,e(n)}});if(await Ze(!0,x),C(),!ve&&!t)", "let finished=false,a=new Promise(e=>{x.finishPage=n=>{finished=true,e(n)}});if(await Ze(!0,x),C(),!ve&&!finished)"],
    ["if(C(),S=!0,_e=null,g.remove(),n.goToPage", "if(C(),S=!0,xe(),n.goToPage"],
    ["if(_e?.navigating||d)return", "if(_e?.navigating||_e?.continuous||d)return"],
  ];
  for (const [before, after] of patches) {
    if (!source.includes(before)) throw Error('WiseOffice lesson playback hooks need to match the embedded build');
    source = source.replace(before, after);
  }
  return [holdLessonFrame, releaseLessonFrame, preloadLessonMedia].map(fn => fn.toString()).join('\n') + '\n' + source;
}
