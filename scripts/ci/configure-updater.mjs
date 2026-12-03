import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../../nsh.json', import.meta.url);
const publicKey = process.env.DECKWISE_NEXT_UPDATE_PUBLIC_KEY?.trim();
const base = new URL(process.env.DECKWISE_NEXT_UPDATE_BASE_URL ||
  'https://trainwise.oss-cn-beijing.aliyuncs.com/deckwise-next/');
assert(publicKey && /^[A-Za-z0-9+/]{43}=$/.test(publicKey),
  'Set DECKWISE_NEXT_UPDATE_PUBLIC_KEY to the nsh keygen public key');
if (process.env.NSH_UPDATE_KEY) {
  // NSH stores the raw Ed25519 seed. Node reads it with a PKCS#8 header.
  const seed = Buffer.from(process.env.NSH_UPDATE_KEY.trim(), 'base64');
  assert(seed.length === 32, 'Set NSH_UPDATE_KEY to the nsh keygen secret');
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
    format: 'der', type: 'pkcs8',
  });
  const candidate = createPublicKey(key).export({ format: 'jwk' }).x;
  assert(candidate === Buffer.from(publicKey, 'base64').toString('base64url'),
    'NSH_UPDATE_KEY does not match DECKWISE_NEXT_UPDATE_PUBLIC_KEY');
}
assert(base.protocol === 'https:' && !base.username && !base.password && !base.search && !base.hash,
  'Set the update base URL to an HTTPS directory');
base.pathname = base.pathname.replace(/\/*$/, '/');
const config = JSON.parse(readFileSync(file, 'utf8'));
config.updater = { url: new URL('latest.json', base).href, publicKey };
writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
