import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewSceneMaster, teachingForReviewedMasters} from './domain.mjs';

for(const outcome of ['accepted','rejected','unavailable'])test(`visual master rechecks reported material defects: ${outcome}`,async()=>{
 const image={bytes:new Uint8Array([1]),width:1280,height:800,sha256:'a'.repeat(64),assetIds:['cover']};
 const input={sessionId:'session',page:{pageId:'p1',title:'斜坡',visibleText:['沿斜坡推上去'],visualIntent:'比较两种搬运方法',
  teaching:{pageType:'slide',objective:'认识斜面省力',requiredObjects:['木箱']}},image,instructions:'',nativeText:false,signal:new AbortController().signal};
 let calls=0;
 const run=()=>reviewSceneMaster(input,{modelKey:'fixture'},async request=>{
  assert.equal(request.images[0],image);
  assert.equal(JSON.parse(request.data).objective,input.page.teaching.objective);
  assert.match(request.system,/agent-authored correction.*not.*new mandatory/);
  if(++calls===1)return {text:JSON.stringify({issues:['绿色箭头方向反了']})};
  assert.deepEqual(JSON.parse(request.data).reportedIssues,['绿色箭头方向反了']);
  assert.match(request.system,/visible evidence/);
  return {text:outcome==='unavailable'?'not JSON':JSON.stringify({issues:outcome==='accepted'?[]:['绿色箭头指向下坡，和文字矛盾']})};
 });
 if(outcome==='accepted')await run();
 else await assert.rejects(run,new RegExp(outcome==='rejected'?'MASTER_REJECTED':'MASTER_REVIEW_UNAVAILABLE'));
 assert.equal(calls,2);
});

test('an accepted visual master needs no second model review',async()=>{
 let calls=0;
 await reviewSceneMaster({sessionId:'s',page:{pageId:'p',title:'课题',visibleText:[],visualIntent:'画面'},image:{},instructions:'',nativeText:false,signal:new AbortController().signal},
  {modelKey:'fixture'},async()=>{calls++;return {text:'{"issues":[]}'}});
 assert.equal(calls,1);
});

test('refreshing a rejected master reuses its confirmed verdict and reviews replacement pixels', async () => {
 const rejections = new Map();
 const input = { sessionId:'s', page:{pageId:'p',title:'课题',visibleText:[],visualIntent:'画面'},
   image:{sha256:'a'.repeat(64)}, instructions:'', nativeText:false, signal:new AbortController().signal };
 let calls = 0;
 const run = (request = input) => reviewSceneMaster(request, {modelKey:'fixture'}, async ({images}) => {
   calls++;
   return {text:JSON.stringify({issues:images[0].sha256===input.image.sha256 ? ['图示方向反了'] : []})};
 }, rejections);
 await assert.rejects(run(), /MASTER_REJECTED.*图示方向反了/);
 await assert.rejects(run(), /MASTER_REJECTED.*图示方向反了/);
 assert.equal(calls, 2);
 await run({...input, image:{sha256:'b'.repeat(64)}});
 assert.equal(calls, 3);
});

test('an unavailable visual review can be refreshed for the same master', async () => {
 const rejections = new Map();
 const input = { sessionId:'s', page:{pageId:'p',title:'课题',visibleText:[],visualIntent:'画面'},
   image:{sha256:'a'.repeat(64)}, instructions:'', nativeText:false, signal:new AbortController().signal };
 const model = {modelKey:'fixture'};
 await assert.rejects(reviewSceneMaster(input, model, async () => { throw Error('Timed out'); }, rejections), /MASTER_REVIEW_UNAVAILABLE/);
 assert.equal(rejections.size, 0);
 await reviewSceneMaster(input, model, async () => ({text:'{"issues":[]}'}), rejections);
});

const correctionPages = [1, 2].map(n => ({pageId:`scene-${n}`,intentId:`master-${n}`,assetSha256:'a'.repeat(64),
 instructions:'Remove the arrow; keep the cup.',teaching:{objective:'Observe air',requiredObjects:['Arrow','Cup']}}));
test('selected image correction repairs an incomplete model response once before compiling', async () => {
 let calls=0;
 const result=await teachingForReviewedMasters({sessionId:'s',modelKey:'fixture',signal:new AbortController().signal,pages:correctionPages},async request=>{
  calls++;
  if(calls===1)return {text:JSON.stringify({pages:[{pageId:'scene-1',removals:[]}]})};
  assert.match(request.messages.at(-1).content,/scene-2/);
  return {text:JSON.stringify({pages:correctionPages.map(p=>({pageId:p.pageId,removals:[]}))})};
 });
 assert.equal(calls,2);assert.equal(result.length,2);
});
test('selected image correction never drops an object without exact evidence and stops after two responses', async()=>{
 let calls=0;
 await assert.rejects(teachingForReviewedMasters({sessionId:'s',modelKey:'fixture',signal:new AbortController().signal,pages:correctionPages},async()=>{
  calls++;return {text:JSON.stringify({pages:correctionPages.map(p=>({pageId:p.pageId,removals:[{object:'Cup',quote:'Remove the cup'}]}))})};
 }),/correction evidence/);
 assert.equal(calls,2);
});
