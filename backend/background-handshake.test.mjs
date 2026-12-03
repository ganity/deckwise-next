import test from 'node:test';
import {ServerResponse} from 'node:http';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {BackgroundCourseware} from './background-courseware.mjs';
import {PluginBrowser} from './plugin-browser.mjs';
import * as domain from './domain.mjs';
import {root} from './core.mjs';

test('hidden Office completes its real HTTP teaching handshake', {timeout:90000}, async t=>{
 let duplicateResponses=0;
 const writeHead=ServerResponse.prototype.writeHead;
 ServerResponse.prototype.writeHead=function(...args){if(this.headersSent)duplicateResponses++;return writeHead.apply(this,args);};
 t.after(()=>{ServerResponse.prototype.writeHead=writeHead;});
 const directory=await mkdtemp(join(root,'.tools/results/background-handshake-'));
 const browser=await new PluginBrowser({}).browser();
 t.after(async()=>{await browser.close();await rm(directory,{recursive:true,force:true});});
 // Recovery is separate from the HTTP handshake; this fixture has no pending writes.
 const runtime={...domain,CoursewareNativeSave:class{async recover(){}},CoursewareSourceAdoption:class{async beforeOpen(){}}};
 const original=await readFile(join(root,'fixtures/demo.pptx'));
 const source=join(directory,'source.pptx');
 await writeFile(source,original);
 const target={sessionId:'handshake',source,workspace:root,imported:true};
 const mount=async url=>{const page=await browser.newPage();try{await page.goto(url);return ()=>page.close();}catch(error){await page.close();throw error;}};
 const background=new BackgroundCourseware({domain:runtime,core:{call:async()=>({})},directory,mount,visible:()=>undefined,readonlyOrigin:()=>undefined,createHandler:({editor})=>({readText:()=>editor.readText()})});
 t.after(()=>background.release());
 const sha=domain.sourceHash(await domain.readLiveSource(root,source));
 background.target=async()=>target;
 assert.equal(domain.hasEmbeddedTeaching(await domain.readNativeTeachingPackage(await readFile(source))),false);
 assert.equal(await background.execute(target.sessionId,sha,()=>true,()=>assert.fail('empty teaching cannot enter a mutation'),true),undefined);
 const text=await background.execute(target.sessionId,sha,()=>true,handler=>handler.readText(),true,true);
 assert.ok(text);
 assert.equal(background.worker.editor.status().nativeTeaching,true);
 assert.equal(background.worker.editor.status().ready,true);
 assert.equal(duplicateResponses,0,'handled editor requests must not receive a second response');
});
