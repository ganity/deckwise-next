// A teaching view is pinned to a saved revision and one editor connection.
export function teachingSnapshotAdapter({workspace, sourcePath, domain, editor}) {
  let snapshot;
  function requireSnapshot(currentWorkspace) {
    const status = editor.status(), binding = editor.binding();
    if (currentWorkspace !== workspace || !status.ready || status.readOnly || status.dirty || status.saving || !binding || !snapshot ||
        ['projectId','documentId','sessionId'].some(key => binding[key] !== snapshot[key])) throw Error('课件或编辑会话已改变，请保存后重新打开教学');
    return snapshot;
  }
  return {
    async prepare() {
      const status = editor.status();
      if (!status.ready || status.readOnly) throw Error('请先打开可编辑课件');
      if (status.dirty || status.saving) await editor.ensureSaved();
      const binding = editor.binding();
      if (!binding) throw Error('编辑器已断开');
      const bytes = await domain.readLiveSource(workspace,sourcePath);
      const hash = domain.sourceHash(bytes);
      if (hash !== editor.sourceHash()) throw Error('课件源文件已改变，请重新打开');
      const revision = await domain.adoptionRevision(workspace,sourcePath,bytes);
      const next = editor.binding(), current = editor.status();
      if (!next || ['projectId','documentId','sessionId'].some(key => next[key] !== binding[key]) || !current.ready || current.dirty || current.saving || editor.sourceHash() !== hash) throw Error('准备教学时课件已改变');
      snapshot = {...binding,path:revision.documentPath,sourcePath,revision:revision.revision,sha256:hash};
      return snapshot;
    },
    teachingSnapshot: requireSnapshot,
    async verifyTeachingSource(currentWorkspace) {
      const saved = requireSnapshot(currentWorkspace);
      const [source,revision] = await Promise.all([domain.readLiveSource(workspace,sourcePath),domain.readLiveSource(workspace,saved.path)]);
      if (domain.sourceHash(source) !== saved.sha256 || domain.sourceHash(revision) !== saved.sha256) throw Error('课件源文件或保存版本已改变');
      requireSnapshot(currentWorkspace);
    },
    getContext(currentWorkspace) { requireSnapshot(currentWorkspace); return editor.getContext(); },
  };
}
