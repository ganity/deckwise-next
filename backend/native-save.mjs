import * as domain from './domain.mjs';

/** Office only clears its dirty flag after the durable PPTX + teaching receipt commits. */
export function nativeSaver(core, sessionId, workspace) {
  let tail = Promise.resolve();
  const owned = async () => {
    const {session} = await core.call('session.get',{id:sessionId,messageLimit:1});
    if (session?.projectPath !== workspace || session.mode !== 'agent') throw new Error('课件会话或权限已改变');
  };
  const saves = new domain.CoursewareNativeSave(()=>core,()=>sessionId,async()=>workspace,
    target=>{if(target!==sessionId)throw new Error('保存会话已改变');},operation=>operation());
  const commit = async input => {
    await owned();
    const original = await domain.readLiveSource(workspace,input.sourcePath);
    if (domain.sourceHash(original)!==input.sourceSha256) throw new Error('课件源文件已改变，保留编辑结果后重新打开');
    const source = await domain.adoptionRevision(workspace,input.sourcePath,original);
    const output = await domain.adoptionRevision(workspace,input.sourcePath,input.bytes);
    const receipt = await saves.prepare({...input,workspace,sourceRevisionPath:source.documentPath,
      outputPath:output.documentPath,outputSha256:output.sha256});
    try {
      await owned();
      await domain.replaceSourceFile(input.sourcePath,input.bytes,'pptx',input.sourceSha256);
      await receipt.commit();
    } catch (error) {
      await owned();
      const liveHash=domain.sourceHash(await domain.readLiveSource(workspace,input.sourcePath));
      // Resolving the same prepared receipt is idempotent, even after a lost commit reply.
      if(liveHash===output.sha256){await receipt.commit();return;}
      if(liveHash===source.sha256)await receipt.cancel();
      throw error;
    }
  };
  return input => {const operation=tail.then(()=>commit(input));tail=operation.catch(()=>{});return operation;};
}
