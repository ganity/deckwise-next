import { lookup } from 'node:dns/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BlockList, isIP } from 'node:net';
import { ProxyAgent, fetch as proxyFetch } from 'undici';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import sharp from 'sharp';

export const app = undefined;
const execute = promisify(execFile), proxyAgents = new Map();
let systemProxy, proxyReadAt = 0, appProxyMode = 'system';
export function setAppProxyMode(mode) { appProxyMode = mode; }
async function systemProxyRoute(raw) {
  if (process.platform !== 'linux' || appProxyMode !== 'system') return null;
  if (!systemProxy || Date.now() - proxyReadAt > 2000) {
    proxyReadAt = Date.now();
    systemProxy = execute('gsettings', ['list-recursively', 'org.gnome.system.proxy'], { timeout: 1500, maxBuffer: 65536 })
      .then(({stdout}) => new Map(stdout.split('\n').flatMap(line => {
        const match = /^(org[.]gnome[.]system[.]proxy(?:[.][a-z]+)?)\s+(\S+)\s+(.+)$/u.exec(line);
        return match ? [[match[1] + '/' + match[2], match[3]]] : [];
      }))).catch(() => new Map());
  }
  const values = await systemProxy;
  const get = (schema, key) => (values.get('org.gnome.system.proxy' + schema + '/' + key) ?? '').replace(/^'|'$/gu, '');
  if (get('', 'mode') !== 'manual') return null;
  const url = new URL(raw), hostname = url.hostname.replace(/^\[|\]$/gu, '');
  const ignored = [...get('', 'ignore-hosts').matchAll(/'([^']+)'/gu)].map(match => match[1]);
  if (ignored.some(rule => {
    if (rule === '*' || rule === hostname || rule.startsWith('*.') && hostname.endsWith(rule.slice(1))) return true;
    if (rule.includes('/') && isIP(hostname)) {
      try { const [base, bits] = rule.split('/'), block = new BlockList(), kind = isIP(base) === 6 ? 'ipv6' : 'ipv4';
        block.addSubnet(base, Number(bits), kind); return block.check(hostname, kind);
      } catch { return false; }
    }
    return false;
  })) return null;
  const schema = url.protocol === 'https:' ? '.https' : url.protocol === 'http:' ? '.http' : '';
  const host = get(schema, 'host'), port = Number(get(schema, 'port'));
  if (!schema || !/^[a-z0-9.:[\]-]+$/iu.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port, href: `http://${isIP(host) === 6 ? '[' + host + ']' : host}:${port}` };
}
export const net = { async fetch(input, init) {
  const route = await systemProxyRoute(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
  if (!route) return globalThis.fetch(input, init);
  if (process.versions.bun) return globalThis.fetch(input, { ...init, proxy: route.href });
  let dispatcher = proxyAgents.get(route.href);
  if (!dispatcher) { dispatcher = new ProxyAgent(route.href); proxyAgents.set(route.href, dispatcher); }
  return proxyFetch(input, { ...init, dispatcher });
} };
export const session = { defaultSession: {
  async resolveHost(host) { return { endpoints: await lookup(host, { all: true }) }; },
  async resolveProxy(url) { const route = await systemProxyRoute(url); return route ? `PROXY ${route.host}:${route.port}` : 'DIRECT'; },
} };

// Electron's nativeImage is used by the domain layer only as an image codec.
// Decode real pixels with the bundled native libraries.
function wrapped(canvas) {
  return {
    getSize: () => ({ width: canvas.width, height: canvas.height }),
    isEmpty: () => !canvas.width || !canvas.height,
    toBitmap() {
      const data = Buffer.from(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data);
      for (let i = 0; i < data.length; i += 4) {
        const alpha = data[i + 3] / 255;
        [data[i], data[i + 1], data[i + 2]] = [data[i + 2], data[i + 1], data[i]].map(channel => Math.round(channel * alpha));
      }
      return data;
    },
    toPNG: () => canvas.toBuffer('image/png'),
    toJPEG: quality => canvas.toBuffer('image/jpeg', quality / 100),
    resize({ width, height }) {
      width ??= Math.max(1, Math.round(canvas.width * height / canvas.height));
      height ??= Math.max(1, Math.round(canvas.height * width / canvas.width));
      const next = createCanvas(width, height); next.getContext('2d').drawImage(canvas, 0, 0, width, height); return wrapped(next);
    },
  };
}
export async function decodeImageCanvas(bytes) {
  let image;
  try {
    image = await loadImage(bytes);
  } catch (error) {
    // Supplier PNG provenance can contain SVG text and confuse the canvas decoder.
    if (!Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw error;
    const {data, info} = await sharp(bytes, {limitInputPixels: 4096 * 4096})
      .toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject: true});
    const canvas = createCanvas(info.width, info.height), context = canvas.getContext('2d');
    const pixels = context.createImageData(info.width, info.height);
    pixels.data.set(data);
    context.putImageData(pixels, 0, 0);
    return canvas;
  }
  if (!image.width || !image.height) throw new Error('图片解码失败');
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas;
}
export const nativeImage = {
  async createFromBuffer(bytes) {
    return wrapped(await decodeImageCanvas(bytes));
  },
  createFromBitmap(bytes, { width, height }) {
    const canvas = createCanvas(width, height), context = canvas.getContext('2d');
    const pixels = context.createImageData(width, height); pixels.data.set(bytes);
    for (let i = 0; i < pixels.data.length; i += 4) [pixels.data[i], pixels.data[i + 2]] = [pixels.data[i + 2], pixels.data[i]];
    context.putImageData(pixels, 0, 0); return wrapped(canvas);
  },
};
