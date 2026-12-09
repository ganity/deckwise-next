import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTeachingEdit, editTeachingPage } from './courseware-page-edit.mjs';
import { CoursewareProgress } from './courseware-progress.mjs';

test('adds approved music after the opening speech and keeps existing audio and cues', async t=>{
  const progress=new CoursewareProgress(':memory:');
  t.after(()=>progress.close());
  const speech={id:'opening',type:'speech',text:'大家好。',audioAssetId:'tts-opening',durationMs:900,
    visualCues:[{id:'focus',atMs:10,endMs:800,effect:{type:'spotlight',elementId:'title'}}]};
  const followUp={id:'follow-up',type:'speech',text:'再来说一遍。'};
  const page={pageId:'cover',actions:[speech,followUp]};
  const project={projectId:'deck',source:{sha256:'source'},teachingRevision:'r1',pages:[page]};
  const current={project,page,objects:[],music:{purpose:'开场儿歌',prompt:'Hello, family!'}};
  const {pageToken}=await applyTeachingEdit({pageNumber:1},current);
  const edit={kind:'musicSlot',pageNumber:1,pageToken,operationId:'cover-music'};
  const journal=progress.editJournal('chat',edit.operationId);
  await assert.rejects(applyTeachingEdit(edit,{...current,music:undefined},()=>assert.fail()),/没有音乐/);
  await assert.rejects(applyTeachingEdit(edit,current,async actions=>{
    page.actions=actions;
    project.teachingRevision='r2';
    throw Error('lost acknowledgement');
  },journal),/lost acknowledgement/);
  const result=await applyTeachingEdit(edit,current,()=>assert.fail('duplicate slot'),journal);
  assert.deepEqual(result.musicSlot,{id:page.actions[1].id,type:'music_slot',title:'开场儿歌',prompt:'Hello, family!'});
  assert.deepEqual(page.actions,[speech,result.musicSlot,followUp]);
});

test('moving the answer reveal changes only its cue; a lost acknowledgement reconciles without another save', async t=>{
  const store=new CoursewareProgress(':memory:'); t.after(()=>store.close());
  const journal=store.editJournal('chat','move');
  const cue={id:'reveal',atMs:10,endMs:400,effect:{type:'element_animation',elementId:'answer',effect:'fadeIn'}};
  const page={pageId:'p2',actions:[
    {id:'guess',type:'speech',text:'请猜一猜。',audioAssetId:'one',durationMs:2400,visualCues:[cue]},
    {id:'explain',type:'speech',text:'来看答案。',audioAssetId:'two',durationMs:1800}]};
  const project={projectId:'course',source:{sha256:'a'},teachingRevision:'v1'};
  const binding={projectId:project.projectId,pageId:page.pageId,sourceSha256:project.source.sha256,teachingRevision:project.teachingRevision,pageNumber:2};
  const args={...binding,kind:'cue',operationId:'move',
    actionId:'guess',destinationActionId:'explain',cueId:'reveal',atMs:0,endMs:390};
  const before=structuredClone(page.actions);
  const current={project,page,objects:[]};
  await assert.rejects(applyTeachingEdit(args,current,async actions=>{
    page.actions=actions; project.teachingRevision='v2'; throw Error('lost acknowledgement');
  },journal),/lost acknowledgement/);
  const once=await applyTeachingEdit(args,current,()=>assert.fail('duplicate write'),journal);
  assert.equal(once.teachingRevision,'v2');
  assert.deepEqual(page.actions,[{...before[0],visualCues:[]},{...before[1],visualCues:[{...cue,atMs:0,endMs:390}]}]);
  await assert.rejects(applyTeachingEdit({...args,endMs:900},current,()=>assert.fail(),journal),/编号/);
  await assert.rejects(applyTeachingEdit({...args,operationId:'another'},current,()=>assert.fail()),/版本/);
});

test('one page read supports sequential spotlight, highlight and animation saves', async t=>{
  const progress=new CoursewareProgress(':memory:');
  t.after(()=>progress.close());
  const page={pageId:'p3',actions:[{id:'speech',type:'speech',text:'看右边。',durationMs:7000}]};
  const project={projectId:'lesson',source:{sha256:'initial'},teachingRevision:'1',pages:[{}, {}, page]};
  const objects=[{objectId:'screen',importElementId:'element'}];
  const current={project,page,objects};
  const args={kind:'addCue',pageNumber:3,actionId:'speech',objectId:'screen',atMs:5200,endMs:6100};
  const read=await applyTeachingEdit({pageNumber:3},current);
  let pageToken=read.pageToken;
  for (const effectType of ['spotlight','highlight','element_animation']) {
    const edit={...args,operationId:effectType,cueId:effectType,effectType,pageToken};
    const journal=progress.editJournal('session',edit.operationId);
    const result=await applyTeachingEdit(edit,current,async actions=>{
      const revision=String(Number(current.project.teachingRevision)+1);
      current.page={...current.page,actions};
      current.project={...current.project,pages:[{}, {}, current.page],source:{sha256:'hash-'+revision},teachingRevision:revision};
      return {project:current.project,objects};
    },journal);
    assert.match(result.pageToken,/^[0-9a-f]{64}$/);
    assert.notEqual(result.pageToken,pageToken);
    assert.deepEqual(await applyTeachingEdit(edit,current,()=>assert.fail('duplicate save'),journal),result);
    pageToken=result.pageToken;
  }
  assert.deepEqual(current.page.actions[0].visualCues.map(cue=>cue.effect.type),['spotlight','highlight','element_animation']);
  assert.equal((await applyTeachingEdit({pageNumber:3},current)).pageToken,pageToken);
  current.page.actions[0].durationMs=5000;
  await assert.rejects(applyTeachingEdit({...args,cueId:'stale',operationId:'stale',effectType:'highlight',pageToken},current,
    ()=>assert.fail('stale write')),/版本已改变/);
});

test('new and retargeted highlight cues use the playback target list',()=>{
  const page={actions:[{id:'speech',type:'speech',durationMs:1000}]};
  const objects=[{objectId:'one'},{objectId:'two'}];
  const edit={kind:'addCue',actionId:'speech',cueId:'h',effectType:'highlight',objectId:'one',atMs:100,endMs:900};
  page.actions=editTeachingPage(page,objects,edit);
  assert.deepEqual(page.actions[0].visualCues[0].effect,{type:'highlight',elementIds:['one']});
  page.actions[0].visualCues[0].effect={type:'highlight',elementId:'one'};
  const actions=editTeachingPage(page,objects,{...edit,kind:'cue',objectId:'two'});
  assert.deepEqual(actions[0].visualCues[0].effect,{type:'highlight',elementIds:['two']});
});

test('a page-bound draft stores timed-by-audio intent and rejects stale pages or unknown targets', async ()=>{
  const page={pageId:'p',actions:[]}, project={projectId:'deck',source:{sha256:'sha'},teachingRevision:'v1'};
  const objects=[{objectId:'bar'}], current={page,project,objects};
  const {pageToken}=await applyTeachingEdit({pageNumber:1},current);
  const attention={type:'highlight',objectIds:['bar'],animation:'pulse'};
  const edit={kind:'draft',pageToken,pageNumber:1,operationId:'one',segments:[{text:'看这根柱子。',attention},'读出数量。']};
  await applyTeachingEdit(edit,current,async actions=>{
    assert.deepEqual(actions[0].attention,attention);
    assert.equal(actions[1].attention,undefined);
    return {project,objects};
  });
  assert.throws(()=>editTeachingPage(page,[],edit),/对象/);
  await assert.rejects(applyTeachingEdit(edit,{...current,page:{...page,pageId:'q'}},()=>assert.fail()),/版本/);
});

test('one voiced draft archives verified speech IDs and reports partial media failures without losing the draft',async()=>{
  const {CoursewareChatWorkflow}=await import('./domain.mjs');
  const host={call:async()=>({session:{mode:'agent',projectPath:'/lesson'}})};
  const workflow=new CoursewareChatWorkflow(()=>host,()=> 's',{}, {},'/lesson');
  workflow.read=async()=>({task:{taskType:'import'}});
  const receipt={saved:true,sourceSha256:'source',actionIds:['a','b'],nextDraftPage:2};
  let voiced = false;
  workflow.pageTeaching=async edit=>{
    if (!edit.kind) { assert.equal(voiced,true); assert.deepEqual(edit,{pageNumber:2}); return {pageToken:'after-audio'}; }
    assert.equal(edit.tts,undefined);return receipt;
  };
  workflow.media={execute:async(_session,name,args)=>{
    assert.equal(name,'courseware_media_prepare');
    assert.deepEqual(args,{kind:'tts',pageNumber:1,sourceSha256:'source',actionIds:['a','b'],model:'voice-model'});
    voiced=true; return {saved:true};
  }};
  const args={kind:'draft',pageNumber:1,tts:{model:'voice-model'}};
  const run=()=>workflow.execute('s','courseware_page_teaching_edit',args,()=>true);
  const first=await run();
  assert.equal(first.audio.saved,true);
  assert.equal(first.nextPage.pageToken,'after-audio');
  workflow.media.execute=async()=>{throw Error('voice service unavailable');};
  const partial=await run();
  assert.equal(partial.saved,true);
  assert.equal(partial.audio.saved,false);
  assert.match(partial.audio.error,/voice service unavailable/);
});

test('a corrected sentence can be voiced with its newly chosen target and no old timing',async()=>{
  const {CoursewareChatWorkflow}=await import('./domain.mjs');
  const page={pageId:'p',actions:[{id:'s',type:'speech',text:'旧句',durationMs:800,audioAssetId:'old',visualCues:[]}]};
  const project={projectId:'deck',source:{sha256:'source'},teachingRevision:'v1'};
  const current={project,page,objects:[{objectId:'leaf'}]};
  const workflow=new CoursewareChatWorkflow(()=>host,()=> 's',{}, {},'/lesson');
  const host={call:async()=>({session:{mode:'agent',projectPath:'/lesson'}})};
  workflow.read=async()=>({task:{taskType:'import'}});
  workflow.pageTeaching=async edit=>applyTeachingEdit(edit,current,async actions=>{
    page.actions=actions;return {project,objects:current.objects};
  });
  workflow.media={execute:async(_session,_name,input)=>{
    assert.deepEqual(input.actionIds,['s']);
    assert.deepEqual(page.actions[0].attention,{type:'spotlight',objectIds:['leaf']});
    assert.equal(page.actions[0].durationMs,undefined);
    return {saved:true};
  }};
  const edit={kind:'sentence',operationId:'fix',actionId:'s',originalText:'旧句',text:'看叶尖。',
    pageNumber:1,pageId:'p',projectId:'deck',teachingRevision:'v1',sourceSha256:'source',tts:{model:'voice'},
    attention:{type:'spotlight',objectIds:['leaf']}};
  assert.throws(()=>editTeachingPage(page,[],edit),/对象/);
  assert.equal((await workflow.execute('s','courseware_page_teaching_edit',edit,()=>true)).audio.saved,true);
});

test('two-page handoff voices both drafts and checks the second page again after the first save',async()=>{
  const {CoursewareChatWorkflow}=await import('./domain.mjs');
  const host={call:async()=>({session:{mode:'agent',projectPath:'/lesson'}})};
  const auth={coursewareMedia:{getTtsModels:async()=>[{model:'voice'}]}};
  const w=new CoursewareChatWorkflow(()=>host,()=> 's',auth,{},'/lesson');
  w.read=async()=>({task:{taskType:'scene'}});
  let secondHash='observed';
  const writes=[];
  w.pageTeaching=async input=>{
    if(!input.kind)return {pageNumber:input.pageNumber,pageCount:2,pageToken:'current',draftContextHash:secondHash};
    writes.push(input.pageNumber);
    return {saved:true,sourceSha256:'source',actionIds:['speech'],...(input.pageNumber===1?{nextDraftPage:2}:{})};
  };
  w.media={execute:async()=>({saved:true})};
  const start=await w.teachingStart(1,()=>true);
  assert.deepEqual(start.teachingStart.pages.map(p=>p.pageNumber),[1,2]);
  assert.equal(start.teachingStart.models[0].model,'voice');
  const input={kind:'draft',operationId:'one',pageNumber:1,pageToken:'current',segments:['一。'],tts:{model:'voice'},
    followingPage:{pageNumber:2,draftContextHash:secondHash,segments:['二。']}};
  const run=()=>w.execute('s','courseware_page_teaching_edit',input,()=>true);
  assert.equal((await run()).followingResult.audio.saved,true);
  secondHash='changed';assert.equal((await run()).followingResult,undefined);
  assert.deepEqual(writes,[1,2,1]);
});

test('an inline review correction returns fresh evidence only after the edited sentence has audio',async()=>{
  const {CoursewareChatWorkflow}=await import('./domain.mjs');
  const host={call:async()=>({session:{mode:'agent',projectPath:'/lesson'}})};
  const w=new CoursewareChatWorkflow(()=>host,()=> 's');
  w.read=async()=>({task:{taskType:'scene'}});
  let voiced=false;
  w.contentReview=async args=>{
    if(args.phase==='submit')return {phase:'submitted',reviewedPages:[1,2],correctionEdit:{kind:'sentence',pageNumber:2,tts:{model:'voice'}}};
    assert.equal(voiced,true);assert.deepEqual(args.pageNumbers,[1,2]);
    return {phase:'evidence',pageNumbers:[2]};
  };
  w.pageTeaching=async()=>({saved:true,actionIds:['wrong-sentence'],sourceSha256:'updated'});
  w.media={execute:async(_s,_name,args)=>{assert.deepEqual(args.actionIds,['wrong-sentence']);voiced=true;return {saved:true};}};
  const review=await w.execute('s','courseware_content_review',{phase:'submit'},()=>true);
  assert.equal(review.phase,'evidence');assert.deepEqual(review.pageNumbers,[2]);
});

test('a draft saves its selected voice, and a premature TTS request returns evidence without submitting audio',async t=>{
  const {CoursewareChatWorkflow,teachingObjectFacts}=await import('./domain.mjs');
  const scene=teachingObjectFacts({objectId:'snail'}, {status:'mapped',role:'仅露一根触角',effectTargetEligible:true});
  assert.equal(scene.description,'仅露一根触角');
  assert.equal(scene.descriptionSource,'scene');
  assert.equal(teachingObjectFacts({objectId:'snail'},{status:'content_changed',role:scene.description}).description,null);
  assert.equal(teachingObjectFacts({authoredVector:{description:'三行圆点'}}).descriptionSource,'svg');
  assert.equal(teachingObjectFacts({altText:'四个等份'}).descriptionSource,'altText');
  const progress=new CoursewareProgress(':memory:');t.after(()=>progress.close());
  const host={progress,call:async()=>({session:{mode:'agent',projectPath:'/lesson'}})};
  const workflow=new CoursewareChatWorkflow(()=>host,()=>'s');
  workflow.read=async()=>({task:{taskType:'scene'}});
  workflow.pageTeaching=async()=>({saved:true,projectId:'course',pageId:'page-2',actionIds:['speech-2']});
  workflow.media={execute:()=>assert.fail('unreviewed words were sent to TTS')};
  workflow.audioReview=async()=>({phase:'evidence',pageNumbers:[2]});
  const tts={model:'voice',voice:'a'};
  const draft=await workflow.execute('s','courseware_page_teaching_edit',{kind:'draft',pageNumber:2,segments:['触角全部收回。'],tts},()=>true);
  assert.equal(draft.audioPending,true);
  assert.deepEqual(progress.requestedVoice('s','course','page-2','speech-2'),{text:'触角全部收回。',tts});
  const attempt=await workflow.execute('s','courseware_media_prepare',{kind:'tts',pageNumber:2,actionIds:['speech-2'],...tts},()=>true);
  assert.equal(attempt.phase,'evidence');
});

test('review corrects only page two and voices only accepted words before playback checks',async t=>{
  const {CoursewareChatWorkflow}=await import('./domain.mjs');
  const progress=new CoursewareProgress(':memory:');t.after(()=>progress.close());
  const host={progress,call:async()=>({session:{mode:'agent',projectPath:'/lesson'}})};
  const w=new CoursewareChatWorkflow(()=>host,()=>'s');
  w.read=async()=>({task:{taskType:'scene'}});
  const tts={model:'voice'},words=['第一句。','触角全部收回。'],spoken=[];
  const verdict={phase:'submitted',complete:true,pageCount:2,contentReview:{ready:true,sourceSha256:'src',teachingRevision:'rev'}};
  let rebound=false;
  w.contentReview=async args=>{
    if(args.phase==='submit')return {correctionEdit:{pageNumber:2,kind:'sentence',text:'还露出一根触角。',tts},reviewedPages:[1,2]};
    assert.deepEqual(args.pageNumbers,[1,2]);
    if(rebound)return verdict;
    rebound=true;
    return {...verdict,voiceRequests:words.map((_,i)=>({pageNumber:i+1,pageId:'p'+i,actionIds:['a'+i],...tts}))};
  };
  w.pageTeaching=async edit=>{
    words[edit.pageNumber-1]=edit.text;
    return {saved:true,projectId:'course',pageId:'p1',actionIds:['a1']};
  };
  w.audioReview=async n=>({ready:true,pageId:'p'+(n-1),sourceSha256:'src',teachingRevision:'rev',pageVoiceKey:'words-'+n});
  w.media={execute:async(s,name,args)=>{
    if(name==='courseware_media_prepare'){
      assert.equal(args.expectedTeachingRevision,'rev');assert.equal(args.expectedPageVoiceKey,'words-'+args.pageNumber);spoken.push(words[args.pageNumber-1]);return {saved:true};
    }
    return {projectId:'course',sourceSha256:'src',teachingRevision:'rev',pages:[],narrationReady:true,audioReady:true,
      teachingReady:true,playbackPreflight:{ready:true},completion:{ready:true,issues:[]}};
  }};
  const result=await w.execute('s','courseware_content_review',{phase:'submit'},()=>true);
  assert.deepEqual(spoken,['第一句。','还露出一根触角。']);
  assert.equal(result.completion.ready,true);
});

test('review voices an independent page even after a previous page order fails',async()=>{
  const {CoursewareChatWorkflow}=await import('./domain.mjs');
  const host={call:async()=>({session:{mode:'agent',projectPath:'/lesson'}})};
  const workflow=new CoursewareChatWorkflow(()=>host,()=>'s');
  workflow.read=async()=>({task:{taskType:'scene'}});
  const voiceRequests=[4,8].map(pageNumber=>({pageNumber,pageId:'p'+pageNumber,model:'tts',actionIds:['speech-'+pageNumber]}));
  workflow.contentReview=async()=>({phase:'submitted',complete:true,contentReview:{ready:true},voiceRequests});
  workflow.audioReview=async pageNumber=>({ready:true,pageId:'p'+pageNumber,sourceSha256:'src',teachingRevision:'rev',pageVoiceKey:'voice'});
  const saved=[];
  workflow.media={execute:async(_session,name,args)=>{
    assert.equal(name,'courseware_media_prepare');
    if(args.pageNumber===4)throw Error('Original audio unavailable');
    saved.push(args.pageNumber);return {saved:true};
  }};
  const result=await workflow.execute('s','courseware_content_review',{phase:'submit'},()=>true);
  assert.deepEqual(saved,[8]);
  assert.deepEqual(result.failures,[{pageNumber:4,error:'Error: Original audio unavailable'}]);
});

test('one saved page read supports independent sentence edits and reports a conflicting target',async t=>{
  const progress=new CoursewareProgress(':memory:');t.after(()=>progress.close());
  const project={projectId:'snail',source:{sha256:'src'},teachingRevision:'v1'};
  const page={pageId:'p1',actions:[{id:'a',type:'speech',text:'甲'},{id:'b',type:'speech',text:'乙',audioAssetId:'old'}]};
  const current={project,page,objects:[],sessionId:'s',progress};
  const {pageToken}=await applyTeachingEdit({pageNumber:1},current);
  let writes=0;
  const edit=(actionId,originalText,text,operationId)=>applyTeachingEdit({
    kind:'sentence',pageNumber:1,pageToken,actionId,originalText,text,operationId
  },current,async actions=>{
    page.actions=actions;project.teachingRevision=String(++writes);return {project,objects:current.objects};
  },progress.editJournal('s',operationId));
  await edit('a','甲','新甲','first');
  assert.equal(page.actions[1].audioAssetId,'old');
  await edit('b','乙','新乙','second');
  await edit('b','乙','新乙','identical');
  await assert.rejects(edit('b','乙','覆盖','conflict'),/新乙/);
  assert.equal(writes,2);
  assert.deepEqual(page.actions.map(a=>a.text),['新甲','新乙']);
  assert.equal(page.actions[1].audioAssetId,undefined);
  page.pageId='replacement';
  await assert.rejects(edit('b','新乙','别页','wrong-page'),/版本/);
});
