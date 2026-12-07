import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {createCanvas} from '../backend/node_modules/@napi-rs/canvas/index.js';
import {CoursewareImageReview} from '../backend/domain.mjs';
import {prepareCanvasImageForSlide} from '../backend/editor-image-pixels.mjs';
import {createOffice} from '../office.mjs';

const root=resolve(import.meta.dirname,'..'),dir=await mkdtemp(join(root,'.tools/results/image-review-'));
const testBackground=process.env.DECKWISE_TEST_REPLACE_BACKGROUND==='1';
const inputImagePath = process.env.DECKWISE_TEST_INSERT_IMAGE;
let source=process.env.DECKWISE_TEST_REAL_COURSEWARE==='1'?'fixtures/real-courseware/source.pptx':'fixtures/demo.pptx';
const count=path=>JSON.parse(execFileSync('python3',['-c',`import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1]);x=z.read('ppt/slides/slide1.xml').decode();print(json.dumps({'pictures':x.count('<p:pic>'),'media':len([n for n in z.namelist() if n.startswith('ppt/media/')])}))`,path],{encoding:'utf8'}));
if(testBackground){
  const {default:PptxGen}=await import('../renderer/vendor/packages/courseware-runtime/vendor/pptxgenjs/index.cjs');
  const deck=new PptxGen(),blue=createCanvas(32,32),ctx=blue.getContext('2d');
  ctx.fillStyle='blue';ctx.fillRect(0,0,32,32);
  for(const title of ['Keep foreground','Unrelated page']){
    const slide=deck.addSlide();
    slide.background={data:blue.toDataURL('image/png')};
    slide.addText(title,{x:1,y:1,w:5,h:1});
  }
  source=join(dir,'scenes.pptx');
  await deck.writeFile({fileName:source});
}
const before=count(resolve(root,source));
const office=createOffice({rootDir:root,dataDir:dir,sourcePath:source});
const canvas=createCanvas(32,32);canvas.getContext('2d').fillRect(0,0,32,32);
const bytes=canvas.toBuffer('image/png'),sha256=createHash('sha256').update(bytes).digest('hex');
let imagePath=join(dir,`${sha256}.bin`);await writeFile(imagePath,bytes);
const taskRef={taskId:'test-task',idempotencyKey:'test-key',requestHash:'a'.repeat(64)};
let asset={sha256,mimeType:'image/png',byteLength:bytes.length,width:32,height:32,taskRef};
const host={call:async()=>({path:imagePath,intent:{intentId:'test-intent',phase:'submitted',taskRef,asset}})};
const auth={getCoursewarePrincipal:()=>({key:'test',assertCurrent(){}}),coursewareMedia:{getTeamAsset:async()=>({projectId:'test-project',assetRef:{assetId:'test-image',mime:'image/png',byteLength:bytes.length}})},resolveTeamSceneImages:async()=>[{bytes,sha256,width:32,height:32}]};
let snapshot, narrationSaved = false;
const review=new CoursewareImageReview({teachingSnapshot:()=>snapshot,verifyTeachingSource:async()=>{},getContext:()=>office.getContext(),reviewImageTarget:(asset,target)=>office.reviewImageTarget(asset,target)},auth,async()=>root,()=>{},()=>host,async()=>narrationSaved);
office.setImageService({metadata:()=>review.metadata(root),load:(assetId,command)=>review.load(assetId,root,command),clear:()=>review.clear()});
const send=(response,status,value)=>{response.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});response.end(JSON.stringify(value));return true;};
const server=createServer(async(req,res)=>{try{res.setHeader('cross-origin-opener-policy','same-origin');res.setHeader('cross-origin-embedder-policy','require-corp');res.setHeader('cross-origin-resource-policy','cross-origin');if(!await office.handle(req,res,send))send(res,404,{});}catch(error){if(!res.headersSent)send(res,500,{error:error.message});else res.destroy();}});
let browser;
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}/module.html?deckwise=1`);
 const end=Date.now()+90000;while(!office.status().ready&&Date.now()<end){if(office.status().failure)throw Error(office.status().failure);await delay(100);}
 assert.equal(office.status().ready,true);
 if(testBackground){
   const background=createCanvas(32,32),ctx=background.getContext('2d');
   ctx.fillStyle='red';ctx.fillRect(0,0,32,32);
   const {bytes,width,height}=await prepareCanvasImageForSlide(inputImagePath ? await readFile(inputImagePath) : background.toBuffer('image/png'));
   const hash=createHash('sha256').update(bytes).digest('hex');
   const target=await office.getContext();
   const previous=Buffer.from((await office.imageSource(target,false,true,true)).data.split(',')[1],'base64');
   await office.replaceSceneBackground(target,bytes,{width,height},()=>{});
   await office.save();
   const saved=join(dir,'edited.pptx');
   const backgrounds=path=>JSON.parse(execFileSync('python3',['-c',`import hashlib, json, sys, zipfile, posixpath, xml.etree.ElementTree as E
z=zipfile.ZipFile(sys.argv[1]);ns={'p':'http://schemas.openxmlformats.org/presentationml/2006/main','a':'http://schemas.openxmlformats.org/drawingml/2006/main','r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
def bg(n):
 p=E.fromstring(z.read(f'ppt/slides/slide{n}.xml'))
 r=p.find('.//p:bg//a:blip',ns).attrib['{'+ns['r']+'}embed']
 rels=E.fromstring(z.read(f'ppt/slides/_rels/slide{n}.xml.rels'))
 tgt=next(x.attrib['Target'] for x in rels if x.attrib['Id']==r)
 return [hashlib.sha256(z.read(posixpath.normpath(posixpath.join('ppt/slides',tgt)))).hexdigest(),[t.text for t in p.findall('.//a:t',ns)]]
print(json.dumps([bg(1),bg(2)]))`,path],{encoding:'utf8'}));
   const original=backgrounds(source),updated=backgrounds(saved);
   assert.deepEqual(updated,[[hash,original[0][1]],original[1]]);
   office.close();await page.goto(`http://127.0.0.1:${server.address().port}/module.html?deckwise=1`);
   const reopenEnd=Date.now()+90000;while(!office.status().ready&&Date.now()<reopenEnd){if(office.status().failure)throw Error(office.status().failure);await delay(100);}
   assert.equal(office.sourceHash(),createHash('sha256').update(await readFile(saved)).digest('hex'));
   const restored=await import('../backend/electron-adapter.mjs').then(({nativeImage})=>nativeImage.createFromBuffer(previous));
   await office.replaceSceneBackground(await office.getContext(),restored.toPNG(),restored.getSize(),()=>{});
   await office.save();
   assert.deepEqual(backgrounds(saved),[[createHash('sha256').update(restored.toPNG()).digest('hex'),original[0][1]],original[1]]);
   console.log('Scene background replacement, restoration, foreground and neighboring page verified after reopen');
   process.exitCode=0;
 }else{
 snapshot={...office.binding(),sha256:office.sourceHash(),revision:0};
 const prepared=await review.prepare({sessionId:'test-session',intentId:'test-intent',operation:'insert'});
 await assert.rejects(review.load(prepared.asset.assetId,root),/not been reviewed/);
 assert.ok(prepared.preview.startsWith('data:image/png;base64,'));await review.approve(prepared.reviewId);
 const context=await office.getContext();assert.ok(context.capabilities.some(item=>item.name==='insert_slide_image_from_asset'));
 const input={...office.binding(),editGeneration:context.editGeneration,requestId:randomUUID(),tool:'insert_slide_image_from_asset',input:{assetId:prepared.asset.assetId,xMm:10,yMm:10,widthMm:20,heightMm:20}};
 if(process.env.DECKWISE_TEST_GENERATED_INSERT==='1'){
   const {bytes:png,width,height} = await prepareCanvasImageForSlide(inputImagePath ? await readFile(inputImagePath) : bytes);
   const asset = {assetId:'generated-'+randomUUID(),mime:'image/png',width,height,
     sha256:createHash('sha256').update(png).digest('hex'),byteLength:png.length};
   const inserted=await office.applyGeneratedImage(context,asset,png,'insert',async()=>{});
   assert.equal(inserted.page,1);
 }else{
   const result=await office.dispatch(input);assert.equal(result.status,'verified');
 }
 await office.save();const saved=join(dir,'edited.pptx');await readFile(saved);
 const counts=count(saved);
 assert.equal(counts.pictures,before.pictures+1,JSON.stringify({before,counts}));assert.ok(counts.media>before.media,JSON.stringify({before,counts}));
 const savedHash=createHash('sha256').update(await readFile(saved)).digest('hex');
 office.close();await page.goto(`http://127.0.0.1:${server.address().port}/module.html?deckwise=1`);
 const reopenEnd=Date.now()+90000;while(!office.status().ready&&Date.now()<reopenEnd){if(office.status().failure)throw Error(office.status().failure);await delay(100);}
 assert.equal(office.status().ready,true);assert.equal(office.sourceHash(),savedHash);
 const reopened=await office.getContext();assert.equal(reopened.page,1);
 if(process.env.DECKWISE_TEST_IMAGE_REPLACE==='1'){
   if(source!=='fixtures/demo.pptx')throw Error('Replacement selection fixture uses the demo slide geometry');
   await page.mouse.click(420,185);await delay(300);
   const replacement=createCanvas(32,32);replacement.getContext('2d').fillStyle='#f00';replacement.getContext('2d').fillRect(0,0,32,32);
   const replacementBytes=replacement.toBuffer('image/png'),replacementHash=createHash('sha256').update(replacementBytes).digest('hex');
   imagePath=join(dir,`${replacementHash}.bin`);await writeFile(imagePath,replacementBytes);asset={...asset,sha256:replacementHash,byteLength:replacementBytes.length};
   snapshot={...office.binding(),sha256:office.sourceHash(),revision:1};
   const preparedReplacement=await review.prepare({sessionId:'test-session',intentId:'test-intent',operation:'replace'});await review.approve(preparedReplacement.reviewId);
   const current=await office.getContext();assert.ok(current.capabilities.some(item=>item.name==='replace_slide_image_from_asset'));
   const reference=await office.imageSource(current,true);
   assert.equal(reference.aspect,1);assert.deepEqual(Buffer.from(reference.data.split(',')[1],'base64'),bytes);
   const art=JSON.stringify({schema:'deckwise-art-text/1',text:'学习目标',style:'kg-story',instruction:'红色字',model:'illustration'});
   const replacementAsset={assetId:preparedReplacement.asset.assetId,sha256:replacementHash,
     mime:'image/png',byteLength:replacementBytes.length,width:32,height:32};
   assert.ok(reference.selectionId);
   await assert.rejects(office.applyGeneratedImage(current,replacementAsset,replacementBytes,'replace',async()=>{},undefined,'another-picture'),/选中的图片已改变/);
   const replaced=await office.applyGeneratedImage(await office.getContext(),replacementAsset,replacementBytes,'replace',async()=>{},art,reference.selectionId);
   assert.equal(replaced.page,1);
   await office.save();assert.equal(count(saved).pictures,counts.pictures);
   const savedHashes=JSON.parse(execFileSync('python3',['-c',`import hashlib,json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1]);print(json.dumps([hashlib.sha256(z.read(n)).hexdigest() for n in z.namelist() if n.startswith('ppt/media/') and not n.endswith('/')]))`,saved],{encoding:'utf8'}));
   assert.ok(savedHashes.includes(replacementHash),'saved PPTX does not contain the replacement image');
   const replacementSavedHash=createHash('sha256').update(await readFile(saved)).digest('hex');
   office.close();await page.goto(`http://127.0.0.1:${server.address().port}/module.html?deckwise=1`);
   const replacementEnd=Date.now()+90000;while(!office.status().ready&&Date.now()<replacementEnd){if(office.status().failure)throw Error(office.status().failure);await delay(100);}
   assert.equal(office.status().ready,true);assert.equal(office.sourceHash(),replacementSavedHash);
   await page.mouse.click(420,185);await delay(300);
   assert.equal((await office.imageSource(await office.getContext(),true,false)).description,art);
   console.log('Replacement verified and saved',replacementHash);
 }
 await office.save();assert.deepEqual(count(saved),counts);
 snapshot={...office.binding(),sha256:office.sourceHash(),revision:2};
 const request={sessionId:'test-session',projectId:'test-project',assetId:'test-image'};
 const pending=await review.prepare(request);
 narrationSaved=true;
 await assert.rejects(review.approve(pending.reviewId),/frozen after narration starts/);
 await assert.rejects(review.prepare(request),/frozen after narration starts/);
 narrationSaved=false;
 const approved=await review.prepare(request);await review.approve(approved.reviewId);
 assert.equal((await review.metadata(root))?.assetId,approved.asset.assetId);
 narrationSaved=true;
 await assert.rejects(review.load(approved.asset.assetId,root),/frozen after narration starts/);
 assert.equal(await review.metadata(root),null);
 console.log(JSON.stringify({passed:true,reviewed:true,inserted:true,saved:true,reopened:true,frozenAfterNarration:true,...counts,directory:dir}));
 }
}finally{await browser?.close();office.close();server.close();server.closeAllConnections();}
