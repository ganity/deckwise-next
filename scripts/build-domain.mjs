import { build } from '../backend/node_modules/esbuild/lib/main.js';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
await build({
  entryPoints: [resolve(root, 'backend/domain-entry.ts')], outfile: resolve(root, 'backend/domain.mjs'),
  bundle: true, platform: 'node', format: 'esm', target: 'node24', sourcemap: true,
  packages: 'external', nodePaths: [resolve(root, 'backend/node_modules'), resolve(root, 'renderer/node_modules')],
  alias: {
    electron: resolve(root, 'backend/electron-adapter.mjs'),
    '@pi-desktop/shared': resolve(root, 'renderer/vendor/packages/shared/src/index.ts'),
    '@pi-desktop/agent-runtime': resolve(root, 'backend/agent-helpers.ts'),
    '@pi-desktop/plugin-sdk': resolve(root, 'backend/vendor/plugin-sdk/index.ts'),
    '@pi-desktop/courseware-runtime/node': resolve(root, 'renderer/vendor/packages/courseware-runtime/src/node.ts'),
  },
});
await import('./build-teaching-preview.mjs');
await import('./build-scene-preview.mjs');
