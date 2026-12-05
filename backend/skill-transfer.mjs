import {lookup} from 'node:dns/promises';
import {request} from 'node:https';
import {isIP} from 'node:net';
import {classifyIpLiteral,isSafePublicHttpsUrl} from '../renderer/vendor/packages/shared/src/public-network.ts';

export function skillTransferDestination(value) {
  if (typeof value !== 'string' || value.length > 2048 || !isSafePublicHttpsUrl(value))
    throw Error('请输入公开 HTTPS 接收地址');
  const target = new URL(value);
  if (target.port || target.hash || target.username || target.password || isIP(target.hostname.replace(/^\[|\]$/gu,'')))
    throw Error('接收地址需为公开域名的 HTTPS 地址');
  return target;
}

export async function sendSkillMaterial(target, bytes, signal) {
  const timeout = AbortSignal.timeout(15000);
  const abort = signal ? AbortSignal.any([signal,timeout]) : timeout;
  const addresses = await lookup(target.hostname,{family:4,all:true});
  if (!addresses.length || addresses.some(({address})=>classifyIpLiteral(address)!=='public'))
    throw Error('接收地址解析到了非公网地址');
  abort.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const upload=request({hostname:addresses[0].address,servername:target.hostname,path:target.pathname+target.search,
      method:'POST',agent:false,family:4,signal:abort,
      headers:{host:target.host,'content-type':'application/octet-stream','content-length':bytes.length},
    },response=>{
      const status=response.statusCode??0;
      if(status<200||status>=300){
        response.destroy();
        reject(Error('接收服务返回 HTTP '+status+'，请检查接收情况后再试'));
        return;
      }
      let length=0;
      const chunks=[];
      response.on('error',reject);
      response.on('data',chunk=>{
        length+=chunk.length;
        if(length>65536){
          response.destroy(Error('接收服务响应过大，请检查接收情况'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end',()=>resolve({status,response:Buffer.concat(chunks).toString('utf8')}));
    });
    upload.on('error',reject);
    upload.end(bytes);
  });
}
