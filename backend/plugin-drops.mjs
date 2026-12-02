import {mkdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const maxBytes=64*1024*1024;

export function pluginDrops(token) {
  const directory=join(tmpdir(),`deckwise-plugin-${token}`),files=new Map();
  let closed=false,usedBytes=0,pending=Promise.resolve();
  const close=()=>{closed=true;void pending.finally(()=>rm(directory,{recursive:true,force:true})).catch(()=>{});};
  const stage=async(request,name,entry)=>{
    if(closed||files.size>=32||!/^[a-f0-9-]{36}$/.test(entry)||!name||name.length>180||/[\\/:*?"<>|\x00-\x1f]/.test(name)||!name.trim()||name==='.'||name==='..')throw Error('拖放文件无效或超出数量限制');
    const folder=join(directory,entry),path=join(folder,name);
    if(files.has(path))throw Error('拖放文件已注册');
    const size=Number(request.headers['content-length']);
    if(!Number.isSafeInteger(size)||size<0||usedBytes+size>maxBytes)throw Error('拖放文件合计不能超过 64 MB');
    usedBytes+=size;files.set(path,false);
    try{
      const chunks=[];let read=0;
      for await(const chunk of request){read+=chunk.length;if(read>size)throw Error('拖放文件大小无效');chunks.push(chunk);}
      if(read!==size||closed)throw Error('拖放文件上传中断');
      const save=(async()=>{await mkdir(directory,{recursive:true,mode:0o700});await mkdir(folder,{mode:0o700});await writeFile(path,Buffer.concat(chunks,size),{mode:0o600,flag:'wx'});})();
      pending=Promise.allSettled([pending,save]);
      await save;
      if(closed)throw Error('插件面板已关闭');
      files.set(path,true);
      return path;
    }catch(error){files.delete(path);usedBytes-=size;throw error;}
  };
  return {directory,stage,close,registered:path=>files.get(path)===true?path:undefined};
}

export function capturePanelDrops(directory,endpoint) {
  const paths=new WeakMap(),files=new Map(),uploads=new Map();
  function remember(received){
    for(const file of received){
      if(files.size>=32)break;
      const entry=crypto.randomUUID(),separator=directory.includes('\\')?'\\':'/';
      const path=[directory,entry,file.name].join(separator);
      paths.set(file,path);files.set(path,{entry,file});
    }
  }
  window.addEventListener('drop',event=>{
    if(!event.isTrusted)return;
    const received=[...(event.dataTransfer?.files??[])];
    if(received.length){event.preventDefault();remember(received);return;}
    if(!event.dataTransfer?.types.includes('text/uri-list')||event.dataTransfer.getData('text/uri-list'))return;
    // Linux WebKit reports an empty URI when it cannot expose the dragged file.
    event.preventDefault();event.stopImmediatePropagation();
    document.querySelector('[data-deckwise-drop-picker]')?.remove();
    const button=document.createElement('button'),picker=document.createElement('input');
    const target=event.target;
    button.type='button';button.dataset.deckwiseDropPicker='';button.textContent=navigator.language.startsWith('zh')?'选取拖入的文件…':'Choose dropped files…';
    Object.assign(button.style,{position:'fixed',right:'12px',bottom:'12px',zIndex:'2147483647'});
    picker.type='file';picker.multiple=true;
    button.addEventListener('click',()=>picker.click());
    picker.addEventListener('change',()=>{
      if(!picker.files.length)return;
      const transfer=new DataTransfer();remember(picker.files);
      for(const file of picker.files)transfer.items.add(file);
      button.remove();(target?.isConnected?target:document.body).dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
    });
    document.body.append(button);
    button.focus();
  },{capture:true});
  return {path:file=>paths.get(file)??null,stage:path=>{
    const pending=files.get(path);
    if(!pending)return Promise.reject(Error('请将文件拖入当前插件面板'));
    if(!uploads.has(path))uploads.set(path,fetch(endpoint+'?'+new URLSearchParams({entry:pending.entry,name:pending.file.name}),{
      method:'POST',body:pending.file,headers:{'Content-Type':'application/octet-stream'},
    }).then(async response=>{
      const result=await response.json();
      if(!response.ok||result.path!==path)throw Error(result.error??'拖放文件路径不匹配');
    }));
    return uploads.get(path);
  }};
}
