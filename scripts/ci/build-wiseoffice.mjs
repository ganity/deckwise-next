import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [documentPath, desktopPath, destination] = process.argv.slice(2);
assert(documentPath && desktopPath && destination, 'Usage: build-wiseoffice.mjs <Document checkout> <Desktop checkout> <new output directory>');
const [root, desktop] = await Promise.all([realpath(documentPath), realpath(desktopPath)]);
const outDir = resolve(destination);
await assert.rejects(lstat(outDir), { code: 'ENOENT' }, 'Build destination must be new');

const load = path => import(pathToFileURL(path).href);
const requireDocument = createRequire(join(root, 'package.json'));
const { build } = await load(requireDocument.resolve('vite'));
const { workspaceSourceAliases } = await load(join(root, 'bin/workspace-aliases.mjs'));
const { secureEditorHtml } = await load(join(root, 'bin/editor-csp.mjs'));
const { integrateManualAssessmentEditor } = await load(join(root, 'bin/deckwise-manual-assessment-integration.mjs'));
const { sourceIdentity } = await load(join(desktop, 'scripts/courseware-release-inputs.mjs'));
const { maicEmbedSource } = await load(join(desktop, 'scripts/wiseoffice-maic-sidebar.mjs'));
const documentSource = sourceIdentity(root);
const desktopSource = sourceIdentity(desktop);

const sidebar = 'lib/deckwise-teaching-sidebar.ts';
const adaptedFiles = [sidebar, 'lib/deckwise-native-teaching.ts', 'lib/deckwise-page-lineage.ts', 'lib/agent-plugin/slide-assessment-insertion.ts'];
const patch = fileURLToPath(new URL('./wiseoffice-next.patch', import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), 'deckwise-wiseoffice-'));
const normalizeLines = code => code.replaceAll('\r\n', '\n');
const vitePath = path => path.replaceAll('\\', '/');
const transforms = new Map();
try {
  // Apply the source integration in scratch so both checked-out revisions stay verifiable.
  await Promise.all(adaptedFiles.map(async file => {
    const target = join(scratch, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, normalizeLines(await readFile(join(root, file), 'utf8')));
  }));
  execFileSync('git', ['-C', scratch, 'apply', '--whitespace=nowarn', patch], { stdio: 'inherit' });
  for (const file of adaptedFiles) {
    // Git can write CRLF while applying the patch when core.autocrlf is enabled.
    const source = normalizeLines(await readFile(join(scratch, file), 'utf8'));
    transforms.set(vitePath(join(root, file)), () => file === sidebar ? integrateManualAssessmentEditor(source) : source);
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}

const quizProjection = join(desktop, 'scripts/wiseoffice-quiz-live.mjs');
const assessmentPanel = join(desktop, 'apps/desktop/src/components/workpanel/mount-native-assessment.tsx');
function replace(source, before, after) {
  assert.equal(source.split(before).length, 2, `Expected one WiseOffice integration point: ${before}`);
  return source.replace(before, after);
}
transforms.set(vitePath(join(root, 'lib/embed-api.ts')), maicEmbedSource);
transforms.set(vitePath(quizProjection), source => replace(source,
  "if (bridge.getContext(binding).editGeneration !== editGeneration) throw new Error('Quiz page changed during image preparation');",
  "const prepared = bridge.getContext(binding);\n    if (prepared.editGeneration !== editGeneration || prepared.page !== selectedPage) throw new Error('Quiz page changed during image preparation');",
).replace('context.page !== page', 'context.page !== selectedPage')
  .replace('const { binding, editGeneration, page } = payload,', 'const { binding, editGeneration, page, selectedPage = page } = payload,'));
transforms.set(vitePath(assessmentPanel), source => replace(source, 'sidebar initialView={view}',
  "sidebar readOnly={Reflect.get(view, 'readOnly') === true} initialView={view}"));

const applied = new Set();
await build({
  configFile: false, root, base: './', publicDir: join(root, 'public'),
  esbuild: { jsx: 'automatic' },
  resolve: { alias: [
    { find: 'deckwise-maic-classroom-schema', replacement: join(desktop, 'packages/courseware-runtime/src/maic-classroom.ts') },
    { find: 'deckwise-maic-quiz-projection', replacement: join(desktop, 'packages/courseware-runtime/src/authoring/quiz-pptx.ts') },
    { find: 'deckwise-quiz-live', replacement: quizProjection },
    { find: 'deckwise-native-assessment', replacement: assessmentPanel },
    { find: '@', replacement: root },
    ...workspaceSourceAliases(root),
  ] },
  plugins: [{ name: 'deckwise-next-editor', enforce: 'pre', transform(code, id) {
    const transform = transforms.get(id);
    if (!transform) return;
    applied.add(id);
    return { code: transform(normalizeLines(code)), map: null };
  } }],
  build: { outDir, rollupOptions: { input: join(root, 'module.html'), external: ['/deckwise-runtime/teaching-preview.mjs'] } },
});
assert.deepEqual(applied, new Set(transforms.keys()), 'WiseOffice source integration was not applied');
const html = join(outDir, 'module.html');
await writeFile(html, secureEditorHtml(await readFile(html, 'utf8')));
assert.deepEqual(sourceIdentity(root), documentSource, 'Document source state changed during integration build');
assert.deepEqual(sourceIdentity(desktop), desktopSource, 'Desktop source state changed during integration build');
await writeFile(join(outDir, 'deckwise-maic-integration.json'), JSON.stringify({
  version: 1, contentEditor: 'maic', nativeCheckpointEditor: 'native-teaching', teachingIntegration: 'source',
  ...documentSource, desktopCommit: desktopSource.commit, desktopDirty: desktopSource.dirty,
}));
