import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:http';

test('the adapter reports the same Linux system proxy its download transport actually uses',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'deckwise-system-proxy-'));
 let connections=0;
 const proxy=createServer((req,res)=>{
  assert.equal(req.url,'http://assets.example.invalid/image.png');connections++;
  res.end('real proxied image response');
 });
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
 try{
  await writeFile(join(dir,'gsettings'),`#!/bin/sh
cat <<'CONFIG'
org.gnome.system.proxy mode 'manual'
org.gnome.system.proxy ignore-hosts ['localhost', '127.0.0.0/8', '*.internal.example']
org.gnome.system.proxy.http host '127.0.0.1'
org.gnome.system.proxy.http port ${proxy.address().port}
org.gnome.system.proxy.https host '127.0.0.1'
org.gnome.system.proxy.https port ${proxy.address().port}
CONFIG
`);await chmod(join(dir,'gsettings'),0o700);
  const code=`import assert from 'node:assert/strict';
import {net,session} from './backend/electron-adapter.mjs';
assert.equal(await session.defaultSession.resolveProxy('http://assets.example.invalid/image.png'),'PROXY 127.0.0.1:${proxy.address().port}');
assert.equal(await session.defaultSession.resolveProxy('http://localhost/image.png'),'DIRECT');
assert.equal(await session.defaultSession.resolveProxy('https://a.internal.example/image.png'),'DIRECT');
const response=await net.fetch('http://assets.example.invalid/image.png',{signal:AbortSignal.timeout(5000)});
assert.equal(await response.text(),'real proxied image response');
const {createPublicHttpsClient}=await import('./backend/domain.mjs');
let address='198.18.0.51';
const client=createPublicHttpsClient({fetchImpl:net.fetch,lookupImpl:async()=>[{address}],routeImpl:url=>session.defaultSession.resolveProxy(url)});
await client.assertPublicUrl('https://assets.example.invalid/image.png');
address='127.0.0.1';await assert.rejects(client.assertPublicUrl('https://assets.example.invalid/image.png'),/non-public address/);
address='169.254.169.254';await assert.rejects(client.assertPublicUrl('https://assets.example.invalid/image.png'),/non-public address/);
await assert.rejects(client.assertPublicUrl('http://assets.example.invalid/image.png'),/url rejected/);`;
  await promisify(execFile)(process.execPath,['--input-type=module','-e',code],{cwd:new URL('..',import.meta.url),env:{...process.env,PATH:dir+':'+process.env.PATH},timeout:12000});
  assert.equal(connections,1);
 }finally{proxy.closeAllConnections();proxy.close();await rm(dir,{recursive:true,force:true});}
});
