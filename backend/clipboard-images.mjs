import { nativeImage } from './electron-adapter.mjs';

const imageDimensions = (data) => {
    if (
      data.byteLength >= 24 &&
      data[0] === 0x89 &&
      data[1] === 0x50 &&
      data[2] === 0x4e &&
      data[3] === 0x47
    ) {
      const view = new DataView(
        data.buffer,
        data.byteOffset,
        data.byteLength,
      );
      return { width: view.getUint32(16), height: view.getUint32(20) };
    }
    if (
      data.byteLength >= 10 &&
      data[0] === 0x47 &&
      data[1] === 0x49 &&
      data[2] === 0x46
    ) {
      const view = new DataView(
        data.buffer,
        data.byteOffset,
        data.byteLength,
      );
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    }
    if (
      data.byteLength >= 30 &&
      data[0] === 0x52 &&
      data[1] === 0x49 &&
      data[2] === 0x46 &&
      data[3] === 0x46 &&
      data[8] === 0x57 &&
      data[9] === 0x45 &&
      data[10] === 0x42 &&
      data[11] === 0x50 &&
      data[12] === 0x56 &&
      data[13] === 0x50 &&
      data[14] === 0x38 &&
      data[15] === 0x58
    ) {
      return {
        width: 1 + data[24] + (data[25] << 8) + (data[26] << 16),
        height: 1 + data[27] + (data[28] << 8) + (data[29] << 16),
      };
    }
    if (data.byteLength >= 4 && data[0] === 0xff && data[1] === 0xd8) {
      const view = new DataView(
        data.buffer,
        data.byteOffset,
        data.byteLength,
      );
      let offset = 2;
      while (offset + 9 < data.byteLength) {
        if (data[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = data[offset + 1];
        offset += 2;
        if (marker === 0xd8 || marker === 0xd9) continue;
        if (offset + 2 > data.byteLength) return null;
        const segmentLength = view.getUint16(offset);
        if (segmentLength < 2 || offset + segmentLength > data.byteLength) {
          return null;
        }
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          if (segmentLength < 7) return null;
          return {
            width: view.getUint16(offset + 5),
            height: view.getUint16(offset + 3),
          };
        }
        offset += segmentLength;
      }
    }
    return null;
  };


export async function recordPastedImages(history, files) {
  for (const file of files) {
    if (!((typeof file.mimeType === 'string' && file.mimeType.toLowerCase().startsWith('image/')) || /\.(avif|bmp|gif|heic|jpe?g|png|tiff?|webp)$/i.test(file.name))) continue;
    const bytes = Buffer.from(file.data, 'base64');
    const dimensions = imageDimensions(bytes);
    if (dimensions ? !dimensions.width || !dimensions.height || dimensions.width * dimensions.height > 64_000_000 : bytes.length > 8 * 1024 * 1024) continue;
    try {
      const image = await nativeImage.createFromBuffer(bytes);
      const {width, height} = image.getSize();
      if (!width || !height || width * height > 64_000_000) continue;
      history.recordImage({format: 'png', data: new Uint8Array(image.toPNG()), width, height});
    } catch { /* Invalid images must not block attachment paste. */ }
  }
}
