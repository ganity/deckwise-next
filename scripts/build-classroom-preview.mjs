import { build } from '../backend/node_modules/esbuild/lib/main.js';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const vendor = resolve(root, 'renderer/vendor');
await build({
  entryPoints: [resolve(root, 'renderer/classroom-preview.tsx')],
  outfile: resolve(root, '.tools/business/classroom-preview/preview.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome130',
  jsx: 'automatic',
  nodePaths: [resolve(root, 'renderer/node_modules')],
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' },
  alias: { '@pi-desktop/shared': resolve(vendor, 'packages/shared/src/index.ts') },
});
