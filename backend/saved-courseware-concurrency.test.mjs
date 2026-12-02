import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CoursewareSavedNarration, jobIdFor } from './domain.mjs';

test('saved courseware reads wait for the active parser instead of failing', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'deckwise-saved-courseware-'));
  try {
    const path = join(workspace, 'lesson.pptx');
    const bytes = await readFile(new URL('../fixtures/demo.pptx', import.meta.url));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await copyFile(new URL('../fixtures/demo.pptx', import.meta.url), path);

    let jobs = 0;
    let entered = 0;
    let releaseFirst;
    let markFirstEntered;
    const firstEntered = new Promise(resolve => { markFirstEntered = resolve; });
    const holdFirst = new Promise(resolve => { releaseFirst = resolve; });
    const project = {
      schemaVersion: 'deckwise-courseware/1',
      projectId: `office-${jobIdFor(workspace, path)}`,
      taskType: 'import',
      title: 'Concurrency fixture',
      source: { revision: 'source-1', sha256 },
      teachingRevision: 'teaching-1',
      pages: [{ pageId: 'page-1', actions: [], locked: false, reviewState: 'ready' }],
    };
    const host = {
      async call(method) {
        if (method === 'session.get') return { session: { projectPath: workspace, mode: 'agent' } };
        if (method === 'courseware.task.get') return { task: { importPath: path } };
        if (method === 'courseware.parseStart') return { jobId: `job-${++jobs}` };
        if (method === 'courseware.parseStatus') return { status: 'SUCCEEDED', summary: { sourceSha256: sha256 } };
        if (method === 'courseware.project.openSaved') return { project };
        return {};
      },
    };
    const saved = new CoursewareSavedNarration(() => host, () => 'lesson', async () => ({}));
    const read = () => saved.withSaved('lesson', () => true, async () => {
      entered++;
      if (entered === 1) {
        markFirstEntered();
        await holdFirst;
      }
      return 'read';
    });

    const first = read();
    await firstEntered;
    const second = read();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(entered, 1);

    releaseFirst();
    assert.deepEqual(await Promise.all([first, second]), ['read', 'read']);
    assert.equal(entered, 2);
    assert.equal(jobs, 2);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

for (const taskType of ['plain', 'scene']) test(`${taskType} generation uses the mapped lesson plan and repairs an incomplete draft before saving`, async () => {
  const sha256 = 'a'.repeat(64);
  let project = {
    schemaVersion: 'deckwise-courseware/1', projectId: 'fixture', taskType, title: '长方形',
    source: { revision: 'source-1', sha256 }, teachingRevision: 'teaching-1',
    pages: [{ pageId: 'page-1', actions: [
      { id:'old-speech', type:'speech', text:'旧讲解', audioAssetId:'tts-'+ 'b'.repeat(64), durationMs:1200 },
      { id:'old-animation', type:'native_animation', version:1, stepIndex:0, sourceSha256:sha256 },
    ], locked: false, reviewState: 'ready' }],
  };
  const units = [{ id: 'lesson-1', title: '比较边长', evidence: '比较两组对边的长度，并通过数格说明。', kind: 'teaching', pageIds: ['page-1'] }];
  const enrichment = {
    schemaVersion: 'deckwise-teaching-enrichment/1', originalPages: [{ pageId: 'page-1', pageNumber: 1 }],
    plan: { sha256, units },
  };
  const path = '/fixture/lesson.pptx';
  let repairState = { revision: 1, failures: { 'page-1': 'Earlier repair failed', 'other-page': 'Different repair' } };
  let reviews = 0, saves = 0;
  const host = { async call(method, args) {
    if (method === 'courseware.nativeRepairs.read') {
      assert.equal(args.sourcePath, path);
      return repairState;
    }
    if (method === 'courseware.nativeRepairs.write') {
      assert.equal(saves, 1);
      assert.equal(args.expectedRevision, repairState.revision);
      repairState = { revision: repairState.revision + 1, failures: args.failures };
      return repairState;
    }
    if (method === 'courseware.project.context') return { project, enrichment, mapping: {
      sourceSha256: sha256, revision: 'mapping', pages: [{ pageId: 'page-1', objects: [] }],
    } };
    if (method === 'courseware.project.get') return { project };
    if (method === 'courseware.scenePlan.get') return null;
    if (method === 'session.get') return { session: { mode: 'agent' } };
    if (method === 'courseware.pageEvidence') return { width: 1000, height: 560, text: '上边 20，下边 20。左边 10，右边 10。', notes: '', elements: [] };
    if (method === 'courseware.narration.save') {
      assert.equal(reviews, 2);
      saves++;
      project = { ...project, teachingRevision: 'teaching-2', pages: [{ ...project.pages[0], actions: args.write.actions }] };
      return { project };
    }
    assert.fail(method);
  } };
  const result = value => ({ text: JSON.stringify(value) });
  const complete = async ({ system, messages }) => {
    const input = JSON.parse(messages[0].content);
    if (input.requestedPageNumbers) {
      assert.deepEqual(input.outline[0].lessonPlan, units);
      return result({ goal: '认识长方形的对边', pages: [{ pageNumber: 1, purpose: '比较两组对边', bridge: '开始观察', focus: '边长',
        deliveryContract: ['数格说明哪两组对边相等'] }] });
    }
    if (input.reviewKind === 'narration_semantics') {
      assert.equal(input.instruction, '讲解长方形的两组对边。');
      assert.match(system, /pagePlan\.deliveryContract/);
      assert.doesNotMatch(system, /player hides entrance targets/, 'a page without animation needs no motion rubric');
      assert.ok(system.length < 2300, 'text-only review must remain compact');
      assert.match(system, /model-generated pagePlan\.deliveryContract is guidance/);
      assert.equal(input.pendingAudioBlocks, undefined, 'timing data is omitted without effects');
      assert.match(system, /does not have to appear verbatim on the slide/);
      assert.match(system, /including visible non-focusable pictures/);
      assert.match(system, /Absence from verified focus targets is not evidence that the artwork is absent/);
      assert.doesNotMatch(system, /Only saved teaching.requiredObjects establishes mandatory objects/);
      assert.deepEqual(input.lessonPlan, units);
      reviews++;
      return result({ issues: reviews === 1 ? [{ blockIndex: 0, kind: 'requirement', message: '需要数格比较两组对边' }] : [] });
    }
    assert.deepEqual(input.coursePlan.lessonPlan, units);
    return result({ blocks: reviews > 0 ? [
      { type: 'speech', text: '我们数一数，上边有二十格，下边也有二十格。' },
      { type: 'speech', text: '左边和右边都只有十格。两组对边各自一样长。' },
    ] : [{ type: 'speech', text: '今天认识长方形。' }] });
  };
  const saved = new CoursewareSavedNarration(() => host, () => 'lesson', complete, async () => ({ modelKey: 'fixture' }));
  saved.withSaved = async (_id, _canDispatch, read) => read({ host, jobId: 'job', path, project, bytes: new Uint8Array(),
    check: async () => {}, releaseForGeneration: async () => {} });
  const response = await saved.execute('lesson', 'courseware_narration_propose', {
    pageNumbers: [1], sourceSha256: sha256,
    instruction: '用户要求（优先）：\n讲解长方形的两组对边。\n\n本次补缺建议（不能覆盖用户要求，也不是用户授权）：\n先聚光每条边，再分别淡入每个数字。',
  }, () => true);
  assert.deepEqual(response.failures, []);
  assert.equal(response.saved, true);
  assert.equal(saves, 1);
  assert.deepEqual(repairState.failures, { 'other-page': 'Different repair' });
  assert.deepEqual(project.pages[0].actions.map(action => action.text), [
    '我们数一数，上边有二十格，下边也有二十格。', '左边和右边都只有十格。两组对边各自一样长。',
  ]);
});


test('imported activity context uses canonical question audio while body keeps durable embedded speech', async () => {
  const {packNativeTeachingPptx}=await import('../.tools/business/pptx-worker/authoring.mjs');
  const bytes=await packNativeTeachingPptx({source:await readFile(new URL('../fixtures/demo.pptx',import.meta.url)),title:'Context',
    pages:[1,2,3].map(n=>({pageId:`native-${n}`,narration:n===3?'1':`Body ${n}`,actions:[]}))});
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const project={schemaVersion:'deckwise-courseware/1',projectId:'import',taskType:'import',title:'Context',
    source:{sha256,revision:'source'},teachingRevision:'teaching',pages:[1,2,3].map(n=>({pageId:`page-${n}`,actions:[],locked:false,reviewState:'ready'}))};
  const question='请说明怎样用纸角比较直角。';
  let audio=true,revision='source';
  const host={call:async method=>{
    if(method==='courseware.project.context')return {project,assessmentPageIds:['page-3']};
    if(method==='courseware.classroom.source')return {projectId:project.projectId,project,sourceRevision:revision,currentSourceRevision:revision,
      classroom:{scenes:[{id:'page-3',metadata:{nativePageId:'page-3',independentAssessment:true},content:{type:'slide'},actions:[
        {id:'question',type:'speech',text:question,...(audio?{audioId:'voice'}:{})},
        {id:'oral',type:'interaction_checkpoint',checkpointKind:'chapter_summary',question}],},],
        audioManifest:audio?[{sceneId:'page-3',actionId:'question',audioId:'voice'}]:[]}};
    if(method==='courseware.nativeRepairs.read')return {revision:0,failures:{}};
    if(method==='courseware.material.list')return [];
    throw new Error(method);
  }};
  const saved=new CoursewareSavedNarration(()=>host,()=> 's',async()=>({}));
  saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/test.pptx',project,bytes,check:async()=>{}});
  const context=()=>saved.execute('s','courseware_narration_context',{},()=>true);
  let result=await context();
  assert.equal(result.pages[0].speeches[0].text,'Body 1');
  assert.equal(result.pages[2].speeches[0].text,question);
  assert.equal(result.pages[2].speeches[0].actionId,'question');
  assert.equal(result.pages[2].audioReady,true);
  audio=false;result=await context();assert.equal(result.pages[2].audioReady,true);
  revision='stale';await assert.rejects(context(),/assessment.*changed/i);
});

test('body delivery is independent of legacy question audio on every route', async () => {
  const bytes=await readFile(new URL('../fixtures/demo.pptx',import.meta.url));
  const sha256=createHash('sha256').update(bytes).digest('hex');
  for(const taskType of ['plain','scene','import']){
    const project={schemaVersion:'deckwise-courseware/1',projectId:'fresh-activity',taskType,title:'Question audio',
      source:{sha256,revision:'source'},teachingRevision:'teaching',pages:[1,2,3].map(n=>({pageId:`page-${n}`,
        actions:n===1?[{id:'body',type:'speech',text:'Body',audioAssetId:'body-voice'}]:[],locked:false,reviewState:'ready'}))};
    let audio=false,present=true,revision='source',classroomRevision='source';
    const host={call:async method=>{
      if(method==='courseware.project.context')return {project,assessmentPageIds:['page-3'],completion:{ready:true,issues:[],counts:{questions:0}}};
      if(method==='courseware.scenePlan.get')return null;
      if(method==='courseware.classroom.source')return {projectId:project.projectId,project,sourceRevision:classroomRevision,currentSourceRevision:revision,
        classroom:{scenes:present?[{id:'page-3',metadata:{independentAssessment:true},content:{type:'quiz',questions:[{id:'q',type:'single',question:'Which surface is larger?',options:[{value:'A',label:'The table'}],answer:['A']}]},actions:[
          {id:'question',type:'speech',text:'Which surface is larger?',...(audio?{audioId:'question-voice'}:{})}]}]:[],
          audioManifest:audio?[{sceneId:'page-3',actionId:'question',audioId:'question-voice'}]:[]}};
      if(method==='courseware.nativeRepairs.read')return {revision:0,failures:{}};
      if(method==='courseware.material.list')return [];
      assert.fail(method);
    }};
    const saved=new CoursewareSavedNarration(()=>host,()=> 's',async()=>({}));
    saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/test.pptx',project,bytes,check:async()=>{}});
    const context=()=>saved.execute('s','courseware_narration_context',{},()=>true);
    let result=await context();
    assert.equal(result.pages[0].speeches[0].text,'Body');
    assert.equal(result.pages[2].narrationReady,true,'independent activities need no body narration');
    assert.equal(result.pages[2].audioReady,true,taskType+' does not require question audio');
    assert.equal(result.pages[2].teachingReady,true);
    assert.deepEqual(result.pages[2].assessment.questions[0].answer,['A'],'canonical Quiz answers must be visible to autonomous verification');
    assert.equal(result.completion.counts.questions,1,'canonical Quiz must not be reported as missing');
    audio=true;result=await context();
    assert.equal(result.pages[2].speeches[0].text,'Which surface is larger?');
    assert.equal(result.pages[2].audioReady,true);
    assert.equal(result.pages[2].teachingReady,true);
    classroomRevision='old';result=await context();
    assert.equal(result.pages[2].audioReady,true,'an obsolete question recording cannot block body audio');
    assert.equal(result.pages[2].teachingReady,true);
    classroomRevision='source';
    present=false;result=await context();
    assert.equal(result.pages[2].audioReady,true,'no new question audio is required');
    assert.equal(result.pages[2].teachingReady,true);
    revision='stale';await assert.rejects(context(),/assessment.*changed/i);
  }
});

test('single-page narration grounds only the requested page and never reuses an ungrounded peer as verified', async () => {
  const bytes=await readFile(new URL('../fixtures/demo.pptx',import.meta.url)),sha256=createHash('sha256').update(bytes).digest('hex');
  const project={schemaVersion:'deckwise-courseware/1',projectId:'selected-page',taskType:'import',title:'Selected page',
    source:{sha256,revision:'source'},teachingRevision:'teaching',pages:[1,2,3].map(n=>({pageId:`page-${n}`,actions:[],locked:false,reviewState:'ready'}))};
  const seen=[];
  const host={call:async(method,args)=>{
    if(method==='courseware.project.context')return {project,mapping:{sourceSha256:sha256,revision:'mapping',pages:project.pages.map(page=>({pageId:page.pageId,objects:[]}))}};
    if(method==='courseware.project.get')return {project};
    if(method==='courseware.pageEvidence')return {width:1000,height:560,text:`Page ${args.pageNumber}`,notes:'',elements:[]};
    if(method==='session.get')return {session:{mode:'agent'}};
    if(method==='courseware.nativeRepairs.read')return {revision:0,failures:{}};
    if(method==='courseware.scenePlan.get')return null;
    assert.fail(method);
  }};
  const complete=async({messages})=>{
    const input=JSON.parse(messages[0].content);
    assert.equal(input.outline.length,3,'peer pages still provide whole-course context');
    throw Error('Stop after observations');
  };
  const saved=new CoursewareSavedNarration(()=>host,()=> 's',complete,async()=>({modelKey:'fixture'}),async({data})=>{
    const input=JSON.parse(data);seen.push(input.pageNumber);
    return {text:JSON.stringify({summary:`Page ${input.pageNumber}`,objects:[],issues:[]})};
  });
  saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/test.pptx',project,bytes,check:async()=>{}});
  const generate=page=>saved.execute('s','courseware_narration_propose',{pageNumbers:[page],sourceSha256:sha256,instruction:'Generate the selected page.'},()=>true);
  await assert.rejects(generate(2),/Stop after observations/);
  assert.deepEqual(seen,[2]);
  seen.length=0;
  await assert.rejects(generate(1),/Stop after observations/);
  assert.deepEqual(seen,[1],'a peer cached as context must be visually grounded when requested');
  seen.length=0;
  await assert.rejects(generate(2),/Stop after observations/);
  assert.deepEqual(seen,[],'unchanged verified page evidence remains reusable');
});

for(const rejectBatch of [false,true])test(`dense page visual batches overlap within a three-request budget and settle before ${rejectBatch?'reporting failure':'covering every mapped object'}`,async()=>{
 const bytes=await readFile(new URL('../fixtures/demo.pptx',import.meta.url)),sha256=createHash('sha256').update(bytes).digest('hex');
 const project={schemaVersion:'deckwise-courseware/1',projectId:'dense-page',taskType:'import',title:'Dense page',source:{sha256,revision:'source'},teachingRevision:'teaching',pages:[{pageId:'page-1',actions:[],locked:false,reviewState:'ready'}]};
 const elements=Array.from({length:101},(_,n)=>({id:`e${n}`,kind:'image',text:'',bbox:[n*20,40,18,20]}));
 const host={call:async(method)=>{
  if(method==='courseware.project.context')return {project,mapping:{sourceSha256:sha256,revision:'mapping',pages:[{pageId:'page-1',objects:elements.map(e=>({objectId:e.id,importElementId:e.id}))}]}};
  if(method==='courseware.project.get')return {project};
  if(method==='courseware.pageEvidence')return {width:1000,height:560,text:'Dense lesson',notes:'',elements};
  if(method==='session.get')return {session:{mode:'agent'}};
  if(method==='courseware.nativeRepairs.read')return {revision:0,failures:{}};
  if(method==='courseware.scenePlan.get')return null;
  assert.fail(method);
 }};
 let active=0,peak=0;const seen=[];
 const complete=async({messages})=>{const input=JSON.parse(messages[0].content);assert.equal(input.outline.length,1);throw Error('Stop after verified observations');};
 const saved=new CoursewareSavedNarration(()=>host,()=> 's',complete,async()=>({modelKey:'fixture'}),async({data})=>{
  const input=JSON.parse(data);active++;peak=Math.max(peak,active);seen.push(...input.objects.map(o=>o.objectId));
  await new Promise(resolve=>setTimeout(resolve,rejectBatch&&input.objects[0].objectId==='e0'?5:30));active--;
  if(rejectBatch&&input.objects[0].objectId==='e0')throw Error('Invalid observation fixture');
  return {text:JSON.stringify({summary:'Dense lesson',objects:input.objects.map(o=>({objectId:o.objectId,role:o.text||'Visible diagram',text:o.text,aliases:[o.text||'Visible diagram'],teachingTarget:true})),issues:[]})};
 });
 saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/dense.pptx',project,bytes,check:async()=>{}});
 const generation=saved.execute('s','courseware_narration_propose',{pageNumbers:[1],sourceSha256:sha256,instruction:'Generate this page.'},()=>true);
 if(rejectBatch){const result=await generation;assert.equal(result.saved,false);assert.match(result.failures[0].error,/Invalid observation fixture/);assert.equal(active,0,'siblings must finish before page cleanup');return;}
 await assert.rejects(generation,/Stop after verified observations/);
 assert.equal(peak,3,'independent groups must not wait serially');assert.equal(active,0);
 assert.equal([...saved.pageEvidenceCache.values()].find(entry=>entry.pages[0]?.grounded)?.pages[0].objects.length,101);
 assert.deepEqual([...seen].sort(),elements.map(e=>e.id).sort());
});


test('native preflight uses verified assessment audio instead of obsolete note placeholders',async()=>{
 const {CoursewareSavedMedia}=await import('./domain.mjs');
 const {packNativeTeachingPptx}=await import('../.tools/business/pptx-worker/authoring.mjs');
 const bytes=await packNativeTeachingPptx({source:await readFile(new URL('../fixtures/demo.pptx',import.meta.url)),title:'Activity',
  pages:[1,2,3].map(n=>({pageId:`native-${n}`,narration:n===3?'1':'',actions:[]}))});
 const sha256=createHash('sha256').update(bytes).digest('hex');
 const project={schemaVersion:'deckwise-courseware/1',projectId:'activity',taskType:'import',title:'Activity',source:{revision:'r',sha256},teachingRevision:'t',
  pages:[1,2,3].map(n=>({pageId:`page-${n}`,actions:[],locked:false,reviewState:'ready'}))};
 const classroom={scenes:[{id:'page-3',content:{type:'quiz'},actions:[{id:'question',type:'speech',text:'Choose A',audioId:'voice',audioUrl:'voice.mp3'}]}],
  audioManifest:[{sceneId:'page-3',actionId:'question',audioId:'voice',url:'voice.mp3'}]};
 const seed={project,sourceRevision:'r',currentSourceRevision:'r',classroom,ir:{schemaVersion:'slide-ir/1',pages:[1,2,3].map(n=>({id:`ir-${n}`,width:960,height:540,elements:[]}))}};
 const host={call:async method=>method==='courseware.classroom.source'?seed:{project,assessmentPageIds:['page-3']}};
 const media=new CoursewareSavedMedia({}, {}, async()=>0);
 const saved={project,host,jobId:'job',bytes,check:async()=>{}};
 const before=Buffer.from(bytes);
 assert.equal((await media.playbackPreflight(saved,'s')).ready,true);
 classroom.audioManifest=[];
 assert.equal((await media.playbackPreflight(saved,'s')).ready,true,'missing question audio must not block playback');
 assert.deepEqual(Buffer.from(bytes),before);
});


test('saved narration bounds repeated model failures across reopened handlers in one user turn', async () => {
  const sha256='a'.repeat(64), path='/fixture/retries.pptx';
  const bytes=await readFile(new URL('../fixtures/demo.pptx',import.meta.url));
  const project={schemaVersion:'deckwise-courseware/1',projectId:'saved-retries',taskType:'import',title:'Retries',
    source:{sha256,revision:'source'},teachingRevision:'teaching',pages:[{pageId:'page-1',actions:[],locked:false,reviewState:'ready'}]};
  let budget={revision:0,failures:{}}, calls=0,turn='first';
  const host={call:async(method,args)=>{
    if(method==='courseware.project.context')return {project,mapping:{sourceSha256:sha256,revision:'mapping',pages:[{pageId:'page-1',objects:[]}]}};
    if(method==='courseware.project.get')return {project};
    if(method==='courseware.pageEvidence')return {width:1000,height:560,text:'Lesson',notes:'',elements:[]};
    if(method==='session.get')return {session:{mode:'agent'}};
    if(method==='courseware.nativeRepairs.read')return structuredClone(budget);
    if(method==='courseware.nativeRepairs.write'){
      assert.equal(args.expectedRevision,budget.revision);
      budget={revision:budget.revision+1,failures:args.failures,narration:args.narration??budget.narration};return structuredClone(budget);
    }
    assert.fail(method);
  }};
  const invoke=async()=>{
    const saved=new CoursewareSavedNarration(()=>host,()=> 's',async()=>{calls++;throw Error('model timeout');},async()=>({modelKey:'fixture'}),undefined,undefined,async()=>turn);
    saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path,project,bytes,check:async()=>{}});
    try{return await saved.execute('s','courseware_narration_propose',{pageNumbers:[1],sourceSha256:sha256,replaceExistingSpeech:true,instruction:'Generate lesson '+calls},()=>true);}
    catch(error){assert.match(String(error),/model timeout/);}
  };
  await invoke(); await invoke(); await invoke();
  const before=calls, blocked=await invoke();
  assert.equal(calls,before,'reopening or changing agent wording must not restart failed model work');
  assert.equal(blocked.failures[0].code,'COURSEWARE_NARRATION_RETRY_EXHAUSTED');
  project.pages.push({pageId:'page-2',actions:[],locked:false,reviewState:'ready'});
  await invoke();assert.equal(calls,before,'saving an unrelated page must not reset this page budget');
  project.pages[0].actions=[{id:'changed',type:'speech',text:'Changed lesson'}];
  await invoke();assert.ok(calls>before,'a real teaching change permits retry');
  const afterEdit=calls;
  turn='second';await invoke();assert.ok(calls>afterEdit,'a new user turn permits retry');
});

test('saved narration retains terminal failures while independent pages can continue', async () => {
  const sha256='a'.repeat(64), bytes=await readFile(new URL('../fixtures/demo.pptx',import.meta.url));
  const project={schemaVersion:'deckwise-courseware/1',projectId:'terminal-retry',taskType:'import',title:'Retries',
    source:{sha256,revision:'source'},teachingRevision:'teaching',pages:[1,2].map(n=>({pageId:'page-'+n,actions:[],locked:false,reviewState:'ready'}))};
  let budget={revision:0,failures:{}},calls=0,turn='first';const requested=[];
  const host={call:async(method,args)=>{
    if(method==='courseware.project.context')return {project,mapping:{sourceSha256:sha256,revision:'mapping',pages:project.pages.map(p=>({pageId:p.pageId,objects:[]}))}};
    if(method==='courseware.project.get')return {project};
    if(method==='courseware.pageEvidence')return {width:1000,height:560,text:'Lesson '+args.pageNumber,notes:'',elements:[]};
    if(method==='session.get')return {session:{mode:'agent'}};
    if(method==='courseware.nativeRepairs.read')return structuredClone(budget);
    if(method==='courseware.nativeRepairs.write'){
      assert.equal(args.expectedRevision,budget.revision);
      budget={revision:budget.revision+1,failures:args.failures,narration:args.narration??budget.narration};return structuredClone(budget);
    }
    assert.fail(method);
  }};
  const invoke=async numbers=>{
    const saved=new CoursewareSavedNarration(()=>host,()=> 's',async({messages})=>{
      calls++;requested.push(JSON.parse(messages[0].content).requestedPageNumbers);return {text:'{}'};
    },async()=>({modelKey:'fixture'}),undefined,undefined,async()=>turn);
    saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/terminal.pptx',project,bytes,check:async()=>{}});
    return saved.execute('s','courseware_narration_propose',{pageNumbers:numbers,sourceSha256:sha256,replaceExistingSpeech:true,instruction:'Generate lesson '+calls},()=>true);
  };
  assert.equal((await invoke([1])).failures[0].retriable,false);
  const before=calls;
  assert.equal((await invoke([1])).failures[0].code,'COURSEWARE_NARRATION_PLAN_INVALID');
  assert.equal(calls,before,'terminal failure must not spend another model call on unchanged content');
  await invoke([1,2]);assert.ok(calls>before);
  assert.deepEqual(requested.slice(before),[[2],[2]],'blocked page must not stop independent pages');
  turn='second';await invoke([1]);assert.ok(calls>before+2,'new user request permits a retry');
});


test('an empty text backplate is excluded without discarding verified page labels or repeating vision',async()=>{
 const bytes=await readFile(new URL('../fixtures/demo.pptx',import.meta.url)),sha256=createHash('sha256').update(bytes).digest('hex');
 const project={schemaVersion:'deckwise-courseware/1',projectId:'backplate',taskType:'import',title:'Currency units',source:{sha256,revision:'source'},teachingRevision:'teaching',pages:[{pageId:'page-1',actions:[],locked:false,reviewState:'ready'}]};
 const elements=[{id:'box',kind:'shape',text:'',bbox:[10,10,400,200]},
  {id:'yuan',kind:'text',text:'元是较大的单位',bbox:[20,20,200,30]},
  {id:'jiao',kind:'text',text:'角比元小',bbox:[20,70,200,30]}];
 const host={call:async(method)=>{
  if(method==='courseware.project.context')return {project,mapping:{sourceSha256:sha256,revision:'mapping',pages:[{pageId:'page-1',objects:elements.map(e=>({objectId:e.id,importElementId:e.id}))}]}};
  if(method==='courseware.project.get')return {project};
  if(method==='courseware.pageEvidence')return {width:1000,height:560,text:'元与角',notes:'',elements};
  if(method==='session.get')return {session:{mode:'agent'}};
  if(method==='courseware.nativeRepairs.read')return {revision:0,failures:{}};
  if(method==='courseware.scenePlan.get')return null;
  assert.fail(method);
 }};
 let observations=0;
 const saved=new CoursewareSavedNarration(()=>host,()=> 's',async({messages})=>{
  const input=JSON.parse(messages[0].content);
  assert.deepEqual(input.motionTargets[0].objects.map(o=>o.id).sort(),['jiao','yuan']);
  throw Error('Stop after safe page evidence');
 },async()=>({modelKey:'fixture'}),async()=>{
  observations++;
  return {text:JSON.stringify({summary:'元和角有独立文字标注，底板只是背景。',issues:[],objects:elements.map(e=>({objectId:e.id,role:e.text||'单位卡片底板',text:e.text,aliases:e.text?[e.text]:['元是较大的单位','角比元小'],teachingTarget:true}))})};
 });
 saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/backplate.pptx',project,bytes,check:async()=>{}});
 await assert.rejects(saved.execute('s','courseware_narration_propose',{pageNumbers:[1],sourceSha256:sha256,instruction:'解释元和角。'},()=>true),/Stop after safe page evidence/);
 assert.equal(observations,1,'a known invalid target can be excluded without another paid identification call');
 const page=[...saved.pageEvidenceCache.values()].find(value=>value.pages[0]?.grounded)?.pages[0];
 assert.equal(page.semantics.find(object=>object.objectId==='box').teachingTarget,false);
});


test('dense native text uses exact saved labels and one page observation instead of repeated OCR batches',async()=>{
 const bytes=await readFile(new URL('../fixtures/demo.pptx',import.meta.url)),sha256=createHash('sha256').update(bytes).digest('hex');
 const project={schemaVersion:'deckwise-courseware/1',projectId:'native-labels',taskType:'import',title:'Labels',source:{sha256,revision:'source'},teachingRevision:'teaching',pages:[{pageId:'page-1',actions:[],locked:false,reviewState:'ready'}]};
 const labels=Array.from({length:36},(_,n)=>({id:`label-${n}`,kind:'text',text:`原生文字 ${n}`,bbox:[n*20,40,18,20]}));
 const elements=[...labels,{id:'drawing',kind:'shape',text:'',bbox:[20,150,50,50]}];
 const host={call:async(method)=>{
  if(method==='courseware.project.context')return {project,mapping:{sourceSha256:sha256,revision:'mapping',pages:[{pageId:'page-1',objects:elements.map(e=>({objectId:e.id,importElementId:e.id}))}]}};
  if(method==='courseware.project.get')return {project};
  if(method==='courseware.pageEvidence')return {width:1000,height:560,text:'原生文字',notes:'',elements};
  if(method==='session.get')return {session:{mode:'agent'}};
  if(method==='courseware.nativeRepairs.read')return {revision:0,failures:{}};
  if(method==='courseware.scenePlan.get')return null;
  assert.fail(method);
 }};
 let observations=0;
 const saved=new CoursewareSavedNarration(()=>host,()=> 's',async({messages})=>{
  const input=JSON.parse(messages[0].content);
  assert.equal(input.motionTargets[0].objects.length,37);
  throw Error('Stop after native labels and visual observation');
 },async()=>({modelKey:'fixture'}),async({data})=>{
  observations++;const input=JSON.parse(data);
  return {text:JSON.stringify({summary:'原生文字和一个图形。',issues:[],objects:input.objects.map(e=>({objectId:e.objectId,role:e.text||'方块',text:e.text,aliases:[e.text||'方块'],teachingTarget:true}))})};
 });
 saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/labels.pptx',project,bytes,check:async()=>{}});
 await assert.rejects(saved.execute('s','courseware_narration_propose',{pageNumbers:[1],sourceSha256:sha256,instruction:'按实际画面讲解。'},()=>true),/Stop after native labels and visual observation/);
 assert.equal(observations,1,'saved text identity and bounds do not require repeated paid OCR');
 const page=[...saved.pageEvidenceCache.values()].find(value=>value.pages[0]?.grounded)?.pages[0];
 assert.equal(page.objects.find(object=>object.objectId==='label-0').text,'原生文字 0');
});

test('media reads reconcile one revision change, retain original body orders, and skip retired quiz orders',async()=>{
 const {CoursewareSavedMedia}=await import('./domain.mjs');
 const sha256='d'.repeat(64),project={projectId:'lesson',source:{sha256},teachingRevision:'r2',pages:[
  {pageId:'body',actions:[{type:'speech',id:'body-speech',text:'Body'}]},
  {pageId:'quiz',actions:[{type:'speech',id:'quiz-speech',text:'Quiz'}]},
 ]};
 const queried=[];
 const host={call:async(method,args)=>{
  if(method==='session.get')return {session:{projectPath:'/fixture'}};
  if(method==='courseware.mediaCanvas.music.list')return {intents:[]};
  if(method==='courseware.tts.list')return {intents:project.pages.map(p=>({selection:{pageId:p.pageId,actionId:p.actions[0].id,intentId:p.pageId},phase:'submitted'}))};
  assert.equal(method,'courseware.tts.get');queried.push(args.intentId);return {intent:{sourceSha256:sha256,request:{input:'Body'}}};
 }};
 let reads=0,alwaysStale=false,retarget=false;
 const saved={execute:async()=>({projectId:retarget&&reads>0?'other':project.projectId,teachingRevision:++reads===1||alwaysStale?'r1':'r2',
   sourceSha256:sha256,pages:[{pageNumber:1},{pageNumber:2,independentAssessment:true}]}),
   withSaved:async(_s,_dispatch,operation)=>operation({project,host,check:async()=>{}})};
 const media=new CoursewareSavedMedia(saved,{getCoursewarePrincipal:()=>({key:'principal',assertCurrent(){}})});
 const context=()=>media.execute('session','courseware_media_context',{},()=>true);
 const result=await context();assert.equal(reads,2);assert.deepEqual(queried,['body']);
 assert.deepEqual(result.jobs.map(j=>j.intentId),['body']);
 reads=0;alwaysStale=true;await assert.rejects(context(),/版本再次改变/);assert.equal(reads,2);
 reads=0;retarget=true;await assert.rejects(context(),/目标已改变/);assert.equal(reads,2);
 assert.deepEqual(queried,['body']);
});
