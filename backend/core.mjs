import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, realpath, appendFile, copyFile, constants } from 'node:fs/promises';
import { resolve, relative, isAbsolute, join, sep } from 'node:path';
import { EventEmitter } from 'node:events';
import { CoursewareProgress } from './courseware-progress.mjs';
import { ParserQueue } from './parser-queue.mjs';

export const root = resolve(import.meta.dirname, '..');
export const coreExecutableName = process.platform === 'win32' ? 'pi-desktop-host-core.exe' : 'pi-desktop-host-core';
export const coreExecutable = join(root, '.tools/business', coreExecutableName);
export function projectPathKey(path) {
  return typeof path === 'string' && isAbsolute(path) ? resolve(path) : path;
}
export function within(parent, candidate) {
  const path = relative(parent, candidate);
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..'+sep);
}

export async function resolveWorkspaceToolPath(workspace, value) {
  if (!workspace) throw new Error('请先选择当前会话的工作区');
  if (typeof value !== 'string' || !value || value.includes('\0')) throw new Error('文件路径无效');
  const candidate = resolve(workspace, value);
  if (!within(workspace, candidate)) throw new Error('文件路径超出当前工作区');
  const base = await realpath(workspace).catch(cause => { throw new Error('无法访问当前会话的工作区', { cause }); });
  const target = await realpath(candidate).catch(cause => {
    if (['ENOENT', 'ENOTDIR'].includes(cause.code)) throw new Error(`当前工作区找不到路径 ${JSON.stringify(value)}，请核对文件名和目录`, { cause });
    if (['EACCES', 'EPERM'].includes(cause.code)) throw new Error(`没有权限读取路径 ${JSON.stringify(value)}`, { cause });
    throw cause;
  });
  if (!within(base, target)) throw new Error('文件路径超出当前工作区');
  return target;
}
export async function localPath(value, dataDirectory = root, projectRoots = []) {
  if (typeof value !== 'string' || !value) throw new Error('需要本项目内的文件路径');
  const path = await realpath(resolve(root, value));
  if (!within(root, path) && !within(dataDirectory, path) && !Array.from(projectRoots).some(project => within(project, path))) throw new Error('只允许访问 DeckWise 的本地工作区');
  return path;
}

/** The copied domain engine owns revisions, permissions and paired PPTX/teaching commits.
 * A failed process is never automatically restarted or an uncertain mutation replayed. */
export class BusinessCore extends EventEmitter {
  pending = new Map(); sequence = 0; stopped = false;
  parserQueue = new ParserQueue();
  constructor(directory) { super(); this.directory = directory; }
  async start() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    // Ship the already downloaded public catalog as first-run cache. Without a
    // cache the copied core blocks startup on marketplace network timeouts.
    await mkdir(join(this.directory, 'plugins/market'), { recursive: true });
    await mkdir(join(this.directory, 'tmp'), { recursive: true });
    for (const name of ['catalog.json', 'cache-meta.json']) await copyFile(join(root, '.tools/business', name), join(this.directory, 'plugins/market', name), constants.COPYFILE_EXCL)
      .catch(error => { if (error.code !== 'EEXIST') throw error; });
    const child = this.child = spawn(coreExecutable, [], {
      cwd: root, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: {
        ...process.env, PI_DESKTOP_DATA_DIR: this.directory,
        DECKWISE_IMAGE_ENV_FILE: join(this.directory, '..', 'runtime', '.env'),
        TMPDIR: join(this.directory, 'tmp'),
        PI_DESKTOP_AGENTS_DIR: join(this.directory, 'agents'),
        PI_DESKTOP_BUILTIN_PLUGINS_DIR: join(root, '.tools/business/plugins'),
        DECKWISE_PPT_MASTER_SKILL_ROOT: process.env.DECKWISE_PPT_MASTER_SKILL_ROOT??join(root,'.tools/ppt-master'),
        DECKWISE_PPTX_NODE: process.execPath,
        DECKWISE_PPTX_WORKER: join(root, '.tools/business/pptx-worker/pptx-worker.mjs'),
      },
    });
    child.stderr.on('data', chunk => { void appendFile(join(this.directory, 'core.log'), chunk).catch(() => {}); });
    const fail = error => {
      this.stopped = true;
      this.parserQueue.close();
      for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(error); }
      this.pending.clear(); this.emit('unavailable', error.message);
    };
    child.on('error', fail);
    child.on('exit', (code, signal) => fail(new Error(`业务内核退出 (${code ?? signal})，未自动重放操作`)));
    createInterface({ input: child.stdout }).on('line', line => {
      let message; try { message = JSON.parse(line); } catch { return; }
      if (message.id === undefined) { this.emit('notification', message); return; }
      const pending = this.pending.get(message.id); if (!pending) return;
      this.pending.delete(message.id); clearTimeout(pending.timer);
      if (message.error) pending.reject(Object.assign(new Error(message.error.message), { code: message.error.code, errorCode:message.error.data?.errorCode, data: message.error.data }));
      else pending.resolve(message.result);
    });
    const handshake = await this.call('app.handshake', { protocolVersion: 11 });
    this.progress = new CoursewareProgress(join(this.directory,'pi.sqlite'));
    return handshake;
  }
  call(method, params = {}) {
    if(method==='courseware.parseStart')return this.parserQueue.start((name,args)=>this.rawCall(name,args),params);
    if(method==='courseware.parseRelease')return this.parserQueue.release((name,args)=>this.rawCall(name,args),params);
    return this.rawCall(method,params);
  }
  rawCall(method, params = {}) {
    if (this.stopped || !this.child) return Promise.reject(new Error('业务内核未连接'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timeout=method==='tools.execute'?Math.min(21_600_000,Math.max(1000,params.timeoutMs??60_000))+150_000:130000;
      // Portable jobs are polled by the desktop. Wait for the actual filesystem
      // result; process exit/close rejects every outstanding request.
      const portableJob = (method === 'courseware.project.copy' && typeof params.exportId === 'string')
        || (method === 'courseware.project.prepareOpen' && typeof params.backupPath === 'string')
        || (method === 'courseware.project.restore' && typeof params.backupCommitId === 'string');
      const timer = portableJob ? undefined : setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} 超时；请先读取状态，勿盲目重试写入`)); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n', error => {
        if (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
      });
    });
  }
  async close() {
    this.progress?.close(); this.progress=undefined;
    if (!this.child || this.stopped) return;
    await new Promise(resolve => { this.child.once('exit', resolve); this.child.stdin.end(); const timer = setTimeout(() => this.child.kill(), 3000); timer.unref(); });
  }
}
