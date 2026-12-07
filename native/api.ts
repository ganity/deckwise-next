import desktopProcess from 'process';
const port=Number(desktopProcess.env?.DECKWISE_NEXT_PORT??8795);
export const host = 'http://127.0.0.1:'+(Number.isInteger(port)&&port>0&&port<=65535?port:8795);
export async function request(path: string, input?: unknown): Promise<any> {
  // A human file choice can outlast the native HTTP receive timeout.
  if(path==='/api/import/portable'||path==='/api/composer/pick'||path==='/api/project/pick-folders'||path==='/api/courseware/script/pick'||path==='/api/skills/local/import'){
    const {requestId}=await request(path+'/start',input??{});
    for(;;){
      const result=await request(path+'/status',{requestId});
      if(!result.pending)return result;
      await new Promise(resolve=>setTimeout(resolve,300));
    }
  }
  // Image review may outlast the native HTTP receive timeout.
  if(path==='/api/scene'&&(input as any)?.action==='adopt'){
    const value=input as any;
    const {requestId}=await request(path,{...value,action:'adoptStart',args:{...value.args,requestId:crypto.randomUUID()}});
    for(;;){
      const status=await request(path,{sessionId:value.sessionId,action:'adoptStatus',args:{requestId}});
      if(!status.pending)return status.result;
      await new Promise(resolve=>setTimeout(resolve,300));
    }
  }
  const response = await fetch(host + path, { ...(input === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }) });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error ?? `请求失败 (${response.status})`), {code:result.code});
  return result;
}
export const rpc = (method: string, params: unknown = {}) => request('/api/rpc', { method, params });
