import { spawn } from 'node:child_process';
import { copyFile, mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export function createWindowsUpdate(root) {
  let child;
  let status = { state: 'idle' };

  async function start(directory, version) {
    if (status.state === 'downloading' || status.state === 'ready') return status;
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
      throw Error('无效的更新版本');
    }
    status = { state: 'downloading', percent: 0 };
    const work = join(directory, 'updates', 'windows');
    try {
      await mkdir(work, { recursive: true, mode: 0o700 });
      const executable = join(work, 'DeckWiseUpdate.exe');
      await copyFile(join(root, 'DeckWiseUpdate.exe'), executable);
      const log = await open(join(directory, 'core', 'desktop-update.log'), 'w');
      try {
        const helper = spawn(executable, [root, version], {
          cwd: work, detached: true, windowsHide: true, stdio: ['pipe', 'pipe', log.fd],
        });
        child = helper;
        helper.stdin.on('error', () => {});
        const lines = createInterface({ input: helper.stdout });
        lines.on('line', line => {
          if (line === 'ready') {
            status = { state: 'ready' };
            lines.close();
            helper.stdout.destroy();
          } else if (/^progress \d{1,3}$/.test(line)) {
            status = { state: 'downloading', percent: Number(line.slice(9)) };
          }
        });
        const failed = () => {
          if (child !== helper) return;
          child = undefined;
          status = { state: 'failed' };
        };
        helper.once('error', failed);
        helper.once('close', failed);
      } finally {
        await log.close();
      }
    } catch (error) {
      status = { state: 'failed' };
      throw error;
    }
    return status;
  }

  function finish(install) {
    if (!child) return;
    if (status.state === 'ready') {
      // The helper waits for the outer launcher to release the NSIS mutex.
      child.stdin.end(install ? 'install\n' : undefined);
      child.unref();
    } else {
      child.kill();
    }
  }

  return { start, status: () => status, finish };
}
