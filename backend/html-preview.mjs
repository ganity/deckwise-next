import {createServer} from 'node:http';
import {watch} from 'node:fs';
import {readFile,realpath,stat} from 'node:fs/promises';
import {dirname,extname,relative,resolve,isAbsolute,sep} from 'node:path';
import {randomUUID} from 'node:crypto';
import {installBrowserGuest} from './plugin-browser-view.mjs';
import {capturePanelDrops,pluginDrops} from './plugin-drops.mjs';

const types={'.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.woff':'font/woff','.woff2':'font/woff2','.mp4':'video/mp4','.mp3':'audio/mpeg','.wasm':'application/wasm','.pdf':'application/pdf','.ico':'image/x-icon','.avif':'image/avif','.webm':'video/webm','.wav':'audio/wav'};
const inside=(root,path)=>{const rel=relative(root,path);return rel!==''&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep);};

export async function createHtmlPreview(root,file,panel){
 const base=await realpath(root),target=await realpath(file);
 if(!inside(base,target)||!(/\.html?$/i.test(target))||!(await stat(target)).isFile())throw Error('HTML 文件不在项目目录内');
 const token=randomUUID();
 const drops=panel?.acceptFiles?pluginDrops(token):undefined;
 const subscribers=new Set();
 let version=0,timer;
 let watcher,watchedDir;
 const watchPage=path=>{const dir=dirname(path);if(dir===watchedDir)return;watcher?.close();watchedDir=dir;try{watcher=watch(dir,{persistent:false},()=>{clearTimeout(timer);timer=setTimeout(()=>version++,250);});const active=watcher;active.on('error',()=>{active.close();if(watcher===active){watcher=undefined;watchedDir=undefined;}});}catch{watcher=undefined;watchedDir=undefined;}};
 watchPage(target);
 const server=createServer(async(req,res)=>{
  try{
   if(req.headers.host!==`127.0.0.1:${server.address().port}`){res.writeHead(403).end();return;}
   const url=new URL(req.url,'http://127.0.0.1'),prefix=`/${token}/`;
   if(!url.pathname.startsWith(prefix)){res.writeHead(404).end();return;}
   if(drops&&url.pathname===prefix+'__deckwise_plugin_drop__'){
    if(req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host||req.headers['content-type']!=='application/octet-stream'){res.writeHead(403).end();return;}
    res.setHeader('content-type','application/json');
    try{res.end(JSON.stringify({path:await drops.stage(req,url.searchParams.get('name'),url.searchParams.get('entry'))}));}
    catch(error){res.writeHead(400).end(JSON.stringify({error:error.message}));}
    return;
   }
   if(panel&&url.pathname===prefix+'__deckwise_plugin_events__'){
    if(req.method!=='GET'||!['same-origin',undefined].includes(req.headers['sec-fetch-site'])||subscribers.size>=8){res.writeHead(403).end();return;}
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store','x-content-type-options':'nosniff'});
    res.write(': connected\n\n');subscribers.add(res);res.once('close',()=>subscribers.delete(res));return;
   }
   if(panel&&url.pathname===prefix+'__deckwise_plugin_bridge__'){
    const origin='http://'+req.headers.host;
    if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/json'){
     res.writeHead(403).end();return;
    }
    try {
     let size=0;const chunks=[];
     for await(const chunk of req){
      size+=chunk.length;if(size>1024*1024)throw Error('插件请求过大');
      chunks.push(chunk);
     }
     const {channel,payload}=JSON.parse(Buffer.concat(chunks).toString('utf8'));
     if(typeof channel!=='string'||channel.length>200||!channel||!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('插件请求无效');
     const value=await panel.invoke(channel,payload,drops?.registered(payload.path));
     const message=JSON.stringify({value},(_key,data)=>data instanceof Uint8Array?{__deckwiseBytes:Buffer.from(data).toString('base64')}:data);
     res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'}).end(message);
    }catch(error){
     res.writeHead(400,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify({error:error.message}));
    }
    return;
   }
   if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405).end();return;}

   if(url.pathname===prefix+'__deckwise_reload__'){res.writeHead(200,{'content-type':'text/plain','cache-control':'no-store'});res.end(String(version));return;}
   const part=decodeURIComponent(url.pathname.slice(prefix.length));
   const path=await realpath(resolve(base,part));
   if(!inside(base,path)||!(await stat(path)).isFile()){res.writeHead(404).end();return;}
   let data=await readFile(path);if(/\.html?$/i.test(path)&&req.method==='GET'&&(!req.headers['sec-fetch-dest']||req.headers['sec-fetch-dest']==='document')){watchPage(path);const script=`<script>(()=>{let v=String(${version});setInterval(()=>fetch('/${token}/__deckwise_reload__').then(r=>r.text()).then(n=>{if(v!==undefined&&v!==n)location.reload();v=n}).catch(()=>{}),1000)})()</script>`;data=Buffer.concat([data,Buffer.from(script)]);}
   if(panel){
    res.setHeader('content-security-policy',"sandbox allow-scripts allow-same-origin; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    res.setHeader('permissions-policy','camera=(), microphone=(), geolocation=()');
    if(/\.html?$/i.test(path)&&req.method==='GET'){
     const bootstrap=`<script>(()=>{
      const drops=${drops?`(${capturePanelDrops.toString()})(${JSON.stringify(drops.directory)},${JSON.stringify(prefix+'__deckwise_plugin_drop__')})`:'null'};
      async function invoke(channel,payload={}) {
        if(channel==='fs.registerDropped'&&drops)await drops.stage(payload.path);
        const reply=await fetch(${JSON.stringify(prefix+'__deckwise_plugin_bridge__')},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({channel,payload})});
        const result=JSON.parse(await reply.text(),(_key,value)=>value&&typeof value.__deckwiseBytes==='string'?Uint8Array.from(atob(value.__deckwiseBytes),character=>character.charCodeAt(0)):value);
        if(!reply.ok)throw Error(result.error);return result.value;
      }
      let source;
      function on(event,handler) {
        source??=new EventSource(${JSON.stringify(prefix+'__deckwise_plugin_events__')});
        const listener=message=>handler(JSON.parse(message.data));
        source.addEventListener(event,listener);return ()=>source.removeEventListener(event,listener);
      }
      Object.defineProperty(window,'pluginBridge',{value:Object.freeze({invoke,on,getDroppedFilePath:file=>drops?.path(file)??null}),writable:false});
     })()</script>`;
     const html=data.toString('utf8');
     const doctype=/^\s*<!doctype[^>]+>/i.exec(html)?.[0]??'';
     const guest=panel.browser?`<script>(${installBrowserGuest.toString()})()</script>`:'';
     data=Buffer.from(doctype+bootstrap+guest+html.slice(doctype.length));
    }
   }
   res.writeHead(200,{'content-type':types[extname(path).toLowerCase()]??'application/octet-stream','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'});res.end(req.method==='HEAD'?undefined:data);
  }catch{if(!res.headersSent)res.writeHead(404);res.end();}
 });
 try{await new Promise((done,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',done);});}catch(error){watcher?.close();throw error;}
 const path=relative(base,target).split(sep).map(encodeURIComponent).join('/');
 return {url:`http://127.0.0.1:${server.address().port}/${token}/${path}`,
  emit:(event,payload)=>{for(const stream of subscribers)if(!stream.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`))stream.destroy();},
  close:()=>{clearTimeout(timer);watcher?.close();server.close();server.closeAllConnections();drops?.close();}};
}
