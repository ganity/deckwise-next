import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {createOffice} from '../office.mjs';

for(const activity of ['assessment','embeddedAssessment'])test(`embedded playback opens canonical ${activity} without replacing native speech or object IDs`,async t=>{
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd(),nativeTeaching:async()=>({})});t.after(()=>office.close());
 const html=await readFile('resources/wiseoffice/module.html','utf8');
 const asset=html.match(/src="(\.\/assets\/module-[^"]+\.js)"/)[1].slice(1);let code;
 await office.handle({method:'GET',url:asset},{writeHead(){},end(value){code=String(value);}},()=>{});
 const start=code.indexOf('Oe=async(e,n={},r=p)=>'),end=code.indexOf(',ke=()=>',start);
 assert.ok(start>=0&&end>start);
 const native={pageId:'native-quiz',pageNumber:3,project:{source:{sha256:'source'},pages:[{},{},{}]},teachingObjects:[{objectId:'native-object'}]};
 const canonical={pageId:'canonical-quiz',pageNumber:3,project:{source:{sha256:'source'},pages:[{},{},{}]},[activity]:{classroom:{scenes:[{},{},{content:{type:'quiz',questions:[{question:'Choose A'}]}}]}}};
 for(const sameSource of [true,false]){
  const pending=new Map();let requests=0;
  const open=runInNewContext('('+code.slice(start+3,end)+')',{p:{page:3},a:false,Ls:()=>true,ac:async()=>({value:native}),Se:pending,crypto:{randomUUID:()=> 'open'},setTimeout:()=>0,clearTimeout,
   t:(_type,_payload,id)=>{requests++;const reply=structuredClone(canonical);if(!sameSource)reply.project.source.sha256='changed';pending.get(id).resolve(reply);}});
  if(!sameSource)await assert.rejects(open('open'),/changed|变化/);
  else {const view=await open('open');assert.deepEqual(view[activity],canonical[activity]);assert.equal(view.pageId,native.pageId);assert.equal(view.teachingObjects,native.teachingObjects);assert.equal(requests,1);}
 }
});
