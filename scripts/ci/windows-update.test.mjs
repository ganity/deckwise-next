import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createWindowsUpdate } from './windows-update.mjs';

test('the Windows helper gets installation permission only after a normal shutdown', { skip: process.platform === 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'deckwise-update-'));
  const wait = async until => {
    for (let i = 0; i < 100 && !until(); i++) await delay(20);
    assert(until(), 'updater did not reach the expected state');
  };
  try {
    await writeFile(join(root, 'DeckWiseUpdate.exe'), [
      '#!/bin/sh',
      'echo "progress 50"',
      'echo ready',
      'read -r decision',
      'printf "%s" "$decision" > decision',
      'if [ "$decision" = install ] && [ ! -f fail ]; then echo installing; fi',
      '',
    ].join('\n'), { mode: 0o700 });
    for (const outcome of ['cancelled', 'accepted', 'failed']) {
      const install = outcome !== 'cancelled';
      const data = join(root, outcome);
      await mkdir(join(data, 'core'), { recursive: true });
      const updater = createWindowsUpdate(root);
      await assert.rejects(updater.start(data, '../bad'), /无效/);
      await updater.start(data, '1.2.3');
      await wait(() => updater.status().state === 'ready');
      const decision = join(data, 'updates/windows/decision');
      assert(!existsSync(decision));
      if (outcome === 'failed') {
        await writeFile(join(data, 'updates/windows/fail'), '');
        await assert.rejects(updater.finish(install), /did not acknowledge/);
      } else {
        await updater.finish(install);
        if (install) assert(existsSync(decision));
      }
      await wait(() => existsSync(decision));
      assert.equal(await readFile(decision, 'utf8'), install ? 'install' : '');
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
