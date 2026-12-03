import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {copyFile,mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {get as httpGet} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {startServer} from './server.mjs';
import {root} from './core.mjs';
import {coursewareStatusSummary,parseGenerationScript,readNativeTeachingPackage,presentationPageCounts,readSceneCourseDraft} from './domain.mjs';
import {editTeachingPage} from './courseware-page-edit.mjs';

const script=[{pageNumber:1,segments:['观察圆的边。  半径是 1.25 米。','找一找角。']},{pageNumber:2,segments:['用手指画一个圆。']}];
test('script parser requires one nonempty section per consecutive body page',()=>{
 for(const input of ['没有页码','P1\nP2\n内容','P1\n内容\nP1\n重复','P1\n内容\nP3\n跳页',Array.from({length:31},(_,i)=>'P'+(i+1)+'\n内容').join('\n')])
  assert.throws(()=>parseGenerationScript(input));
});

test('Bun host picks and saves a script and reopens an adopted PPTX with Quiz and interaction between its two body pages',async t=>{
 const previous=process.env.DECKWISE_NEXT_MODEL_MODE;
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';
 const directory=await mkdtemp(join(root,'.tools/results/script-lesson-'));
 let picked;
 const app=await startServer({port:0,directory,pickFiles:async()=>picked?[picked]:[]});
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});
  if(previous===undefined)delete process.env.DECKWISE_NEXT_MODEL_MODE;else process.env.DECKWISE_NEXT_MODEL_MODE=previous;
 });
 const post=async(path,body)=>{
  const res=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const result=await res.json();if(!res.ok)throw Error(result.error);return result;
 };
 const pick=async()=>{
  const job=await post('/api/courseware/script/pick/start',{});
  for(let i=0;i<100;i++){const status=await post('/api/courseware/script/pick/status',job);if(!status.pending)return status;await delay(10);}
  throw Error('picker timed out');
 };
 assert.equal((await pick()).canceled,true);
 picked=join(directory,'讲解.md');
 await writeFile(picked,Buffer.from([255,254,252]));await assert.rejects(pick());
 await writeFile(picked,'\ufeffP1\r\n'+script[0].segments.join('\r\n')+'\r\n第 2 页\r\n'+script[1].segments[0]);
 assert.deepEqual(await pick(),{name:'讲解.md',pages:script});
 const create=options=>post('/api/session/create',{projectPath:directory,scriptPages:script,...options});
 const sessions=async()=>(await app.core.call('session.list')).sessions.length;
 const before=await sessions();
 for(const invalid of [{taskType:'import'},{taskType:'plain',storyFirst:true},{taskType:'scene',scriptPages:[]}])
  await assert.rejects(create(invalid),/逐页讲解词/);
 assert.equal(await sessions(),before);
 const creation={brief:'用操场上的影子开场。',scriptName:'讲解.md'};
 const {session:{id:scene,taskType}}=await create({taskType:'scene',creation});
 assert.equal(taskType,'scene');
 assert.deepEqual((await app.core.call('courseware.task.get',{sessionId:scene})).task.scriptPages,script);
 const workflowResponse=await fetch(app.url+'/api/workflow?id='+scene);
 assert.equal(workflowResponse.status,200);
 const creationDetails=(await workflowResponse.json()).task.creation;
 assert.equal(creationDetails.mode,'script');
 assert.equal(creationDetails.brief,creation.brief);
 assert.equal(creationDetails.scriptName,creation.scriptName);
 assert.equal(creationDetails.usesDefaultModel,true);
 const sceneFolder=join(directory,'.deckwise-ppt/scenes',scene);
 await mkdir(sceneFolder,{recursive:true});
 const scenePage={title:'Circle',visualIntent:'Observe the circle',narration:'Planning draft',visibleText:['Circle']};
 const scenePlan={title:'Circles',bodyPageLimit:2,pages:[scenePage]};
 const saveScenePlan=()=>writeFile(join(sceneFolder,'plan.json'),JSON.stringify(scenePlan));
 await saveScenePlan();
 await assert.rejects(readSceneCourseDraft(app.core,{sessionId:scene}),/exactly 2/);
 scenePlan.pages.push({...scenePage,title:'Trace'});
 await saveScenePlan();assert.equal((await readSceneCourseDraft(app.core,{sessionId:scene})).plan.pages.length,2);
 const {session:{id}}=await create({taskType:'plain',mode:'agent'});
 const {session:imported}=await post('/api/session/create',{projectPath:directory,taskType:'import'});
 const {session:conversation}=await post('/api/session/create',{projectPath:directory,conversationOnly:true});
 const bootstrap=await (await fetch(app.url+'/api/bootstrap')).json();
 const types=new Map(bootstrap.sessions.map(session=>[session.id,session.taskType]));
 assert.deepEqual([types.get(scene),types.get(id),types.get(imported.id),types.get(conversation.id)],['scene','plain','import',undefined]);
 const state=await app.agents.get(id);
 const reviewCounts=presentationPageCounts(async()=>({}),async({messages})=>{
  const {oralCheckpoints}=JSON.parse(messages[0].content);
  assert.deepEqual(oralCheckpoints,[{pageNumber:2,question:'Where can you find a circle?'}]);
  return {text:JSON.stringify({rules:[],missingClues:[]})};
 });
 state.workflow.checkPresentationCounts=(types,prompts)=>reviewCounts(id,[],types,prompts);
 const run=(name,args)=>state.workflow.execute(id,'courseware_'+name,args,()=>true);
 const projectPath='.deckwise-ppt/projects/circles',project=join(directory,projectPath);
 await mkdir(join(project,'svg_output'),{recursive:true});await mkdir(join(project,'notes'));
 const fixture=join(root,'fixtures/ordinary-courseware');
 const design=await readFile(join(fixture,'design_spec.md'),'utf8');
 const outline=design.slice(design.indexOf('#### Slide 01'),design.indexOf('## X.'));
 await writeFile(join(project,'design_spec.md'),design.replace('| Body | 28 |','| Body | 28 |\n| Assessment labels | 23.04 |').replace('## X.',outline.replace('01 - Circle','02 - Discuss circles')+outline.replace('01 - Circle','03 - Circle quiz')+outline.replace('01 - Circle','04 - Trace a circle')+'## X.'));
 const lock=await readFile(join(fixture,'spec_lock.md'),'utf8');
 await writeFile(join(project,'spec_lock.md'),lock.replace('- body: 28','- body: 28\n- assessment_labels: 23.04').replace('P01: anchor','P01: anchor\n- P02: breathing\n- P03: breathing\n- P04: anchor'));
 for(const file of ['01.svg','04.svg'])await copyFile(join(fixture,'svg_output/01_circle.svg'),join(project,'svg_output',file));
 await writeFile(join(project,'notes/total.md'),'# 01\n\nDraft notes.\n\n# 02\n\nDiscuss.\n\n# 03\n\nQuiz.\n\n# 04\n\nMore draft notes.\n');
 const teaching={pageType:'slide',phase:'explore',objective:'Identify a circle',durationSeconds:30,requiredObjects:[]};
 const pages=[{pageNumber:1,teaching},{pageNumber:2,teaching:{...teaching,pageType:'interactive',question:{text:'Where can you find a circle?',response:{kind:'discussion',options:[],answerIndices:[]}}}},{pageNumber:3,teaching:{...teaching,pageType:'quiz'},quiz:{type:'quiz',interactionMode:'classroom_instant_feedback',questions:[{id:'circle-q',type:'single',question:'Which shape has no corners?',options:[{value:'A',label:'Circle'},{value:'B',label:'Triangle'}],answer:['A']}]}},{pageNumber:4,teaching:{...teaching,requiredEffects:['spotlight','animation']}}];
 const plan={projectPath,canvas:{width:1280,height:720},pages};
 await assert.rejects(run('presentation_prepare',{...plan,pages:pages.slice(0,2)}),/exactly 2/);
 await run('presentation_prepare',plan);
 const scripts=join(root,'.tools/ppt-master/scripts');
 for(const [name,args] of [['svg_quality_checker.py',['--canonical-authoring','--stage','final','--json']],['total_md_split.py',[]],['finalize_svg.py',[]],['svg_to_pptx.py',[]]])
  await promisify(execFile)(process.env.DECKWISE_PYTHON??'python3',[join(scripts,name),project,...args],{timeout:120000});
 const exports=join(project,'exports'),path=join(exports,(await readdir(exports)).find(name=>name.endsWith('.pptx')));
 const adopted=await run('presentation_adopt',{path,sourceSha256:createHash('sha256').update(await readFile(path)).digest('hex')});
 const task=(await app.core.call('courseware.task.get',{sessionId:id})).task;
 assert.equal(task.generatedPath,adopted.path);
 const saved=await readNativeTeachingPackage(await readFile(task.generatedPath));
 assert.equal(saved.enrichment.script.policy,'preserve');
 assert.deepEqual(saved.enrichment.originalPages,[{pageNumber:1,pageId:'page-1'},{pageNumber:2,pageId:'page-4'}]);
 for(const [i,n] of [0,3].entries()){
  assert.deepEqual(saved.pages[n].actions.map(a=>[a.id,a.source,a.text]),script[i].segments.map((text,j)=>['script-'+(i+1)+'-'+(j+1),'external',text]));
 }
 assert.ok(saved.pages[1].actions.some(a=>a.type==='interaction_checkpoint'));
 assert.deepEqual(saved.assessments['page-3'].questions, pages[2].quiz.questions);
 const reopened=await state.classroom.open({sessionId:id});
 const quiz=reopened.classroom.scenes[2];
 assert.equal(quiz.type,'quiz');
 assert.equal(quiz.content.interactionMode,'classroom_instant_feedback');
 assert.deepEqual(quiz.content.questions[0].answer,['A']);
 assert.ok(quiz.actions.some(action=>action.type==='speech'&&action.text.includes('Which shape has no corners?')));
 assert.ok(reopened.classroom.scenes[1].actions.some(action=>action.type==='interaction_checkpoint'));
 const narration=await run('narration_context',{pageNumbers:[1,4]});
 const missingEffects=context=>coursewareStatusSummary(context).completion.issues.filter(issue=>issue.code==='EFFECT_MISSING');
 assert.deepEqual(missingEffects(narration).map(issue=>[issue.pageNumber,issue.requiredEffect,issue.observedEffects]),
  [[4,'spotlight',[]],[4,'animation',[]]]);
 assert.equal(narration.embeddedTeaching,true);
 assert.deepEqual(narration.pages.map(p=>p.speeches.map(s=>s.text)),script.map(p=>p.segments));
 if(process.env.DECKWISE_TEST_BROWSER_EXECUTABLE){
  const {chromium}=await import('playwright-core');
  const browser=await chromium.launch({executablePath:process.env.DECKWISE_TEST_BROWSER_EXECUTABLE,headless:true});
  const surfaces=new Map();
  const updateSurfaces=async()=>{
   const {urls}=await new Promise((resolve,reject)=>{
    httpGet(app.url+'/api/desktop/office-surfaces',async response=>{
     try{
      assert.equal(response.statusCode,200);
      const chunks=[];
      for await(const chunk of response)chunks.push(chunk);
      resolve(JSON.parse(Buffer.concat(chunks)));
     }catch(error){reject(error);}
    }).on('error',reject);
   });
   for(const url of urls){
    if(surfaces.has(url))continue;
    const tab=browser.newPage();
    surfaces.set(url,tab);
    await (await tab).goto(url);
   }
   for(const [url,tab] of surfaces){
    if(urls.includes(url))continue;
    surfaces.delete(url);
    await (await tab).close();
   }
  };
  let pendingSurfaces;
  const heartbeat=setInterval(()=>{
   pendingSurfaces??=updateSurfaces().catch(()=>{}).finally(()=>{pendingSurfaces=undefined;});
  },300);
  try{
   await updateSurfaces();
   const review=await state.workflow.audioReview(4,()=>true);
   assert.equal(review.phase,'evidence');
   assert.ok(JSON.stringify(review).includes(script[1].segments[0]));
   const opened=await post('/api/editor/open',{sessionId:id});
   const tab=await browser.newPage();
   await tab.goto(opened.url);
   const office=app.agents.editor(id);
   for(const deadline=Date.now()+60000;!office.status().nativeTeaching;){
    assert.ok(Date.now()<deadline&&!office.status().failure,JSON.stringify(office.status()));
    await delay(100);
   }
   assert.equal(office.usesEmbeddedTeaching(),true);
   const get=()=>run('page_teaching_get',{pageNumber:4});
   const current=await get();
   assert.equal(current.actions[0].text,script[1].segments[0]);
   await assert.rejects(run('page_teaching_edit',{pageNumber:4,pageToken:current.pageToken,kind:'sentence',operationId:'rewrite-script',actionId:'script-2-1',originalText:current.actions[0].text,text:'改写'}),/受保护/);
   await state.workflow.contentReview({...review,phase:'submit',pageNumbers:[4],findings:[]},()=>true);
   const samples=16000,bytes=Buffer.alloc(44+samples*2);
   bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);bytes.writeUInt32LE(16,16);
   bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(8000,24);bytes.writeUInt32LE(16000,28);
   bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(samples*2,40);
   const digest=createHash('sha256').update(bytes).digest('hex'),auth=app.agents.auth,media=auth.coursewareMedia;
   let receipt,submissions=0;
   auth.getCoursewarePrincipal=()=>({key:'a'.repeat(64),assertCurrent(){}});
   media.getTtsModels=async()=>[{model:'fixture',voices:[],providerDefaultVoice:true}];
   media.getTtsQuote=async()=>({kind:'tts',model:'fixture',maxPoints:1,maxChars:4000,expiresAt:new Date(Date.now()+60000).toISOString()});
   media.findTts=async()=>null;
   const voicedTexts=[];
   media.submitConfirmedTts=async(key,request,quote,signal,projectId,check)=>{
    await check();submissions++;
    voicedTexts.push(request.input);
    const canonical=[request.kind,request.model,request.input,request.voice??null].reduce((value,field)=>value+':'+(field?.length??-1)+':'+(field??''),'courseware-media-v1');
    return receipt={taskId:randomUUID(),idempotencyKey:key,requestHash:createHash('sha256').update(canonical).digest('hex'),kind:'tts',model:'fixture',state:'ready',feeState:'settled',reservedPoints:1,actualPoints:1,errorCode:null,assetRef:{assetId:'audio-fixture',sha256:digest,mime:'audio/wav',byteLength:bytes.length}};
   };
   media.get=async()=>receipt;media.download=async()=>({task:receipt,bytes});
   const voiced=await run('media_prepare',{kind:'tts',pageNumber:4,actionId:'script-2-1',sourceSha256:current.sourceSha256,model:'fixture',voice:null});
   assert.equal(voiced.saved,true,JSON.stringify(voiced));assert.equal(submissions,1);
   assert.deepEqual(voicedTexts,script[1].segments);
   const voicedPage=await get();
   const object=voicedPage.objects.find(o=>o.kind==='text');
   let pageToken=voicedPage.pageToken;
   for(const [i,effectType] of ['spotlight','highlight','element_animation'].entries()){
    const edited=await run('page_teaching_edit',{pageNumber:4,pageToken,kind:'addCue',actionId:'script-2-1',cueId:'cue-'+i,operationId:'effect-'+i,objectId:object.objectId,effectType,atMs:i*500,endMs:(i+1)*500});
    assert.match(edited.pageToken,/^[0-9a-f]{64}$/);
    assert.notEqual(edited.pageToken,pageToken);
    pageToken=edited.pageToken;
    if(effectType==='highlight'){
     const issues=missingEffects(await run('narration_context',{pageNumbers:[4]}));
     assert.equal(issues.length,1);assert.equal(issues[0].requiredEffect,'animation');
     assert.deepEqual(issues[0].observedEffects,['spotlight','highlight']);
     assert.match(issues[0].message,/第 4 页缺少要求的动画.*聚光、高亮/);
    }
   }
   const accepted=await run('narration_context',{});
   assert.deepEqual(missingEffects(accepted),[]);
   assert.ok(accepted.completion.issues.some(issue=>issue.pageNumber===1&&issue.code==='AUDIO_MISSING'));
   const confirmed=await get();
   assert.equal(confirmed.pageToken,pageToken);
   const synced=await run('playback_sync',{pageNumbers:[4],sourceSha256:confirmed.sourceSha256});
   assert.ok(synced,JSON.stringify(synced));
   const restored=await readNativeTeachingPackage(await readFile(task.generatedPath));
   assert.deepEqual(restored.enrichment,saved.enrichment);
   assert.equal(restored.pages[3].actions[0].text,script[1].segments[0]);
   assert.deepEqual(restored.pages[3].actions[0].visualCues.map(c=>c.effect.type),['spotlight','highlight','element_animation']);
   assert.ok(restored.media.some(asset=>asset.id===restored.pages[3].actions[0].audioAssetId));
   const bodyReview=await state.workflow.audioReview(1,()=>true);
   await state.workflow.contentReview({...bodyReview,phase:'submit',pageNumbers:[1],findings:[]},()=>true);
   for(const [index,text] of script[0].segments.entries()){
    const firstPage=await run('page_teaching_get',{pageNumber:1});
    const result=await run('media_prepare',{kind:'tts',pageNumber:1,actionId:'script-1-'+(index+1),sourceSha256:firstPage.sourceSha256,model:'fixture',voice:null});
    assert.equal(result.saved,true,JSON.stringify(result));
    assert.equal(voicedTexts.at(-1),text);
   }
   const questions=await run('question_audio_prepare',{});
   assert.deepEqual(questions.questionAudio?.pageNumbers,[2,3],JSON.stringify(questions));
   assert.deepEqual(questions.questionAudio.missing,[]);
   assert.deepEqual(voicedTexts.slice(-2),['Where can you find a circle?','Which shape has no corners?']);
   await post('/api/editor/close',{sessionId:id});
   await tab.goto((await post('/api/editor/open',{sessionId:id,locale:'zh-CN'})).url);
   const frame=tab.frameLocator('iframe[name="frameEditor"]');
   await frame.locator('[data-preview-command="lesson"]').click({timeout:30000});
   const interaction=frame.locator('[data-teaching-question]');
   await interaction.getByText('Where can you find a circle?',{exact:true}).waitFor({timeout:30000}).catch(async error=>{
    throw new Error('Whole lesson did not reach the interaction: '+(await frame.locator('body').innerText()).slice(-2200),{cause:error});
   });
   await interaction.getByRole('button',{name:'教师继续',exact:true}).click();
   const assessment=frame.locator('[data-teaching-quiz]');
   await assessment.getByRole('button',{name:/Triangle/}).click({timeout:30000});
   await assessment.getByText('很遗憾，你选错了，再试一次吧！',{exact:true}).waitFor();
   await assessment.getByRole('button',{name:/Circle/}).click();
   await assessment.getByText('回答正确！非常棒！',{exact:true}).waitFor();
   await assessment.getByRole('button',{name:'教师继续',exact:true}).click();
   await frame.getByText('整课教学放映完成',{exact:true}).waitFor({timeout:30000});
  }finally{clearInterval(heartbeat);await browser.close();await pendingSurfaces;}
 }
 const page=structuredClone(saved.pages[3]),speech=page.actions[0];
 Object.assign(speech,{durationMs:3000,audioAssetId:'fixture-audio'});
 const objectId=saved.identity.pages[3].objects[0].logicalId;
 for(const [i,effectType] of ['spotlight','highlight','element_animation'].entries())
  page.actions=editTeachingPage(page,[{objectId}],{kind:'addCue',actionId:speech.id,objectId,cueId:'cue-'+i,effectType,atMs:1000*i,endMs:1000*(i+1)});
 assert.deepEqual(page.actions[0].visualCues.map(cue=>cue.effect.type),['spotlight','highlight','element_animation']);
 assert.equal(page.actions[0].text,script[1].segments[0]);assert.equal(page.actions[0].audioAssetId,speech.audioAssetId);
});
