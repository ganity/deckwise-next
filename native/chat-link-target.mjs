import {toWorkspaceRel,unwrapAtFileRef} from '../renderer/vendor/apps/desktop/src/lib/chat-links.ts';

export function workspacePptxReference(text) {
  return /^@"([^"\\/\r\n]+\.pptx)"$/iu.exec(text)?.[1];
}

export function chatLinkTarget(url, root) {
  if (/^https?:\/\/\S+$/i.test(url)) return {kind:'url',url};
  const at=unwrapAtFileRef(url)??workspacePptxReference(url);
  if(at && (at.startsWith('/') || /^[a-z]:\//i.test(at)))return {kind:'file',path:at,name:at.split('/').pop()};
  if(at){const path=toWorkspaceRel(at,root);return path?{kind:'file',path,name:path.split('/').pop()}:null;}
  if (!url || url.startsWith('#') || (/^[a-z][a-z\d+.-]*:/i.test(url) && !/^[a-z]:[\\/]/i.test(url))) return null;
  let decoded;try{decoded=decodeURIComponent(url.split(/[?#]/,1)[0]);}catch{return null;}
  if (/^[\\/]{2}/u.test(decoded) && !/^[\\/]{2}[^\\/]+[\\/][^\\/]+/u.test(root??'')) return null;
  const path=toWorkspaceRel(decoded,root);
  return path ? {kind:'file',path,name:path.split('/').pop()} : null;
}

export function attachmentLinkTarget(source,href){
  if(!href||href.startsWith('#'))return;
  const path=source.replaceAll('\\','/'),link=href.replaceAll('\\','/');
  const drive=/^[a-z]:\//i,share=/^\/\/([^/]+)\/([^/]+)/.exec(path);
  if(link.startsWith('//')||(!drive.test(link)&&/^[a-z][a-z\d+.-]*:/i.test(link)))return;
  const encodePath=value=>value.split('/').map(encodeURIComponent).join('/');
  try{
    // Resolve within the UNC share, preserving its authority and share name.
    const base=share?'file://'+share[1]+'/'+encodePath(path.slice(share[1].length+3)):
      'file:///'+(drive.test(path)?path.slice(0,2)+encodePath(path.slice(2)):encodePath(path.replace(/^\//,'')));
    const target=new URL(drive.test(link)?'file:///'+link:link,base);
    if(target.protocol!=='file:')return;
    let resolved=decodeURIComponent(target.pathname);
    if(share){
      if(target.host!==new URL(base).host||!resolved.startsWith('/'+share[2]+'/'))return;
      resolved='//'+share[1]+resolved;
    }else{
      if(target.host)return;
      if(/^\/[a-z]:\//i.test(resolved)||(!path.startsWith('/')&&!link.startsWith('/')))resolved=resolved.slice(1);
    }
    return {path:resolved,name:resolved.split('/').pop()||resolved};
  }catch{return;}
}
