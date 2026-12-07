import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function published(workspace, exportId) {
  if (!uuid.test(exportId)) return null;
  const path = join(workspace, 'courseware-copies', exportId + '.deckwise');
  let file;
  try {
    file = await open(join(path, '.deckwise', 'current.json'), 'r');
    const bytes = Buffer.alloc(4097);
    const { bytesRead } = await file.read(bytes);
    if (bytesRead === bytes.length) return null;
    const current = JSON.parse(bytes.toString('utf8', 0, bytesRead));
    return current.version === 1 && uuid.test(current.commitId) ? path : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  } finally {
    await file?.close();
  }
}

export function portableExports(directory) {
  const active = new Map();
  const root = join(directory, 'portable-exports');
  const receipt = sessionId => join(root, createHash('sha256').update(sessionId).digest('hex') + '.json');

  async function record(sessionId, state) {
    await mkdir(root, { recursive: true, mode: 0o700 });
    const target = receipt(sessionId);
    const temp = target + '.' + randomUUID();
    try {
      await writeFile(temp, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
      await rename(temp, target);
    } finally {
      await rm(temp, { force: true });
    }
  }

  async function status(sessionId, workspace) {
    const running = active.get(sessionId);
    if (running) return running.state;
    let state;
    try {
      state = JSON.parse(await readFile(receipt(sessionId), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return { status: 'none' };
      throw error;
    }
    if (!uuid.test(state.requestId)) throw Error('导出记录无效');
    if (state.status !== 'running') return state;
    // A process can exit between the atomic directory rename and recording success.
    const path = await published(workspace, state.exportId);
    if (path) return { requestId: state.requestId, status: 'done', path };
    return { requestId: state.requestId, status: 'failed', error: '上次导出中断，请重试' };
  }

  async function start(sessionId, workspace, requestId, copy) {
    if (!uuid.test(requestId)) throw Error('无效导出请求');
    const previous = await status(sessionId, workspace);
    const running = active.get(sessionId);
    if (running?.state.status === 'running') return running.state;
    if (previous.requestId === requestId) return previous;

    const exportId = randomUUID();
    const job = { state: { requestId, exportId, status: 'running' } };
    active.set(sessionId, job);
    try {
      await record(sessionId, job.state);
    } catch (error) {
      active.delete(sessionId);
      throw error;
    }

    void (async () => {
      let result;
      try {
        const { path, mediaCount } = await copy(exportId);
        result = { requestId, status: 'done', path, mediaCount };
      } catch (error) {
        // The editor may lose its reply after the host publishes the directory.
        const path = await published(workspace, exportId).catch(() => null);
        result = path ? { requestId, status: 'done', path } : { requestId, status: 'failed', error: error.message };
      }
      try {
        await record(sessionId, result);
        active.delete(sessionId);
      } catch (error) {
        console.error('无法保存导出记录', error.message);
        job.state = result;
      }
    })();
    return job.state;
  }
  return { start, status };
}
