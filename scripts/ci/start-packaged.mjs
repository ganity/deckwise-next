// Installed as start.mjs at the root of the distribution.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { access, cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const root = import.meta.dirname;
const smoke = process.argv.includes('--smoke');
const executable = resolve(root, {
  darwin: '../../MacOS/DeckWiseNext',
  win32: 'desktop/DeckWise Next.exe',
  linux: 'DeckWiseNext',
}[process.platform]);
await access(executable);
process.chdir(root);
if (process.platform === 'win32' && !smoke) {
  const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  await promisify(execFile)(powershell, ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass',
    '-File', join(root, 'ensure-webview2.ps1')], { windowsHide: true })
    .catch(error => console.warn('Could not check WebView2 Runtime:', error.message));
}
const ffprobe = join(root, 'runtime', 'ffprobe', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
await access(ffprobe);
process.env.DECKWISE_NEXT_FFPROBE = ffprobe;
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
const installRoot = process.platform === 'darwin' ? resolve(root, '../../..') : root;
const windowsUpdate = !smoke && process.platform === 'win32' && existsSync(join(root, 'DeckWiseUpdate.exe'))
  ? (await import('./windows-update.mjs')).createWindowsUpdate(root)
  : undefined;
let app;
let normalExit = false;
try {
  if (smoke) {
    process.env.DECKWISE_NEXT_MODEL_MODE = 'faux';
    const { probeMedia } = await import('./backend/media-codec.mjs');
    const audio = await readFile(join(root, 'fixtures', 'packaged-audio.mp3'));
    const video = await readFile(join(root, 'fixtures', 'packaged-video.mp4'));
    const originalPath = process.env.PATH;
    try {
      process.env.PATH = '';
      const durationMs = await probeMedia(directory, audio);
      assert(durationMs >= 500 && durationMs <= 600, `Packaged MP3 duration mismatch: ${durationMs} ms`);
      assert.deepEqual(await probeMedia(directory, video, true), { durationMs: 500, width: 160, height: 90 });
      console.log('Bundled ffprobe read MP3 and MP4 metadata with empty PATH');
    } finally {
      process.env.PATH = originalPath;
    }
  }
  app = await startServer({ port: 0, directory, installRoot, windowsUpdate });
  if (smoke) {
    const { devDependencies } = createRequire(import.meta.url)('./package.json');
    assert.equal(process.versions.bun, devDependencies.bun, 'Packaged Bun version mismatch');
    const { target, pythonVersion } = createRequire(import.meta.url)('./runtime/runtime.json');
    const pythonPlatform = { linux: 'linux', darwin: 'mac', win32: 'win' }[process.platform];
    assert.equal(target, `${pythonPlatform}-${process.arch}`, 'Python runtime target mismatch');
    assert.equal(pythonVersion, '3.14.7', 'Python runtime manifest version mismatch');
    const health = await fetch(app.url + '/health');
    assert(health.ok && (await health.json()).ok, 'Packaged Host failed health check');
    assert((await fetch(app.url + '/api/chat/sidebar-status')).ok, 'Packaged chat service unavailable');
    for (const input of ['resources/wiseoffice/deckwise-bundle.json', '.tools/ppt-master/SKILL.md',
      '.tools/business/presentation/presentation.js', '.tools/business/classroom-preview/preview.js',
      '.tools/business/scene-preview/preview.js', '.tools/business/teaching-preview.mjs']) {
      await access(join(root, input));
    }
    const worker = join(root, '.tools/business/pptx-worker/pptx-worker.mjs');
    const workerRequire = createRequire(worker);
    assert(workerRequire('sharp').versions.vips);
    assert.equal(workerRequire('@napi-rs/canvas').createCanvas(1, 1).width, 1);
    const post = async (route, input) => {
      const response = await fetch(app.url + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
      const data = await response.json();
      assert(response.ok, route + ' ' + JSON.stringify(data));
      return data;
    };
    const { project } = await post('/api/project/create', { name: '安装包验证 Package check' });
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
    const exported = join(project.path, '测试课件 smoke.pptx');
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
    assert(job.pages > 0, 'Imported courseware has no slides');
    assert.equal(job.summary.sourceSha256, createHash('sha256').update(await readFile(exported)).digest('hex'));
    const preview=await post('/api/attachments/preview',{sessionId,path:exported,action:'file',officeViewer:true});
    assert.equal(preview.kind,'officeViewer');
    assert((await fetch(preview.url)).ok,'Packaged WiseOffice viewer unavailable');
    const source=await fetch(new URL('/attachment?token='+preview.token,preview.url));
    assert(source.ok && createHash('sha256').update(new Uint8Array(await source.arrayBuffer())).digest('hex')===job.summary.sourceSha256);
    await post('/api/attachments/preview/close',{token:preview.token});
    await post('/api/import/open', { sessionId, jobId });
    const editor = await post('/api/editor/open', { sessionId });
    assert((await fetch(editor.url)).ok, 'Packaged editor could not open the imported file');
  } else {
    console.log('DeckWise Host ready at '+app.url);
    const ui = spawn(executable, [], { cwd: dirname(executable), stdio: 'inherit',
      env:{...process.env,DECKWISE_NEXT_PORT:new URL(app.url).port} });
    const stop = () => ui.kill();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const [code] = await once(ui, 'exit');
    normalExit = code === 0;
    process.exitCode = code ?? 1;
  }
} finally {
  let closed = false;
  try {
    await app?.close();
    closed = true;
  } finally {
    await windowsUpdate?.finish(normalExit && closed);
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}
