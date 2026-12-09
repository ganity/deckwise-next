import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from './node_modules/esbuild/lib/main.js';

const result=await build({entryPoints:['renderer/vendor/packages/courseware-runtime/src/maic-assessment-speech.ts'],
  bundle:true,platform:'node',format:'esm',write:false});
const {prepareMaicAssessmentSpeech:prepare}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const fixture=()=>({id:'course',scenes:[
  {id:'quiz',content:{type:'quiz',questions:[{question:'Which shape?',options:[{value:'A',label:'Circle'}]}]},actions:[
    {id:'lecture',type:'speech',text:'The answer is A.',audioId:'lecture-audio'},
    {id:'focus',type:'spotlight',elementId:'answer'},
  ]},
  {id:'oral',metadata:{independentAssessment:true},content:{type:'slide',canvas:{elements:[]}},actions:[
    {id:'explanation',type:'speech',text:'Here is the answer.'},
    {id:'checkpoint',type:'interaction_checkpoint',checkpointKind:'chapter_summary',question:'What did you find?'},
  ]},
  {id:'body',content:{type:'slide',canvas:{elements:[]}},actions:[{id:'body-lecture',type:'speech',text:'A circle has no corners.'},
    {id:'body-focus',type:'highlight',elementIds:['circle']},
    {id:'body-question',type:'interaction_checkpoint',checkpointKind:'chapter_summary',question:'Point to a circle.'}]},
],audioManifest:[{sceneId:'quiz',actionId:'lecture',audioId:'lecture-audio'}]});

test('existing classroom questions get one reading before answering, preserving other actions and audio',()=>{
 const original=fixture(),saved=prepare(original);
 assert.deepEqual(saved.scenes.map(scene=>scene.actions.map(a=>a.id)),[
   ['quiz-question-tts','lecture','focus'],['explanation','checkpoint-question-tts','checkpoint'],
   ['body-lecture','body-focus','body-question-question-tts','body-question']]);
 assert.deepEqual(saved.audioManifest,original.audioManifest);
 assert.deepEqual(saved.scenes[0].actions.slice(1),original.scenes[0].actions);
 assert.equal(saved.scenes[0].actions[0].text,'Which shape?');
 assert.deepEqual(prepare(saved),saved);
});

function legacy(){
 const saved=fixture();saved.scenes[0].actions.unshift({id:'quiz-question-tts',type:'speech',text:'Which shape?'});
 return prepare(saved);
}

test('question edits invalidate old audio and option edits preserve question-only audio',()=>{
  const saved=legacy(),quiz=saved.scenes[0],speech=quiz.actions[0];
  Object.assign(speech,{audioId:'voice',audioUrl:'voice.mp3',speechCuePlans:[{targetElementId:'answer'}]});
  saved.audioManifest=[{sceneId:quiz.id,actionId:speech.id,audioId:'voice'}];
  quiz.content.questions[0].options[0].label='Triangle';
  const optionsEdited=prepare(saved);
  assert.equal(optionsEdited.audioManifest.length,1);
  assert.equal(optionsEdited.scenes[0].actions[0].speechCuePlans,undefined);
  quiz.content.questions[0].question='Which one has corners?';
  const questionEdited=prepare(saved);
  assert.equal(questionEdited.scenes[0].actions[0].audioId,undefined);
  assert.deepEqual(questionEdited.audioManifest,[]);
});

test('legacy question-plus-options audio is invalidated and exact question audio is reused without synthesis',()=>{
  const saved=legacy(),speech=saved.scenes[0].actions[0];
  Object.assign(speech,{text:'Which shape?\nA. Circle',audioId:'old-voice',audioUrl:'old.mp3'});
  saved.audioManifest=[{sceneId:'quiz',actionId:speech.id,audioId:'old-voice'}];
  const updated=prepare(saved);
  assert.equal(updated.scenes[0].actions[0].text,'Which shape?');
  assert.equal(updated.scenes[0].actions[0].audioId,undefined);
  assert.deepEqual(updated.audioManifest,[]);
});

test('question TTS reuses the paid order after a lost save, verifies the file and never orders on a status read',async t=>{
  const {classroomQuestionAudio}=await import('./domain.mjs');
  const {mkdtemp,rm,unlink}=await import('node:fs/promises');
  const {join}=await import('node:path'),{tmpdir}=await import('node:os'),{createHash}=await import('node:crypto');
  const workspace=await mkdtemp(join(tmpdir(),'dw-question-'));
  t.after(()=>rm(workspace,{recursive:true,force:true}));
  const saved={projectId:'course',revision:'r1',sourceRevision:'source',classroom:fixture()};
  saved.classroom.scenes=saved.classroom.scenes.slice(0,1);
  const bytes=Buffer.from('test audio'),sha256=createHash('sha256').update(bytes).digest('hex');
  let submitted=0, loseWrite=true, catalogReads=0;
  let model={model:'doubao-tts',voices:['zh_female_yingyujiaoxue_uranus_bigtts']};
  const orders=new Map(),journal=new Map();
  const input={workspace,sessionId:'session',repair:false,check(){},decode:async()=>800,
    auth:{getCoursewarePrincipal:()=>({key:'account',assertCurrent(){}}),coursewareMedia:{
      getTtsModels:async()=>{catalogReads++;return [model]},
      getTtsQuote:async()=>({}),findTts:async (ref,_signal,modelId)=>{
        assert.deepEqual(Object.keys(ref).sort(),['idempotencyKey','requestHash']);
        if(orders.has(ref.idempotencyKey))assert.equal(modelId,'doubao-tts');
        return orders.get(ref.idempotencyKey);
      },
      submitConfirmedTts:async(key,request,_quote,_sig,_pid,check,admit)=>{
        check();await admit();assert.equal(request.input,'Which shape?');submitted++;
        const task={state:'ready',taskId:'task',assetRef:{mime:'audio/wav',sha256}};
        orders.set(key,task);return task;
      },download:async ref=>{
        assert.deepEqual(Object.keys(ref).sort(),['idempotencyKey','requestHash','taskId']);
        return {task:orders.get(ref.idempotencyKey),bytes};
      }}},
    host:{call:async(name,args)=>{
      if(name==='courseware.classroom.get')return saved;
      if(name==='courseware.mediaRelay.read') return journal.get(args.key);
      if(name==='courseware.mediaRelay.write') {
        assert.equal(journal.get(args.key)?.revision ?? 0,args.expectedRevision);
        journal.set(args.key,{revision:args.expectedRevision+1,value:args.value});
        return journal.get(args.key);
      }
      assert.equal(args.expectedRevision,saved.revision);
      if(name==='courseware.classroom.mediaScope') return {sessionId:'session',teamProjectId:null};
      assert.equal(name,'courseware.classroom.write');
      if(loseWrite){loseWrite=false;throw Error('concurrent change')}
      saved.revision='r2';saved.classroom=structuredClone(args.classroom);return saved;
    }}};
  assert.equal((await classroomQuestionAudio(saved,input)).missing.length,1);assert.equal(catalogReads,0);
  input.repair=true;
  const failed=await classroomQuestionAudio(saved,input);
  assert.equal(failed.missing[0].taskId,'task');
  assert.match(failed.missing[0].message,/concurrent change/);
  model={model:'tts-doubao-v2',voices:['zh_male_tiancaitongsheng_uranus_bigtts']};
  await classroomQuestionAudio(saved,input);assert.equal(submitted,1);
  input.repair=false;assert.deepEqual((await classroomQuestionAudio(saved,input)).missing,[]);
  const speech=saved.classroom.scenes[0].actions[0];
  await unlink(join(workspace,speech.audioUrl));
  assert.equal((await classroomQuestionAudio(saved,input)).missing.length,1);
  input.repair=true;await classroomQuestionAudio(saved,input);assert.equal(submitted,1);
});

test('question TTS retries a named failed order once and still fills independent questions', async t => {
  const {classroomQuestionAudio}=await import('./domain.mjs');
  const {mkdtemp,rm,unlink}=await import('node:fs/promises');
  const {join}=await import('node:path'),{tmpdir}=await import('node:os'),{createHash}=await import('node:crypto');
  const workspace=await mkdtemp(join(tmpdir(),'dw-question-retry-'));
  t.after(()=>rm(workspace,{recursive:true,force:true}));
  const saved={projectId:'course',revision:'r1',sourceRevision:'source',classroom:fixture()};
  saved.classroom.scenes=saved.classroom.scenes.slice(0,2);
  const bytes=Buffer.from('test audio'),sha256=createHash('sha256').update(bytes).digest('hex');
  const orders=new Map(),submissions=[];
  let looks=0, loseReplacementReply=true;
  const journal=new Map();
  const input={workspace,sessionId:'session',repair:true,check(){},decode:async()=>800,
    auth:{getCoursewarePrincipal:()=>({key:'account',assertCurrent(){}}),coursewareMedia:{
      getTtsModels:async()=>[{model:'tts-model',voices:['voice']}],
      getTtsQuote:async()=>({}),
      findTts:async ref=>{
        if (++looks===1) orders.set(ref.idempotencyKey,{state:'failed',taskId:'failed-question',feeState:'released',actualPoints:0});
        return loseReplacementReply && ref.idempotencyKey.startsWith('retry-') ? null : orders.get(ref.idempotencyKey);
      },
      submitConfirmedTts:async(key,request,_quote,_sig,_pid,check,admit)=>{
        check();await admit();submissions.push([key,request.input]);
        const task={state:'ready',taskId:key,assetRef:{mime:'audio/wav',sha256}};
        orders.set(key,task);
        if (loseReplacementReply && key.startsWith('retry-')) throw new Error('COURSEWARE_MEDIA_TRANSPORT_FAILED');
        return task;
      },download:async ref=>({task:orders.get(ref.idempotencyKey),bytes})}},
    host:{call:async(name,args)=>{
      if(name==='courseware.classroom.mediaScope') return {sessionId:'session',teamProjectId:null};
      if(name==='courseware.mediaRelay.read') return journal.get(args.key);
      if(name==='courseware.mediaRelay.write') {
        assert.equal(journal.get(args.key)?.revision ?? 0,args.expectedRevision);
        journal.set(args.key,{revision:args.expectedRevision+1,value:args.value});
        return journal.get(args.key);
      }
      assert.equal(name,'courseware.classroom.write');
      assert.equal(args.expectedRevision,saved.revision);
      saved.revision+='x';saved.classroom=structuredClone(args.classroom);return saved;
    }}};
  const first=await classroomQuestionAudio(saved,input);
  assert.equal(first.missing[0].taskId,'failed-question');
  assert.deepEqual(submissions.map(([,text])=>text),['What did you find?']);
  const retry={...input,retryTaskId:'failed-question'};
  assert.equal((await classroomQuestionAudio(saved,retry)).missing[0].state,'submission_unknown');
  assert.equal((await classroomQuestionAudio(saved,retry)).missing[0].state,'submission_unknown');
  loseReplacementReply=false;
  assert.deepEqual((await classroomQuestionAudio(saved,retry)).missing,[]);
  assert.deepEqual(submissions.map(([,text])=>text),['What did you find?','Which shape?']);
  await unlink(join(workspace,saved.classroom.scenes[0].actions[0].audioUrl));
  await classroomQuestionAudio(saved,retry);
  assert.equal(submissions.length,2);
});

test('a question download error leaves its order intact and saves the other question', async t => {
  const {classroomQuestionAudio}=await import('./domain.mjs');
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {join}=await import('node:path'),{tmpdir}=await import('node:os'),{createHash}=await import('node:crypto');
  const workspace=await mkdtemp(join(tmpdir(),'dw-question-isolation-'));
  t.after(()=>rm(workspace,{recursive:true,force:true}));
  const saved={projectId:'course',revision:'r1',sourceRevision:'source',classroom:fixture()};
  saved.classroom.scenes=saved.classroom.scenes.slice(0,2);
  const bytes=Buffer.from('test audio'),sha256=createHash('sha256').update(bytes).digest('hex');
  const orders=new Map(),journal=new Map(),submissions=[];
  let broken=true;
  const input={workspace,sessionId:'session',repair:true,check(){},decode:async()=>800,
    auth:{getCoursewarePrincipal:()=>({key:'account',assertCurrent(){}}),coursewareMedia:{
      getTtsModels:async()=>[{model:'tts-model',voices:['voice']}],
      getTtsQuote:async()=>({}),
      findTts:async ref=>orders.get(ref.idempotencyKey),
      submitConfirmedTts:async(key,request,_quote,_signal,_project,check,admit)=>{
        check();await admit();
        const task={state:'ready',taskId:request.input,assetRef:{mime:'audio/wav',sha256}};
        orders.set(key,task);submissions.push(request.input);return task;
      },
      download:async ref=>{
        if(broken&&ref.taskId==='Which shape?')throw Error('Unable to download the archived audio');
        return {task:orders.get(ref.idempotencyKey),bytes};
      }
    }},host:{call:async(name,args)=>{
      if(name==='courseware.mediaRelay.read')return journal.get(args.key);
      if(name==='courseware.mediaRelay.write'){
        const row={revision:1,value:args.value};journal.set(args.key,row);return row;
      }
      assert.equal(args.expectedRevision,saved.revision);
      if(name==='courseware.classroom.mediaScope')return {sessionId:'session',teamProjectId:null};
      assert.equal(name,'courseware.classroom.write');
      saved.revision+='x';saved.classroom=structuredClone(args.classroom);return saved;
    }}};
  const first=await classroomQuestionAudio(saved,input);
  assert.equal(first.missing.length,1);
  assert.equal(first.missing[0].taskId,'Which shape?');
  assert.equal(first.missing[0].state,'ready');
  assert.match(first.missing[0].message,/Unable to download/);
  assert.ok(saved.classroom.audioManifest.some(entry=>entry.sceneId==='oral'));
  assert.ok(!saved.classroom.audioManifest.some(entry=>entry.sceneId==='quiz'&&entry.audioId!=='lecture-audio'));
  broken=false;
  assert.deepEqual((await classroomQuestionAudio(saved,input)).missing,[]);
  assert.deepEqual(submissions.sort(),['What did you find?','Which shape?']);
});

test('a full course continues a missing question reading on its first status result while read-only queries stay read-only', async()=>{
  const {CoursewareTurnContinuation}=await import('./domain.mjs');
  const turn=(name,args,details)=>({message:{content:[{type:'toolCall',name,id:'tool',arguments:args}],stopReason:'toolUse'},
    toolResults:[{toolName:name,toolCallId:'tool',isError:false,details}]});
  const status=turn('courseware_media_context',{}, {questionAudio:{missing:[{pageNumber:2}]},completion:{ready:false},jobs:[]});
  const continuation=new CoursewareTurnContinuation(),calls=[];
  const controls={canWait:()=>true,execute:async(name,args)=>{
    calls.push([name,args]);return {details:{sourceSha256:'a'.repeat(64),jobs:[],questionAudio:{missing:[]},completion:{ready:false}}};
  }};
  await continuation.finish(status,controls);assert.deepEqual(calls,[]);
  continuation.observe(turn('courseware_presentation_adopt',{continueTeaching:true},{generated:true,sourceSha256:'a'.repeat(64)}));
  await continuation.finish(status,controls);assert.deepEqual(calls,[['courseware_question_audio_prepare',{}]]);
});

test('a scoped media generation polls only its own order even if the course has older blocked jobs',async()=>{
  const {CoursewareTurnContinuation}=await import('./domain.mjs');
  const sourceSha256='a'.repeat(64);
  const old={kind:'music',intentId:'old-song',pageNumber:1,sourceSha256};
  const current={kind:'video',intentId:'new-video',pageNumber:2,sourceSha256};
  const continuation=new CoursewareTurnContinuation(), polled=[];
  continuation.observe({message:{content:[{type:'toolCall',name:'courseware_media_prepare',id:'new',arguments:{}}],stopReason:'toolUse'},
    toolResults:[{toolName:'courseware_media_prepare',toolCallId:'new',isError:false,details:{job:current,waitingFor:'service'}}]});
  const snapshot={sourceSha256,jobs:[old,current],unresolvedOriginals:[{intentId:'old-legacy'}]};
  await continuation.finish({message:{content:[],stopReason:'stop'},toolResults:[]},{
    canWait:()=>true,
    async execute(name,args){
      if(name==='courseware_media_context') return {details:snapshot};
      assert.equal(name,'courseware_media_refresh');
      polled.push(args.intentId);
      assert.equal(args.intentId,current.intentId);
      snapshot.jobs=[old];
      return {details:{job:current,saved:true}};
    },
  });
  assert.deepEqual(polled,[current.intentId]);
  assert.equal(continuation.unfinishedSnapshot,undefined);
});
