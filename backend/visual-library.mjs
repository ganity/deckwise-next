import { lookup } from 'node:dns/promises';
import { Agent } from 'undici';
import { createPublicHttpsClient, saveComposerPasteFiles, nativeImage } from './domain.mjs';

const validId = id => Number.isSafeInteger(id) && id > 0;
const maxImageBytes = 30 * 1024 * 1024;

export async function downloadVisualSetting(url) {
  const parsed = new URL(url);
  const addresses = await lookup(parsed.hostname, { all: true });
  const policy = createPublicHttpsClient({
    fetchImpl: fetch,
    lookupImpl: async () => addresses,
    routeImpl: async () => 'DIRECT',
  });
  await policy.assertPublicUrl(url);
  const dispatcher = new Agent({ connect: { lookup(_host, options, callback) {
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  } } });
  try {
    const response = await fetch(url, { dispatcher, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(60000) });
    if (!response.ok || !response.body) throw Error('无法下载选中的设定图');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxImageBytes) throw Error('设定图超过 30 MB');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } finally {
    await dispatcher.destroy();
  }
}

export async function visualLibrary(auth, directory, sessionId, input, download = downloadVisualSetting) {
  if (input.action === 'libraries') {
    return (await auth.visualSettings()).map(({ id, name, revision }) => ({ id, name, revision }));
  }
  if (!validId(input.libraryId)) throw Error('设定库编号无效');
  if (input.action === 'images') {
    const items = await auth.visualSettings(input.libraryId);
    return items.map(({ id, name, description, images }) => ({
      id, name, description, images: images.map(({ id, name }) => ({ id, name })),
    }));
  }
  if (!['attach','preview'].includes(input.action) || !validId(input.itemId) || !validId(input.imageId) || !Number.isSafeInteger(input.revision))
    throw Error('设定图选择无效');

  const principal = auth.getCoursewarePrincipal();
  const checkRevision = async () => {
    principal.assertCurrent();
    const library = (await auth.visualSettings()).find(row => row.id === input.libraryId);
    principal.assertCurrent();
    if (library?.revision !== input.revision) throw Error('设定库已更新，请重新选择图片');
  };
  await checkRevision();
  const item = (await auth.visualSettings(input.libraryId)).find(row => row.id === input.itemId);
  const image = item?.images.find(row => row.id === input.imageId);
  if (typeof image?.fileUrl !== 'string') throw Error('设定图已被移除');
  principal.assertCurrent();
  const bytes = await download(image.fileUrl);
  const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const jpeg = bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
  const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!png && !jpeg && !webp) throw Error('设定图须为 PNG、JPEG 或 WebP');
  await checkRevision();
  if (input.action === 'preview') {
    const decoded = await nativeImage.createFromBuffer(bytes);
    const { width, height } = decoded.getSize();
    const scale = Math.min(1, 320 / Math.max(width,height));
    const thumbnail = decoded.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
    return { preview: 'data:image/jpeg;base64,' + thumbnail.toJPEG(82).toString('base64') };
  }
  const safe = name => String(name ?? '').replace(/[\\/]/g, '_').slice(0, 30);
  const name = `setting_${input.libraryId}_v${input.revision}_${input.itemId}_${input.imageId}_${safe(item.name)}_${safe(image.name)}`;
  const files = await saveComposerPasteFiles(directory, sessionId, [{
    name: name + (png ? '.png' : jpeg ? '.jpg' : '.webp'),
    mimeType: png ? 'image/png' : jpeg ? 'image/jpeg' : 'image/webp',
    data: Uint8Array.from(bytes).buffer,
  }]);
  principal.assertCurrent();
  return { files };
}
