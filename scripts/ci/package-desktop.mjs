// Package from explicit build inputs. A developer's data and settings stay outside the archive.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { packageInstaller } from './package-desktop-installer.mjs';

const root = resolve(import.meta.dirname, '../..');
const platform = { linux: 'linux', darwin: 'macos', win32: 'windows' }[process.platform];
const { version, name, updater } = JSON.parse(await readFile(join(root, 'nsh.json'), 'utf8'));
assert(platform && name === 'DeckWise Next' && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version));
const label = `DeckWise-Next-${version}-${platform}-${process.arch}`;
const updateArch = { arm64: 'aarch64', x64: 'x86_64' }[process.arch];
assert(updateArch, 'Unsupported desktop architecture');
const updateLabel = `DeckWise-Next-${version}-${platform}-${updateArch}`;
const out = join(root, 'release');
await mkdir(out, { recursive: true });
const temp = await mkdtemp(join(out, '.stage-'));
const unpacked = await mkdtemp(join(tmpdir(), 'deckwise-extracted-'));
const dir = join(temp, label);
const run = (exe, args, cwd, env = process.env) => execFileSync(exe, args, { cwd, env, stdio: 'inherit' });

try {
  const native = join(temp, 'native');
  // Use the complete pinned runner. The optional link kit would fetch a separate toolchain.
  const runtime = join(temp, 'runtime');
  await cp(join(root, '.tools/nsh-v0.8.0/nsh/runtime', platform), join(runtime, platform),
    { recursive: true, filter: path => !path.endsWith('.link') });
  run(process.execPath, ['scripts/nsh.mjs', 'package', '--target', platform, '--out', native], root,
    { ...process.env, NSH_RUNTIME: runtime });
  if (platform !== 'macos') {
    await cp(join(native, name), platform === 'linux' ? dir : join(dir, 'desktop'), { recursive: true, verbatimSymlinks: true });
  }

  const inputs = [
    'backend', 'native/origin', 'native/browser-url.mjs', 'renderer/vendor', 'fixtures/skills', 'fixtures/demo.pptx', 'fixtures/ordinary-courseware',
    'fixtures/packaged-audio.mp3', 'fixtures/packaged-video.mp4',
    'resources/wiseoffice', 'resources/wiseoffice-source.json', '.tools/ppt-master',
    ...['cache-meta.json', 'catalog.json', 'plugins', 'pptx-worker', 'presentation', 'classroom-preview',
      'scene-preview', 'teaching-preview.mjs', platform === 'windows' ? 'pi-desktop-host-core.exe' : 'pi-desktop-host-core']
      .map(file => join('.tools/business', file)),
    'office.mjs', 'office-host.js', 'skills.mjs', 'model.mjs', 'media-probe.mjs', 'package.json', 'package-lock.json',
  ];
  for (const input of inputs) {
    await cp(join(root, input), join(dir, input), { recursive: true, filter: path => input === 'resources/wiseoffice' ||
      !['node_modules', 'host-core', '__pycache__'].includes(basename(path)) && !path.endsWith('.test.mjs') && !path.endsWith('.map') });
  }
  const worker = '.tools/business/pptx-worker';
  const manifest = JSON.parse(await readFile(join(root, worker, 'manifest.json'), 'utf8'));
  assert.equal(manifest.platform, process.platform);
  assert.equal(manifest.arch, process.arch);
  for (const [name, version] of Object.entries(manifest.nativePackages)) {
    assert(/^(?:@[a-z0-9-]+\/)?[a-z0-9-]+$/.test(name), 'Invalid native package name');
    const pkg = JSON.parse(await readFile(join(root, worker, 'node_modules', name, 'package.json'), 'utf8'));
    assert.equal(pkg.version, version, 'Restage the worker dependency ' + name);
  }
  for (const file of manifest.files) {
    assert(!file.path.includes('\\') && !file.path.split('/').some(part => !part || part === '..' || part === '.'));
    const dest = join(dir, worker, file.path);
    if (file.path.startsWith('node_modules/')) {
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(join(root, worker, file.path), dest);
    }
    assert.equal(createHash('sha256').update(await readFile(dest)).digest('hex'), file.sha256, file.path);
  }

  const pythonPlatform = { linux: 'linux', darwin: 'mac', win32: 'win' }[process.platform];
  const pythonRuntime = join(dir, 'runtime');
  if (process.env.DECKWISE_PYTHON_RUNTIME_SOURCE) {
    await cp(resolve(process.env.DECKWISE_PYTHON_RUNTIME_SOURCE), pythonRuntime,
      { recursive: true, verbatimSymlinks: true });
  } else {
    const builder = join(root, '.courseware-inputs/desktop/apps/desktop/runtime/python/build-runtime.mjs');
    run(process.execPath, [builder, '--platform', pythonPlatform, '--arch', process.arch, '--output', pythonRuntime], root,
      { ...process.env, DECKWISE_PPT_MASTER_SKILL_ROOT: join(dir, '.tools/ppt-master') });
  }
  const pythonManifest = JSON.parse(await readFile(join(pythonRuntime, 'runtime.json'), 'utf8'));
  assert.equal(pythonManifest.target, pythonPlatform + '-' + process.arch, 'Python runtime target mismatch');
  assert.equal(pythonManifest.pythonVersion, '3.14.7', 'Python runtime version mismatch');

  await cp(join(root, '.tools', 'ffprobe', platform + '-' + process.arch), join(dir, 'runtime', 'ffprobe'), { recursive: true });

  const npm = process.env.npm_execpath;
  assert(npm, 'Run through npm run package:desktop');
  for (const cwd of [dir, join(dir, 'backend')]) run(process.execPath, [npm, 'ci', '--omit=dev', '--no-audit', '--no-fund'], cwd);
  const windows = platform === 'windows';
  const bun = windows ? 'bun.exe' : 'bun';
  const buildBun = join(root, 'node_modules/bun/bin/bun.exe');
  const { devDependencies } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.equal(execFileSync(buildBun, ['--version'], { encoding: 'utf8' }).trim(), devDependencies.bun);
  await mkdir(join(dir, 'bin'));
  await copyFile(buildBun, join(dir, 'bin', bun));
  await copyFile(join(root, 'scripts/ci/start-packaged.mjs'), join(dir, 'start.mjs'));

  let artifacts;
  if (platform === 'linux') {
    const launcher = join(dir, name + '.sh');
    await writeFile(launcher, '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./bin/bun ./start.mjs "$@"\n');
    await chmod(launcher, 0o755);
    const artifact = updateLabel + '.tar.gz';
    artifacts = [artifact];
    run('tar', ['-czf', artifact, label], temp);
    run('tar', ['-xzf', artifact, '-C', unpacked], temp);
    const installed = join(unpacked, label);
    run(join(installed, 'bin', bun), ['start.mjs', '--smoke'], installed);
  } else {
    artifacts = await packageInstaller({ dir, temp, unpacked, native, name, label, updateLabel, updater, run });
  }
  for (const artifact of artifacts) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(join(temp, artifact))) hash.update(chunk);
    await rename(join(temp, artifact), join(out, artifact));
    await writeFile(join(out, artifact + '.sha256'), hash.digest('hex') + '  ' + artifact + '\n');
    console.log('Verified', artifact);
  }
} finally {
  await rm(temp, { recursive: true, force: true });
  await rm(unpacked, { recursive: true, force: true });
}
