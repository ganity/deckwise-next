import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {mkdtemp,mkdir,copyFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {coreExecutable,root} from './core.mjs';
import {runBash} from './bash-tool.mjs';

test('running Linux Host keeps its own shell runner after atomic executable update',{skip:process.platform!=='linux'},async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/runner-update-')),executable=join(directory,'host');
 await mkdir(join(directory,'plugins/market'),{recursive:true});
 for(const name of ['catalog.json','cache-meta.json'])await copyFile(join(root,'.tools/business',name),join(directory,'plugins/market',name));
 await copyFile(coreExecutable,executable);
 const child=spawn(executable,[],{cwd:root,env:{...process.env,PI_DESKTOP_DATA_DIR:directory},stdio:['pipe','pipe','pipe']});
 t.after(async()=>{child.kill();await rm(directory,{recursive:true,force:true});});
 const pending=new Map();let id=0,stderr='';child.stderr.on('data',chunk=>stderr+=chunk);
 createInterface({input:child.stdout}).on('line',line=>{
  const message=JSON.parse(line),request=pending.get(message.id);if(!request)return;
  pending.delete(message.id);clearTimeout(request.timer);
  if(message.error)request.reject(Error(message.error.message));else request.resolve(message.result);
 });
 const core={call(method,params={}){return new Promise((resolve,reject)=>{
  const key=++id,timer=setTimeout(()=>reject(Error('Host timed out: '+stderr)),15000);
  pending.set(key,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:key,method,params})+'\n');
 });}};
 await core.call('app.handshake',{protocolVersion:11});
 const {session}=await core.call('session.create',{projectPath:directory,mode:'agent',permissionMode:'auto'});
 await core.call('session.configure',{id:session.id,mode:'agent',permissionMode:'auto'});
 assert.equal((await runBash(core,session.id,{command:'printf before'})).ok,true);
 await copyFile(executable,executable+'.new');await rename(executable+'.new',executable);
 const result=await runBash(core,session.id,{command:'printf after'});
 assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.content.stdout,'after');
});
