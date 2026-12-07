import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {createServer} from 'node:http';
import {lstat,open,readFile,realpath,stat} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {join,resolve} from 'node:path';
import {root,within} from './core.mjs';
import {sendOfficeAsset} from '../office.mjs';

// Each document gets its own origin. The viewer has no Host RPC or file-write endpoint.
export async function openAttachmentOffice(target,extension,authorize){
 const assets=join(root,'resources','wiseoffice'),token=randomUUID();
 const info=await lstat(target);
 let server;
 const close=()=>{server?.close();server?.closeAllConnections();};
 try{
  if(!info.isFile()||info.size>256*1024*1024)throw Error('文档超过 256 MiB 预览上限或不是文件');
  server=createServer(async(req,res)=>{
   try{
    const origin='http://127.0.0.1:'+server.address().port;
    if(req.headers.host!==new URL(origin).host||req.headers.origin&&req.headers.origin!==origin||!['GET','HEAD'].includes(req.method)){res.writeHead(403).end();return;}
    const url=new URL(req.url,origin);
    res.setHeader('cross-origin-opener-policy','same-origin');
    res.setHeader('cross-origin-embedder-policy','require-corp');
    res.setHeader('referrer-policy','no-referrer');
    res.setHeader('content-security-policy',"default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; object-src 'none'; form-action 'none'; base-uri 'self'");
    if(url.pathname==='/favicon.ico'){res.writeHead(204).end();return;}
    if(url.pathname==='/attachment'){
     if(url.searchParams.get('token')!==token||await authorize()!==target){res.writeHead(403).end();return;}
     const file=await open(target,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
     try{
      const current=await file.stat();
      if(!current.isFile()||current.dev!==info.dev||current.ino!==info.ino||current.size!==info.size||
         current.mtimeMs!==info.mtimeMs||current.ctimeMs!==info.ctimeMs)throw Error('文档已改变，请重新打开预览');
      res.writeHead(200,{'content-type':'application/octet-stream','cache-control':'no-store','x-content-type-options':'nosniff'});
      if(req.method==='HEAD'||!info.size)res.end();
      else await pipeline(file.createReadStream({start:0,end:info.size-1}),res);
     }finally{await file.close();}
     return;
    }
    if(url.pathname==='/module.html'){
     if(url.searchParams.get('token')!==token){res.writeHead(404).end();return;}
     const html=await readFile(join(assets,'module.html'),'utf8');
     res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
     res.end(req.method==='HEAD'?undefined:html.replace('<head>','<head><script src="/attachment-bridge.js"></script>'));return;
    }
    if(url.pathname==='/deckwise-runtime/teaching-preview.mjs'){
     sendOfficeAsset(req,res,join(root,'.tools/business/teaching-preview.mjs'));return;
    }
    if(url.pathname==='/attachment-bridge.js'){
     sendOfficeAsset(req,res,join(import.meta.dirname,'attachment-bridge.js'));return;
    }
    if(!['/plugins.json','/document_editor_service_worker.js'].includes(url.pathname)&&!/^\/(assets|web-apps|sdkjs|fonts|ran-fonts|libs|lang-switch|icons|ranui-iife|deckwise-runtime)\//.test(url.pathname)){res.writeHead(404).end();return;}
    const path=await realpath(resolve(assets,'.'+decodeURIComponent(url.pathname)));
    if(!within(assets,path)||!(await stat(path)).isFile()){res.writeHead(404).end();return;}
    sendOfficeAsset(req,res,path);
   }catch(error){if(res.headersSent)res.destroy();else res.writeHead(error.code==='ENOENT'?404:400).end();}
  });
  await new Promise((done,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',done);});
  return {token,close,kind:'officeViewer',size:info.size,url:'http://127.0.0.1:'+server.address().port+'/module.html?readonly=1&locale=zh-CN&token='+token+'&ext='+extension.slice(1)};
 }catch(error){close();throw error;}
}
