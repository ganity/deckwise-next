import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:https';
import {mkdtemp,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {startServer} from '../backend/server.mjs';
import {root} from '../backend/core.mjs';
const dir=await mkdtemp(join(root,'.tools/results/scene-image-'));
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(dir,'key.pem'),'-out',join(dir,'cert.pem'),'-days','1','-subj','/CN=localhost'],{stdio:'ignore'});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a2QAAAAASUVORK5CYII=','base64');
const images=createServer({key:await readFile(join(dir,'key.pem')),cert:await readFile(join(dir,'cert.pem'))},(_req,res)=>{res.writeHead(200,{'content-type':'image/png'});res.end(png);});
await new Promise(resolve=>images.listen(0,'127.0.0.1',resolve));
const app=await startServer({port:0,directory:dir});let browser;
try{
 const plan={sha256:'image-fixture',pages:[{pageId:'quiz',title:'练习',quiz:{type:'quiz',interactionMode:'classroom_instant_feedback',questions:[{id:'q',type:'single',question:'选择图片',options:[{value:'A',label:'答案',image:{src:`https://127.0.0.1:${images.address().port}/image.png`}}],answer:['A']}]}}]};
 app.agents.workflow=async()=>({plan});
 browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const context=await browser.newContext({ignoreHTTPSErrors:true}),page=await context.newPage();
 await page.goto(`${app.url}/scene-preview?session=fixture&plan=image-fixture&page=quiz`);
 const image=page.locator('img').first();await image.waitFor();await page.waitForFunction(()=>{const img=document.querySelector('img');return img?.complete&&img.naturalWidth>0;});
 assert.equal(await image.evaluate(node=>node.naturalWidth),1);console.log('PASS: original Quiz renders an HTTPS image without requiring cross-origin resource headers');
}finally{await browser?.close();await app.close();images.close();}
