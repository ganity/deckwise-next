import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {startServer} from './server.mjs';
import {root} from './core.mjs';
import {fauxAssistantMessage,fauxProvider,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {defineDoc} from '@earendil-works/pi-durable';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';

for(const [toolName,vision] of [['courseware_scene_image_refresh',true],['courseware_workflow_get',true],['courseware_scene_image_refresh',false]])
test(`a ready scene cover uses the verified preview (${toolName}, vision=${vision})`,async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/cover-preview-'));
 const app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input)=>(await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)})).json();
 const {project}=await post('/api/project/create',{name:'Cover preview'});
 const {session}=await post('/api/session/create',{projectPath:project.path,conversationOnly:true});
 const state=await app.agents.get(session.id);
 state.model.model={input:vision?['text','image']:['text']};
 const faux=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId}],tokensPerSecond:100000});
 state.model.models.setProvider(faux.provider);
 let refreshes=0,previews=0;
 const cover={intentId:'cover',current:true,target:{kind:'visualMaster'},asset:{mimeType:'image/png'}};
 state.workflow.execute=async()=>++refreshes===1?{requiresHumanSelection:false}:
   {...(toolName==='courseware_workflow_get'?{images:[cover]}:{image:cover}),requiresHumanSelection:true};
 state.images.preview=async input=>{
   previews++;assert.deepEqual(input,{sessionId:session.id,intentId:'cover'});
   return {image:cover,dataUrl:'data:image/png;base64,aW1hZ2U='};
 };
 faux.setResponses([
   fauxAssistantMessage(fauxToolCall(toolName,toolName==='courseware_workflow_get'?{}:{intentId:'cover'}),{stopReason:'toolUse'}),
   transcript=>{
     assert.ok(!transcript.messages.at(-1).content.some(block=>block.type==='image'));
     return fauxAssistantMessage(fauxToolCall(toolName,toolName==='courseware_workflow_get'?{}:{intentId:'cover'}),{stopReason:'toolUse'});
   },
   transcript=>{
     const blocks=transcript.messages.at(-1).content;
     assert.deepEqual(blocks.find(block=>block.type==='image'),vision?{type:'image',mimeType:'image/png',data:'aW1hZ2U='}:undefined);
     assert.match(JSON.stringify(blocks),/end this turn/i);
     return fauxAssistantMessage('Please confirm the style in the image preview.');
   },
 ]);
 const send=await app.agents.submit(session.id,{text:'Prepare the cover',requestId:'cover-preview'});
 await (await state.harness.submission(send.submissionId,context)).wait(context);
 await state.conversation.waitForIdle(context);
 assert.equal(previews,vision?1:0);
 assert.equal((await app.agents.state(session.id)).failure,null);
});

test('ready acceptance closes the live workflow before another speculative repair',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/ready-reporting-'));
 const app=await startServer({port:0,directory});t.after(()=>app.close());
 const {project}=await (await fetch(app.url+'/api/project/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Ready reporting'})})).json();
 const {session}=await (await fetch(app.url+'/api/session/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectPath:project.path,conversationOnly:true})})).json();
 const state=await app.agents.get(session.id);
 const faux=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId}],tokensPerSecond:100000});
 state.model.models.setProvider(faux.provider);
 let calls=0;
 state.workflow.execute=async()=>{calls++;return {projectId:'course',sourceSha256:'a'.repeat(64),teachingRevision:'rev',
   jobs:[],narrationReady:true,audioReady:true,teachingReady:true,canonicalOnly:true,
   completion:{ready:true,issues:[]},assessmentMedia:{ready:true},contentReview:{ready:true}};};
 faux.setResponses([
   fauxAssistantMessage(fauxToolCall('courseware_teaching_resume',{}),{stopReason:'toolUse'}),
   transcript=>{
     assert.match(transcript.messages.at(-1).content,/Do not call more tools/);
     return fauxAssistantMessage(fauxToolCall('courseware_narration_propose',{sourceSha256:'a'.repeat(64),instruction:'Add optional focus',pageNumbers:[1]}),{stopReason:'toolUse'});
   },
   transcript=>{
     const result=transcript.messages.findLast(message=>message.role==='toolResult');
     assert.equal(result.isError,true);
     assert.match(JSON.stringify(result.content),/final reporting pass/);
     return fauxAssistantMessage('Saved checks passed; playback has not been verified.');
   },
 ]);
 const send=await app.agents.submit(session.id,{text:'完成课件',requestId:'ready-reporting'});
 await (await state.harness.submission(send.submissionId,context)).wait(context);
 await state.conversation.waitForIdle(context);
 assert.equal(calls,1,'The optional repair must not execute');
 assert.equal((await app.agents.state(session.id)).failure,null);
});

test('the live durable agent accepts body delivery despite a legacy missing question image',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/continuation-regression-'));
 const app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input)=>{const r=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const x=await r.json();assert.equal(r.status,200,JSON.stringify(x));return x;};
 const {project}=await post('/api/project/create',{name:'Continuation test'});
 const {session}=await post('/api/session/create',{projectPath:project.path,conversationOnly:true});
 const state=await app.agents.get(session.id);
 const faux=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId}],tokensPerSecond:100000});
 state.model.models.setProvider(faux.provider);
 let reads=0;
 state.workflow.execute=async()=>{reads++;return {projectId:'course',sourceSha256:'a'.repeat(64),teachingRevision:'rev',
   jobs:[],narrationReady:true,audioReady:true,teachingReady:true,canonicalOnly:true,
   contentReview:{ready:true},completion:{ready:true,issues:[]},assessmentMedia:{ready:false,targets:[{kind:'image',sceneId:'quiz',optionValue:'A'}]}};};
 faux.setResponses([
   fauxAssistantMessage(fauxToolCall('courseware_teaching_resume',{}),{stopReason:'toolUse'}),
   fauxAssistantMessage('Everything is complete.'),
   fauxAssistantMessage('Everything is complete.'),
 ]);
 const send=await app.agents.submit(session.id,{text:'完成课件',requestId:'complete-test'});
 await (await state.harness.submission(send.submissionId,context)).wait(context);
 await state.conversation.waitForIdle(context);
 const result=await app.agents.state(session.id);
 assert.equal(result.failure,null);
 assert.equal(reads,1);
 assert.equal(result.entries.findLast(e=>e.role==='assistant'&&e.text)?.text,'Everything is complete.');
});


test('long tool workflows continue past the former turn cap, including reopened sessions',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/long-workflow-'));
 let app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input)=>{const r=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const x=await r.json();assert.equal(r.status,200,JSON.stringify(x));return x;};
 const {project}=await post('/api/project/create',{name:'Long workflow'});
 const {session}=await post('/api/session/create',{projectPath:project.path,conversationOnly:true});
 let state=await app.agents.get(session.id);
 // Simulate the limit persisted by an older application build.
 await state.conversation.configure({maxTurns:100},context);
 await app.close();
 app=await startServer({port:0,directory});
 state=await app.agents.get(session.id);
 const faux=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId}],tokensPerSecond:100000});
 state.model.models.setProvider(faux.provider);
 let reads=0;
 state.workflow.execute=async()=>{reads++;return {status:'working'};};
 faux.setResponses([...Array.from({length:102},()=>fauxAssistantMessage(fauxToolCall('courseware_workflow_get',{}),{stopReason:'toolUse'})),fauxAssistantMessage('Finished long workflow.')]);
 const send=await app.agents.submit(session.id,{text:'Continue the existing workflow',requestId:'long-workflow'});
 await (await state.harness.submission(send.submissionId,context)).wait(context);
 await state.conversation.waitForIdle(context);
 const result=await app.agents.state(session.id);
 assert.equal(result.failure,null);
 assert.equal(reads,102);
 assert.equal(result.entries.findLast(e=>e.role==='assistant'&&e.text)?.text,'Finished long workflow.');
});

test('the live durable workflow persists acceptance before its final response',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/checkpoint-live-'));
 const app=await startServer({port:0,directory});t.after(()=>app.close());
 const post=async(path,input)=>(await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)})).json();
 const {project}=await post('/api/project/create',{name:'Checkpoint'});
 const {session}=await post('/api/session/create',{projectPath:project.path,conversationOnly:true});
 const state=await app.agents.get(session.id),sourceSha256='a'.repeat(64);
 const completion={sourceSha256,teachingRevision:'rev',ready:true,issues:[]};
 const call=app.core.call.bind(app.core);
 let saved;
 app.core.call=(method,args)=>method==='courseware.workflow.get'?Promise.resolve({completion,checkpoint:saved,nativeSourceLineage:[]}):
   method==='courseware.workflow.checkpoint'?Promise.resolve({checkpoint:saved=structuredClone(args.checkpoint)}):call(method,args);
 state.workflow.execute=async()=>({projectId:'course',sourceSha256,teachingRevision:'rev',jobs:[],
   narrationReady:true,audioReady:true,teachingReady:true,completion,assessmentMedia:{ready:true},contentReview:{ready:true}});
 const faux=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId}],tokensPerSecond:100000});state.model.models.setProvider(faux.provider);
 faux.setResponses([
  fauxAssistantMessage(fauxToolCall('courseware_teaching_resume',{}),{stopReason:'toolUse'}),
  transcript=>{assert.match(String(transcript.messages.at(-1).content),/checks are complete/);return fauxAssistantMessage('Saved checks complete.');},
 ]);
 const send=await app.agents.submit(session.id,{text:'Complete the course',requestId:'checkpoint'});
 await (await state.harness.submission(send.submissionId,context)).wait(context);await state.conversation.waitForIdle(context);
 const result=await app.agents.state(session.id);
 assert.equal(result.entries.findLast(e=>e.role==='assistant'&&e.text)?.text,'Saved checks complete.');
 const document=defineDoc({kind:'deckwise.courseware-workflow',version:1,scope:'conversation',history:'latest',fork:'initial',initial:()=>({projects:{}}),checkpointWhen:()=>true});
 const legacy=await state.conversation.commit(async tx=>(await tx.doc(document,state.conversation.id)).projects.course,context);
 assert.equal(legacy,undefined);
 assert.equal(saved.status,'completed');
});

test('unfinished course reports persisted drafts and suppresses an invented success in the committed chat answer',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/ready-reporting-'));
 const app=await startServer({port:0,directory});t.after(()=>app.close());
 const {project}=await (await fetch(app.url+'/api/project/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Ready reporting'})})).json();
 const {session}=await (await fetch(app.url+'/api/session/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectPath:project.path,conversationOnly:true})})).json();
 const state=await app.agents.get(session.id);
 const faux=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId}],tokensPerSecond:100000});
 state.model.models.setProvider(faux.provider);
 const sourceSha256='a'.repeat(64);
 state.workflow.pageProgress=()=>[1,2].map(n=>({kind:'narration',source:sourceSha256,project:'course',page:'p'+n,draftHash:'hash',state:'paused'}));
 const pages=[1,2].map(n=>({pageId:'p'+n,pageNumber:n,hasNarration:false,audioReady:false}));
 state.workflow.execute=async()=>({projectId:'course',sourceSha256,teachingRevision:'rev',nativeTeaching:true,jobs:[],pages,
   completion:{ready:false,issues:pages.map(p=>({...p,code:'NARRATION_MISSING',repairable:false,message:'正式讲稿尚未写入'}))}});
 faux.setResponses([
   fauxAssistantMessage(fauxToolCall('courseware_teaching_resume',{}),{stopReason:'toolUse'}),
   fauxAssistantMessage('两页讲稿都已保存，配音已完成。'),
 ]);
 const send=await app.agents.submit(session.id,{text:'完成课件',requestId:'unfinished-reporting'});
 await (await state.harness.submission(send.submissionId,context)).wait(context);
 await state.conversation.waitForIdle(context);
 const view=await app.agents.state(session.id);
 assert.equal(view.failure,null);
 const answer=view.entries.filter(e=>e.role==='assistant').at(-1).text;
 assert.match(answer,/已保存正文讲稿：0 页/);assert.match(answer,/仅保存待审草稿：第 1、2 页/);assert.match(answer,/配齐正文语音：0 页/);
 state.workflow.execute=async()=>({projectId:'course',sourceSha256,teachingRevision:'rev',nativeTeaching:true,jobs:[],pages,
   completion:{ready:false,issues:[{code:'SAVED_ACCEPTANCE_UNVERIFIED',message:'未验证'}, {code:'EFFECT_MISSING',pageNumber:1}]}});
 faux.setResponses([
   fauxAssistantMessage(fauxToolCall('courseware_teaching_resume',{}),{stopReason:'toolUse'}),
   fauxAssistantMessage('第 1 页缺少动画，需要重做。'),
 ]);
 const second=await app.agents.submit(session.id,{text:'再次核验课件',requestId:'inconclusive-reporting'});
 await (await state.harness.submission(second.submissionId,context)).wait(context);
 await state.conversation.waitForIdle(context);
 const checked=await app.agents.state(session.id);
 assert.equal(checked.failure,null);
 assert.equal(checked.entries.filter(e=>e.role==='assistant').at(-1).text,'课件完成检查待核验。当前检查没有发现可定位的课件问题。');
});
