import assert from 'node:assert/strict';

const [baseUrl, expectedVersion] = process.argv.slice(2);
const base = new URL(baseUrl);
assert(base.protocol === 'https:' && base.pathname.endsWith('/'), 'Expected an HTTPS release directory');

async function readObject(path, method = 'GET') {
  const response = await fetch(new URL(path, base), { method, signal: AbortSignal.timeout(15000) });
  assert(response.ok, `${path}: HTTP ${response.status}`);
  return response;
}

const latest = await readObject('latest.json');
const { version } = await latest.json();
assert(typeof version === 'string' && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version),
  'Invalid version in latest.json');
assert(!expectedVersion || version === expectedVersion, `OSS latest.json is at ${version}, expected ${expectedVersion}`);
const publishedAt = new Date(latest.headers.get('last-modified') ?? '').toISOString();

const suffixes = {
  'mac-arm64': 'macos-arm64.dmg',
  'mac-x64': 'macos-x64.dmg',
  'windows-setup': 'windows-x64-Setup.exe',
  'linux-x64': 'linux-x86_64.tar.gz',
};
const entries = await Promise.all(Object.entries(suffixes).map(async ([platform, suffix]) => {
  const name = `DeckWise-Next-${version}-${suffix}`;
  const path = `v${version}/${name}`;
  const [installer, checksum] = await Promise.all([
    readObject(path, 'HEAD'),
    readObject(`${path}.sha256`),
  ]);
  const size = Number(installer.headers.get('content-length'));
  assert(Number.isSafeInteger(size) && size > 0, `Empty or invalid installer: ${name}`);
  const [sha256, checksumName] = (await checksum.text()).trim().split(/\s+/);
  assert(/^[a-f0-9]{64}$/.test(sha256) && checksumName === name, `Invalid checksum: ${name}`);
  return [platform, { name, size, sha256 }];
}));

process.stdout.write(JSON.stringify({ version, publishedAt, files: Object.fromEntries(entries) }, null, 2) + '\n');
