import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {presentationSourceReview,presentationSourceFingerprint} from './domain.mjs';

async function fixture(t){
 const workspace=await mkdtemp('/tmp/deckwise-source-review-'),projectPath='.deckwise-ppt/projects/review';
 t.after(()=>rm(workspace,{recursive:true,force:true}));
 await mkdir(join(workspace,projectPath,'svg_output'),{recursive:true});
 await writeFile(join(workspace,projectPath,'presentation-plan.json'),JSON.stringify({version:1,pages:[1,2].map(pageNumber=>({pageNumber,teaching:{pageType:'slide',objective:`teach ${pageNumber}`,phase:'explore',requiredObjects:[]}}))}));
 for(let n=1;n<=2;n++)await writeFile(join(workspace,projectPath,'svg_output',`${String(n).padStart(2,'0')}.svg`),`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><text x="20" y="40">page ${n}</text></svg>`);
 return {workspace,projectPath,pages:JSON.parse(await readFile(join(workspace,projectPath,'presentation-plan.json'),'utf8')).pages};
}

test('source visual review resumes completed pages after a later page times out',async t=>{
 const input=await fixture(t);let calls=0,fail=true;
 const review=presentationSourceReview(async()=>({modelKey:'fixture'}),async({data})=>{
  calls++;const page=JSON.parse(data).pageNumber;
  if(page===2&&fail)throw Error('review timeout');
  return {text:'{"issues":[]}'};
 });
 await assert.rejects(review({...input,sessionId:'fixture',check(){}}),/review timeout/);
 assert.equal(JSON.parse(await readFile(join(input.workspace,input.projectPath,'validation/visual-review.json'),'utf8')).approved['1']!==undefined,true);
 fail=false;
 const fingerprint=await review({...input,sessionId:'fixture',check(){}});
 assert.equal(calls,3);
 assert.equal(fingerprint,await presentationSourceFingerprint(input.workspace,input.projectPath,input.pages));
});

test('source visual review blocks an SVG with a verified teaching contradiction',async t=>{
 const input=await fixture(t);
 const review=presentationSourceReview(async()=>({modelKey:'fixture'}),async({data})=>({text:JSON.stringify({issues:JSON.parse(data).pageNumber===1?['diagram contradicts claim']:[]})}));
 await assert.rejects(review({...input,sessionId:'fixture',check(){}}),/PRESENTATION_VISUAL_DEFECT: Page 1/);
});

test('source visual review compares the authored SVG description with the rendered page',async t=>{
 const input=await fixture(t);
 await writeFile(join(input.workspace,input.projectPath,'svg_output','01.svg'),
  '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle id="sun" aria-label="晴天的太阳" cx="40" cy="40" r="20"/><text x="12" y="34"><tspan>6</tspan> 本</text></svg>');
 const review=presentationSourceReview(async()=>({modelKey:'fixture'}),async({data,images})=>{
   if(JSON.parse(data).pageNumber===1){
     assert.deepEqual(JSON.parse(data).descriptions,[{id:'sun',description:'晴天的太阳'}]);assert.deepEqual(JSON.parse(data).labels,[{text:'6 本',x:'12',y:'34'}]);assert.equal(images.length,1);
   }
   return {text:'{"issues":[]}'};
 });
 await review({...input,sessionId:'s',check(){}});
});

test('independent pages review concurrently and changed source cannot inherit a pass',async t=>{
 const input=await fixture(t);
 let started=0,release;
 const both=new Promise(resolve=>{release=resolve;});
 const review=presentationSourceReview(async()=>({modelKey:'fixture'}),async()=>{
  if (++started===2) release();
  await Promise.race([both,new Promise((_,reject)=>setTimeout(()=>reject(Error('serial review')),1500).unref())]);
  await writeFile(join(input.workspace,input.projectPath,'svg_output','01.svg'),'<svg/>');
  return {text:'{"issues":[]}'};
 });
 await assert.rejects(review({...input,sessionId:'s',check(){}}),/source changed/);
});
