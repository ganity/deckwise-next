import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { decodeImageCanvas, nativeImage } from './electron-adapter.mjs';

test('nativeImage preserves the requested JPEG quality percentage', async () => {
  const png = await readFile(new URL('../assets/deckwise-mark-dark.png', import.meta.url));
  const canvas = await decodeImageCanvas(png);
  const image = await nativeImage.createFromBuffer(png);
  for (const quality of [70, 95]) {
    const expected = canvas.toBuffer('image/jpeg', quality);
    assert.ok(image.toJPEG(quality).equals(expected), `JPEG quality ${quality}`);
  }
});
