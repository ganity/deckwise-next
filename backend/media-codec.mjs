import { spawn } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
export async function probeMedia(directory, bytes, video = false) {
  if (!bytes?.length || bytes.length > 256 * 1024 * 1024) throw new Error('无效媒体文件');
  await mkdir(directory, { recursive: true });
  const file = join(directory, `${randomUUID()}.${video ? 'mp4' : 'audio'}`);
  await writeFile(file, bytes, { mode: 0o600, flag: 'wx' });
  try {
    const value = await new Promise((resolve, reject) => {
      const child = spawn('ffprobe', ['-v','error','-show_entries','format=duration:stream=width,height,codec_type','-of','json',file], { stdio: ['ignore','pipe','pipe'] });
      let output = ''; const timer = setTimeout(() => { child.kill(); reject(new Error('媒体校验超时')); }, 30000);
      child.stdout.on('data', data => { output += data; if (output.length > 65536) child.kill(); });
      child.stderr.resume(); child.once('error', reject);
      child.once('exit', code => { clearTimeout(timer); if (code) reject(new Error('媒体解码失败')); else { try { resolve(JSON.parse(output)); } catch (error) { reject(error); } } });
    });
    const durationMs = Math.round(Number(value.format.duration) * 1000);
    const stream = value.streams.find(row => row.codec_type === (video ? 'video' : 'audio'));
    if (!stream || !Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > 3600000 || video && (!stream.width || !stream.height || stream.width > 4096 || stream.height > 4096)) throw new Error('媒体时长或尺寸无效');
    return video ? { durationMs, width: stream.width, height: stream.height } : durationMs;
  } finally { await rm(file, { force: true }); }
}
