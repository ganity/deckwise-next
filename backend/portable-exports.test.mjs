import {test,expect} from 'bun:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {portableExports} from './portable-exports.mjs';

test('duplicate starts share an export and publication survives loss of its reply',async()=>{
  const root=await mkdtemp(join(tmpdir(),'deckwise-export-'));
  try{
    const jobs=portableExports(root), token=randomUUID();
    const gate=Promise.withResolvers(),written=Promise.withResolvers();
    let copies=0;
    const copy=async id=>{
      copies++;
      await gate.promise;
      const path=join(root,'courseware-copies',id+'.deckwise');
      await mkdir(join(path,'.deckwise'),{recursive:true});
      await writeFile(join(path,'.deckwise/current.json'),JSON.stringify({version:1,commitId:randomUUID()}));
      written.resolve(path);
      throw Error('editor disconnected after publication');
    };
    const [one,two]=await Promise.all([jobs.start('session',root,token,copy),jobs.start('session',root,token,copy)]);
    expect(one.requestId).toBe(two.requestId);
    expect((await jobs.start('session',root,randomUUID(),copy)).requestId).toBe(token);
    gate.resolve();
    const path=await written.promise;
    const recovered=await portableExports(root).status('session',root);
    expect(recovered).toMatchObject({requestId:token,status:'done',path});
    for(let n=0;n<100&&(await jobs.status('session',root)).status==='running';n++)await Bun.sleep(5);
    expect(await jobs.start('session',root,token,copy)).toMatchObject({status:'done',path});
    expect(copies).toBe(1);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('an unpublished interrupted export can be retried and the completed result survives restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'deckwise-export-'));
  try {
    const jobs = portableExports(root);
    const interrupted = randomUUID();
    const otherProcess = portableExports(root);
    const gate = Promise.withResolvers();
    await jobs.start('session', root, interrupted, () => gate.promise);
    expect(await otherProcess.status('session', root)).toMatchObject({ requestId: interrupted, status: 'failed' });
    gate.reject(Error('storage unavailable'));
    while ((await jobs.status('session', root)).status === 'running') await Bun.sleep(5);
    expect(await jobs.status('session', root)).toMatchObject({ status: 'failed', error: 'storage unavailable' });

    const retry = randomUUID();
    await jobs.start('session', root, retry, async () => ({ path: join(root, 'lesson.deckwise'), mediaCount: 1 }));
    while ((await jobs.status('session', root)).status === 'running') await Bun.sleep(5);
    expect(await otherProcess.status('session', root)).toMatchObject({ requestId: retry, status: 'done', mediaCount: 1 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
