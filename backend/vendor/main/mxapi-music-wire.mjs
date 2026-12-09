import { createHash } from 'node:crypto';

export async function readBytes(response, max) {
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

export function downloadKey({sourceKey,candidateId,format}, retryOf) {
  const input = retryOf ? `mxapi-download-retry-v1:${retryOf}` : `mxapi-download-v1:${sourceKey}:${candidateId}:${format}`;
  const bytes=createHash('sha256').update(input).digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|128;
  bytes[8]=(bytes[8]&63)|128;
  const hex=bytes.toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
