import test from 'node:test';
import assert from 'node:assert/strict';
import {teachingSnapshotAdapter} from './teaching-snapshot.mjs';

test('teaching snapshots reject stale sources, dirty state and a switched editor', async () => {
  let content='v1', binding={projectId:'p',documentId:'d',sessionId:'s'}, status={ready:true,readOnly:false,dirty:false,saving:false};
  const domain={readLiveSource:async (_workspace,path)=>path==='/project/revision'?'v1':content,sourceHash:value=>value,adoptionRevision:async()=>({documentPath:'/project/revision',revision:1})};
  const editor={status:()=>status,binding:()=>binding,sourceHash:()=> 'v1',getContext:async()=>binding,ensureSaved:async()=>{status={...status,dirty:false};}};
  const adapter=teachingSnapshotAdapter({workspace:'/project',sourcePath:'/project/source',domain,editor});
  await adapter.prepare(); await adapter.verifyTeachingSource('/project');
  content='changed'; await assert.rejects(adapter.verifyTeachingSource('/project'),/已改变/); content='v1';
  status={...status,dirty:true}; assert.throws(()=>adapter.teachingSnapshot('/project'),/已改变/);
  status={...status,dirty:false}; binding={...binding,sessionId:'other'}; assert.throws(()=>adapter.teachingSnapshot('/project'),/已改变/);
});

test('a connection switch during revision creation cannot publish a snapshot', async () => {
  let binding={projectId:'p',documentId:'d',sessionId:'old'}, resume;
  const domain={readLiveSource:async()=> 'v1',sourceHash:value=>value,adoptionRevision:async()=>{await new Promise(resolve=>{resume=resolve;});return {documentPath:'/project/revision',revision:1};}};
  const editor={status:()=>({ready:true,readOnly:false,dirty:false,saving:false}),binding:()=>binding,sourceHash:()=> 'v1',getContext:async()=>binding};
  const adapter=teachingSnapshotAdapter({workspace:'/project',sourcePath:'/project/source',domain,editor});
  const preparing=adapter.prepare(); await new Promise(resolve=>setImmediate(resolve));
  binding={...binding,sessionId:'new'}; resume();
  await assert.rejects(preparing,/课件已改变/);
  assert.throws(()=>adapter.teachingSnapshot('/project'),/已改变/);
});
