import test from 'node:test';
import assert from 'node:assert/strict';
import {pickLocalPaths} from './file-picker.mjs';
import {startServer} from './server.mjs';
import {mkdtemp,mkdir,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('native pickers preserve Unicode paths and distinguish cancel from an unavailable picker',async()=>{
 const paths=['/tmp/课程 一','/tmp/课\n程 二'];
 const mock=exe=>async (command,args)=>{
  assert.equal(command,exe);
  if(exe==='powershell.exe'){
   const script=Buffer.from(args.at(-1),'base64').toString('utf16le');
   assert.match(script,/\.Multiselect = \$false/);
  }else assert.match(args.at(-1),/app\.chooseFile/);
  return {stdout:JSON.stringify(paths)+'\n'};
 };
 assert.deepEqual(await pickLocalPaths({multiple:false},'darwin',mock('/usr/bin/osascript')),paths);
 assert.deepEqual(await pickLocalPaths({multiple:false},'win32',mock('powershell.exe')),paths);
 assert.deepEqual(await pickLocalPaths({folders:true,multiple:false},'linux',async (command,args)=>{
  assert.equal(command,'zenity');assert.ok(args.includes('--directory'));assert.ok(!args.includes('--multiple'));
  throw Object.assign(Error('canceled'),{code:1});
 }),[]);
 await assert.rejects(pickLocalPaths({},'linux',async()=>{throw Object.assign(Error('missing'),{code:'ENOENT'});}),/missing/);
});

test('folder picker returns while the dialog is open and keeps the configured data-directory boundary',async t=>{
 const temporary=await mkdtemp(join(tmpdir(),'deckwise-folders-'));
 const directory=join(temporary,'app-data'),folder=join(directory,'projects','课程');
 await mkdir(folder,{recursive:true});
 let finish;
 const app=await startServer({port:0,directory,pickFolders:options=>{
  assert.deepEqual(options,{folders:true,multiple:true});
  return new Promise(resolve=>{finish=resolve;});
 }});
 t.after(async()=>{try{await app.close();}finally{await rm(temporary,{recursive:true,force:true});}});
 const post=async(path,body)=>{
  const response=await fetch(app.url+'/api/project/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  return {status:response.status,body:await response.json()};
 };
 const {body:job}=await post('pick-folders/start',{multiple:true});
 assert.deepEqual(await post('pick-folders/status',job),{status:200,body:{pending:true}});
 finish([folder]);
 const path=await realpath(folder);
 assert.deepEqual(await post('pick-folders/status',job),{status:200,body:{folders:[path]}});
 assert.equal((await post('open',{path})).status,200);
 assert.equal((await post('open',{path:temporary})).status,400);
});
