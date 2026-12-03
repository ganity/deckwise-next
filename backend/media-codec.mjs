import { execFile } from 'node:child_process';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const runProbe = promisify(execFile);

export async function probeMedia(directory, bytes, video = false) {
  if (!bytes?.length || bytes.length > 256 * 1024 * 1024) throw new Error('无效媒体文件');
  await mkdir(directory, { recursive: true });
  const file = join(directory, `${randomUUID()}.${video ? 'mp4' : 'audio'}`);
  await writeFile(file, bytes, { mode: 0o600, flag: 'wx' });
  try {
    const { stdout } = await runProbe(
      process.env.DECKWISE_NEXT_FFPROBE ?? 'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration:stream=width,height,codec_type', '-of', 'json', file],
      { timeout: 30_000, maxBuffer: 65_536, windowsHide: true },
    ).catch(error => {
      if (error.code === 'ENOENT') throw new Error('找不到媒体检查工具 ffprobe', { cause: error });
      throw new Error(error.killed ? '媒体校验超时' : '媒体解码失败', { cause: error });
    });
    const value = JSON.parse(stdout);
    const durationMs = Math.round(Number(value.format.duration) * 1000);
    const stream = value.streams.find(row => row.codec_type === (video ? 'video' : 'audio'));
    if (!stream || !Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > 3600000 || video && (!stream.width || !stream.height || stream.width > 4096 || stream.height > 4096)) throw new Error('媒体时长或尺寸无效');
    return video ? { durationMs, width: stream.width, height: stream.height } : durationMs;
  } finally { await rm(file, { force: true }); }
}
