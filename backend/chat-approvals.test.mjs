import test from 'node:test';
import assert from 'node:assert/strict';
import {approvalTools,answerQuestion} from './chat-approvals.mjs';
import {projectChat} from './chat-projection.mjs';

function asking(submit) {
  const state={session:{},conversation:{submit}};
  const controller=new AbortController();
  const pending=approvalTools({},'session',state,async()=>{})[2].execute({questions:[{
    question:'如何处理已有讲解？',options:['改写这两页讲解以去掉随页题目','保留'],
  }]},{},{abortSignal:controller.signal});
  return {state,pending,controller};
}

test('confirmed answers are durably recorded before the tool resumes and survive history projection',async()=>{
  let committed;
  const {state,pending}=asking(async request=>({wait:async()=>{committed=request.entry;}}));
  const requestId=state.ask.request.requestId;
  await answerQuestion(state,{requestId,answers:[['改写这两页讲解以去掉随页题目']]});
  await pending;
  assert.equal(committed?.kind,'deckwise.answer');
  const projected=projectChat({entries:[{id:11,...JSON.parse(JSON.stringify(committed))}],docs:{}});
  assert.equal(projected.entries[0]?.role,'user');
  assert.match(projected.entries[0].text,/如何处理已有讲解/);
  assert.match(projected.entries[0].text,/改写这两页讲解以去掉随页题目/);
  const consent=projectChat({entries:[{id:11,...committed}],docs:{},answersOnly:true});
  assert.equal(consent.entries[0].text,'改写这两页讲解以去掉随页题目');
});

test('failed persistence does not consume the pending confirmation',async()=>{
  const {state,pending,controller}=asking(async()=>{throw Error('disk full');});
  const requestId=state.ask.request.requestId;
  await assert.rejects(async()=>answerQuestion(state,{requestId,answers:[['保留']]}),/disk full/);
  assert.equal(state.ask?.request.requestId,requestId);
  controller.abort();await pending;
});

test('invalid and skipped answers do not become authorization',async()=>{
  let writes=0;
  const {state,pending}=asking(async()=>{writes++;return {wait:async()=>{}};});
  await assert.rejects(async()=>answerQuestion(state,{requestId:'wrong',answers:[['保留']]}),/失效/);
  await assert.rejects(async()=>answerQuestion(state,{requestId:state.ask.request.requestId,answers:[['保留','改写']]}),/一个答案/);
  await answerQuestion(state,{requestId:state.ask.request.requestId,answers:[null]});await pending;
  assert.equal(writes,0);
});

test('confirmation wording remains valid for a later narration tool after history pagination',async t=>{
  const {mkdtemp}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {startServer}=await import('./server.mjs');
  const {root}=await import('./core.mjs');
  const {BACKGROUND_CONTEXT:context}=await import('@earendil-works/chord/context');
  process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
  const directory=await mkdtemp(join(root,'.tools/results/confirmed-rewrite-'));
  const app=await startServer({port:0,directory});t.after(()=>app.close());
  const {session}=await app.core.call('session.create',{projectPath:directory,mode:'agent',permissionMode:'auto'});
  const state=await app.agents.get(session.id);
  for(const [question,answer] of [['如何处理已有讲解？','改写这两页讲解以去掉随页题目'],['已有检查点呢？','随重写一并清除']]){
    const pending=approvalTools({},session.id,state,async()=>{})[2].execute({questions:[{question,options:[answer,'保留']}]},{},{});
    await answerQuestion(state,{requestId:state.ask.request.requestId,answers:[[answer]]});await pending;
  }
  for(let i=0;i<205;i++){
    const write=await state.conversation.submit({type:'write',entry:{kind:'deckwise.import',model:[{role:'assistant',content:'工具进度 '+i}]}},context);
    await write.wait(context);
  }
  let calls=0;
  state.workflow.execute=async()=>{calls++;return {saved:true};};
  const tool=state.registry.snapshot().tools().find(row=>row.tool.name==='courseware_narration_propose').tool;
  await assert.rejects(()=>tool.execute({sourceSha256:'a'.repeat(64),pageNumbers:[1,2],instruction:'Rewrite the approved pages.',rewriteEvidence:'改写这两页讲解以去掉随页题目'}),/Pi.*courseware_page_teaching_edit/);
  assert.equal(calls,0);
});

test('narration refinement survives alongside user requirements without granting rewrite authority',async t=>{
  const {mkdtemp}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {startServer}=await import('./server.mjs');
  const {root}=await import('./core.mjs');
  const {BACKGROUND_CONTEXT:context}=await import('@earendil-works/chord/context');
  process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
  const directory=await mkdtemp(join(root,'.tools/results/narration-refinement-'));
  const app=await startServer({port:0,directory});t.after(()=>app.close());
  const {session}=await app.core.call('session.create',{projectPath:directory,mode:'agent',permissionMode:'auto'});
  const state=await app.agents.get(session.id);
  const write=await state.conversation.submit({type:'write',entry:{kind:'deckwise.import',model:[{role:'user',content:'生成五页课件，独立测验页只读题干。'}]}},context);
  await write.wait(context);
  let calls=0;
  state.workflow.execute=async()=>{calls++;return {saved:true};};
  const tool=state.registry.snapshot().tools().find(row=>row.tool.name==='courseware_narration_propose').tool;
  await assert.rejects(()=>tool.execute({sourceSha256:'a'.repeat(64),pageNumbers:[1],instruction:'补齐测量步骤：零刻度对齐一端，再读取另一端。'}),/Pi.*courseware_page_teaching_edit/);
  await assert.rejects(()=>tool.execute({sourceSha256:'a'.repeat(64),pageNumbers:[1],instruction:'重写',rewriteEvidence:'用户同意重写'}),/Pi.*courseware_page_teaching_edit/);
  assert.equal(calls,0);
});
