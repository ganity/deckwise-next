import test from 'node:test';
import assert from 'node:assert/strict';
import {CoursewareTurnContinuation} from './domain.mjs';

const sourceSha256='a'.repeat(64);
const closing={message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:'Finished'}]},toolResults:[]};
const compiled=(name,continueTeaching)=>({message:{role:'assistant',stopReason:'toolUse',content:[{
  type:'toolCall',id:'compile',name,arguments:continueTeaching===undefined?{}:{continueTeaching},
}]},toolResults:[{toolName:name,toolCallId:'compile',isError:false,details:{generated:true,sourceSha256}}]});

for (const kind of ['tts','music','video']) test(`pending ${kind} is reconciled without another model turn`,async()=>{
  const continuation=new CoursewareTurnContinuation(),calls=[];
  const job={kind,intentId:'original',pageNumber:1,sourceSha256};
  const turn={message:{role:'assistant',stopReason:'toolUse',content:[{
    type:'toolCall',id:'prepare',name:'courseware_media_prepare',arguments:job,
  }]},toolResults:[{toolName:'courseware_media_prepare',toolCallId:'prepare',isError:false,
    details:{job,saved:false,waitingFor:'service',media:{task:{state:'submitted'}}}}]};
  let saved=false;
  await continuation.finish(turn,{canWait:()=>true,execute:async(name,args)=>{
    calls.push({name,args});
    if(name==='courseware_media_refresh'){saved=true;return {details:{job,saved:true}};}
    assert.equal(name,'courseware_media_context');
    return {details:{sourceSha256,jobs:saved?[]:[job]}};
  }});
  assert.equal(saved,true);
  assert.equal(calls.filter(call=>call.name==='courseware_media_refresh').length,1);
  assert.ok(calls.every(call=>call.name!=='courseware_media_prepare'));
});

for (const kind of ['music','video']) test(`a ${kind} refresh failure leaves a new slot eligible`,async()=>{
  const continuation=new CoursewareTurnContinuation();
  const original={kind,intentId:'original',actionId:'slot-4',pageNumber:4,sourceSha256};
  const slot={id:'slot-8',type:kind+'_slot'};
  const issue={pageNumber:8,pageId:'p8',actionId:slot.id,code:kind.toUpperCase()+'_MISSING',repair:kind,repairable:true};
  const snapshot={sourceSha256,projectId:'course',teachingRevision:'rev',jobs:[original],narrationReady:true,
    pages:[{pageNumber:8,narrationReady:true,actions:[slot]}],completion:{ready:false,issues:[issue]}};
  continuation.observe(compiled('courseware_teaching_resume'));
  const refreshed=[];
  const next=await continuation.finish(closing,{canWait:()=>true,execute:async(name,args)=>{
    if(name==='courseware_media_context')return {details:snapshot};
    assert.equal(name,'courseware_media_refresh');
    refreshed.push(args.intentId);
    return {details:{saved:false,results:[],failures:[{intentId:'original',error:'original unavailable'}]}};
  }});
  assert.deepEqual(refreshed,['original']);
  assert.match(next,/"pageNumber":8/);
  assert.match(next,/"intentId":"original"/);
  assert.equal(continuation.reportOnly,false);
});

for(const name of ['courseware_scene_compile','courseware_presentation_adopt','courseware_teaching_resume']){
  test(`${name} automatically resumes missing body narration from saved state`,async()=>{
    const continuation=new CoursewareTurnContinuation(),calls=[];
    let narrationReady=false;
    const execute=async(name,args)=>{
      calls.push({name,args});
      if(name==='courseware_narration_propose'){
        narrationReady=true;
        return {details:{saved:true,failures:[]}};
      }
      assert.equal(name,'courseware_media_context');
      return {details:{projectId:'project',sourceSha256,teachingRevision:'revision',jobs:[],narrationReady,
        audioReady:false,teachingReady:false,
        pages:[{pageNumber:1,narrationReady,audioReady:false,speeches:[]},{pageNumber:2,teaching:{pageType:'quiz'},narrationReady:true,audioReady:false,speeches:[]}],
        completion:{ready:false,issues:narrationReady?[{code:'AUDIO_MISSING',pageNumber:1,repair:'tts',repairable:true}]:[
          {code:'NARRATION_MISSING',pageNumber:1,pageId:'body',repair:'narration',repairable:true}]}}};
    };
    const controls={execute,canWait:()=>true};
    continuation.observe(compiled(name,true));
    const next=await continuation.finish(closing,controls);
    assert.equal(narrationReady,false);
    assert.match(next,/courseware_page_teaching_edit/);
    assert.match(next,/NARRATION_MISSING/);
    assert.equal(typeof next,'string');
    assert.doesNotMatch(next,/decompose selected masters|unselected first-page style/);
    assert.ok(!calls.some(call=>call.args.pageNumbers?.includes(2)));
  });

  if(name!=='courseware_teaching_resume') test(`${name} respects explicit PPTX-only delivery`,async()=>{
    const continuation=new CoursewareTurnContinuation();
    continuation.observe(compiled(name,false));
    assert.equal(await continuation.finish(closing,{execute:()=>assert.fail('PPTX-only starts no teaching'),canWait:()=>true}),undefined);
  });
}

test('ordinary PPTX adoption without a teaching request finishes at the saved file',async()=>{
  const continuation=new CoursewareTurnContinuation();
  continuation.observe(compiled('courseware_presentation_adopt',undefined));
  assert.equal(await continuation.finish(closing,{execute:()=>assert.fail('PPTX delivery started teaching'),canWait:()=>true}),undefined);
});

test('an unavailable background editor ends the teaching tool loop with a recovery message',async()=>{
  const continuation=new CoursewareTurnContinuation();
  continuation.observe(compiled('courseware_presentation_adopt',true));
  const turn={message:{role:'assistant',stopReason:'toolUse',content:[]},toolResults:[
    {toolName:'courseware_page_teaching_get',isError:true,content:[{type:'text',text:'COURSEWARE_EDITOR_UNAVAILABLE: renderer sandbox failed'}]},
  ]};
  const instruction=await continuation.finish(turn,{execute:()=>assert.fail('attempted another tool'),canWait:()=>true});
  assert.match(instruction,/COURSEWARE_EDITOR_UNAVAILABLE/);
  assert.equal(continuation.reportOnly,true);
});

test('automatic continuation chooses all missing body pages from current diagnostics, up to five per batch',async()=>{
  const continuation=new CoursewareTurnContinuation(),calls=[];
  let remaining=[1,3,5,6,7,8];
  continuation.observe(compiled('courseware_presentation_adopt',true));
  const next=await continuation.finish(closing,{canWait:()=>true,execute:async(name,args)=>{
    if(name==='courseware_narration_propose'){
      calls.push(args);
      remaining=remaining.filter(number=>!args.pageNumbers.includes(number));
      return {details:{saved:true,failures:[]}};
    }
    assert.equal(name,'courseware_media_context');
    return {details:{projectId:'course',sourceSha256,teachingRevision:'revision',jobs:[],
      narrationReady:!remaining.length,audioReady:false,teachingReady:false,
      completion:{ready:false,issues:remaining.length?remaining.map(pageNumber=>({
        code:'NARRATION_MISSING',pageNumber,pageId:'body-'+pageNumber,repair:'narration',repairable:true,
      })):[{code:'AUDIO_MISSING',pageNumber:1,repair:'tts',repairable:true}]}}};
  }});
  assert.deepEqual(calls,[]);
  assert.deepEqual(JSON.parse(next.slice(next.indexOf("[{"))).map(i=>i.pageNumber),[1,3,5,6,7]);
  assert.ok(calls.every(args=>args.repairRequiredTeaching===undefined));
  assert.equal(typeof next,'string');
});

test('cancelled work never starts a background repair',async()=>{
  const continuation=new CoursewareTurnContinuation();
  continuation.observe(compiled('courseware_scene_compile'));
  assert.equal(await continuation.finish(closing,{canWait:()=>false,execute:()=>assert.fail('Cancelled work was dispatched')}),undefined);
});

for (const withObjectIssue of [false, true]) test(`automatic continuation resumes interrupted teaching repair (object evidence: ${withObjectIssue})`,async()=>{
  const continuation=new CoursewareTurnContinuation(),calls=[];
  let repaired=false;
  continuation.observe(compiled('courseware_presentation_adopt',true));
  const instruction=await continuation.finish(closing,{canWait:()=>true,execute:async(name,args)=>{
    if(name==='courseware_narration_propose'){
      calls.push(args);repaired=true;return {details:{saved:true,failures:[]}};
    }
    assert.equal(name,'courseware_media_context');
    return {details:{projectId:'course',sourceSha256,teachingRevision:'revision',jobs:[],
      narrationReady:true,audioReady:true,teachingReady:repaired,
      completion:{ready:repaired,issues:repaired?[]:[
        {code:'NARRATION_REPAIR_UNRESOLVED',pageNumber:1,pageId:'body',repair:'narration',repairable:true},
        ...(withObjectIssue?[{code:'OBJECT_REQUIREMENT_UNRESOLVED',pageNumber:1,pageId:'body',repair:'narration',repairable:true}]:[]),
      ]}}};
  }});
  assert.deepEqual(calls,[]);
  assert.match(instruction,/courseware_page_teaching_edit/);
  assert.match(instruction,/NARRATION_REPAIR_UNRESOLVED/);
});

test('a terminal narration result ends repetition before another model tool loop',async()=>{
 const c=new CoursewareTurnContinuation();c.observe(compiled('courseware_presentation_adopt',true));
 const instruction=await c.finish({message:{role:'assistant',stopReason:'toolUse',content:[{type:'toolCall',id:'n',name:'courseware_narration_propose',arguments:{pageNumbers:[3]}}]},
   toolResults:[{toolName:'courseware_narration_propose',toolCallId:'n',isError:false,details:{saved:false,failures:[{pageNumber:3,retriable:false,code:'COURSEWARE_NARRATION_OUTPUT_INVALID'}]}}]},
   {canWait:()=>true,execute:async name=>{
    assert.equal(name,'courseware_media_context');return {details:{projectId:'course',sourceSha256,teachingRevision:'rev',jobs:[],completion:{ready:false,issues:[{pageNumber:3,code:'NARRATION_MISSING',repairable:false}]}}};
   }});
 assert.match(instruction,/cannot be repaired automatically/);assert.equal(c.reportOnly,true);
});

test('obsolete assessment jobs never resume while checking completed body work',async()=>{
 const c=new CoursewareTurnContinuation();
 c.observe(compiled('courseware_presentation_adopt',true));
 c.observe({message:{role:'assistant',stopReason:'toolUse',content:[]},toolResults:[{toolName:'courseware_media_assessments',toolCallId:'obsolete',isError:false,details:{state:'submitted'}}]});
 await c.finish(closing,{canWait:()=>true,execute:async name=>{
  assert.equal(name,'courseware_media_context');
  return {details:{projectId:'course',sourceSha256,teachingRevision:'current',jobs:[],narrationReady:true,audioReady:true,teachingReady:true,completion:{ready:true,issues:[]},contentReview:{ready:true},assessmentMedia:{ready:false,targets:[{kind:'tts'}]}}};
 }});
});

test('a terminal body-page failure still resumes its body peer and ignores retired question jobs',async()=>{
 const c=new CoursewareTurnContinuation(),calls=[];
 c.observe(compiled('courseware_presentation_adopt',true));
 const request={mode:'prepare',kind:'image',sceneId:'quiz',questionId:'q',optionValue:'B',model:'scene-master',
  projectId:'course',expectedRevision:'before',expectedSourceRevision:sourceSha256};
 c.observe({message:{role:'assistant',stopReason:'toolUse',content:[{type:'toolCall',id:'image',name:'courseware_media_assessments',arguments:request}]},
  toolResults:[{toolName:'courseware_media_assessments',toolCallId:'image',isError:false,details:{state:'submitted'}}]});
 let adopted=false,peerSaved=false;
 const instruction=await c.finish({message:{role:'assistant',stopReason:'toolUse',content:[{
  type:'toolCall',id:'n',name:'courseware_narration_propose',arguments:{sourceSha256,pageNumbers:[3]},
 }]},toolResults:[{toolName:'courseware_narration_propose',toolCallId:'n',isError:false,
  details:{saved:false,failures:[{pageNumber:3,retriable:false,code:'COURSEWARE_VISUAL_OUTPUT_INVALID'}]}}]},
 {canWait:()=>true,execute:async(name,args)=>{
  calls.push({name,args});
  if(name==='courseware_narration_propose'){
   assert.deepEqual(args.pageNumbers,[4]);peerSaved=true;
   return {details:{saved:true,failures:[]}};
  }
  assert.equal(name,'courseware_media_context');
  return {details:{projectId:'course',sourceSha256,teachingRevision:'rev',jobs:[],
   completion:{ready:false,issues:(peerSaved?[3]:[3,4]).map(pageNumber=>({pageNumber,code:'NARRATION_MISSING',repair:'narration',repairable:true}))},
   assessmentMedia:{ready:adopted,expectedRevision:'current',expectedSourceRevision:sourceSha256,
    targets:adopted?[]:[{kind:'image',sceneId:'quiz',questionId:'q',optionValue:'B'}]}}};
 }});
 assert.equal(peerSaved,false);
 assert.match(c.draftWriteError('courseware_narration_propose',{sourceSha256,pageNumbers:[3]}),/terminal/);
 assert.equal(c.draftWriteError('courseware_narration_propose',{sourceSha256:'b'.repeat(64),pageNumbers:[3]}),undefined);
 assert.equal(adopted,false);
 assert.equal(calls.filter(call=>call.name==='courseware_media_assessments').length,0);
 assert.match(instruction,/"pageNumber":4/);
 assert.doesNotMatch(instruction,/"pageNumber":3/);
});

test('an unchanged rejected activity ends the retry pass and reports the affected unit',async()=>{
 const c=new CoursewareTurnContinuation();
 const instruction=await c.finish({...closing,toolResults:[{toolName:'courseware_activity_insert',isError:false,
  details:{saved:false,code:'ACTIVITY_REVIEW_UNCHANGED',unitId:'quiz-one',reason:'Revise only referenceAnswer'}}]},
  {canWait:()=>true,execute:()=>assert.fail('duplicate triggered work')});
 assert.equal(c.reportOnly,true);
 assert.match(instruction,/quiz-one/);
 assert.match(instruction,/referenceAnswer/);
});

test('activity repair budget follows distinct rejected proposals for one source and unit',async()=>{
 const c=new CoursewareTurnContinuation();
 const reject=(unitId,proposalKey)=>({message:{role:'assistant',stopReason:'toolUse',content:[{type:'toolCall',name:'courseware_activity_insert',id:proposalKey,arguments:{}}]},
  toolResults:[{toolName:'courseware_activity_insert',toolCallId:proposalKey,isError:false,
   details:{saved:false,code:'ACTIVITY_REVIEW_REJECTED',sourceSha256,unitId,proposalKey,reason:'Revise question'}}]});
 const controls={canWait:()=>true,execute:()=>assert.fail('unexpected retry')};
 for(const [unit,key] of [['one','a'],['one','a'],['two','b'],['one','c']]){
  assert.equal(await c.finish(reject(unit,key),controls),undefined);
 }
 assert.match(await c.finish(reject('one','d'),controls),/unfinished/);
 assert.equal(c.reportOnly,true);
});

test('teaching continuation routes desktop home navigation back to saved page status',()=>{
 const c=new CoursewareTurnContinuation(),name='plugin_pi_browser_Browser';
 const home={action:'navigate',url:'http://127.0.0.1:8795/'};
 assert.equal(c.draftWriteError(name,home),undefined);
 c.observe(compiled('courseware_presentation_adopt',true));
 assert.match(c.draftWriteError(name,home),/courseware_media_context/);
 assert.equal(c.draftWriteError(name,{...home,url:'http://127.0.0.1:8795/player'}),undefined);
});

test('authored slide screenshots route back to the built-in SVG preview',()=>{
 const continuation=new CoursewareTurnContinuation(),name='plugin_pi_browser_Browser';
 const screenshot={action:'screenshot',path:'.deckwise-ppt/projects/lesson/svg_output/01.svg'};
 assert.match(continuation.draftWriteError(name,screenshot),/courseware_presentation_preview/);
 assert.equal(continuation.draftWriteError(name,{...screenshot,path:'examples/logo.svg'}),undefined);
});

for (const trigger of ['courseware_presentation_adopt','courseware_scene_compile','courseware_teaching_resume']) {
  test(trigger+' starts a missing-body batch before the next model turn and resumes only its timed-out page',async()=>{
    const continuation=new CoursewareTurnContinuation(), batches=[];
    let missing=[1,2];
    const snapshot=()=>({projectId:'course',sourceSha256,teachingRevision:'rev',jobs:[],
      narrationReady:!missing.length,audioReady:false,teachingReady:false,
      completion:{ready:false,issues:missing.length?missing.map(pageNumber=>({
        pageId:'p'+pageNumber,pageNumber,code:'NARRATION_MISSING',repair:'narration',repairable:true,
      })):[{pageId:'p1',pageNumber:1,code:'AUDIO_MISSING',repair:'tts',repairable:true}]}});
    const turn=compiled(trigger,true);
    if(trigger==='courseware_teaching_resume') turn.toolResults[0].details=snapshot();
    const next=await continuation.finish(turn,{canWait:()=>true,execute:async(name,args)=>{
      if(name==='courseware_media_context') return {details:snapshot()};
      assert.equal(name,'courseware_narration_propose');
      batches.push(args.pageNumbers);
      if(batches.length===1){
        missing=[2];
        return {details:{saved:false,savedPages:[{pageNumber:1}],failures:[{pageNumber:2,error:'TimeoutError: review timed out'}]}};
      }
      missing=[];
      return {details:{saved:true,savedPages:[{pageNumber:2}],failures:[]}};
    }});
    assert.deepEqual(batches,[]);
    assert.match(next,/courseware_page_teaching_edit/);
    missing=[2];
    const resume=await continuation.finish(closing,{canWait:()=>true,execute:async name=>{
      assert.equal(name,'courseware_media_context');return {details:snapshot()};
    }});
    assert.match(resume,/"pageNumber":2/);
    assert.doesNotMatch(resume,/"pageNumber":1/);
  });
}

test('checking missing narration and the voice catalog before the first draft does not exhaust repairs',async()=>{
  const continuation=new CoursewareTurnContinuation();
  const snapshot={sourceSha256,projectId:'deck',jobs:[],teachingReady:false,
    pages:[{pageNumber:1,pageId:'first',narrationReady:false,speeches:[]}],
    completion:{ready:false,issues:[{pageNumber:1,pageId:'first',code:'NARRATION_MISSING',repair:'narration',repairable:true}]}};
  const controls={canWait:()=>true,execute:async()=>({details:snapshot})};
  for(const name of ['courseware_scene_compile','courseware_teaching_resume','courseware_media_context']){
    const turn=compiled(name,true);
    Object.assign(turn.toolResults[0].details,snapshot);
    continuation.observe(turn);
    await continuation.finish(turn,controls);
  }
  assert.equal(continuation.reportOnly,false);
  assert.match(await continuation.finish(closing,controls),/courseware_page_teaching_edit/);
});

test('an exhausted page does not consume an independent page repair opportunity',async()=>{
  const continuation=new CoursewareTurnContinuation();
  const pageIssue=pageNumber=>({pageId:'p'+pageNumber,pageNumber,code:'NARRATION_MISSING',repair:'narration',repairable:true});
  const first=pageIssue(4), second=pageIssue(8);
  const snapshot={sourceSha256,projectId:'course',teachingRevision:'saved',jobs:[],
    completion:{sourceSha256,teachingRevision:'saved',ready:false,issues:[first,second]}};
  const turn=compiled('courseware_teaching_resume');
  turn.toolResults[0].details=snapshot;
  continuation.observe(turn);
  const {createHash}=await import('node:crypto');
  const key=createHash('sha256').update(JSON.stringify(['required',first.pageId,first.code,first.repair])).digest('hex');
  const next=await continuation.finish(closing,{canWait:()=>true,checkpoints:{
    read:async()=>({checkpoint:{revision:1,projectId:'course',sourceSha256,status:'blocked',repairAttempts:{[key]:2}},completion:snapshot.completion}),
    write:async()=>{},
  },execute:async()=>({details:snapshot})});
  assert.match(next,/courseware_page_teaching_edit/);
  assert.match(next,/"pageNumber":8/);
  assert.equal(continuation.reportOnly,false);
});

test('accepted factual content and playable media close with advisory focus findings',async()=>{
  const c=new CoursewareTurnContinuation();
  c.observe(compiled('courseware_teaching_resume'));
  const snapshot={sourceSha256,jobs:[],narrationReady:true,audioReady:true,teachingReady:true,
    completion:{ready:true},contentReview:{ready:true},quality:{issues:[{pageNumber:1,code:'FOCUS_MISSING',repairable:true}]}};
  assert.match(await c.finish(closing,{canWait:()=>true,execute:async()=>({details:snapshot})}),/remains playable/);
  assert.equal(c.reportOnly,true);
});

test('recovers question audio before adding an approved music slot even after prior failed repairs',async()=>{
  const continuation=new CoursewareTurnContinuation();
  const music={pageId:'cover',pageNumber:1,code:'MUSIC_MISSING',repair:'narration',repairable:true};
  const question={pageId:'quiz',pageNumber:4,code:'QUESTION_AUDIO_MISSING',repair:'questionAudio',repairable:true};
  const snapshot={projectId:'course',sourceSha256,teachingRevision:'saved',jobs:[],
    questionAudio:{missing:[question]},completion:{sourceSha256,teachingRevision:'saved',ready:false,issues:[music,question]}};
  const turn=compiled('courseware_teaching_resume');
  turn.toolResults[0].details=snapshot;
  continuation.observe(turn);
  const calls=[];
  const slot={id:'music-slot',title:'儿歌',prompt:'Hello, family!'};
  const checkpoint={revision:1,projectId:'course',sourceSha256,status:'blocked',
    repairAttempts:{[(await import('node:crypto')).createHash('sha256').update(JSON.stringify(['required',music.pageId,music.code,music.repair])).digest('hex')]:2}};
  const next=await continuation.finish(turn,{canWait:()=>true,checkpoints:{
    read:async()=>({checkpoint,completion:snapshot.completion}),write:async()=>{},
  },execute:async(name,args)=>{
    calls.push(name);
    if(name==='courseware_question_audio_prepare') return {details:{...snapshot,questionAudio:{missing:[]},
      completion:{...snapshot.completion,issues:[music]}}};
    if(name==='courseware_page_teaching_get') {
      assert.deepEqual(args,{pageNumber:1});
      return {details:{sourceSha256,pageId:'cover',pageToken:'a'.repeat(64)}};
    }
    assert.equal(name,'courseware_page_teaching_edit');
    assert.equal(args.kind,'musicSlot');
    assert.equal(args.pageNumber,1);
    return {details:{saved:true,musicSlot:slot,sourceSha256}};
  }});
  assert.deepEqual(calls,['courseware_question_audio_prepare','courseware_page_teaching_get','courseware_page_teaching_edit']);
  assert.match(next,/courseware_media_prepare/);
  assert.match(next,/"id":"music-slot"/);
});

test('an inconclusive saved check ends the turn without claiming success or starting repairs',async()=>{
  const continuation=new CoursewareTurnContinuation(),calls=[];
  continuation.observe(compiled('courseware_presentation_adopt',true));
  const instruction=await continuation.finish(closing,{canWait:()=>true,execute:async name=>{
    calls.push(name);
    return {details:{projectId:'course',sourceSha256,teachingRevision:'r',jobs:[],completion:{ready:false,issues:[]}}};
  }});
  assert.deepEqual(calls,['courseware_media_context']);
  assert.match(instruction,/verification as pending/);
  assert.equal(continuation.reportOnly,true);
});
