import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { cp, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const [assetsArg, fixtureArg = resolve(root, 'fixtures/demo.pptx')] = process.argv.slice(2);
assert(assetsArg, 'Usage: npm run stage:office -- <verified WiseOffice bundle directory> [PPTX fixture]');
const source = await realpath(assetsArg), fixture = await realpath(fixtureArg);
const destination = resolve(root, 'resources/wiseoffice');
const origin = JSON.parse(await readFile(resolve(root, 'resources/wiseoffice-source.json'), 'utf8'));
assert.notEqual(source, destination, 'Use an external staged snapshot as the source');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function verify(directory) {
  const manifestPath = resolve(directory, 'deckwise-bundle.json');
  const info = await lstat(manifestPath);
  assert.ok(info.isFile() && info.size <= 2 * 1024 * 1024, 'Invalid Office manifest file');
  const manifest = await readFile(manifestPath);
  const data = JSON.parse(manifest);
  assert.equal(data.version, 1);
  assert.equal(data.entry, 'module.html');
  assert.equal(data.commit, origin.officeCommit);
  assert.equal(data.desktopCommit, origin.deckwiseCommit);
  assert.equal(data.dirty, false);
  assert.equal(data.desktopDirty, false);
  assert.equal(data.contentEditor, 'maic');
  assert.ok(Array.isArray(data.files) && data.files.length > 0);
  const entries = new Map(data.files.map(file => {
    assert.ok(typeof file.path === 'string' && !file.path.includes('\\') && !isAbsolute(file.path) &&
      file.path.split('/').every(part => part && part !== '.' && part !== '..') &&
      Number.isSafeInteger(file.bytes) && file.bytes >= 0 && /^[a-f0-9]{64}$/.test(file.sha256), 'Invalid Office manifest entry');
    return [file.path, file];
  }));
  assert.equal(entries.size, data.files.length);
  assert.ok(entries.has(data.entry));
  async function visit(dir) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const path = resolve(dir, item.name);
      const key = relative(directory, path).split(sep).join('/');
      assert.ok(!isAbsolute(key) && !key.startsWith('../') && !item.isSymbolicLink(), `Invalid Office resource: ${key}`);
      if (item.isDirectory()) await visit(path);
      else if (key !== 'deckwise-bundle.json') {
        const entry = entries.get(key);
        assert.ok(item.isFile() && entry && (await lstat(path)).size === entry.bytes &&
          sha256(await readFile(path)) === entry.sha256, `Invalid Office resource: ${key}`);
        entries.delete(key);
      }
    }
  }
  await visit(directory);
  assert.equal(entries.size, 0, `Missing Office resource: ${entries.keys().next().value}`);
  return { manifest, files: data.files.length };
}

const demo = resolve(root, 'fixtures/demo.pptx');
if (fixture !== demo) await copyFile(fixture, demo, constants.COPYFILE_EXCL).catch(async error => {
  if (error.code !== 'EEXIST') throw error;
  assert.ok((await readFile(demo)).equals(await readFile(fixture)), 'The existing demo fixture differs');
});
await mkdir(dirname(destination), { recursive: true });
const staging = await mkdtemp(resolve(dirname(destination), '.wiseoffice-stage-'));
try {
  await cp(source, staging, { recursive: true, dereference: false });
  const { manifest, files } = await verify(staging);
  const current = await lstat(destination).catch(error => { if (error.code !== 'ENOENT') throw error; });
  let backup;
  if (current) {
    assert.ok(current.isDirectory() && !current.isSymbolicLink(), 'Office destination must be a local directory');
    const currentManifest = await readFile(resolve(destination, 'deckwise-bundle.json'));
    if (currentManifest.equals(manifest)) await verify(destination);
    else {
      await mkdir(resolve(root, '.tools/backups'), { recursive: true });
      const backupRoot = await mkdtemp(resolve(root, '.tools/backups/wiseoffice-'));
      backup = resolve(backupRoot, 'wiseoffice');
      await rename(destination, backup);
    }
  }
  if (!current || backup) {
    try { await rename(staging, destination); }
    catch (error) { if (backup) await rename(backup, destination); throw error; }
  }
  const provenance = { sourceReference: source, officeCommit: origin.officeCommit, desktopCommit: origin.deckwiseCommit,
    activeDirectory: 'resources/wiseoffice', bundleManifestSha256: sha256(manifest), fixtureSha256: sha256(await readFile(demo)) };
  await mkdir(resolve(root, '.tools'), { recursive: true });
  await writeFile(resolve(root, '.tools/office-origin.json'), JSON.stringify(provenance, null, 2) + '\n');
  console.log(JSON.stringify({ ...provenance, files }, null, 2));
} finally {
  await rm(staging, { recursive: true, force: true });
}
