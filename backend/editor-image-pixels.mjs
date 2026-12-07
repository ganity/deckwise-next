import { createCanvas, loadImage } from '@napi-rs/canvas';
import {decodeImageCanvas, nativeImage} from './electron-adapter.mjs';
export async function imageThumbnail(dataUrl) {
  const image = await decodeImageCanvas(Buffer.from(dataUrl.split(',')[1], 'base64'));
  const scale = Math.min(1, 144 / image.width, 96 / image.height);
  const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

export async function prepareCanvasImageForSlide(source) {
  const original = await nativeImage.createFromBuffer(source);
  const { width, height } = original.getSize();
  let scale = 1;
  let image = original;
  let png = image.toPNG();
  while (png.length > 4 * 1024 * 1024) {
    scale *= 0.9;
    image = original.resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    });
    png = image.toPNG();
  }
  return { bytes: png, ...image.getSize() };
}

function removeGeneratedBackground(data, width, height, artText) {
  let transparent = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 16) transparent++;
  if (transparent < width * height * 0.01) {
    const key = artText ? [0, 0, 0] : [255, 0, 255];
    const distance = (i) =>
      artText ? Math.max(data[i], data[i + 1], data[i + 2]) : Math.hypot(data[i] - 255, data[i + 1], data[i + 2] - 255);
    const corners = [0, (width - 1) * 4, (height - 1) * width * 4, data.length - 4];
    if (corners.filter((i) => distance(i) < (artText ? 35 : 80)).length < 3)
      throw new Error('生成结果的背景无法分离，请重新生成');
    for (let i = 0; i < data.length; i += 4) {
      const alpha = Math.max(0, Math.min(1, (distance(i) - (artText ? 20 : 48)) / (artText ? 65 : 96)));
      data[i + 3] = Math.round(data[i + 3] * alpha);
      if (alpha > 0 && alpha < 1) {
        for (let c = 0; c < 3; c++) data[i + c] = (data[i + c] - key[c] * (1 - alpha)) / alpha;
      }
    }
  }
  let left = width,
    top = height,
    right = 0,
    bottom = 0,
    visible = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] <= 16) continue;
      visible++;
      left = Math.min(x, left);
      top = Math.min(y, top);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
  }
  const fraction = visible / (width * height);
  if (fraction < 0.005 || fraction > 0.99) throw new Error('生成结果没有清晰可用的透明主体，请重新生成');
  return { left, top, width: right - left, height: bottom - top };
}

export async function prepareGeneratedEditorImage(bytes, mode, aspect) {
  const image = await loadImage(bytes);
  if (!image.width || !image.height) throw Error('图片解码失败');
  const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
  const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  let output = canvas;
  if (mode === 'art' || mode === 'redraw') {
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const bounds = removeGeneratedBackground(pixels.data, canvas.width, canvas.height, mode === 'art');
    output = createCanvas(bounds.width + 16, bounds.height + 16);
    output.getContext('2d').putImageData(pixels, 8 - bounds.left, 8 - bounds.top, bounds.left, bounds.top, bounds.width, bounds.height);
  }
  if (Number.isFinite(aspect) && aspect > 0) {
    const padded = createCanvas(Math.max(1, Math.round(1280 * Math.min(1, aspect))), Math.max(1, Math.round(1280 * Math.min(1, 1 / aspect))));
    const fit = Math.min(padded.width / output.width, padded.height / output.height);
    const width = output.width * fit, height = output.height * fit;
    padded.getContext('2d').drawImage(output, (padded.width - width) / 2, (padded.height - height) / 2, width, height);
    output = padded;
  }
  const png = output.toBuffer('image/png');
  if (png.length > 4 * 1024 * 1024) throw Error('生成图超过编辑器的 4 MiB 限制');
  return 'data:image/png;base64,' + png.toString('base64');
}

export async function editorRefinementReference(data) {
  const image = await loadImage(Buffer.from(data.split(',')[1], 'base64'));
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.fillStyle = '#000';
  context.fillRect(0, 0, image.width, image.height);
  context.drawImage(image, 0, 0);
  return 'data:image/jpeg;base64,' + canvas.toBuffer('image/jpeg', 0.88).toString('base64');
}
