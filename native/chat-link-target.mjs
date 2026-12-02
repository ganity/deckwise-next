import {toWorkspaceRel,unwrapAtFileRef} from '../renderer/vendor/apps/desktop/src/lib/chat-links.ts';

export function chatLinkTarget(url, root) {
  if (/^https?:\/\/\S+$/i.test(url)) return {kind:'url',url};
  const at=unwrapAtFileRef(url);
  if(at?.startsWith('/'))return {kind:'file',path:at,name:at.split('/').pop()};
  if(at){const path=toWorkspaceRel(at,root);return path?{kind:'file',path,name:path.split('/').pop()}:null;}
  if (!url || url.startsWith('#') || /^[a-z][a-z\d+.-]*:/i.test(url) || url.startsWith('//')) return null;
  let decoded;try{decoded=decodeURIComponent(url.split(/[?#]/,1)[0]);}catch{return null;}
  const path=toWorkspaceRel(decoded,root);
  return path ? {kind:'file',path,name:path.split('/').pop()} : null;
}
