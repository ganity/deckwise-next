import { execFileSync } from 'node:child_process';
import { copyFileSync, renameSync, mkdirSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { coreExecutable, coreExecutableName, root } from '../backend/core.mjs';

const profile = process.argv[2] ?? 'debug';
if (!['debug', 'release'].includes(profile)) throw Error('Expected debug or release');
const target = resolve(root, '.tools/host-core-build');
execFileSync('cargo', ['build', ...(profile === 'release' ? ['--release'] : []), '--locked', '-p', 'host-core', '--bin', 'pi-desktop-host-core', '--target-dir', target], {
  cwd: resolve(root, 'backend/host-core'),
  env: { ...process.env, CARGO_PROFILE_DEV_DEBUG: '0' },
  stdio: 'inherit',
});
mkdirSync(resolve(root, '.tools/business'), { recursive: true });
const temporary = coreExecutable + '.' + randomUUID();
copyFileSync(resolve(target, profile, coreExecutableName), temporary);
chmodSync(temporary, 0o755);
renameSync(temporary, coreExecutable);
