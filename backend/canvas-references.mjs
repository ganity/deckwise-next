import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { resolveRealOpenablePath } from './domain.mjs';
import { probeMedia } from './media-codec.mjs';

const types = {
  '.png': ['image', 'image/png'], '.jpg': ['image', 'image/jpeg'], '.jpeg': ['image', 'image/jpeg'],
  '.webp': ['image', 'image/webp'], '.mp4': ['video', 'video/mp4'], '.mov': ['video', 'video/quicktime'],
  '.mp3': ['audio', 'audio/mp3'], '.wav': ['audio', 'audio/wav'],
};
const MiB = 1024 * 1024;
export const referenceDigest = bytes => createHash('sha256').update(bytes).digest('hex');

export async function stageReference(directory, sessionId, requested, imageOnly = false) {
  const path = typeof requested === 'string' && await resolveRealOpenablePath(requested, undefined, [join(directory, 'scratch', sessionId)]);
  if (!path) throw Error('请选择已导入当前任务的参考文件');
  const [kind, mime] = types[extname(path).toLowerCase()] ?? [];
  if (imageOnly && kind !== 'image') throw Error('图片模式仅支持参考图');
  if (!kind) throw Error('支持 PNG、JPG、WebP、MP4、MOV、MP3 和 WAV');
  const limit = (kind === 'video' ? 16 : kind === 'audio' ? 4 : 8) * MiB;
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let bytes;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > limit) throw Error(`参考文件不能超过 ${limit / MiB} MiB`);
    bytes = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== stat.size) throw Error('参考文件在读取时发生变化');
    bytes = bytes.subarray(0, bytesRead);
  } finally { await file.close(); }

  const reference = { kind, mimeType: mime };
  if (kind === 'image') {
    const image = await loadImage(bytes).catch(() => { throw Error('无法打开参考图'); });
    if (!image.width || !image.height || image.width > 4096 || image.height > 4096) throw Error('参考图最长边不能超过 4096 像素');
    Object.assign(reference, { width: image.width, height: image.height });
    if (mime !== 'image/png' || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a','hex'))) {
      if (mime !== 'image/jpeg' || !bytes.subarray(0, 3).equals(Buffer.from('ffd8ff','hex'))) {
        const canvas = createCanvas(image.width, image.height);
        canvas.getContext('2d').drawImage(image, 0, 0);
        bytes = canvas.toBuffer('image/png');
        reference.mimeType = 'image/png';
      }
    }
    const scale = Math.min(1, 96 / Math.max(image.width, image.height));
    const thumb = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    thumb.getContext('2d').drawImage(image, 0, 0, thumb.width, thumb.height);
    reference.preview = thumb.toDataURL('image/png');
  } else {
    const signature = bytes.toString('ascii', 0, 12);
    if (kind === 'video' ? signature.slice(4, 8) !== 'ftyp'
      : mime === 'audio/wav' ? signature.slice(0, 4) !== 'RIFF' || signature.slice(8, 12) !== 'WAVE'
      : !signature.startsWith('ID3') && !(bytes[0] === 255 && (bytes[1] & 224) === 224)) throw Error('参考文件类型与扩展名不符');
    const media = await probeMedia(join(directory, 'media-tmp'), bytes, kind === 'video');
    const durationMs = typeof media === 'number' ? media : media.durationMs;
    if (durationMs < 2000 || durationMs > 15000) throw Error('参考视频和音频须为 2 至 15 秒');
    reference.durationMs = durationMs;
  }
  if (bytes.length > limit) throw Error('转换后的参考图片超出大小限制');
  const revision = referenceDigest(bytes);
  return { reference: { ...reference, assetId: `canvas-upload:${revision}`, revision, label: basename(path).replace(/^pasted-[a-f0-9-]{36}-/i, '').replace(/^setting_\d+_v\d+_\d+_\d+_/u,'').slice(0, 180), byteLength: bytes.length }, bytes };
}
