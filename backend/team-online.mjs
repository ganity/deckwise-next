import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {CoursewareOnlineClientsWorker,coursewareOnlineDeployment} from './domain.mjs';

const protocol='deckwise-docs-online/1';
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const wrapper=new URL('../renderer/vendor/apps/desktop/resources/editor-host/online.html',import.meta.url);

export function teamOnlineDeployment(env=process.env) {
  const overrides=['DECKWISE_DOCS_ONLINE_ENTRY_URL','DECKWISE_DOCS_API_URL','DECKWISE_DOCS_PLUGIN_CONFIG_URL'];
  if(overrides.some(key=>env[key]?.trim()))return coursewareOnlineDeployment(env);
  const base=env.DECKWISE_DOCS_PUBLIC_BASE_URL?.trim()||'https://trainwise.efrobot.com/deckwise-office';
  return coursewareOnlineDeployment({
    DECKWISE_DOCS_ONLINE_ENTRY_URL:base+'/client/courseware-online.html',
    DECKWISE_DOCS_API_URL:base+'/web-apps/apps/api/documents/api.js',
    DECKWISE_DOCS_PLUGIN_CONFIG_URL:base+'/client/modules/config.json',
  });
}

export function createTeamOnline({auth,origin,send,body,deployment}) {
  let active;
  function close(token,error) {
    if(!active||active.token!==token)return;
    const view=active;
    view.worker?.stop();
    view.abort.abort();
    view.command=undefined;
    clearTimeout(view.deadline);
    if(view.call) {
      clearTimeout(view.call.timer);
      view.call.reject(Error('COURSEWARE_ONLINE_VIEW_CLOSED'));
      view.call=undefined;
    }
    if(error) {
      view.state='error';
      view.error=error;
    } else active=undefined;
  }
  const unsubscribe=auth.onStateChanged(()=>{
    if(!active)return;
    try {active.principal.assertCurrent();} catch {close(active.token,'COURSEWARE_ONLINE_AUTH_CHANGED');}
  });
  const dispose=()=>{unsubscribe();if(active)close(active.token);};

  async function open(projectId) {
    if(typeof projectId!=='string'||!id.test(projectId))throw Error('团队课件编号无效');
    if(!deployment)throw Error('在线编辑服务未配置');
    if(active)close(active.token);
    const principal=auth.getCoursewarePrincipal();
    const view={principal,token:randomUUID(),channelId:randomUUID(),requestId:randomUUID(),
      abort:new AbortController(),state:'opening'};
    active=view;
    const check=()=>{
      principal.assertCurrent();
      if(active!==view)throw Error('在线课件已切换');
      view.abort.signal.throwIfAborted();
    };
    try {
      const client=auth.getCoursewareOnlineClient();
      const clientId=randomUUID();
      const launch=await client.open(projectId,AbortSignal.any([view.abort.signal,AbortSignal.timeout(30000)]),clientId);
      check();
      const {configJson,expiresAtEpochMillis,sessionEpoch,documentKey,docsUserId}=launch;
      view.binding={protocol,channelId:view.channelId,generation:1,projectId,sessionEpoch,documentKey,docsUserId};
      view.command={...view.binding,requestId:view.requestId,type:'open',configJson,expiresAtEpochMillis};
      const readOnly=JSON.parse(configJson).editorConfig.mode==='view';
      if(launch.clientId===clientId) {
        const invoke=(type,barrierId)=>new Promise((resolve,reject)=>{
          check();
          if(view.call)throw Error('ONLINE_NATIVE_BARRIER_BUSY');
          const requestId=randomUUID();
          const command={protocol,channelId:view.channelId,requestId,type,generation:1,...(barrierId?{barrierId}:{})};
          const timer=setTimeout(()=>{
            if(view.call?.command!==command)return;
            view.call=undefined;reject(Error('ONLINE_NATIVE_BARRIER_ACK_UNKNOWN'));
          },8000);
          view.call={command,timer,resolve,reject};
        });
        view.worker=new CoursewareOnlineClientsWorker({
          binding:{ownerId:view.token,projectId,sessionEpoch,documentKey,docsUserId,clientId},client,readOnly,assertCurrent:check,
          close:code=>close(view.token,code),
          capability:()=>invoke('barrier-capability'),
          native:(operation,barrierId)=>invoke('barrier-'+operation,barrierId),
        });
      }
      view.deadline=setTimeout(()=>close(view.token,'COURSEWARE_ONLINE_MOUNT_TIMEOUT'),30000);
      return {token:view.token,url:origin()+'/online-editor/'+view.token+'/',readOnly};
    } catch(error) {
      close(view.token);
      throw error;
    }
  }

  async function serve(req,res,route) {
    const match=/^\/online-editor\/([a-f0-9-]+)\/(bridge)?$/u.exec(route);
    const view=active;
    if(!match||view?.token!==match[1])return send(res,404,{error:'请重新打开在线课件'});
    try {view.principal.assertCurrent();} catch {close(view.token,'COURSEWARE_ONLINE_AUTH_CHANGED');}
    if(req.method==='GET'&&!match[2]) {
      if(view.state!=='opening'||view.served||!view.command||view.command.expiresAtEpochMillis<=Date.now())
        return send(res,410,{error:'在线编辑入口已过期，请重新打开'});
      const nonce=randomUUID();
      const editorOrigin=new URL(deployment.hostUrl).origin;
      const apiOrigin=new URL(deployment.apiUrl).origin;
      const source=(await readFile(wrapper,'utf8')).replaceAll('deckwise-editor://host',origin())
        .replace("location.href !== \""+origin()+"/online.html\"", "location.href !== "+JSON.stringify(origin()+route))
        .replace('api.pathname !== "/web-apps/apps/api/documents/api.js"','!["/web-apps/apps/api/documents/api.js","/deckwise-office/web-apps/apps/api/documents/api.js"].includes(api.pathname)');
      if(active!==view||view.state!=='opening'||view.served||!view.command||view.command.expiresAtEpochMillis<=Date.now())
        return send(res,410,{error:'在线编辑入口已过期，请重新打开'});
      view.served=true;
      const bootstrap=JSON.stringify({
        config:{type:'configure',channelId:view.channelId,...deployment},open:view.command,
      }).replaceAll('<','\\u003c');
      const bridge=`<script nonce="${nonce}">
        (() => {
          const pins = ${bootstrap};
          let receive, mounted = false, stopped = false, last = "";
          const exchange = async data => {
            const response = await fetch("bridge", {method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(data)});
            if (!response.ok) throw new Error("连接已关闭");
            const result = await response.json();
            if (result.state === "error") throw new Error(result.error);
            if (result.command && result.command.requestId !== last) {
              last = result.command.requestId;
              receive(result.command);
            }
          };
          const fail = error => {
            if (stopped) return;
            stopped = true;
            const frame = document.querySelector("iframe");
            if (frame) frame.remove();
            document.body.style.color = "white";
            const message = document.createElement("p");
            message.textContent = "无法继续在线编辑，请关闭后重试。 " + error.message;
            document.body.append(message);
          };
          const poll = async () => {
            if (stopped) return;
            try { await exchange({type:"poll"}); }
            catch (error) { fail(error); }
            if (!stopped) setTimeout(poll, 700);
          };
          window.deckwiseOnlineHost = {
            onCommand: handler => { receive = handler; },
            sendEvent: event => {
              if (event.type === "wrapper-ready") { receive(pins.config); void poll(); }
              else if (event.type === "entry-ready" && !mounted) { mounted = true; receive(pins.open); delete pins.open; }
              else if (!stopped) void exchange(event).catch(fail);
            },
          };
          window.addEventListener("pagehide", () => {
            stopped = true;
            void fetch("bridge", {method:"POST", headers:{"content-type":"application/json"},
              body:JSON.stringify({type:"close"}), keepalive:true}).catch(() => {});
          }, {once:true});
        })();
      </script>`;
      res.writeHead(200,{
        'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer',
        'x-content-type-options':'nosniff',
        'content-security-policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-src ${editorOrigin} ${apiOrigin}; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      });
      res.end(source.replace('<script>',bridge+`<script nonce="${nonce}">`));return true;
    }
    if(req.method!=='POST'||!match[2]||req.headers.origin!==origin()||!view.served)
      return send(res,403,{error:'无效的在线编辑请求'});
    const event=await body(req,8192);
    if(active!==view)return send(res,410,{error:'在线课件已切换'});
    try {view.principal.assertCurrent();} catch {close(view.token,'COURSEWARE_ONLINE_AUTH_CHANGED');}
    if(event.type==='close'){
      close(view.token);
      return send(res,200,{state:'closed'});
    }
    if(view.state==='error')return send(res,200,{state:'error',error:view.error});
    const pinned=Object.entries(view.binding).every(([key,value])=>event[key]===value);
    if(event.type!=='poll'&&!pinned)return send(res,400,{error:'在线编辑实例已变化'});
    const call=view.call;
    if(call&&event.requestId===call.command.requestId) {
      clearTimeout(call.timer);view.call=undefined;
      const result=event.result;
      if(event.type==='barrier-capability'&&call.command.type==='barrier-capability'&&typeof result?.available==='boolean')
        call.resolve(result);
      else if(event.type==='barrier'&&call.command.barrierId&&result?.barrierId===call.command.barrierId)call.resolve(result);
      else call.reject(Error('ONLINE_NATIVE_BARRIER_FAILED'));
    } else if(event.requestId===view.requestId) {
      if(event.type==='ready'&&view.state==='opening') {
        clearTimeout(view.deadline);view.state='ready';view.command=undefined;view.worker?.start();
      } else if(event.type==='error')close(view.token,'COURSEWARE_ONLINE_NATIVE_ERROR');
    }
    return send(res,200,{state:view.state,error:view.error,command:view.call?.command});
  }
  return {open,close,serve,dispose};
}
