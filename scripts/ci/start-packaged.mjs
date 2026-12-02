// Installed as start.mjs at the root of the distribution.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, cp, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';

const root = import.meta.dirname;
const smoke = process.argv.includes('--smoke');
const executable = {
  darwin: 'desktop/DeckWise Next.app/Contents/MacOS/DeckWiseNext',
  win32: 'desktop/DeckWise Next.exe',
  linux: 'desktop/DeckWiseNext',
}[process.platform];
await access(join(root, executable));
process.chdir(root);
const pythonRoot = join(root, 'runtime', 'python');
const pythonCommand = process.platform === 'win32' ? 'python.exe' : 'python3';
const python = join(pythonRoot, process.platform === 'win32' ? '' : 'bin', pythonCommand);
await access(python);
process.env.DECKWISE_PYTHON_RUNTIME_DIR = pythonRoot;
process.env.DECKWISE_PYTHON = python;
process.env.DECKWISE_RUNTIME_BIN = dirname(python);
process.env.PATH = [dirname(python), process.env.PATH].filter(Boolean).join(delimiter);
delete process.env.PYTHONHOME;
delete process.env.PYTHONPATH;
process.env.PYTHONNOUSERSITE = '1';
const { startServer } = await import('./backend/server.mjs');
if (process.platform === 'linux') {
  process.env.DECKWISE_NEXT_DATA_DIR ??= join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'deckwise-next');
}
const directory = smoke ? await mkdtemp(join(tmpdir(), 'deckwise-package-')) : undefined;
let app;
try {
  if (smoke) process.env.DECKWISE_NEXT_MODEL_MODE = 'faux';
  app = await startServer({ port: smoke ? 0 : 8795, directory });
  if (smoke) {
    const { devDependencies } = createRequire(import.meta.url)('./package.json');
    assert.equal(process.versions.bun, devDependencies.bun, 'Packaged Bun version mismatch');
    const health = await fetch(app.url + '/health');
    assert(health.ok && (await health.json()).ok, 'Packaged Host failed health check');
    assert((await fetch(app.url + '/api/chat/sidebar-status')).ok, 'Packaged chat service unavailable');
    for (const input of ['resources/wiseoffice/deckwise-bundle.json', '.tools/ppt-master/SKILL.md',
      '.tools/business/presentation/presentation.js', '.tools/business/classroom-preview/preview.js',
      '.tools/business/scene-preview/preview.js', '.tools/business/teaching-preview.mjs']) {
      await access(join(root, input));
    }
    const workerRequire = createRequire(join(root, '.tools/business/pptx-worker/pptx-worker.mjs'));
    assert(workerRequire('sharp').versions.vips);
    assert.equal(workerRequire('@napi-rs/canvas').createCanvas(1, 1).width, 1);
    const post = async (route, input) => {
      const response = await fetch(app.url + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
      const data = await response.json();
      assert(response.ok, route + ' ' + JSON.stringify(data));
      return data;
    };
    const { project } = await post('/api/project/create', { name: 'Package check' });
    const { session: { id: sessionId } } = await post('/api/session/create', { projectPath: project.path, taskType: 'import' });
    const checkPython = async args => {
      const { stdout } = await promisify(execFile)(pythonCommand, args);
      process.stdout.write(stdout);
    };
    await checkPython(['-c', [
      'import os, platform, sys, sysconfig',
      'assert os.path.samefile(sys.executable, os.environ["DECKWISE_PYTHON"])',
      'assert sys.version_info[:3] == (3, 14, 7)',
      'machine = sysconfig.get_platform() if sys.platform == "win32" else platform.machine().lower()',
      'arch = {"x86_64": "x64", "win-amd64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(machine)',
      'assert (sys.platform, arch) == tuple(sys.argv[1:]), (sys.platform, machine, sys.argv[1:])',
    ].join('\n'), process.platform, process.arch]);
    await checkPython([join(pythonRoot, 'verify-deps.py')]);
    await cp(join(root, 'fixtures/ordinary-courseware'), project.path, { recursive: true });
    const pptScripts = join(root, '.tools/ppt-master/scripts');
    await checkPython([join(pptScripts, 'svg_quality_checker.py'), project.path, '--canonical-authoring', '--stage', 'final', '--json']);
    const exported = join(project.path, 'smoke.pptx');
    await checkPython([join(pptScripts, 'svg_to_pptx.py'), project.path, '-o', exported]);
    const { jobId } = await post('/api/import', { sessionId, path: exported });
    const deadline = Date.now() + 90_000;
    let job;
    do {
      assert(Date.now() < deadline, 'Packaged PPTX worker timed out');
      await new Promise(resolve => setTimeout(resolve, 100));
      job = await post('/api/import/status', { jobId });
    } while (job.status === 'RUNNING');
    assert.equal(job.status, 'SUCCEEDED', JSON.stringify(job));
    await post('/api/import/open', { sessionId, jobId });
    const editor = await post('/api/editor/open', { sessionId });
    assert((await fetch(editor.url)).ok, 'Packaged editor could not open the imported file');
  } else {
    const ui = spawn(join(root, executable), [], { cwd: join(root, 'desktop'), stdio: 'inherit' });
    const stop = () => ui.kill();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const [code] = await once(ui, 'exit');
    process.exitCode = code ?? 1;
  }
} finally {
  await app?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
}
