import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {root} from './core.mjs';
import {adoptionRevision,installSourceCandidate,publishNewFile,replaceSourceFile,sourceHash} from './domain.mjs';

test('a failed PPTX replacement leaves the live version intact and the saved revision readable',async t=>{
 const dir=await fs.realpath(await fs.mkdtemp(join(tmpdir(),'deckwise-save-')));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const target=join(dir,'编辑 课件.pptx'),old=await fs.readFile(join(root,'fixtures/demo.pptx')),edited=await fs.readFile(join(root,'fixtures/real-courseware/source.pptx'));
 await fs.writeFile(target,old,{mode:0o600});
 const revision=await adoptionRevision(dir,target,edited);
 const rename=fs.rename;
 try{
  fs.rename=async(from,to)=>{if(to===target)throw Object.assign(Error('file is in use'),{code:'EBUSY'});return rename(from,to);};
  await assert.rejects(replaceSourceFile(target,edited,'pptx',sourceHash(old)),{code:'EBUSY'});
 }finally{fs.rename=rename;}
 assert.deepEqual(await fs.readFile(target),old);assert.deepEqual(await fs.readFile(revision.documentPath),edited);
 assert.ok(!(await fs.readdir(dir)).some(name=>name.endsWith('.tmp')));
 await replaceSourceFile(target,edited,'pptx',sourceHash(old));
 assert.deepEqual(await fs.readFile(target),edited);
 if(process.platform!=='win32')assert.equal((await fs.stat(target)).mode&0o777,0o600);
});

test('media export without hard links creates one complete copy and preserves an existing file',async t=>{
 const dir=await fs.mkdtemp(join(tmpdir(),'deckwise-export-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const source=join(dir,'source'),target=join(dir,'result');await fs.writeFile(source,'first');
 const link=fs.link;
 try{
  fs.link=async()=>{throw Object.assign(Error('no hard links'),{code:'ENOTSUP'});};
  await publishNewFile(source,target);
  await fs.writeFile(source,'second');
  await assert.rejects(publishNewFile(source,target),{code:'EEXIST'});
  assert.equal(await fs.readFile(target,'utf8'),'first');
 }finally{fs.link=link;}
});

test('source adoption can install a replacement and restore the old PPTX without hard links',async t=>{
 const dir=await fs.realpath(await fs.mkdtemp(join(tmpdir(),'deckwise-adopt-')));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const old=await fs.readFile(join(root,'fixtures/demo.pptx')),candidate=join(root,'fixtures/real-courseware/source.pptx');
 const outputHash=sourceHash(await fs.readFile(candidate)),path=join(dir,'讲义.pptx');
 await fs.writeFile(path,old);
 const link=fs.link,copy=fs.copyFile;
 try{
  fs.link=async()=>{throw Object.assign(Error('hard links unsupported'),{code:'ENOTSUP'});};
  fs.copyFile=async(from,to,mode)=>{if(from.endsWith('candidate.pptx'))throw Object.assign(Error('disk full'),{code:'ENOSPC'});return copy(from,to,mode);};
  await assert.rejects(installSourceCandidate(dir,path,'interrupted',candidate,sourceHash(old),outputHash),{code:'ENOSPC'});
  assert.deepEqual(await fs.readFile(path),old);
  fs.copyFile=copy;
  await installSourceCandidate(dir,path,'accepted',candidate,sourceHash(old),outputHash);
  assert.equal(sourceHash(await fs.readFile(path)),outputHash);
 }finally{fs.link=link;fs.copyFile=copy;}
});
