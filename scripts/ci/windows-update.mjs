import { spawn } from 'node:child_process';
import { appendFile, copyFile, mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export function createWindowsUpdate(root) {
  let child;
  let handoff;
  let status = { state: 'idle' };

  async function start(directory, version) {
    if (status.state === 'downloading' || status.state === 'preparing' || status.state === 'ready') return status;
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
      throw Error('无效的更新版本');
    }
    status = { state: 'downloading', percent: 0 };
    const work = join(directory, 'updates', 'windows');
    try {
      await mkdir(work, { recursive: true, mode: 0o700 });
      const executable = join(work, 'DeckWiseUpdate.exe');
      await copyFile(join(root, 'DeckWiseUpdate.exe'), executable);
      const logPath = join(directory, 'core', 'desktop-update.log');
      const log = await open(logPath, 'w');
      try {
        const helper = spawn(executable, [root, version], {
          cwd: work, detached: true, windowsHide: true, stdio: ['pipe', 'pipe', log.fd],
        });
        child = helper;
        let acknowledge;
        const acknowledged = new Promise(resolve => { acknowledge = resolve; });
        handoff = { acknowledged, logPath };
        const lines = createInterface({ input: helper.stdout });
        lines.on('line', line => {
          if (line === 'preparing') {
            status = { state: 'preparing' };
          } else if (line === 'ready') {
            status = { state: 'ready' };
          } else if (line === 'installing') {
            acknowledge(true);
            lines.close();
            helper.stdout.destroy();
          } else if (/^progress \d{1,3}$/.test(line)) {
            status = { state: 'downloading', percent: Number(line.slice(9)) };
          }
        });
        const failed = () => {
          acknowledge(false);
          if (child !== helper) return;
          child = undefined;
          status = { state: 'failed' };
        };
        helper.stdin.on('error', failed);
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

  async function finish(install) {
    const helper = child;
    if (!helper) return;
    if (status.state !== 'ready') {
      helper.kill();
      return;
    }
    helper.stdin.end(install ? 'install\n' : undefined);
    if (install) {
      const { acknowledged, logPath } = handoff;
      let timer;
      const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(false), 5000); });
      // Keep the launcher alive until the helper blocks any new shortcut launch.
      const accepted = await Promise.race([acknowledged, deadline]);
      clearTimeout(timer);
      if (!accepted) {
        helper.kill();
        await appendFile(logPath, 'DeckWise Next update did not acknowledge installation\n');
        throw Error('Windows update did not acknowledge installation');
      }
    } else {
      helper.stdout.destroy();
    }
    helper.unref();
  }

  return { start, status: () => status, finish };
}
