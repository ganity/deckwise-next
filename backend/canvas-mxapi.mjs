import { Database } from 'bun:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

const limit = 64 * 1024 * 1024;
const audioTypes = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4' };
const opaqueId = /^[A-Za-z0-9._:-]{1,256}$/u;

async function readBytes(response, max) {
  if (!response.body) throw Error('MXAPI 回包缺少文件');
  const parts = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) throw Error('MXAPI 文件超出大小限制');
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
  return Buffer.concat(parts, size);
}

async function envelope(response) {
  if (!response.ok) throw Error(`llm-ha 返回 HTTP ${response.status}`);
  const payload = JSON.parse((await readBytes(response, 1024 * 1024)).toString('utf8'));
  const message = {46004:'音乐价目或媒体权限不可用',46005:'当前可用积分不足',46006:'服务端尚无该订单回执',46010:'MXAPI 音乐尚未配置或暂不可用',46012:'音乐报价已变化',46014:'音乐报价已过期'}[payload.code];
  if (payload.code !== 200) {
    const error=Error(message || 'llm-ha 拒绝了音乐请求');
    error.code=payload.code;
    throw error;
  }
  return payload.data;
}

function checkedAudio(bytes, format) {
  if (bytes.length < 12) return false;
  if (format === 'mp3') return bytes.subarray(0,3).toString() === 'ID3' || bytes[0] === 255 && (bytes[1] & 224) === 224;
  if (format === 'wav') return bytes.subarray(0,4).toString() === 'RIFF' && bytes.subarray(8,12).toString() === 'WAVE';
  return format === 'm4a' && bytes.subarray(4,8).toString() === 'ftyp';
}

function downloadKey({sourceKey,candidateId,format}) {
  const bytes=createHash('sha256').update(`mxapi-download-v1:${sourceKey}:${candidateId}:${format}`).digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|128;
  bytes[8]=(bytes[8]&63)|128;
  const hex=bytes.toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

export function canvasMxapi(directory, auth, core, fetcher=fetch) {
  const db = new Database(join(directory, 'canvas-mxapi.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS music_orders (
    scope TEXT NOT NULL, key TEXT NOT NULL, order_json TEXT NOT NULL, state TEXT NOT NULL,
    download_target TEXT, snapshot TEXT, bytes BLOB, PRIMARY KEY(scope, key), UNIQUE(scope, download_target)
  )`);
  const base = new URL(process.env.DECKWISE_LLM_BASE_URL?.trim() || 'https://trainwise.efrobot.com/llm-ha/v1');
  if (!(base.protocol === 'https:' || base.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(base.hostname)) ||
      base.username || base.password || base.search || base.hash) throw Error('llm-ha 地址无效');
  const root = base.href.replace(/\/+$/u,'');
  const records = db.query('SELECT key, order_json, state, snapshot, bytes IS NOT NULL AS cached FROM music_orders WHERE scope=? ORDER BY rowid DESC');
  const find = db.query('SELECT key, order_json, state, snapshot, bytes IS NOT NULL AS cached FROM music_orders WHERE scope=? AND key=?');
  const parse = row => {
    const snapshot=row.snapshot?JSON.parse(row.snapshot):null;
    return {key:row.key,order:JSON.parse(row.order_json),state:row.state,cached:!!row.cached,
      result:snapshot?.feeState?snapshot.result:snapshot,feeState:snapshot?.feeState,actualPoints:snapshot?.actualPoints,errorCode:snapshot?.errorCode};
  };
  const snapshot = data => JSON.stringify(data.feeState?
    {result:data.result,feeState:data.feeState,actualPoints:data.actualPoints,errorCode:data.errorCode}:data.result);
  return {
    close:()=>db.close(),
    async run(sessionId, action, args={}) {
      const principal = auth.getCoursewarePrincipal();
      const scope = createHash('sha256').update(JSON.stringify([principal.key, sessionId])).digest('hex');
      const current = () => principal.assertCurrent();
      const binding = async()=>{
        const value=await core.call('courseware.mediaRelay.scope',{sessionId});
        current();
        if(value.sessionId!==sessionId||value.teamProjectId!=null&&!/^[0-9a-f-]{36}$/u.test(value.teamProjectId))
          throw Error('任务的媒体归属不明确');
        return value.teamProjectId??null;
      };
      const request = async (path, project, init={}) => {
        const token = await auth.resolveAccessToken();
        current();
        const gateway = project ? `/courseware/team/projects/${project}/media` : '/courseware/media';
        return fetcher(root+gateway+'/mxapi/music'+path,{...init,credentials:'omit',redirect:'error',signal:AbortSignal.timeout(120_000),
          headers:{...init.headers,Authorization:`Bearer ${token}`}});
      };
      const getOrder = key => {
        const row = typeof key==='string' && find.get(scope,key);
        if (!row) throw Error('当前任务中没有这笔音乐订单');
        return parse(row);
      };
      if (action === 'models') return envelope(await request('/models',await binding(),{headers:{'X-Courseware-Model-Display-Names':'1'}}));
      if (action === 'quote') return envelope(await request('/quote',await binding(),{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({operation:args.operation,model:args.model})
      }));
      if (action === 'list') return records.all(scope).map(parse);
      async function refresh(job, candidateId) {
        const path='/tasks/'+job.key+(candidateId?'?audioCandidate='+encodeURIComponent(candidateId):'');
        const result=await envelope(await request(path,job.order.teamProjectId??null));
        current();
        if (!['running','submitting','submission_unknown','ready','failed'].includes(result.state))
          throw Error('llm-ha 返回了无效的音乐任务状态');
        db.query('UPDATE music_orders SET state=?,snapshot=? WHERE scope=? AND key=?')
          .run(result.state,snapshot(result),scope,job.key);
        return getOrder(job.key);
      }
      if (action === 'status') return refresh(getOrder(args.key));
      if (action === 'submit') {
        const {session} = await core.call('session.get',{id:sessionId,messageLimit:1});
        const project = await binding();
        if (session?.mode !== 'agent') throw Error('请切换到任务的 Agent 模式');
        const {priceVersion,maxPoints,quoteToken}=args.quote??{};
        if(typeof priceVersion!=='string'||!Number.isSafeInteger(maxPoints)||maxPoints<1||typeof quoteToken!=='string')
          throw Error('请先确认音乐报价');
        let order, target=null;
        if (args.operation === 'generate') {
          const {revision,document}=await core.call('courseware.mediaCanvas.get',{sessionId,projectId:'canvas:'+sessionId});
          const draft=document?.drafts.find(item=>item.id===args.draftId);
          if (!draft || draft.kind!=='music' || revision!==args.expectedRevision || draft.revision!==args.expectedDraftRevision)
            throw Error('草稿已经变化，请刷新画布后重新确认');
          order={operation:'generate',model:args.model,input:draft.prompt,title:draft.title,
            tags:args.tags??'',instrumental:args.instrumental===true,
            ...(args.lyrics?{lyrics:args.lyrics}:{}), ...(args.extend?{extend:args.extend}:{})};
        } else if (args.operation === 'download' && Object.hasOwn(audioTypes,args.format) && args.supplierCostFen===5 &&
            typeof args.candidateId==='string' && opaqueId.test(args.candidateId)) {
          const prior=getOrder(args.sourceKey);
          if(prior.state!=='ready'||prior.order.operation!=='generate'||(prior.order.teamProjectId??null)!==project) throw Error('候选音乐尚未完成或团队归属已变化');
          order={operation:'download',sourceKey:prior.key,candidateId:args.candidateId,format:args.format,supplierCostFen:5};
          target=JSON.stringify([project,order.candidateId,order.format]);
        } else {
          throw Error('无效的音乐订单');
        }
        current();
        const storedOrder={...order,teamProjectId:project};
        const key=order.operation==='download'?downloadKey(order):typeof args.key==='string'?args.key:randomUUID();
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(key)) throw Error('音乐订单编号无效');
        const inserted=db.query('INSERT OR IGNORE INTO music_orders(scope,key,order_json,state,download_target) VALUES(?,?,?,?,?)')
          .run(scope,key,JSON.stringify(storedOrder),'submission_unknown',target);
        if (!inserted.changes) {
          if (target) {
            const row=db.query('SELECT key FROM music_orders WHERE scope=? AND download_target=?').get(scope,target);
            if(row)return getOrder(row.key);
          }
          const old=getOrder(key);
          if (JSON.stringify(old.order)!==JSON.stringify(storedOrder)) throw Error('订单编号已绑定另一份内容');
          return old;
        }
        let result;
        try {
          result=await envelope(await request('/tasks/confirmed',project,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},
            body:JSON.stringify({order,confirmation:{priceVersion,maxPoints,quoteToken,...(order.operation==='generate'?{chargeOnSuccess:true}:{})}})}));
        } catch (error) {
          current();
          if ([46005,46012,46014].includes(error?.code)) {
            db.query("DELETE FROM music_orders WHERE scope=? AND key=? AND state='submission_unknown'").run(scope,key);
          }
          throw error;
        }
        current();
        db.query('UPDATE music_orders SET state=?,snapshot=? WHERE scope=? AND key=?').run(result.state,snapshot(result),scope,key);
        return getOrder(key);
      }
      if (action === 'preview') {
        let job=getOrder(args.key);
        if (job.state!=='ready'||job.order.operation!=='generate'||!Array.isArray(job.result)) throw Error('候选音乐尚未完成');
        if (typeof args.candidateId!=='string'||!opaqueId.test(args.candidateId)) throw Error('无效的候选编号');
        try { job=await refresh(job,args.candidateId); } catch { current(); }
        const song=job.result?.find(item=>String(item.result?.custom_id??item.result?.customId)===args.candidateId)?.result;
        const url=song?.proxy_url??(song?.fileInfo??song?.file_info)?.mp3Url??song?.mp3_url;
        if (typeof url!=='string') throw Error('这个候选没有试听音频');
        const link=new URL(url);
        if (link.protocol!=='https:'||link.username||link.password) throw Error('MXAPI 返回了无效的试听地址');
        return {dataUrl:url};
      }
      if (action === 'archive') {
        const {key,order,state}=getOrder(args.key);
        if (order.operation !== 'download' || state !== 'ready') throw Error('下载订单尚未完成');
        const saved=db.query('SELECT bytes FROM music_orders WHERE scope=? AND key=?').get(scope,key);
        let bytes=saved?.bytes&&Buffer.from(saved.bytes);
        if (!bytes) {
          let response=await request('/tasks/'+key+'/asset',order.teamProjectId??null);
          if (response.headers.get('content-type')?.startsWith('application/json')) {
            const {url}=await envelope(response);
            const link=new URL(url);
            if (link.protocol!=='https:' || link.username || link.password) throw Error('MXAPI 返回了无效的下载地址');
            response=await fetcher(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(120_000)});
          }
          if (!response.ok) throw Error(`无法取得音乐文件（HTTP ${response.status}）`);
          bytes=await readBytes(response,limit);
          current();
          if (!checkedAudio(bytes,order.format)) throw Error('供应商返回的音频格式与订单不符');
          db.query('UPDATE music_orders SET bytes=? WHERE scope=? AND key=? AND bytes IS NULL').run(bytes,scope,key);
          bytes=Buffer.from(db.query('SELECT bytes FROM music_orders WHERE scope=? AND key=?').get(scope,key).bytes);
        }
        if (!checkedAudio(bytes,order.format)) throw Error('缓存的音频文件损坏');
        return {fileName:`MXAPI-${key}.${order.format}`,dataUrl:`data:${audioTypes[order.format]};base64,${bytes.toString('base64')}`};
      }
      throw Error('无效的 MXAPI 音乐操作');
    },
  };
}
