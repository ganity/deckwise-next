import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { createPublicHttpsClient, saveComposerPasteFiles, nativeImage } from './domain.mjs';

const validId = id => Number.isSafeInteger(id) && id > 0;
const maxImageBytes = 30 * 1024 * 1024;
const maxBatchBytes = 128 * 1024 * 1024;
const maxBatchImages = 20;
const parallelDownloads = 4;

export async function downloadVisualSetting(url) {
  const parsed = new URL(url);
  const addresses = await lookup(parsed.hostname.replace(/^\[|\]$/g, ''), { all: true });
  const policy = createPublicHttpsClient({
    fetchImpl: fetch,
    lookupImpl: async () => addresses,
    routeImpl: async () => 'DIRECT',
  });
  await policy.assertPublicUrl(url);
  const response = await new Promise((resolve, reject) => {
    const request = httpsRequest(parsed, {
      agent: false, signal: AbortSignal.timeout(60000),
      lookup(_host, options, callback) {
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      },
    }, resolve);
    request.once('error', reject);
    request.end();
  });
  try {
    if (response.statusCode < 200 || response.statusCode >= 300) throw Error(`无法下载选中的设定图（HTTP ${response.statusCode}）`);
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.byteLength;
      if (size > maxImageBytes) throw Error('设定图超过 30 MB');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } finally {
    response.destroy();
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
  const selections = input.action === 'attach' && input.selections !== undefined ? input.selections : [input];
  if (!['attach','preview'].includes(input.action) || !Number.isSafeInteger(input.revision) ||
      !Array.isArray(selections) || !selections.length || selections.length > maxBatchImages ||
      selections.some(row => !validId(row?.itemId) || !validId(row?.imageId)))
    throw Error('设定图选择无效');
  const unique = [...new Map(selections.map(row => [`${row.itemId}/${row.imageId}`, row])).values()];

  const principal = auth.getCoursewarePrincipal();
  const checkRevision = async () => {
    principal.assertCurrent();
    const library = (await auth.visualSettings()).find(row => row.id === input.libraryId);
    principal.assertCurrent();
    if (library?.revision !== input.revision) throw Error('设定库已更新，请重新选择图片');
  };
  await checkRevision();
  const items = await auth.visualSettings(input.libraryId);
  const images = unique.map(({itemId,imageId}) => {
    const item = items.find(row => row.id === itemId);
    const image = item?.images.find(row => row.id === imageId);
    if (typeof image?.fileUrl !== 'string') throw Error('设定图已被移除');
    return {item,image};
  });
  principal.assertCurrent();
  const safe = name => String(name ?? '').replace(/[\\/]/g, '_').slice(0, 30);
  let totalBytes = 0;
  const prepare = async ({item,image}) => {
    const bytes = await download(image.fileUrl);
    principal.assertCurrent();
    const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
    const jpeg = bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
    const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (!png && !jpeg && !webp) throw Error('设定图须为 PNG、JPEG 或 WebP');
    totalBytes += bytes.length;
    if (totalBytes > maxBatchBytes) throw Error('本次选择的设定图合计超过 128 MB');
    const name = `setting_${input.libraryId}_v${input.revision}_${item.id}_${image.id}_${safe(item.name)}_${safe(image.name)}`;
    return {
      name: name + (png ? '.png' : jpeg ? '.jpg' : '.webp'),
      mimeType: png ? 'image/png' : jpeg ? 'image/jpeg' : 'image/webp',
      data: bytes,
    };
  };
  const prepared = [];
  for (let start = 0; start < images.length; start += parallelDownloads) {
    prepared.push(...await Promise.all(images.slice(start,start+parallelDownloads).map(prepare)));
  }
  await checkRevision();
  if (input.action === 'preview') {
    const decoded = await nativeImage.createFromBuffer(prepared[0].data);
    const { width, height } = decoded.getSize();
    const scale = Math.min(1, 320 / Math.max(width,height));
    const thumbnail = decoded.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) });
    principal.assertCurrent();
    return { preview: 'data:image/jpeg;base64,' + thumbnail.toJPEG(82).toString('base64') };
  }
  const files = await saveComposerPasteFiles(directory, sessionId, prepared);
  principal.assertCurrent();
  return { files };
}
