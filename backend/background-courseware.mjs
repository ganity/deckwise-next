import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createOffice } from '../office.mjs';
import { root, localPath, within } from './core.mjs';
import { nativeSaver } from './native-save.mjs';

const send = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
  return true;
};

/** A single hidden Office document, using the same native tools and save transactions as the visible editor. */
export class BackgroundCourseware {
  queue = Promise.resolve();
  pending = 0;
  pendingSessions = new Map();
  activeSessions = new Set();
  transitioning = Promise.resolve();
  worker;
  stopping = false;

  constructor({ domain, core, directory, browser, visible, createHandler, readonlyOrigin }) {
    Object.assign(this, { domain, core, directory, browser, visible, createHandler, readonlyOrigin });
  }

  serial(operation, sessionId, concurrent = false) {
    const first = this.pending === 0;
    if (first && !concurrent) this.activeSessions.add(sessionId);
    this.pending++;
    this.pendingSessions.set(sessionId, (this.pendingSessions.get(sessionId) ?? 0) + 1);
    const previous = this.queue;
    const task = (concurrent ? Promise.resolve() : previous).then(async () => {
      if (!concurrent && !first) await this.transitioning;
      this.activeSessions.add(sessionId);
      try { return await operation(); }
      finally { this.activeSessions.delete(sessionId); }
    }).finally(() => {
      this.pending--;
      const count = this.pendingSessions.get(sessionId) - 1;
      if (count) this.pendingSessions.set(sessionId, count);
      else this.pendingSessions.delete(sessionId);
    });
    this.queue = Promise.allSettled([previous, task]).then(() => {});
    return task;
  }

  transition(operation, sessionIds) {
    const concurrent = this.pending > 0;
    if (concurrent && (!sessionIds || this.pendingSessions.has(undefined) ||
        sessionIds.some(id => this.activeSessions.has(id)) || sessionIds.includes(this.worker?.sessionId)))
      return Promise.reject(Error('后台课件正在处理，请稍后重试切换编辑器；任务会继续运行'));
    const task = this.serial(async () => {
      // An unrelated visible document must not close the active hidden editor.
      if (!concurrent) await this.release();
      return operation();
    }, undefined, concurrent);
    // Work already queued must also wait for the visible editor to finish closing.
    if (concurrent) this.transitioning = task.catch(() => {});
    return task;
  }

  async release() {
    const worker = this.worker;
    if (!worker) return;
    if (!this.stopping && worker.editor?.status?.().pendingSaveId) throw Error('后台课件保存待确认，请等待原保存请求完成');
    this.worker = undefined;
    await worker.close();
  }

  async close() {
    this.stopping = true;
    await this.serial(() => this.release());
  }

  async target(sessionId) {
    const { session } = await this.core.call('session.get', { id: sessionId, messageLimit: 1, contentLimit: 1 });
    if (session?.mode !== 'agent' || !session.projectPath) return;
    const { task } = await this.core.call('courseware.task.get', { sessionId });
    if (!task || task.canonicalProjectId) return;
    const path = task.importPath ?? task.generatedPath;
    if (typeof path !== 'string' || !path.toLowerCase().endsWith('.pptx')) return;
    const source = await localPath(path,this.directory);
    if (source !== path || !within(session.projectPath, source)) throw Error('课件不属于当前项目');
    return { sessionId, workspace: session.projectPath, source, imported: Boolean(task.importPath) };
  }

  execute(sessionId, sourceSha256, canDispatch, operation, includeGenerated = false, allowEmpty = false) {
    return this.serial(async () => {
      const check = () => { if (this.stopping || !canDispatch()) throw Error('教学任务已停止'); };
      check();
      const target = await this.target(sessionId);
      check();
      if (!target || !target.imported && !includeGenerated) return;
      const { domain } = this;
      const bytes = await domain.readLiveSource(target.workspace, target.source);
      check();
      const data = !allowEmpty && await domain.readNativeTeachingPackage(bytes);
      if (!allowEmpty && !domain.hasEmbeddedTeaching(data)) return;
      const sha256 = domain.sourceHash(bytes);
      const projectId = `office-${domain.jobIdFor(target.workspace, target.source)}`;
      if (!allowEmpty) {
        const {project}=await this.core.call('courseware.project.get',{sessionId,projectId});
        check();
        if(!domain.hasEmbeddedTeaching(data,project?.source.sha256===sha256?project:undefined))return;
      }
      if (sourceSha256 !== undefined && sha256 !== sourceSha256) throw Error('课件文件已变化，请重新读取教学状态');
      const visible = this.visible();
      if (visible?.editor.status().sourcePath === target.source && visible.sessionId === sessionId) {
        if (visible.sessionId !== sessionId) throw Error('课件已在其他会话打开，请回到拥有课件的会话处理');
        const status=visible.editor.status();
        if(!visible.editor.binding() && (status.dirty||status.saving))throw Error('前台仍有未保存的修改，请先恢复该编辑器连接');
        if (visible.editor.binding()) {
          await this.ready(visible.editor, check);
          return operation(visible.handler, visible.editor, false);
        }
      }
      if (this.worker && (this.worker.sessionId !== sessionId || this.worker.source !== target.source ||
          !this.worker.editor.status().ready || this.worker.editor.sourceHash() !== sha256)) await this.release();
      check();
      if (!this.worker) await this.open(target, sha256, check, allowEmpty);
      const worker = this.worker;
      try {
        const result = await operation(worker.handler, worker.editor, true);
        if (worker.editor.status().dirty && !(result?.editorSyncPending===true && result.saveRequestId===worker.editor.status().pendingSaveId)) throw Error('后台教学操作没有完成保存');
        return result;
      } finally {
        // The native tool owns the save. Drop uncommitted edits if it failed or was cancelled.
        if (worker.editor.status().dirty && !worker.editor.status().pendingSaveId) await this.release();
      }
    }, sessionId);
  }

  async ready(editor, check) {
    const deadline = Date.now() + 60_000;
    while (!editor.status().ready || !editor.status().nativeTeaching) {
      check();
      if (editor.status().failure) throw Error(editor.status().failure);
      if (Date.now() >= deadline) throw Error('教学编辑器启动超时，请重新打开当前课件');
      await delay(125);
    }
    check();
  }

  async open(target, sha256, check, allowEmpty = false) {
    const { domain, core } = this;
    const { sessionId, source, workspace } = target;
    const saves = new domain.CoursewareNativeSave(() => core, () => sessionId, async () => workspace, check, operation => operation());
    await saves.recover(workspace, source, sessionId);
    check();
    const recovery = new domain.CoursewareSourceAdoption(null, null, () => core, async () => workspace, () => sessionId, () => {});
    await recovery.beforeOpen(workspace, relative(workspace, source), sessionId);
    check();
    if (domain.sourceHash(await domain.readLiveSource(workspace, source)) !== sha256)
      throw Error('已恢复较新的课件版本，请重新读取教学状态');

    const browser = await this.browser();
    check();
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: false, serviceWorkers: 'block' });
    const secret = randomUUID();
    let editor, worker, origin;
    const server = createServer(async (req, res) => {
      if (!origin || req.headers.host !== new URL(origin).host || req.headers['x-deckwise-editor'] !== secret)
        return send(res, 403, { error: '教学编辑器连接已失效' });
      res.setHeader('cross-origin-opener-policy', 'same-origin');
      res.setHeader('cross-origin-embedder-policy', 'require-corp');
      res.setHeader('cross-origin-resource-policy', 'cross-origin');
      try { if (!await editor.handle(req, res, send)) send(res, 404, { error: '课件接口不存在' }); }
      catch (error) { if (!res.headersSent) send(res, 400, { error: error.message }); else res.destroy(); }
    });
    const close = async () => {
      editor?.close();
      if (server.listening) server.close();
      server.closeAllConnections();
      await context.close();
    };
    try {
      const dataDir = join(this.directory, 'editors', sessionId);
      await mkdir(dataDir, { recursive: true });
      const readonlyOrigin = this.readonlyOrigin();
      const save = nativeSaver(core, sessionId, workspace);
      editor = createOffice({ rootDir: root, sourceRoot: workspace, dataDir, sourcePath: source, expectedSha256: sha256,
        documentId: domain.jobIdFor(workspace, source), projectId: createHash('sha256').update(workspace).digest('hex'),
        background: true, imported: true,
        savedTeaching:async()=> (await core.call('courseware.project.get',{sessionId,projectId:`office-${domain.jobIdFor(workspace,source)}`})).project,
        nativeTeaching: () => { throw Error('后台编辑器只接受当前课件任务的指令'); }, readonlyOrigin,
        commitExport: async input => {
          const latest = await this.target(sessionId);
          if (latest?.source !== source || latest.workspace !== workspace || latest.imported !== target.imported || this.worker !== worker)
            throw Error('课件保存目标已改变，请重新读取教学状态');
          await save(input);
        } });
      worker = { ...target, editor, close };
      worker.handler = this.createHandler({ editor, sessionId, workspace, sourcePath: source,
        isCurrent: () => this.worker === worker && !this.stopping });
      this.worker = worker;
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      origin = `http://127.0.0.1:${server.address().port}`;
      await context.route('**/*', route => {
        const request = route.request(), base = new URL(request.url()).origin;
        if (base === origin) return route.continue({ headers: { ...request.headers(), 'x-deckwise-editor': secret } });
        if (base === readonlyOrigin) return route.continue();
        return route.abort();
      });
      const page = await context.newPage();
      await page.goto(origin + '/module.html?deckwise=1', { waitUntil: 'domcontentloaded', timeout: 20_000 });
      await this.ready(editor, check);
      if ((!allowEmpty && !editor.usesEmbeddedTeaching()) || editor.sourceHash() !== sha256) throw Error('教学编辑器打开了错误的课件版本');
    } catch (error) {
      if (this.worker === worker) this.worker = undefined;
      await close();
      throw error;
    }
  }
}
