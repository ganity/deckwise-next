import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [directory, version] = process.argv.slice(2);
assert(directory && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version ?? ''),
  'Usage: node scripts/ci/create-download-manifest.mjs <artifact directory> <version>');

const suffixes = {
  'mac-arm64': 'macos-arm64.dmg',
  'mac-x64': 'macos-x64.dmg',
  'windows-setup': 'windows-x64-Setup.exe',
  'linux-x64': 'linux-x86_64.tar.gz',
};
const files = Object.fromEntries(Object.entries(suffixes).map(([platform, suffix]) => {
  const name = `DeckWise-Next-${version}-${suffix}`;
  const path = join(directory, name);
  const stat = statSync(path);
  const [sha256, checksumName] = readFileSync(`${path}.sha256`, 'utf8').trim().split(/\s+/);
  assert(stat.isFile() && stat.size > 0, `Empty or invalid installer: ${name}`);
  assert(/^[a-f0-9]{64}$/.test(sha256) && checksumName === name, `Invalid checksum: ${name}`);
  return [platform, { name, size: stat.size, sha256 }];
}));

process.stdout.write(JSON.stringify({ version, publishedAt: new Date().toISOString(), files }, null, 2) + '\n');
