import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {createHtmlPreview} from './html-preview.mjs';
import {startServer} from './server.mjs';
import {root} from './core.mjs';

test('isolated preview serves project assets while rejecting traversal and symlink escapes',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'deckwise-preview-')),root=join(dir,'project');await mkdir(root);await mkdir(join(root,'pages'));await writeFile(join(root,'pages','课件.html'),'<link rel="stylesheet" href="style.css">');await writeFile(join(root,'pages','style.css'),'body{color:red}');await writeFile(join(root,'pages','module.wasm'),Buffer.from([0,97,115,109]));await writeFile(join(dir,'outside.txt'),'secret');await symlink(join(dir,'outside.txt'),join(root,'pages','escape.txt'));
 const preview=await createHtmlPreview(root,join(root,'pages','课件.html'));t.after(async()=>{preview.close();await rm(dir,{recursive:true,force:true});});
 let response=await fetch(preview.url);assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/text\/html/);
 response=await fetch(new URL('style.css',preview.url));assert.equal(await response.text(),'body{color:red}');
 response=await fetch(new URL('module.wasm',preview.url));assert.equal(response.headers.get('content-type'),'application/wasm');
 assert.equal((await fetch(new URL('escape.txt',preview.url))).status,404);
 assert.equal((await fetch(new URL('/outside.txt',preview.url))).status,404);
 await assert.rejects(createHtmlPreview(root,join(dir,'outside.txt')));
});


test('preview signals changes to sibling assets and stops watching on close',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'deckwise-reload-'));const html=join(dir,'index.html'),css=join(dir,'style.css');await writeFile(html,'<html><body>原内容</body></html>');await writeFile(css,'body{}');
 const preview=await createHtmlPreview(dir,html);t.after(async()=>{preview.close();await rm(dir,{recursive:true,force:true});});
 const page=await (await fetch(preview.url)).text();assert.match(page,/原内容/);assert.match(page,/__deckwise_reload__/);assert.match(page,/let v=String\(0\)/);
 const endpoint=new URL('__deckwise_reload__',preview.url),initial=await (await fetch(endpoint)).text();await writeFile(css,'body{color:red}');
 let changed=initial;for(let i=0;i<30&&changed===initial;i++){await new Promise(r=>setTimeout(r,100));changed=await (await fetch(endpoint)).text();}assert.notEqual(changed,initial);
});


test('injected reload script reloads only after the version changes',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'deckwise-reload-script-')),html=join(dir,'index.html');await writeFile(html,'<h1>preview</h1>');
 const preview=await createHtmlPreview(dir,html);t.after(async()=>{preview.close();await rm(dir,{recursive:true,force:true});});
 const page=await (await fetch(preview.url)).text(),script=page.match(/<script>([\s\S]*?)<\/script>/)[1];let tick,reloads=0,version='0';
 runInNewContext(script,{setInterval:fn=>{tick=fn;},fetch:async()=>({text:async()=>version}),location:{reload:()=>reloads++}});
 tick();await new Promise(r=>setImmediate(r));assert.equal(reloads,0);
 version='1';tick();await new Promise(r=>setImmediate(r));assert.equal(reloads,1);
});

test('navigating to another HTML page watches its directory',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'deckwise-navigation-')),sub=join(dir,'sub');await mkdir(sub);await writeFile(join(dir,'index.html'),'<a href="sub/next.html">next</a>');await writeFile(join(sub,'next.html'),'<h1>next</h1>');
 const preview=await createHtmlPreview(dir,join(dir,'index.html'));t.after(async()=>{preview.close();await rm(dir,{recursive:true,force:true});});
 const page=await (await fetch(new URL('sub/next.html',preview.url))).text();assert.match(page,/__deckwise_reload__/);
 const endpoint=new URL('__deckwise_reload__',preview.url),initial=await (await fetch(endpoint)).text();await writeFile(join(sub,'asset.css'),'a{}');let version=initial;
 for(let i=0;i<30&&version===initial;i++){await new Promise(r=>setTimeout(r,100));version=await (await fetch(endpoint)).text();}assert.notEqual(version,initial);
 await writeFile(join(dir,'old.css'),'a{}');await new Promise(r=>setTimeout(r,450));assert.equal(await (await fetch(endpoint)).text(),version);
});


test('iframe requests do not move the main preview watcher',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'deckwise-frame-')),sub=join(dir,'frame');await mkdir(sub);await writeFile(join(dir,'index.html'),'<iframe src="frame/index.html"></iframe>');await writeFile(join(sub,'index.html'),'<h1>frame</h1>');
 const preview=await createHtmlPreview(dir,join(dir,'index.html'));t.after(async()=>{preview.close();await rm(dir,{recursive:true,force:true});});
 const frame=await (await fetch(new URL('frame/index.html',preview.url),{headers:{'sec-fetch-dest':'iframe'}})).text();assert.doesNotMatch(frame,/__deckwise_reload__/);
 const endpoint=new URL('__deckwise_reload__',preview.url),initial=await (await fetch(endpoint)).text();await writeFile(join(dir,'style.css'),'body{}');let version=initial;for(let i=0;i<30&&version===initial;i++){await new Promise(r=>setTimeout(r,100));version=await (await fetch(endpoint)).text();}assert.notEqual(version,initial);
});

test('BrowserPreview opens only the active plan session’s project HTML',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/browser-preview-'));
 const projectPath=join(directory,'project');await mkdir(projectPath);
 await writeFile(join(projectPath,'lesson.html'),'<h1>预览课程</h1>');
 await writeFile(join(directory,'outside.html'),'<h1>其他文件</h1>');
 await symlink(join(directory,'outside.html'),join(projectPath,'outside.html'));
 const app=await startServer({port:0,directory:join(directory,'host')});
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 const {session}=await app.core.call('session.create',{projectPath,mode:'plan'});
 const state=await app.agents.get(session.id);
 const {tool}=state.registry.snapshot().tools().find(({tool})=>tool.name==='BrowserPreview');
 await tool.execute({path:'lesson.html'});
 const {browserPreview}=await app.agents.state(session.id);
 assert.match(await (await fetch(browserPreview.url)).text(),/预览课程/);
 await assert.rejects(()=>tool.execute({path:'outside.html'}));
 assert.equal((await app.agents.state(session.id)).browserPreview.requestId,browserPreview.requestId);
});
