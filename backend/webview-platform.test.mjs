import test from 'node:test';import assert from 'node:assert/strict';import {probeWebviewSandbox} from './webview-platform.mjs';
test('native WebView preflight requires a working sandbox and never enables an unsafe bypass',async()=>{
 let command,args;const success=await probeWebviewSandbox(async(...input)=>{[command,args]=input;return {stdout:''};});assert.deepEqual(success,{available:true});if(process.platform!=='linux')return;
 assert.equal(command,'bwrap');assert.ok(args.includes('--unshare-user'));
 const denied=await probeWebviewSandbox(async()=>{throw Object.assign(Error('sandbox failed'),{stderr:'bwrap: setting up uid map: Permission denied'});});assert.equal(denied.available,false);assert.match(denied.detail,/uid map/);
 const missing=await probeWebviewSandbox(async()=>{throw Object.assign(Error('spawn bwrap ENOENT'),{code:'ENOENT'});});assert.equal(missing.available,false);
});
