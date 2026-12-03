import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {CoursewareProgress} from './courseware-progress.mjs';

test('identical image reviews share a claim, survive reopen and fence replaced pixels', t=>{
  const dir=mkdtempSync(join(tmpdir(),'deckwise-progress-')), path=join(dir,'pi.sqlite');
  const first=new CoursewareProgress(path), second=new CoursewareProgress(path);
  t.after(()=>{ first.close();second.close();rmSync(dir,{recursive:true}); });
  const key={session:'scene',project:'plan',page:'4',pageNumber:4,kind:'image',source:'image1',version:'v1',turn:'request1'};
  const old=first.claim(key);
  assert.throws(()=>second.claim(key),/正在处理/);
  for(let n=0;n<8;n++) assert.equal(second.list(key.session)[0].state,'running');
  const next=second.claim({...key,source:'image2',version:'v2'});
  assert.throws(()=>old.finish(),/已被接替/);
  old.fail(Error('late timeout'));
  next.finish();
  const reopened=new CoursewareProgress(path);
  try { assert.equal(reopened.claim({...key,source:'image2',version:'v2'}).approved,true); }
  finally {reopened.close();}
});

test('a killed worker leaves the exact draft available to a reopened document',t=>{
  const dir=mkdtempSync(join(tmpdir(),'deckwise-kill-')), path=join(dir,'pi.sqlite');
  t.after(()=>rmSync(dir,{recursive:true}));
  const key={session:'first',document:'/workspace/lesson.pptx',project:'lesson',page:'p3',pageNumber:3,
    kind:'narration',source:'source',version:'version',turn:'request'};
  const draft=JSON.stringify({blocks:[{type:'speech',text:'待审核的原稿'}]});
  const child=spawnSync(process.execPath,['--input-type=module','-e',`
    import {CoursewareProgress} from ${JSON.stringify(new URL('./courseware-progress.mjs',import.meta.url).href)};
    const [path,key,draft]=process.argv.slice(1);
    new CoursewareProgress(path).claim(JSON.parse(key)).saveDraft(draft);
    process.kill(process.pid,'SIGKILL');
  `,path,JSON.stringify(key),draft]);
  assert.ifError(child.error);
  if(process.platform==='win32') assert.equal(child.status,1,child.stderr?.toString());
  else assert.equal(child.signal,'SIGKILL',child.stderr?.toString());
  const reopened=new CoursewareProgress(path);
  try {
    const status=reopened.list('other',key.document)[0];
    assert.equal(status.state,'paused');assert.ok(status.draftHash);
    assert.equal(reopened.claim({...key,session:'other'}).draft,draft);
  } finally { reopened.close(); }
});

test('live stages show only active pages of the polling session',t=>{
 const progress=new CoursewareProgress(':memory:');
 t.after(()=>progress.close());
 const first=progress.beginStage('one',1,'识别页面对象'),second=progress.beginStage('one',2,'保存讲解');
 progress.beginStage('two',3,'审核讲解');
 assert.deepEqual(progress.activeStages('one').map(row=>row.pageNumber),[1,2]);
 first();assert.equal(progress.activeStages('one')[0].label,'保存讲解');
 second();assert.deepEqual(progress.activeStages('one'),[]);
});

test('course completion requires current saved content review on all three routes and survives restart',async t=>{
  const {CoursewareChatWorkflow}=await import('./domain.mjs');
  const dir=mkdtempSync(join(tmpdir(),'deckwise-review-')),path=join(dir,'pi.sqlite');
  let progress=new CoursewareProgress(path);
  t.after(()=>{progress.close();rmSync(dir,{recursive:true});});
  for(const route of ['plain','scene','import']){
    let revision='1',classroom='a',calls=0,passes=true,audioReady=true;
    const host={get progress(){return progress;},call:async name=>name==='session.get'?{session:{mode:'agent',projectPath:dir}}:
      name==='courseware.project.context'?{mapping:{revision:'mapping'}}:{task:{taskType:route,generatedPath:dir+'/lesson.pptx'}}};
    const create=()=>{
      const workflow=new CoursewareChatWorkflow(()=>host,()=>route);
      workflow.classroomRevision=async()=>classroom;
      workflow.contentReview=async args=>{
        if(args.phase==='evidence')return {phase:'evidence',projectId:route,sourceSha256:'a'.repeat(64),teachingRevision:revision,classroomRevision:classroom,mappingRevision:'mapping',reviewKey:'f'.repeat(64),evidenceToken:'evidence-token',pages:[]};
        calls++;
        const issues=passes?[]:[{pageNumber:1,pageId:'p1',code:'CONTENT_REVIEW_FAILED',message:'Wrong',repair:'source',repairable:false}];
        const key=createHash('sha256').update(JSON.stringify(['saved-course-review/7',route,classroom,'mapping','a'.repeat(64),revision])).digest('hex');
        progress.saveReviewed(route,route,'','course',key,JSON.stringify(issues));
        return {phase:'submitted',complete:true,contentReview:{ready:passes,applied:false,issues,sourceSha256:'a'.repeat(64),teachingRevision:revision,classroomRevision:classroom}};
      };
      workflow.media={execute:async()=>({projectId:route,teachingRevision:revision,sourceSha256:'a'.repeat(64),pages:[],jobs:[],
        narrationReady:true,audioReady,teachingReady:audioReady,playbackPreflight:{ready:audioReady},completion:{ready:audioReady,issues:[]}})};
      return (args,name='courseware_media_context')=>workflow.execute(route,name,args,()=>true);
    };
    const submit=()=>({phase:'submit',sourceSha256:'a'.repeat(64),teachingRevision:revision,classroomRevision:classroom,reviewKey:'f'.repeat(64),pageNumbers:[1],findings:[]});
    let run=create();
    assert.equal((await run({})).completion.ready,false);assert.equal(calls,0);
    assert.equal((await run({continueTeaching:true})).reviewPending,true);assert.equal(calls,0);
    assert.equal((await run({phase:'evidence'},'courseware_content_review')).phase,'evidence');
    assert.equal((await run(submit(),'courseware_content_review')).completion.ready,true);assert.equal(calls,1);
    progress.close();progress=new CoursewareProgress(path);run=create();
    assert.equal((await run({})).contentReview.ready,true);assert.equal(calls,1);
    audioReady=false;
    const beforeAudio=await run({});assert.equal(beforeAudio.contentReview?.ready,true);assert.equal(beforeAudio.completion.ready,false);
    assert.deepEqual(beforeAudio.completion.issues,[]);assert.equal(beforeAudio.completion.verificationPending,true);
    audioReady=true;
    classroom='b';assert.equal((await run({})).reviewPending,true);classroom='a';
    revision='2';assert.equal((await run({})).reviewPending,true);
    assert.equal((await run(submit(),'courseware_content_review')).completion.ready,true);assert.equal(calls,2);
    passes=false;assert.equal((await run(submit(),'courseware_content_review')).completion.ready,false);const failed=await run({});assert.equal(failed.completion.ready,false);
    assert.equal(failed.contentReview.issues[0].code,'CONTENT_REVIEW_FAILED');
    passes=true;await run(submit(),'courseware_content_review');revision='3';assert.equal((await run({})).completion.ready,false);
  }
});
