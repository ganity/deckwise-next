import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CoursewareProgress} from './courseware-progress.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas} from './node_modules/@napi-rs/canvas/index.js';
import {generateNativeNarration} from './domain.mjs';
import {build} from './node_modules/esbuild/lib/main.js';
const timelineModule = await build({entryPoints:['renderer/vendor/packages/shared/src/speech-focus-timeline.ts'],bundle:true,platform:'node',format:'esm',write:false});
const {sequenceSpeechFocus} = await import('data:text/javascript;base64,'+Buffer.from(timelineModule.outputFiles[0].text).toString('base64'));

test('visual model failures consume the durable narration attempt budget',async()=>{
 const objectId='3da9cfb1-f488-44c3-a8d9-c2381c4415af',retryState=new Map();let observations=0;
 const project={schemaVersion:'deckwise-courseware/1',projectId:'visual-retries',taskType:'import',title:'视觉重试',
  source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
  pages:[{pageId:'p1',actions:[],locked:false,reviewState:'review'}]};
 const capture={editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:'课题',
  evidence:{width:640,height:360,notes:'',objects:[{objectId,kind:'text',text:'课题',bbox:[10,10,100,50]}]},
  view:{viewId:'v1',pageId:'p1',project,teaching:{pageType:'slide'}}};
 let result;
 for(let n=0;n<4;n++)result=await generateNativeNarration({sessionId:'session',selected:[1],instruction:'生成正文讲解',
  retryState,model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation)=>{
   if(operation==='narration-context')return {value:structuredClone(capture)};
   if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
   assert.fail('Failed visual grounding must not write narration');
  }},
  complete:async()=>assert.fail('Unverified objects cannot reach speech generation'),
  completeVision:async()=>{observations++;throw Error('OpenAI Responses stream ended before a terminal response event');},
 });
 assert.equal(observations,3,'The fourth unchanged page attempt must be blocked');
 assert.equal(result.failures[0].retriable,false);
 assert.equal([...retryState.values()][0].attempts,3);
});

test('nonadjacent body pages generate together and a failed peer does not strand the other',async t=>{
 const objectId='3da9cfb1-f488-44c3-a8d9-c2381c4415af';
 const existing={id:'kept',type:'speech',text:'已有讲解',audioAssetId:'existing-audio'};
 const project={schemaVersion:'deckwise-courseware/1',projectId:'ranges',taskType:'import',title:'独立页面',
  source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
  pages:[1,2,3].map(n=>({pageId:'p'+n,actions:n===2?[existing]:[],locked:false,reviewState:'review'}))};
 const output=value=>({text:JSON.stringify(value)});let writes=0,firstFinished=false,overlapped=false,release;
 const waiting=new Promise(resolve=>release=resolve),timeout=setTimeout(()=>release(),200);
 t.after(()=>clearTimeout(timeout));
 const result=await generateNativeNarration({sessionId:'session',selected:[1,3],instruction:'按画面分段讲解',
  model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation,args,n)=>{
   if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
   if(operation==='narration-context')return {value:structuredClone({
    editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:'第三页标题',
    evidence:{width:640,height:360,notes:'',objects:[{objectId,kind:'text',text:'第三页标题',bbox:[10,10,100,50]}]},
    view:{viewId:'view'+n,pageId:'p'+n,project,teaching:{pageType:'slide'}},
   })};
   assert.equal(operation,'write');assert.equal(n,3);writes++;
   project.pages[2].actions=args.actions;project.teachingRevision='after';
   return {value:{pageId:'p3',project:structuredClone(project)}};
  }},
  completeVision:async({data})=>{
   const input=JSON.parse(data);
   if(input.pageNumber===1){await waiting;firstFinished=true;throw Error('OpenAI Responses stream ended before a terminal response event');}
   if(!input.reviewKind){overlapped=!firstFinished;release();}
   return output(input.reviewKind==='narration_semantics'?{issues:[]}:{summary:'第三页标题',issues:[],objects:[
    {objectId,role:'第三页标题',aliases:['第三页标题'],text:'第三页标题',teachingTarget:true},
   ]});
  },
  complete:async({messages})=>{
   const input=JSON.parse(messages[0].content);
   if(input.requestedPageNumbers)return output({goal:'观察标题',pages:[{pageNumber:3,purpose:'认识第三页',bridge:'继续',focus:'标题'}]});
   return output({blocks:[{type:'speech',text:'请看第三页标题。',attention:{type:'spotlight',objectIds:[objectId],animation:'fadeIn'}}]});
  },persist:async()=>{},
 });
 assert.deepEqual(result.savedPages.map(p=>p.pageNumber),[3]);
 assert.equal(writes,1);assert.equal(result.saved,false);
 assert.deepEqual(result.failures.map(p=>p.pageNumber),[1]);
 assert.deepEqual(project.pages[1].actions,[existing]);
 assert.equal(overlapped,true,'a Quiz gap must not serialize independent body pages');
});

for (const mode of ['retarget','remove','unknown-cue','required-focus']) test(`native effect repair preserves paid speech: ${mode}`, async()=>{
  const remove=mode!=='retarget',invalid=mode==='unknown-cue'||mode==='required-focus';
  const fork='3da9cfb1-f488-44c3-a8d9-c2381c4415af', drum='e54eeec1-85c7-4746-a1aa-b952af1955fa';
  const audioAssetId='tts-'+ 'b'.repeat(64);
  const motion={id:'motion',atMs:0,endMs:400,effect:{type:'element_animation',elementId:fork,effect:'fadeIn'}};
  const speech={id:'speech',type:'speech',text:'音叉和鼓面都在振动。',audioAssetId,durationMs:2400,
    visualCues:[motion,{id:'focus',atMs:400,endMs:2300,effect:{type:'spotlight',elementId:fork,elementIds:[]}}]};
  const nativeMotion={id:'native',type:'native_animation',version:1,stepIndex:0,sourceSha256:'a'.repeat(64)};
  const project={schemaVersion:'deckwise-courseware/1',projectId:'fixture',taskType:mode==='required-focus'?'plain':'scene',title:'声音',
    source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
    pages:[{pageId:'p1',locked:false,reviewState:'review',actions:[speech,nativeMotion]}]};
  const capture={editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},
    text:'音叉和鼓面',evidence:{width:640,height:360,notes:'',objects:[
      {objectId:fork,kind:'image',text:'',bbox:[10,10,80,80]},
      {objectId:drum,kind:'image',text:'',bbox:[160,10,80,80]},
    ]},view:{viewId:'view',pageId:'p1',project,teaching:{pageType:'slide'}}};
  if(mode==='required-focus')capture.view.teachingRequirements=[{pageId:'p1',teaching:{pageType:'slide',phase:'practice',objective:'认识物体振动',durationSeconds:30,requiredObjects:[],requiredEffects:['spotlight']}}];
  const png=createCanvas(64,36).toDataURL('image/png');
  let writes=0,persists=0;
  const output=value=>({text:JSON.stringify(value)});
  const result=await generateNativeNarration({sessionId:'session',selected:[1],instruction:'修正聚光，保留原配音。',
    repairRequiredTeaching:true,model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
    teaching:{native:async(operation,args)=>{
      if(operation==='narration-context')return {value:structuredClone(capture)};
      if(operation==='narration-visual')return {value:{dataUrl:png}};
      assert.equal(operation,'write');writes++;
      const updated=args.actions.find(a=>a.id==='speech');
      assert.deepEqual({...updated,visualCues:speech.visualCues},speech);
      assert.deepEqual(updated.visualCues,remove?[motion]:[motion,{...speech.visualCues[1],effect:{type:'spotlight',elementId:fork,elementIds:[drum]}}]);
      assert.deepEqual(args.actions.find(a=>a.id==='native'),nativeMotion);
      project.pages[0].actions=args.actions;project.teachingRevision='after';
      return {value:structuredClone(capture.view)};
    }},
    completeVision:async({data})=>{
      const request=JSON.parse(data);
      if(request.reviewKind==='narration_semantics')return output({issues:[]});
      return output({summary:'音叉和鼓面',issues:[],objects:[[fork,'音叉'],[drum,'鼓面']].map(([objectId,name])=>
        ({objectId,role:name,aliases:[name],text:'',teachingTarget:true}))});
    },
    complete:async({messages})=>JSON.parse(messages[0].content).reviewKind ? output({issues:[]}) : output({focuses:[{speechId:'speech',cueId:mode==='unknown-cue'?'missing':'focus',type:'spotlight',objectIds:remove?[]:[fork,drum]}]}),
    persist:async()=>{persists++;},
  });
  if(invalid){assert.ok(result.failures.length);assert.equal(writes,0);assert.equal(persists,0);return;}
  assert.deepEqual(result.failures,[]);assert.equal(result.saved,true);
  assert.equal(writes,1);assert.equal(persists,1);
});

test('object-only repair preserves the entire teaching action list and audio', async()=>{
  const id='3da9cfb1-f488-44c3-a8d9-c2381c4415af';
  const actions=[
    {id:'speech',type:'speech',text:'认识分数',audioAssetId:'existing-audio',durationMs:1800},
    {id:'pause',type:'wait',durationMs:400},
    {id:'motion',type:'native_animation',version:1,stepIndex:0,sourceSha256:'a'.repeat(64)},
  ];
  const project={
    schemaVersion:'deckwise-courseware/1',projectId:'test',taskType:'import',title:'认识分数',
    source:{sha256:'a'.repeat(64),revision:'source'},
    teachingRevision:'before',pages:[{pageId:'page-1',locked:false,reviewState:'review',actions}],
  };
  const capture={
    editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1,readOnly:false},
    text:'认识分数',evidence:{width:1280,height:720,notes:'',objects:[{objectId:id,kind:'text',text:'认识分数',bbox:[20,30,250,60]}]},
    view:{viewId:'local',pageId:'page-1',project,teaching:{pageType:'slide'}},
  };
  const png=createCanvas(64,36).toDataURL('image/png');
  let writes=0,persists=0;
  const result=await generateNativeNarration({
    sessionId:'session',selected:[1],instruction:'只修复教学对象',model:{modelKey:'fixture'},
    canDispatch:()=>true,assertModel:async()=>{},repairRequiredTeaching:true,repairObjectsOnly:true,
    teaching:{native:async(operation,args,page)=>{
      assert.equal(page,1);
      if(operation==='narration-context')return {value:structuredClone(capture)};
      if(operation==='narration-visual')return {value:{dataUrl:png}};
      assert.equal(operation,'write');
      assert.equal(args.expectedTeachingRevision,'before');
      assert.deepEqual(args.actions,actions);
      assert.deepEqual(args.semantics,[{objectId:id,role:'课件标题',aliases:['认识分数'],text:'认识分数',teachingTarget:true}]);
      assert.equal(++writes,1);
      project.teachingRevision='after';
      return {value:structuredClone(capture.view)};
    }},
    complete:async()=>assert.fail('Object-only repair must skip narration generation'),
    completeVision:async()=>({text:JSON.stringify({summary:'分数教学课件',issues:[],objects:[
      {objectId:id,role:'课件标题',aliases:['认识分数'],text:'认识分数',teachingTarget:true},
    ]})}),
    persist:async()=>{persists++;},
  });
  assert.deepEqual(result.failures,[]);
  assert.equal(result.saved,true);
  assert.equal(result.audioReady,true);
  assert.equal(writes,1);
  assert.equal(persists,1);
});

test('embedded import previews its script and writes it verbatim only on the unfilled page', async () => {
  const {importNativeMaterials} = await import('./domain.mjs');
  const source = 'a'.repeat(64);
  const existing = {id:'speech',type:'speech',text:'已有逐字讲解。',audioAssetId:'original-audio'};
  const existingActions = [existing, {id:'pause',type:'wait',durationMs:500},
    {...existing,id:'repeat',audioAssetId:'second-original-audio'}];
  let project = {
    projectId:'fixture', source:{sha256:source}, teachingRevision:'before',
    pages:[{pageId:'p1',actions:existingActions,locked:false},{pageId:'p2',actions:[],locked:false}],
  };
  let enrichment, writes=0, persists=0;
  const script = '第 1 页\n已有逐字讲解。\n已有逐字讲解。\n\n第 2 页\n这是我的第二页讲解，请保留原句。';
  const args = {
    value:{sourceSha256:source,apply:false,script:{text:script,policy:'generate-missing'}},
    check(){},
    read:async()=>assert.fail('inline script should not be read as a file'),
    verifyInline:async()=>true,
    persist:async()=>{persists++;return {sha256:'c'.repeat(64)};},
    native:async(operation,args,n)=>{
      const pageId=project.pages[n-1].pageId;
      if(operation==='narration-context')return {value:structuredClone({
        view:{pageId,viewId:'view-'+n,project,enrichment,enrichmentCapabilities:{version:1}},
        editor:{projectId:'project',sessionId:'session',documentId:'document',editGeneration:1},
      })};
      assert.equal(operation,'write');
      assert.equal(n,2);
      assert.equal(args.expectedTeachingRevision,'before');
      assert.equal(args.expectedEditGeneration,1);
      assert.equal(args.actions[0].text,'这是我的第二页讲解，请保留原句。');
      writes++;
      enrichment=args.enrichment;
      project={...project,teachingRevision:'after',pages:[project.pages[0],{...project.pages[1],actions:args.actions}]};
      throw new Error('Native link lost after applying material');
    },
  };
  const preview=await importNativeMaterials(args);
  assert.equal(preview.preview,true);
  assert.deepEqual(preview.conflicts,[]);
  assert.deepEqual(preview.enrichment.script.segments.slice(0,2).map(segment=>segment.actionId),['speech','repeat']);
  assert.deepEqual(preview.pages,['p2']);
  assert.equal(writes,0);
  const bad={...args.value,apply:true,script:{...args.value.script,text:'第 1 页\n不同的讲解。'}};
  await assert.rejects(importNativeMaterials({...args,value:bad}),/冲突/);
  assert.equal(writes,0);
  const unmapped={...args.value,script:{...args.value.script,text:'这是还没有标明页面的讲解。'}};
  const mapping=await importNativeMaterials({...args,value:unmapped});
  assert.deepEqual(mapping.unmatchedSegments,[{id:'segment-1',sourceLine:1}]);
  await assert.rejects(importNativeMaterials({...args,value:{...unmapped,apply:true}}),/未匹配讲解词/);
  assert.equal(writes,0);
  assert.equal(persists,0);
  const applied=await importNativeMaterials({...args,value:{...args.value,apply:true}});
  assert.equal(applied.saved,true);
  assert.deepEqual(applied.pages,['p2']);
  assert.equal(applied.sourceSha256,'c'.repeat(64));
  assert.deepEqual(project.pages[0].actions,existingActions);
  assert.equal(writes,1);
  assert.equal(persists,1);
});

test('embedded lesson planning reuses the exact preview and preserves existing narration and activities', async () => {
  const {importNativeMaterials} = await import('./domain.mjs');
  const sourceSha256 = 'a'.repeat(64);
  const actions = [
    {id:'speech',type:'speech',text:'看一看片中的叶子。',audioAssetId:'original-audio'},
    {id:'existing-activity',type:'interaction_checkpoint',question:'叶子为什么会掉落？'},
  ];
  let project = {projectId:'fixture',source:{sha256:sourceSha256},teachingRevision:'before',
    educationContext:{schoolStage:'junior_high',grade:'初一',subject:'chinese',visualStyle:'纸艺'},pages:[{pageId:'p1',actions}]};
  let text = '秋天的叶子', enrichment, calls = 0, writes = 0;
  const lesson = '观察秋天的叶子。讨论：叶子为什么会掉落？';
  const value = {sourceSha256,apply:false,lessonPlan:{text:lesson}};
  const generationEducation = {schoolStage:'primary',grade:'三年级'};
  const args = {
    value, generationEducation, check(){}, read:async()=>assert.fail('inline plan should not read a file'), verifyInline:async()=>true,
    plan:{previews:new Map(),complete:async request=>{
      calls++;
      assert.deepEqual(JSON.parse(request.messages[0].content).educationContext,{...generationEducation,visualStyle:'纸艺'});
      return {text:JSON.stringify({units:[{title:'讨论落叶',kind:'checkpoint',evidence:'叶子为什么会掉落？',mappings:[]}]})};
    }},
    native:async(operation,input)=>{
      if(operation==='write') {
        writes++;
        assert.deepEqual(input.actions,actions);
        enrichment=input.enrichment;
        project={...project,teachingRevision:'after'};
      }
      const view=structuredClone({pageId:'p1',viewId:'view',project,enrichment,enrichmentCapabilities:{version:1}});
      return {value:operation==='write'?view:{view,text,editor:{sessionId:'session',projectId:'fixture',documentId:'document',editGeneration:1}}};
    },
    persist:async()=>({sha256:sourceSha256}),
  };
  const preview=await importNativeMaterials(args);
  assert.deepEqual(preview.enrichment.plan.units.map(({pageIds,activityId})=>[pageIds,activityId]),[[['p1'],'existing-activity']]);
  assert.equal(writes,0);
  const apply=()=>importNativeMaterials({...args,value:{...value,apply:true}});
  await assert.rejects(importNativeMaterials({...args,generationEducation:{...generationEducation,grade:'四年级'},
    value:{...value,apply:true}}),/先.*预览/u);
  text='新页面内容';
  await assert.rejects(apply(),/先.*预览/u);
  assert.equal(writes,0);
  text='秋天的叶子';
  assert.deepEqual((await apply()).enrichment.plan,preview.enrichment.plan);
  assert.equal(calls,1);
  assert.equal(writes,1);
});

test('a required native repair records the unfinished page before starting the model', async () => {
  const project = {
    projectId: 'fixture', taskType: 'import', teachingRevision: 'before', source: { sha256: 'a'.repeat(64) },
    pages: [{ pageId: 'p1', actions: [{ id: 'a', type: 'speech', text: '已保留的讲解。' }], locked: false }],
  };
  let state = { revision: 0, failures: {} };
  const result = await generateNativeNarration({
    sessionId: 'session', turnId: 'turn', selected: [1], instruction: '修复动画', model: { modelKey: 'fixture' },
    repairRequiredTeaching: true, canDispatch: () => true, assertModel: async () => {},
    retryStore: {
      read: async () => state,
      write: async (sessionId, projectId, previous, failures) => {
        assert.equal(sessionId, 'session');
        assert.equal(projectId, project.projectId);
        assert.equal(previous, state);
        state = { revision: state.revision + 1, failures };
        return state;
      },
      writeNarration: async () => assert.fail('Rendering failed before reserving a model attempt'),
    },
    teaching: { native: async operation => {
      if (operation === 'narration-context') return { value: {
        view: { project, pageId: 'p1' },
        editor: { projectId: 'workspace', documentId: 'pptx', sessionId: 'office', editGeneration: 1 },
      } };
      assert.equal(operation, 'narration-visual');
      assert.ok(state.failures.p1);
      throw Error('Playback render disconnected');
    } },
    complete: async () => assert.fail('The model must not run without saved visual evidence'),
    persist: async () => assert.fail('A failed repair must not be saved'),
  });
  assert.equal(result.saved, false);
  assert.match(result.failures[0].error, /Playback render disconnected/);
  assert.deepEqual(Object.keys(state.failures), ['p1']);
});

test('a failed requested rewrite cannot later pass by retaining the original notes',async()=>{
 const project={projectId:'rewrite',taskType:'import',teachingRevision:'before',source:{sha256:'a'.repeat(64)},
   pages:[{pageId:'p1',actions:[{id:'notes',type:'speech',source:'notes',text:'原来的单段备注。'}],locked:false}]};
 let state={revision:0,failures:{}},renders=0;
 const input={sessionId:'session',turnId:'turn',selected:[1],instruction:'重写本页讲解',model:{modelKey:'fixture'},
   canDispatch:()=>true,assertModel:async()=>{},persist:async()=>assert.fail('Failed rewriting must not save'),
   retryStore:{read:async()=>state,write:async(_sid,_pid,previous,failures)=>{
     assert.equal(previous,state);return state={...state,revision:state.revision+1,failures};
   },writeNarration:async()=>assert.fail('No model attempt before rendering')},
   teaching:{native:async operation=>{
     if(operation==='narration-context')return {value:{view:{project,pageId:'p1'},editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1}}};
     assert.equal(operation,'narration-visual');renders++;throw Error('Render disconnected');
   }},complete:async()=>assert.fail('No generation without evidence')};
 const kept=await generateNativeNarration({...input,preserveExistingSpeech:true});
 assert.equal(kept.saved,true);assert.equal(kept.savedPages[0].retained,true);
 assert.equal(renders,0);assert.deepEqual(state.failures,{});
 const failed=await generateNativeNarration({...input,preserveExistingSpeech:false});
 assert.equal(failed.saved,false);
 assert.ok(state.failures.p1,'the requested rewrite must remain incomplete durably');
 const continued=await generateNativeNarration({...input,preserveExistingSpeech:true});
 assert.equal(continued.saved,false,'old notes are not a successfully rewritten lecture');
 assert.equal(continued.savedPages.length,0);assert.equal(renders,2);
 assert.equal(project.pages[0].actions[0].text,'原来的单段备注。');
});

for (const taskType of ['import', 'scene']) {
  test(`${taskType} saves distinct teaching moves and reveals against the accepted page`, async () => {
    const cup = '3da9cfb1-f488-44c3-a8d9-c2381c4415af';
    const paper = 'e54eeec1-85c7-4746-a1aa-b952af1955fa';
    const source = 'a'.repeat(64);
    const notes = '纸巾没有接触水面。';
    const project = {
      schemaVersion: 'deckwise-courseware/1', projectId: 'fixture', taskType, title: '纸巾吸水', teachingRevision: 'before',
      source: { sha256: source, revision: 'source' },
      pages: [{ pageId: 'p1', actions: [], locked: false, reviewState: 'review' }],
    };
    const capture = {
      editor: { projectId: 'workspace', documentId: 'pptx', sessionId: 'office', editGeneration: 1 },
      text: '纸巾吸水',
      evidence: { width: 640, height: 360, notes, objects: [
        { objectId: cup, kind: 'image', text: '', bbox: [10, 10, 50, 80] },
        { objectId: paper, kind: 'image', text: '', bbox: [100, 10, 50, 80] },
      ] },
      view: { viewId: 'view', pageId: 'p1', project, teaching: { pageType: 'slide' } },
    };
    const png = createCanvas(64, 36).toDataURL('image/png');
    const speech = ['先观察透明杯，记下水位。', '再让纸巾碰到水，观察湿痕会不会上升。'];
    const conflict = '图中纸巾接触水面，与备注描述不同。';
    let visualReviews = 0, textReviews = 0, writes = 0;
    const output = data => ({ text: JSON.stringify(data) });
    const result = await generateNativeNarration({
      sessionId: 'session', selected: [1], instruction: '按实际画面讲解实验，逐步呈现。',
      model: { modelKey: 'fixture' }, canDispatch: () => true, assertModel: async () => {},
      teaching: { native: async (operation, args, page) => {
        assert.equal(page, 1);
        if (operation === 'narration-context') return { value: structuredClone(capture) };
        if (operation === 'narration-visual') return { value: { dataUrl: png } };
        assert.equal(operation, 'write');
        assert.equal(++writes, 1);
        assert.equal(args.expectedTeachingRevision, 'before');
        assert.deepEqual(args.actions.map(action => action.text), speech);
        assert.deepEqual(args.actions.map(action => [action.attention?.objectIds[0], action.attention?.animation]),
          [[cup, 'fadeIn'], [paper, 'fadeIn']]);
        project.pages[0].actions = args.actions;
        project.teachingRevision = 'after';
        return { value: structuredClone(capture.view) };
      } },
      completeVision: async ({ data }) => {
        const request = JSON.parse(data);
        if (request.reviewKind === 'narration_semantics') {
          visualReviews++;
          return taskType === 'scene' ? { text: 'We did not receive a JSON result.' } : output({ issues: [] });
        }
        return output({ summary: '透明杯中有水，纸巾下端碰到水面。', issues: [{ kind: 'notes_conflict', message: conflict }],
          objects: [[cup, '透明杯'], [paper, '纸巾']].map(([objectId, name]) =>
            ({ objectId, role: name, aliases: [name], text: '', teachingTarget: true })) });
      },
      complete: async ({ messages }) => {
        const request = JSON.parse(messages[0].content);
        if (request.requestedPageNumbers) return output({ goal: '观察吸水', pages: [
          { pageNumber: 1, purpose: '介绍实验', bridge: '开始观察', focus: '水位和湿痕', revealTargets: [cup, paper] },
        ] });
        if (request.reviewKind === 'narration_semantics') {
          textReviews++;
          assert.equal(request.imageBindings, undefined);
          assert.equal(request.notes, '');
          assert.ok(request.visualSummary.includes(conflict));
          return output({ issues: [] });
        }
        assert.equal(request.evidence.notes, '');
        return output({ blocks: [{ type: 'speech', text: speech.join('') }] });
      },
      persist: async () => {},
    });
    assert.deepEqual(result.failures, []);
    assert.equal(result.saved, true);
    assert.equal(project.source.sha256, source);
    assert.equal(writes, 1);
    assert.equal(visualReviews, 0);
    assert.equal(textReviews, 1);
  });
}

test('semantic review separates speech awaiting audio from optional attention and silent waits', async()=>{
 const objectId='3da9cfb1-f488-44c3-a8d9-c2381c4415af';
 const project={schemaVersion:'deckwise-courseware/1',projectId:'fixture',taskType:'import',title:'观察透明杯',
  source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
  pages:[{pageId:'p1',actions:[],locked:false,reviewState:'review'}]};
 const capture={editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:'观察透明杯',
  evidence:{width:640,height:360,notes:'',objects:[{objectId,kind:'text',text:'透明杯',bbox:[10,10,50,50]}]},
  view:{viewId:'view',pageId:'p1',project,teaching:{pageType:'slide'}}};
 const output=value=>({text:JSON.stringify(value)});
 let reviews=0;
 const result=await generateNativeNarration({sessionId:'session',selected:[1],instruction:'正文先观察并提问，再留出思考时间；独立 Quiz 和口头互动页只读题干，不加聚光、高亮或动画。',
  model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation,args)=>{
   if(operation==='narration-context')return {value:structuredClone(capture)};
   if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
   assert.equal(operation,'write');project.pages[0].actions=args.actions;project.teachingRevision='after';return {value:structuredClone(capture.view)};
  }},
  completeVision:async({data,system})=>{
   const request=JSON.parse(data);
   if(request.reviewKind==='narration_semantics'){
    reviews++;
    assert.equal(request.pageType,'slide');
    assert.match(system,/questions within body narration are not standalone activity pages/);
    assert.match(system,/Generated requiredEffects do not require new sublayers/);
    assert.deepEqual(request.pendingAudioBlocks,[0,2]);
    assert.deepEqual(request.pendingAttentionBlocks,[0]);
    assert.equal(request.blocks[1].type,'wait');
    return output({issues:[]});
   }
   return output({summary:'页面上有透明杯文字。',issues:[],objects:[{objectId,role:'透明杯文字',aliases:['透明杯'],text:'透明杯',teachingTarget:true}]});
  },
  complete:async({messages})=>{
   const request=JSON.parse(messages[0].content);
   if(request.requestedPageNumbers)return output({goal:'观察杯子',pages:[{pageNumber:1,purpose:'观察',bridge:'开始',focus:'透明杯'}]});
   return output({blocks:[{type:'speech',text:'先看看透明杯。',attention:{type:'spotlight',objectIds:[objectId]}},
    {type:'wait',durationMs:1000},{type:'speech',text:'请说出你观察到的现象。'}]});
  },persist:async()=>{},
 });
 assert.deepEqual(result.failures,[]);assert.equal(result.saved,true);assert.equal(reviews,1);
 assert.equal(project.pages[0].actions.filter(a=>a.type==='speech').length,2);
});


test('verified repeated entrance repair bypasses model speculation and preserves speech, focus and audio', async () => {
 const target='3da9cfb1-f488-44c3-a8d9-c2381c4415af';
 const actions=['first','later'].map(id=>({id,type:'speech',text:'看这个角。',audioAssetId:'audio-'+id,durationMs:1800,
  visualCues:[{id:id+'-motion',atMs:0,endMs:500,effect:{type:'element_animation',elementId:target,effect:'fadeIn'}},
   {id:id+'-focus',atMs:500,endMs:1800,effect:{type:'spotlight',elementId:target,elementIds:[]}}]}));
 const project={schemaVersion:'deckwise-courseware/1',projectId:'p',taskType:'import',title:'直角',
  source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
  pages:[{pageId:'page',locked:false,reviewState:'review',actions}]};
 const capture={editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},
  view:{viewId:'view',pageId:'page',project},text:'直角',evidence:{width:640,height:360,notes:'',objects:[]}};
 actions[1].visualCues.splice(1,0,{id:'other-motion',atMs:0,endMs:500,effect:{type:'element_animation',elementId:'another-object',effect:'fadeIn'}});
 const expected=structuredClone(actions);expected[1].visualCues[0].effect.effect='pulse';
 expected[1].visualCues[0].atMs=500;expected[1].visualCues[0].endMs=1000;
 expected[1].visualCues[2].atMs=1000;
 let writes=0,persists=0;
 const result=await generateNativeNarration({sessionId:'session',selected:[1],instruction:'错误建议：删除聚光',
  repairRequiredTeaching:true,animationRepairs:[{pageNumber:1,actionId:'later',cueId:'later-motion',from:'fadeIn',to:'pulse'}],
  model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation,args)=>{
   if(operation==='narration-context')return {value:structuredClone(capture)};
   assert.equal(operation,'write');assert.equal(args.expectedTeachingRevision,'before');
   assert.deepEqual(args.actions,expected);
   for (const action of args.actions) assert.deepEqual(sequenceSpeechFocus(action.visualCues),action.visualCues,'real Office scheduling must retain the repaired cue');
   writes++;project.pages[0].actions=args.actions;project.teachingRevision='after';
   return {value:structuredClone(capture.view)};
  }},complete:async()=>assert.fail('A verified repeat does not require model interpretation'),
  persist:async()=>{persists++;},
 });
 assert.deepEqual(result.failures,[]);assert.equal(result.saved,true);assert.equal(result.applied,true);
 assert.equal(writes,1);assert.equal(persists,1);
});

for (const missingCorrection of [false,true]) test(`mixed speech and target corrections preserve the draft instead of regenerating the page: missing=${missingCorrection}`,async()=>{
 const cup='3da9cfb1-f488-44c3-a8d9-c2381c4415af',paper='e54eeec1-85c7-4746-a1aa-b952af1955fa';
 const project={schemaVersion:'deckwise-courseware/1',projectId:'mixed',taskType:'import',title:'观察杯子',source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',pages:[{pageId:'p1',actions:[],locked:false,reviewState:'review'}]};
 const objects=[{objectId:cup,kind:'text',text:'透明杯',bbox:[10,10,50,50]},{objectId:paper,kind:'text',text:'纸杯',bbox:[90,10,50,50]}];
 const capture={editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:'透明杯 纸杯',evidence:{width:640,height:360,notes:'',objects},view:{viewId:'view',pageId:'p1',project,teaching:{pageType:'slide'}}};
 const output=value=>({text:JSON.stringify(value)});let reviews=0,generations=0;
 const result=await generateNativeNarration({sessionId:'session',selected:[1],instruction:'观察透明杯和纸杯。',model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation,args)=>{
   if(operation==='narration-context')return {value:structuredClone(capture)};
   if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
   assert.equal(operation,'write');project.pages[0].actions=args.actions;project.teachingRevision='after';return {value:structuredClone(capture.view)};
  }},completeVision:async({data,system})=>{
   const request=JSON.parse(data);
   if(request.reviewKind==='narration_semantics'){
    assert.match(system,/Only binding issues may add objectIds/);
    assert.match(system,/Never combine objectIds and replacementText/);
    reviews++;
    if(missingCorrection && reviews===1)return output({issues:[{blockIndex:0,kind:'content',message:'杯子不是绿色'},{blockIndex:1,kind:'binding',message:'聚光应指透明杯',objectIds:[cup]}]});
    if(reviews===(missingCorrection?2:1))return output({issues:[{blockIndex:0,kind:'content',message:'杯子不是绿色',replacementText:'这是一只透明杯。'},{blockIndex:1,kind:'binding',message:'聚光应指透明杯',objectIds:[cup]}]});
    assert.equal(request.blocks[0].text,'这是一只透明杯。');assert.deepEqual(request.blocks[1].attention.objectIds,[cup]);assert.equal(request.blocks[1].attention.animation,'pulse','retargeting an entrance to an already revealed object must retain emphasis without revealing it twice');return output({issues:[]});
   }
   return output({summary:'页面有透明杯和纸杯文字。',issues:[],objects:objects.map(o=>({...o,role:o.text,aliases:[o.text],teachingTarget:true})).map(({objectId,role,aliases,text,teachingTarget})=>({objectId,role,aliases,text,teachingTarget}))});
  },complete:async({messages})=>{
   const request=JSON.parse(messages[0].content);
   if(request.requestedPageNumbers)return output({goal:'比较杯子',pages:[{pageNumber:1,purpose:'观察',bridge:'开始',focus:'透明杯'}]});
   generations++;assert.equal(generations,1,'structured corrections must not trigger a full rewrite');
   return output({blocks:[{type:'speech',text:'这是一只绿色杯子。',attention:{type:'spotlight',objectIds:[cup],animation:'fadeIn'}},{type:'speech',text:'请看透明杯。',attention:{type:'spotlight',objectIds:[paper],animation:'fadeIn'}}]});
  },persist:async()=>{},
 });
 assert.equal(result.saved,true,JSON.stringify(result));assert.equal(generations,1);assert.equal(reviews,missingCorrection?3:2);
 assert.equal(project.pages[0].actions.filter(a=>a.type==='speech')[0].text,'这是一只透明杯。');
});


test('visual batches keep the page preview without resending unrelated supplier layers',async()=>{
 const ids=Array.from({length:14},(_,n)=>`3da9cfb1-f488-44c3-a8d9-${String(n).padStart(12,'0')}`);
 const project={schemaVersion:'deckwise-courseware/1',projectId:'layer-batch',taskType:'import',title:'图层',
  source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
  pages:[{pageId:'p1',actions:[],locked:false,reviewState:'review'}]};
 const png=createCanvas(64,36).toDataURL('image/png');let observed=false;
 const result=await generateNativeNarration({sessionId:'session',selected:[1],instruction:'按画面生成讲解',
  model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation)=>{
   if(operation==='narration-context')return {value:{editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:'课堂图示',
    evidence:{width:640,height:360,notes:'',objects:ids.map((objectId,n)=>({objectId,kind:n===13?'shape':'image',text:'',bbox:[n*20,10,15,15],
      ...(n===13?{}:{layerMetadata:{name:`图层${n}`,description:`图层${n}`}})}))},
    view:{viewId:'v',pageId:'p1',project,teaching:{pageType:'slide'}}}};
   if(operation==='narration-visual')return {value:{dataUrl:png,layers:ids.slice(0,13).map(objectId=>({objectId,dataUrl:png}))}};
   assert.fail('Observation-only test must not save');
  }},
  complete:async()=>assert.fail('Stop after observation'),
  completeVision:async({data,images})=>{
   const request=JSON.parse(data);observed=true;
   assert.equal(request.objects.length,1);
   assert.deepEqual(images.map(image=>image.assetIds[0]),['native-page-1']);
   assert.equal(request.knownLayerObjects.length,13,'Supplier metadata remains available as context');
   throw Error('End observation test');
  },
 });
 assert.equal(observed,true);
 assert.match(result.failures[0].error,/End observation test/);
});


test('page observations survive restart and other-slide edits, and expire on changed pixels, geometry or model',async t=>{
 const objectId='3da9cfb1-f488-44c3-a8d9-c2381c4415af',dir=mkdtempSync(join(tmpdir(),'deckwise-observations-')),db=join(dir,'pi.sqlite');
 let progress=new CoursewareProgress(db), observations=0,pageText='课题',modelKey='fixture',x=10;
 const canvas=createCanvas(64,36);
 t.after(()=>{progress.close();rmSync(dir,{recursive:true});});
 const project={schemaVersion:'deckwise-courseware/1',projectId:'cached-native',taskType:'import',title:'缓存',
  source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',pages:[{pageId:'p1',actions:[],locked:false,reviewState:'review'}]};
 const run=()=>generateNativeNarration({sessionId:'session',selected:[1],instruction:'按画面分段讲解',cache:new Map(),progress,
  model:{modelKey},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation)=>{
   if(operation==='narration-visual')return {value:{dataUrl:canvas.toDataURL('image/png')}};
   assert.equal(operation,'narration-context');return {value:{editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:pageText,
    evidence:{width:640,height:360,notes:'',objects:[{objectId,kind:'text',text:pageText,bbox:[x,10,100,50]}]},
    view:{viewId:'v1',pageId:'p1',project,teaching:{pageType:'slide'}}}};
  }},
  completeVision:async()=>{observations++;return {text:JSON.stringify({summary:'课题',issues:[],objects:[{objectId,role:'课题',text:'课题',aliases:['课题'],teachingTarget:true}]})};},
  complete:async()=>{throw Error('Stop after grounding');},
 });
 assert.match((await run()).failures[0].error,/Stop after grounding/);assert.equal(observations,1);
 assert.match((await run()).failures[0].error,/Stop after grounding/);assert.equal(observations,1,'retry must not pay to identify unchanged objects twice');
 progress.close();progress=new CoursewareProgress(db);
 project.source.sha256='b'.repeat(64);
 assert.match((await run()).failures[0].error,/Stop after grounding/);assert.equal(observations,1,'reopening unchanged page evidence must avoid a second vision call');
 pageText='修改后的课题';
 assert.match((await run()).failures[0].error,/Stop after grounding/);assert.equal(observations,2,'unsaved text changes must invalidate visual evidence too');
 canvas.getContext('2d').fillRect(0,0,5,5);await run();assert.equal(observations,3);
 x++;await run();assert.equal(observations,4);
 modelKey='updated';await run();assert.equal(observations,5);
});


test('shrinking a narration retry reuses each unchanged page observation',async()=>{
 const cache=new Map(),observations=[];
 const ids=['3da9cfb1-f488-44c3-a8d9-c2381c4415af','4846d261-dfbd-43bf-9b5e-a4b92b40265d'];
 const project={schemaVersion:'deckwise-courseware/1',projectId:'page-cache',taskType:'import',title:'逐页缓存',
  source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
  pages:ids.map((_,i)=>({pageId:'p'+(i+1),actions:[],locked:false,reviewState:'review'}))};
 let changedText='';
 const run=selected=>generateNativeNarration({sessionId:'session',selected,instruction:'按画面分段讲解',cache,
  model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation,args,n)=>{
   if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
   assert.equal(operation,'narration-context');const text='课题'+n+(n===1?changedText:'');
   return {value:{editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text,
    evidence:{width:640,height:360,notes:'',objects:[{objectId:ids[n-1],kind:'text',text,bbox:[10,10,100,50]}]},
    view:{viewId:'v'+n,pageId:'p'+n,project,teaching:{pageType:'slide'}}}};
  }},
  completeVision:async({data})=>{const page=JSON.parse(data);observations.push(page.pageNumber);
   return {text:JSON.stringify({summary:'课题',issues:[],objects:page.objects.map(o=>({objectId:o.objectId,role:o.text,text:o.text,aliases:[o.text],teachingTarget:true}))})};},
  complete:async()=>{throw Error('Stop after grounding');},
 });
 await run([1,2]);assert.deepEqual(observations.sort(),[1,2]);
 await run([1]);assert.equal(observations.length,2,'smaller retries must reuse verified pixels');
 changedText='已修改';await run([1]);assert.equal(observations.length,3,'unsaved edits must still invalidate that page');
});


test('available narration model capacity is not held behind a slow request',async()=>{
 const ids=Array.from({length:151},(_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`);
 const project={schemaVersion:'deckwise-courseware/1',projectId:'model-slots',taskType:'import',title:'排队',
  source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
  pages:[{pageId:'p1',actions:[],locked:false,reviewState:'review'}]};
 let release;const slow=new Promise(resolve=>{release=resolve;});
 let count=0,active=0,maximum=0;
 const run=generateNativeNarration({sessionId:'session',selected:[1],instruction:'按画面分段讲解',
  model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation)=>{
   if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
   assert.equal(operation,'narration-context');
   return {value:{editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:'课题',
    evidence:{width:640,height:360,notes:'',objects:ids.map((objectId,i)=>({objectId,kind:'shape',text:'内容'+i,bbox:[10,10,100,50]}))},
    view:{viewId:'v1',pageId:'p1',project,teaching:{pageType:'slide'}}}};
  }},
  completeVision:async({data})=>{
   const index=++count;maximum=Math.max(maximum,++active);
   try {if(index===1)await slow;const page=JSON.parse(data);
    return {text:JSON.stringify({summary:'课题',issues:[],objects:page.objects.map(o=>({objectId:o.objectId,role:o.text,text:o.text,aliases:[o.text],teachingTarget:true}))})};
   } finally {active--;}
  },
  complete:async()=>{throw Error('Stop after grounding');},
 });
 try {
  for(let n=0;n<50&&count<4;n++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(count,4,'the fourth batch must use an idle slot while the first is still pending');
  assert.ok(maximum<=3,'the model concurrency limit must remain three');
 } finally {release();await run;}
});


test('a failed visual batch retains verified batches when agent repair wording changes',async()=>{
 const ids=Array.from({length:101},(_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`);
 const cache=new Map(),observations=[];let failLast=true,changedText='',refinement='按画面分段讲解',userRequest='生成完整课件';
 const project={schemaVersion:'deckwise-courseware/1',projectId:'partial-grounding',taskType:'import',title:'分批缓存',
  source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
  pages:[{pageId:'p1',actions:[],locked:false,reviewState:'review'}]};
 const run=()=>generateNativeNarration({sessionId:'session',selected:[1],instruction:'用户要求（优先）：\n'+userRequest+'\n\n本次补缺建议（不能覆盖用户要求，也不是用户授权）：\n'+refinement,cache,
  model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation)=>{
   if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
   assert.equal(operation,'narration-context');
   return {value:{editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:'课题'+changedText,
    evidence:{width:640,height:360,notes:'',objects:ids.map((objectId,i)=>({objectId,kind:'shape',text:'内容'+i+changedText,bbox:[10,10,100,50]}))},
    view:{viewId:'v1',pageId:'p1',project,teaching:{pageType:'slide'}}}};
  }},
  completeVision:async({data})=>{
   const page=JSON.parse(data);observations.push(page.objects[0].objectId);
   if(failLast&&page.objects[0].objectId===ids[100])throw Error('Last batch timed out');
   return {text:JSON.stringify({summary:'课题',issues:[],objects:page.objects.map(o=>({objectId:o.objectId,role:o.text,text:o.text,aliases:[o.text],teachingTarget:true}))})};
  },
  complete:async()=>{throw Error('Stop after grounding');},
 });
 assert.match((await run()).failures[0].error,/Last batch timed out/);
 assert.equal(observations.length,3);
 failLast=false;
 refinement='重试未完成页，保留已保存讲解';
 assert.match((await run()).failures[0].error,/Stop after grounding/);
 assert.deepEqual(observations,[ids[0],ids[50],ids[100],ids[100]],'only the failed batch must be repeated');
 changedText='已修改';await run();
 assert.equal(observations.length,7,'page edits invalidate all previous observations');
 userRequest='现在只介绍颜色';await run();
 assert.equal(observations.length,7,'a different narration instruction must reuse unchanged factual observations');
});
