import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {refreshNativeMaicClassroom} from './domain.mjs';

const texts=[['认识分数','先把一个整体平均分成四份。'],['比较分数','你能说一说涂色了多少吗？'],
 ['Quiz · 课堂练习','平均分成4份，涂色3份用哪个分数表示？','A  1/4','B  3/4','C  4/3','请选择最合适的答案'],
 ['说一说','课堂互动问答','表示1/4为什么必须平均分？','请思考后回答，课堂互动结束后将继续播放。']];
function seed(){return {projectId:'course',revision:null,sourceRevision:'source',currentSourceRevision:'source',assessmentPageIds:[],assets:[],
 project:{taskType:'import',pages:texts.map((_,i)=>({pageId:'page-'+i,actions:[],locked:false}))},
 mapping:{pages:texts.map((_,i)=>({pageId:'page-'+i,objects:[]}))},
 ir:{kind:'slides',sourceType:'pptx',title:'分数',pages:texts.map((rows,i)=>({id:'ir-'+i,width:1000,height:563,
 elements:rows.map((content,k)=>({id:'t-'+i+'-'+k,type:'text',content,top:k*50,left:0,width:900,height:40})),notes:rows.join(' ')}))}};}

test('import keeps question and discussion slides as authored without requesting answers',async()=>{
 const workspace=await mkdtemp(join(tmpdir(),'import-activities-'));
 const {classroom}=await refreshNativeMaicClassroom({workspace,sessionId:'chat',projectId:'course',jobId:'job',initialize:true,
   completeAssessment:()=>assert.fail('Import cannot dispatch a question-generation request'),
   host:{call:async(name,args)=>name==='courseware.classroom.source'?seed():args}});
 assert.deepEqual(classroom.scenes.map(s=>s.content.type),['slide','slide','slide','slide']);
 assert.ok(JSON.stringify(classroom.scenes[2].content).includes('平均分成4份'));
 assert.ok(classroom.scenes.every(s=>!s.metadata?.independentAssessment));
});

test('real four-page PPTX import opens without fabricating questions or changing the file',async t=>{
  const {startServer}=await import('./server.mjs');const {root}=await import('./core.mjs');
  const {readFile,writeFile}=await import('node:fs/promises');const {setTimeout:delay}=await import('node:timers/promises');
  process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
  const directory=await mkdtemp(join(root,'.tools/results/import-activities-'));
  const app=await startServer({port:0,directory});t.after(()=>app.close());
  const post=async(path,input)=>{const r=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const x=await r.json();assert.equal(r.status,200,JSON.stringify(x));return x;};
  const {project}=await post('/api/project/create',{name:'培训 Imported fractions'});
  const {session}=await post('/api/session/create',{projectPath:project.path,taskType:'import'});
  const desktop=process.env.DECKWISE_TEST_DESKTOP_SOURCE;
  const fixture=desktop?join(desktop,'packages/courseware-runtime/tests/fixtures/native-math/fractions.pptx'):join(root,'fixtures/fractions.pptx');
  const original=await readFile(fixture);
  const localFixture=join(directory,'分数 课件.pptx');await writeFile(localFixture,original);
  const {jobId}=await post('/api/import',{sessionId:session.id,path:localFixture});
  let status;do{await delay(25);status=await post('/api/import/status',{jobId});}while(status.status==='RUNNING');
  assert.equal(status.status,'SUCCEEDED',JSON.stringify(status));await post('/api/import/open',{sessionId:session.id,jobId});
  const editor=await post('/api/editor/open',{sessionId:session.id});
  assert.equal((await fetch(editor.url)).status,200);
  assert.deepEqual(await readFile(editor.source),original);
  const view=await post('/api/classroom',{sessionId:session.id,action:'initialize'});
  assert.deepEqual(view.classroom.scenes.map(s=>s.content.type),['slide','slide','slide','slide']);
  const snapshot=await post('/api/teaching',{sessionId:session.id,action:'narration-context'});
  assert.equal(snapshot.pages.length,4);
  assert.ok(view.classroom.scenes.every(s=>!s.metadata?.independentAssessment));
  assert.deepEqual(await readFile(fixture),original);
});
