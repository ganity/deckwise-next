import { randomUUID } from 'node:crypto';
import { defineTool } from '@earendil-works/pi-durable';
import { fauxText } from '@earendil-works/pi-ai/providers/faux';
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';

const text = { type:'string', minLength:1, maxLength:65536 };
const object = (properties, required=Object.keys(properties)) => ({type:'object',properties,required,additionalProperties:false});
const array = (items,maxItems) => ({type:'array',items,minItems:1,maxItems});
const result = value => ({output:[fauxText(value)]});

export function approvalTools(core,id,state,turnId) {
  const submitProposal = kind => defineTool({
    name:kind==='plan'?'SubmitPlan':'SubmitGoal',
    description:kind==='plan'?'提交完整 Markdown 实施方案供用户审批。':'提交完整 Markdown 目标，包含目标、验收条件与边界，供用户审批。',
    parameters:object({title:text,markdown:text,question:text}),replay:'unsafe',
    execute:async (args,api,ctx)=>{
      if(state.session.mode!==kind||state.proposing)throw Error('当前无法提交该提案');
      state.proposing=true;
      let hostTurn,submitted=false;
      try {
        const turn=await turnId();
        if(!turn||turn===state.proposalTurn||ctx.abortSignal?.aborted)throw Error('当前回复无法再次提交提案');
        ({turnId:hostTurn}=await core.call('session.beginTurn',{sessionId:id}));
        ctx.abortSignal?.throwIfAborted();
        const {proposal}=await core.call('plans.submit',{sessionId:id,turnId:hostTurn,toolCallId:api.callId,kind,...args});
        submitted=true;
        state.proposalTurn=turn;
        return {...result('已提交，等待用户审批。'),details:{proposal},control:{terminate:true}};
      } finally {
        try {
          if(hostTurn)await core.call('session.endTurn',{turnId:hostTurn,status:submitted?'completed':'error',createNotification:false});
        } finally {state.proposing=false;}
      }
    },
  });
  const ask = defineTool({
    name:'asktool',description:'询问用户需要澄清的问题，等待用户选择预设答案或输入自定义答案。',
    parameters:object({questions:array(object({
      question:{...text,maxLength:300},
      options:array({anyOf:[{...text,maxLength:200},object({label:{...text,maxLength:200},description:{...text,maxLength:600}},['label'])]},20),
      multiSelect:{type:'boolean'},
    },['question','options']),20)}),replay:'unsafe',
    execute:async ({questions},_api,ctx)=>{
      if(state.ask)throw Error('请等待当前问题答复');
      const normalized=questions.map(({question,options,multiSelect})=>({
        question:question.trim(),multiSelect:multiSelect===true,
        options:[...new Map(options.map(value=>typeof value==='string'?{label:value.trim()}: {...value,label:value.label.trim()}).filter(option=>option.label).map(option=>[option.label,option])).values()],
      }));
      if(normalized.some(question=>!question.question||!question.options.length))throw Error('问题和选项不能为空');
      const answers=await new Promise(resolve=>{
        const signal=ctx.abortSignal;
        const finish=value=>{
          signal?.removeEventListener('abort',abort);
          state.ask=undefined;
          resolve(value);
        };
        const abort=()=>finish(normalized.map(()=>null));
        if(signal?.aborted){abort();return;}
        state.ask={request:{requestId:randomUUID(),questions:normalized},finish,abort};
        signal?.addEventListener('abort',abort,{once:true});
      });
      return result(JSON.stringify({answers}));
    },
  });
  return [submitProposal('plan'),submitProposal('goal'),ask];
}

export async function answerQuestion(state,{requestId,answers}) {
  const pending=state.ask;
  if(!pending||pending.request.requestId!==requestId)throw Error('问题已失效');
  if(!Array.isArray(answers)||answers.length!==pending.request.questions.length)throw Error('请提交所有问题的答案');
  const normalized=answers.map((answer,index)=>{
    if(answer===null)return null;
    if(!Array.isArray(answer)||!answer.length||answer.length>21||answer.some(value=>typeof value!=='string'||!value.trim()||value.length>4000))throw Error('答案格式无效');
    const values=[...new Set(answer.map(value=>value.trim()))];
    if(!pending.request.questions[index].multiSelect&&values.length>1)throw Error('此问题只接受一个答案');
    return values;
  });
  if(pending.saving)throw Error('正在保存答案');
  pending.saving=true;
  try {
    const text=normalized.flatMap((answer,index)=>answer===null?[]:[
      pending.request.questions[index].question+'\n'+answer.join('\n'),
    ]).join('\n\n');
    if(text){
      const submission=await state.conversation.submit({type:'write',requestId:'answer-'+requestId,
        entry:{kind:'deckwise.answer',data:{text,requestId,answers:normalized}}},context);
      await submission.wait(context);
    }
    if(state.ask!==pending)throw Error('问题已失效');
    pending.finish(normalized);
  } finally {pending.saving=false;}
  return {ok:true};
}

export async function executeApprovedPlan(agents,execution) {
  const {core}=agents,{sessionId,kind,id:executionId}=execution;
  const state=await agents.get(sessionId);
  if((await agents.state(sessionId)).busy)return;
  let claimed=false;
  try {
    const saved=(await core.call('session.get',{id:sessionId})).session;
    await state.configure(saved);
    await core.call('plans.claimExecution',{executionId});
    claimed=true;
    const message=kind==='goal'?'执行已批准的目标，逐项验证验收条件并遵守边界。':'执行已批准的计划，并完成其中的验证。';
    const {submissionId}=await agents.submit(sessionId,{text:message+'\n\n'+execution.plan,requestId:'plan-'+executionId},true);
    const submission=await state.harness.submission(submissionId,context);
    const settled=await submission.wait(context);
    await core.call('plans.finishExecution',{executionId,status:settled.status==='done'?'completed':'interrupted'});
  } catch(error) {
    if(claimed)await core.call('plans.finishExecution',{executionId,status:'interrupted',errorCode:'PLAN_EXECUTION_INTERRUPTED'});
    if(!agents.stopped)throw error;
  }
}
