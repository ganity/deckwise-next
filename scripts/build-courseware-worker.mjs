import { build } from '../backend/node_modules/esbuild/lib/main.js';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const source = resolve(root, 'renderer/vendor/packages/courseware-runtime');
const output = resolve(root, '.tools/business/pptx-worker');
await mkdir(output, { recursive: true });
await Promise.all([
  ['authoring.mjs', 'src/authoring.ts'],
  ['pptx-worker.mjs', 'src/conversion/scripts/pptx-byte-worker.ts'],
].map(([filename, entry]) => build({
  absWorkingDir: source, entryPoints: [entry], outfile: resolve(output, filename),
  bundle: true, platform: 'node', format: 'esm', target: 'node24',
  external: ['sharp', '@napi-rs/canvas'],
  alias: { zod: resolve(root, 'backend/node_modules/zod') },
  nodePaths: [resolve(root, 'renderer/node_modules'), resolve(root, 'backend/node_modules')],
  banner: { js: (filename === 'pptx-worker.mjs' ? "import './pptx-memory-guard.mjs';\n" : '') + "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
})));
const manifestPath = resolve(output, 'manifest.json');
await copyFile(resolve(source, 'authoring-provenance.json'), resolve(output, 'authoring-provenance.json'));
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const guard = 'pptx-memory-guard.mjs';
await copyFile(resolve(root, 'scripts', guard), resolve(output, guard));
if (!manifest.files.some(record => record.path === guard)) manifest.files.push({ path: guard });
for (const record of manifest.files) {
  const bytes = await readFile(resolve(output, record.path));
  record.bytes = bytes.length;
  record.sha256 = createHash('sha256').update(bytes).digest('hex');
}
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
