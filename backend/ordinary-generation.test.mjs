import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,stat,access,rm,writeFile,utimes} from 'node:fs/promises';
import {join} from 'node:path';
import {verifyPresentationNotes} from './presentation-runner.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {BACKGROUND_CONTEXT as context,withAbortSignal} from '@earendil-works/chord/context';
import {startServer} from './server.mjs';
import {root} from './core.mjs';
import {runBash} from './bash-tool.mjs';
import {coursewareSkillInstructions,builtinSkill} from './courseware-skill.mjs';
import {CoursewareChatWorkflow,savedContentReview,presentationSourceFingerprint} from './domain.mjs';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {validateToolArguments} from '@earendil-works/pi-ai/utils/validation';
import {officeSurfaces,startBackgroundOffice} from '../fixtures/background-office.mjs';
import JSZip from 'jszip';

const q=value=>"'"+value.replaceAll("'","'\\''")+"'";
test('saved courseware uses the same guide and narration tools even with an unfinished story',async()=>{
 const expected=coursewareSkillInstructions({taskType:'plain',generatedPath:'lesson.pptx'});
 for(const task of [
  {taskType:'import',importPath:'lesson.pptx'},
  {taskType:'plain',generatedPath:'lesson.pptx'},
  {taskType:'scene',generatedPath:'lesson.pptx'},
  {taskType:'scene',canonicalProjectId:'legacy'},
 ]){
  const saved={...task,storyFirst:true};
  for(const story of [null,{sha256:'draft',approvedSha256:null},{sha256:'approved',approvedSha256:'approved'}])
   assert.equal(coursewareSkillInstructions(saved,story),expected);
  const host={call:async method=>{
   if(method==='session.get')return {session:{mode:'agent',projectPath:'/workspace'}};
   if(method==='courseware.task.get')return {task:saved};
   if(method==='courseware.story.get')return {story:{sha256:'draft',approvedSha256:null}};
   assert.fail(method);
  }};
  const workflow=new CoursewareChatWorkflow(()=>host,()=>null);
  workflow.narration={execute:async(id,name)=>({id,name})};
  assert.deepEqual(await workflow.execute('session','courseware_narration_context',{},()=>true),
   {id:'session',name:'courseware_narration_context'});
 }
});
test('ordinary workflow keeps the entry guide small and reads full stage references on demand',async()=>{
 const guide=coursewareSkillInstructions({taskType:'plain'});
 assert.ok(guide.length<35000,`Always-loaded guide has ${guide.length} characters`);
 for(const path of ['workflows/routing.md','workflows/generate-pptx.md','templates/design_spec_reference.md','templates/spec_lock_reference.md']){
  assert.ok(guide.includes(path),path);
  assert.ok((await readFile(join(root,'.tools/ppt-master',path),'utf8')).length>1000,path);
 }
 assert.match(guide,/before.*authoring|Before.*authoring/);
 assert.match(guide,/project_manager.py validate/);
 assert.match(guide,/svg_quality_checker|SVG quality checker/);
});
test('ordinary workflow honors complete-course requests without forcing a second export confirmation',()=>{
 for(const guide of [coursewareSkillInstructions({taskType:'plain'}),builtinSkill('deckwise/ppt-master').body]){
  assert.match(guide,/A request for a complete playable course already authorizes/);
  assert.match(guide,/If the user requested preview-only/);
  assert.doesNotMatch(guide,/On the initial generation turn, stop after|Stop at the verified preview and wait/);
 }
});
test('PPT Master host guidance gives exact image-path values and recovers saved plans after conflicts',()=>{
 const guide=builtinSkill('deckwise/ppt-master').body;
 assert.match(guide,/AI Image Acquisition Path to exactly api, auto, host-native, or manual/);
 assert.match(guide,/correct the saved Design Spec using its allowed values and rerun the same manifest/);
 assert.match(guide,/read any existing presentation-plan\.json and authored SVG pages/);
 assert.match(guide,/preserve and continue from those saved artifacts/);
});
test('presentation preparation decodes a serialized pages array before validating the same schema',async()=>{
 const {workflowTools,coursewareArgumentPreparation}=await import('./domain.mjs');
 const definition=workflowTools.find(t=>t.name==='courseware_presentation_prepare');
 const normalize=coursewareArgumentPreparation(definition);
 const pages=[{pageNumber:1,teaching:{pageType:'slide',phase:'opening',durationSeconds:30,objective:'空气占空间',requiredObjects:[]}}];
 const args={projectPath:'.deckwise-ppt/projects/new',canvas:{width:1280,height:720},pages};
 const validate=value=>validateToolArguments(definition,{name:definition.name,id:'prepare',type:'toolCall',arguments:normalize(value)});
 assert.deepEqual(validate({...args,pages:JSON.stringify(pages)}),args);
 assert.throws(()=>validate({...args,pages:'[{"pageNumber":1}]'}));
});

async function waitFor(check){for(let i=0;i<500;i++){const value=await check();if(value)return value;await delay(10);}throw Error('condition timed out');}
async function setup(t){
 const previous=process.env.DECKWISE_NEXT_MODEL_MODE;process.env.DECKWISE_NEXT_MODEL_MODE='faux';
 const directory=await mkdtemp(join(root,'.tools/results/ordinary-generation-')),app=await startServer({port:0,directory});
 let closeBackgroundOffice;
 t.after(async()=>{
  try { await closeBackgroundOffice?.(); }
  finally {
   await fetch(app.url+'/api/presentation',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session?.id,path:'.deckwise-ppt/projects/circle',action:'request',route:'/api/shutdown',method:'POST',body:{}})}).catch(()=>{});
   await app.close();
   await rm(directory,{recursive:true,force:true});
   if(previous===undefined)delete process.env.DECKWISE_NEXT_MODEL_MODE;else process.env.DECKWISE_NEXT_MODEL_MODE=previous;
  }
 });
 const{session}=await app.core.call('session.create',{projectPath:directory,mode:'agent',permissionMode:'auto'});
 await app.core.call('session.configure',{id:session.id,mode:'agent',permissionMode:'auto'});
 await app.core.call('courseware.task.set',{sessionId:session.id,taskType:'plain',educationContext:{}});
 const state=await app.agents.get(session.id),tool=name=>state.registry.snapshot().tools().find(row=>row.tool.name===name).tool;
 return {app,directory,session,state,tool,connectOffice:async()=>{closeBackgroundOffice=await startBackgroundOffice(app.url);}};
}

test('story mode requires a real user request and preserves direct generation on accidental tool use',async t=>{
 const {app,session,state,tool}=await setup(t);
 const begin=tool('courseware_story_begin');
 await assert.rejects(()=>begin.execute({}),/只有用户明确要求/);
 await assert.rejects(()=>begin.execute({requestEvidence:'先设计教学故事'}),/只有用户明确要求/);
 assert.notEqual((await app.core.call('courseware.task.get',{sessionId:session.id})).task.storyFirst,true);
 const request=await state.conversation.submit({type:'write',entry:{kind:'deckwise.import',model:[{role:'user',content:'请先设计教学故事，确认后再生成课件。'}]}},context);
 await request.wait(context);
 await begin.execute({requestEvidence:'请先设计教学故事'});
 assert.equal((await app.core.call('courseware.task.get',{sessionId:session.id})).task.storyFirst,true);
 await begin.execute({});
 const objective='Identify a circle';
 const beat={id:'circle',title:'A circle',event:'The class spots a round sign.',objective,activity:'Trace a circle.'};
 const assessments=[
  {kind:'quiz',question:'Which shape has no corners?',referenceAnswer:'Circle'},
  {kind:'checkpoint',question:'Where can you find a circle?',referenceAnswer:'A clock face is one example.'},
 ];
 await tool('courseware_story_save').execute({expectedRevision:0,story:{
  title:'Circles',summary:'Look for circles in everyday objects.',setting:'Classroom',objectives:[objective],characters:[],assumptions:[],
  beats:assessments.map((assessment,index)=>({...beat,id:beat.id+'-'+index,assessment})),
 }});
 const {story}=await app.core.call('courseware.story.get',{sessionId:session.id});
 assert.deepEqual(story.draft.beats.map(item=>item.assessment),assessments);
});

test('ordinary image scripts use the refreshed app login configuration without searching for keys',async t=>{
 const {app,directory,tool}=await setup(t);
 const {mkdir}=await import('node:fs/promises');
 const runtime=join(directory,'runtime');await mkdir(runtime,{recursive:true});
 const config=join(runtime,'.env');
 const script=join(root,'.tools/ppt-master/scripts');
 const probe="import sys; sys.path.insert(0, "+JSON.stringify(script)+"); import config; import os; config.load_prefixed_env_file(('IMAGE_', 'OPENAI_')); assert str(config.resolve_env_path()) == "+JSON.stringify(config)+"; assert os.environ.get('OPENAI_API_KEY') == sys.argv[1]; print('app image configuration loaded')";
 for(const token of ['fixture-first-token','fixture-refreshed-token']){
  await writeFile(config,'IMAGE_BACKEND=openai\nOPENAI_API_KEY='+token+'\n',{mode:0o600});
  const result=JSON.parse((await tool('Bash').execute({command:'python3 -c '+q(probe)+' '+q(token)})).output[0].text);
  assert.equal(result.content.exitCode,0,JSON.stringify(result));
  assert.equal(result.content.stdout.trim(),'app image configuration loaded');
 }
});

test('Read passes workspace images as model images instead of base64 JSON text',async t=>{
 const {directory,state,tool}=await setup(t);
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
 await writeFile(join(directory,'preview.png'),Buffer.from(png,'base64'));
 await writeFile(join(directory,'notes.md'),'A short lesson');
 await writeFile(join(directory,'page.svg'),'<svg xmlns="http://www.w3.org/2000/svg"/>');
 state.model.model={input:['text','image']};
 const result=await tool('Read').execute({path:'preview.png'});
 assert.deepEqual(result.output,[{type:'image',data:png,mimeType:'image/png'}]);
 assert.equal(JSON.parse((await tool('Read').execute({path:'notes.md'})).output[0].text).content,'A short lesson');
 assert.match(JSON.parse((await tool('Read').execute({path:'page.svg'})).output[0].text).content,/<svg/);
 await assert.rejects(()=>tool('Read').execute({path:join(directory,'..','outside.png')}),/工作区/);
 state.model.model.input=['text'];
 await assert.rejects(()=>tool('Read').execute({path:'preview.png'}),/不支持图片/);
});

test('plugin screenshots reach the model as images without base64 text duplication',async t=>{
 const {app,state,tool}=await setup(t);
 const descriptor={fullName:'plugin_test_Browser',description:'Browser',schema:{type:'object',properties:{}},execute(){}};
 const plugins=app.agents.plugins;
 plugins.bind=async()=>{};plugins.refresh=async()=>{};plugins.tools=()=>[descriptor];
 const image={mimeType:'image/png',data:'iVBORw0KGgo='};
 plugins.runTool=async()=>({ok:true,path:'preview.png',images:[image]});
 await state.refreshExtensions();
 state.model.model={input:['text','image']};
 const result=await tool(descriptor.fullName).execute({});
 assert.deepEqual(JSON.parse(result.output[0].text),{ok:true,path:'preview.png'});
 assert.deepEqual(result.output[1],{type:'image',...image});
 assert.ok(!result.output[0].text.includes(image.data));
 state.model.model.input=['text'];
 await assert.rejects(()=>tool(descriptor.fullName).execute({}),/不支持图片/);
 plugins.runTool=async()=>({ok:true,title:'Lesson'});
 assert.deepEqual(JSON.parse((await tool(descriptor.fullName).execute({})).output[0].text),{ok:true,title:'Lesson'});
});

test('durable browser plugins cannot repeat the same courseware preview indefinitely',async t=>{
 const {app,state,session}=await setup(t);
 const descriptor={fullName:'plugin_pi_browser_Browser',description:'Browser',schema:{type:'object',properties:{action:{type:'string'}}}};
 const plugins=app.agents.plugins;
 plugins.bind=async()=>{};plugins.refresh=async()=>{};plugins.tools=()=>[descriptor];
 let screenshots=0;
 plugins.runTool=async()=>{screenshots++;return {images:[{mimeType:'image/png',data:'iVBORw0KGgo='}]};};
 await state.refreshExtensions();
 const model=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId,contextWindow:300000,maxTokens:20000,input:['text','image']}],tokensPerSecond:1000000});
 state.model.models.setProvider(model.provider);
 state.model.model={input:['text','image']};
 const call=(name,args)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'});
 model.setResponses([call('courseware_workflow_get',{}),
  ...Array.from({length:4},()=>call(descriptor.fullName,{action:'screenshot'})),fauxAssistantMessage('继续编写同一课件。')]);
 const submitted=await app.agents.submit(session.id,{text:'检查当前课件页面',attachments:[],requestId:'preview-repeat'});
 await(await state.harness.submission(submitted.submissionId,context)).wait(context);
 const chat=await app.agents.state(session.id);
 assert.equal(screenshots,3,JSON.stringify(chat.entries));
 assert.ok(chat.entries.some(entry=>entry.role==='toolResult'&&entry.text?.includes('Repeated unchanged preview reads are blocked')));
});

test('ordinary authoring bounds checker-source exploration without blocking documented checks or SVG work',async t=>{
 const {directory,tool}=await setup(t);
 const checker=join(root,'.tools/ppt-master/scripts/svg_quality_checker.py');
 for(let n=0;n<3;n++)await tool('Read').execute({path:checker});
 await assert.rejects(()=>tool('Read').execute({path:checker}),/正文.*SVG|body SVG/);
 await assert.rejects(()=>tool('Bash').execute({command:`head -5 ${q(checker)}`}),/正文.*SVG|body SVG/);
 const run=await tool('Bash').execute({command:`python3 ${q(checker)} --help`});
 assert.equal(JSON.parse(run.output[0].text).content.exitCode,0,'executing the documented checker remains available');
 const failed=await tool('Bash').execute({command:`python3 ${q(checker)} --invalid-diagnostic-flag`});
 assert.notEqual(JSON.parse(failed.output[0].text).content.exitCode,0);
 for(let n=0;n<3;n++)await tool('Read').execute({path:checker});
 await assert.rejects(()=>tool('Read').execute({path:checker}),/正文.*SVG|body SVG/);
 await tool('Write').execute({path:'svg_output/01.svg',content:'<svg xmlns="http://www.w3.org/2000/svg"/>'});
 assert.ok((await tool('Read').execute({path:checker})).output[0].text);
 assert.ok((await readFile(join(directory,'svg_output/01.svg'),'utf8')).includes('<svg'));
});

test('restored ordinary work recognizes saved SVG before limiting checker reads',async t=>{
 const {state,tool}=await setup(t);
 const path='.deckwise-ppt/projects/restored/svg_output/01.svg';
 await tool('Write').execute({path,content:'<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"/>'});
 const receipt=await state.conversation.submit({type:'write',entry:{kind:'deckwise.import',model:[{role:'user',content:`Continue the saved project at ${path}.`}]}},context);
 await receipt.wait(context);
 state.authoredBody=false;
 const checker=join(root,'.tools/ppt-master/scripts/svg_quality_checker.py');
 for(let n=0;n<4;n++)assert.ok((await tool('Read').execute({path:checker})).output[0].text);
});

test('background saves of different courseware do not block each other with Office closed',async t=>{
 const {app,directory,session}=await setup(t);
 let release;
 const gate=new Promise(resolve=>{release=resolve;});
 t.after(()=>release());
 let started;
 const entered=new Promise(resolve=>{started=resolve;});
 const first=app.agents.commitSpeechAnimations(session.id,{path:join(directory,'one.pptx')},async()=>{started();await gate;return 'one';});
 await entered;
 const second=app.agents.commitSpeechAnimations('other-session',{path:join(directory,'two.pptx')},async()=> 'two');
 try {
  assert.equal(await Promise.race([second,delay(2000).then(()=>{throw Error('Another courseware save was blocked');})]),'two');
 } finally { release(); }
 assert.deepEqual(await Promise.all([first,second]),['one','two']);
});

test('bound PPT reads use the owning background document when the visible editor is closed',async t=>{
 const {app,session,tool}=await setup(t);
 const calls=[];
 app.agents.withNativeCourseware=async(id,sha,current,operation,includeGenerated,allowEmpty)=>{
  assert.equal(id,session.id);assert.equal(sha,undefined);assert.equal(current(),true);
  assert.equal(includeGenerated,true);assert.equal(allowEmpty,true);
  return operation({readText:async()=>{calls.push('text');return {text:'Current lesson'};},runCandidateTool:async(name)=>{calls.push(name);return {baseline:{sessionId:id}};}});
 };
 assert.deepEqual(JSON.parse((await tool('ppt_get_text').execute({})).output[0].text),{text:'Current lesson'});
 assert.deepEqual(JSON.parse((await tool('ppt_get_narration_context').execute({})).output[0].text),{baseline:{sessionId:session.id}});
 assert.deepEqual(calls,['text','ppt_get_narration_context']);
});

test('closed panel edits the requested PPTX page and saves through the real Host', {timeout:120000}, async t=>{
 const {app,directory,session,state,tool,connectOffice}=await setup(t);
 const post=async(path,body)=>{
  const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const value=await response.json();assert.equal(response.ok,true,JSON.stringify(value));return value;
 };
 const source=join(directory,'two-pages.pptx');
 await writeFile(source,await readFile(join(root,'fixtures/demo.pptx')));
 const sessionId=session.id;
 await app.core.call('courseware.task.set',{sessionId,taskType:'import',educationContext:{}});
 const {jobId}=await post('/api/import',{sessionId,path:source});
 await waitFor(async()=>{const job=await post('/api/import/status',{jobId});return job.status==='SUCCEEDED';});
 await post('/api/import/open',{sessionId,jobId});
 await state.refreshExtensions();
 assert.throws(()=>app.agents.editor(sessionId),/当前会话打开/);
 const marker='Background page edit 42';
 await officeSurfaces(app.url,'unavailable');
 await assert.rejects(tool('ppt_add_text').execute({text:marker,pageNumber:2}),/桌面.*WebKit 沙箱/);
 await connectOffice();
 await assert.rejects(tool('ppt_add_text').execute({text:marker}),/pageNumber/);
 const context=JSON.parse((await tool('ppt_get_presentation_text').execute({pageNumber:2},{taskId:1},{})).output[0].text);
 assert.equal(context.context.page,2);
 const call=app.core.call.bind(app.core);
 let commits=0,prepares=0;
 app.core.call=async(method,input)=>{
  const result=await call(method,input);
  if(method==='courseware.nativeSave.prepare')prepares++;
  if(method==='courseware.nativeSave.resolve'&&result.status==='committed'&&++commits===1)throw Error('Commit reply lost');
  return result;
 };
 await tool('ppt_add_text').execute({text:marker,pageNumber:2});
 assert.equal(prepares,1);assert.equal(commits,2);
 app.core.call=call;
 const receipt=JSON.parse((await tool('ppt_save').execute({})).output[0].text);
 const {task}=await app.core.call('courseware.task.get',{sessionId});
 const bytes=await readFile(task.importPath);
 assert.equal(receipt.sha256,createHash('sha256').update(bytes).digest('hex'));
 const zip=await JSZip.loadAsync(bytes);
 assert.ok(!(await zip.file('ppt/slides/slide1.xml').async('string')).includes(marker));
 assert.equal((await zip.file('ppt/slides/slide2.xml').async('string')).split(marker).length,2);
 assert.throws(()=>app.agents.editor(sessionId),/当前会话打开/);
 await post('/api/editor/open',{sessionId});
 assert.equal(app.agents.editor(sessionId).status().connected,false);
 const second='Prepared panel, no frontend connection';
 await tool('ppt_add_text').execute({text:second,pageNumber:1});
 assert.equal(app.agents.editor(sessionId).status().connected,false);
 const changed=await JSZip.loadAsync(await readFile(task.importPath));
 assert.equal((await changed.file('ppt/slides/slide1.xml').async('string')).split(second).length,2);
 assert.equal((await changed.file('ppt/slides/slide2.xml').async('string')).split(marker).length,2);
});

test('generated teaching repairs use the native document with its saved audio and timing',async t=>{
 const {app,session,state}=await setup(t);
 const routed=[];
 app.agents.withNativeCourseware=async(id,sha,canDispatch,operation,includeGenerated)=>{
  assert.equal(id,session.id);
  routed.push(includeGenerated);
  return operation({generateNativeNarration:async args=>({saved:true,instruction:args.instruction})});
 };
 for(const args of [
  {instruction:'Generate missing narration'},
  {instruction:'Correct the saved spotlight targets',repairRequiredTeaching:true},
  {instruction:'Verify object identities',repairRequiredTeaching:true,repairObjectsOnly:true},
 ]) {
  const result=await state.workflow.generateNativeNarration({sourceSha256:'a'.repeat(64),pageNumbers:[1],...args},()=>true);
  assert.equal(result.saved,true);
 }
 assert.deepEqual(routed,[false,true,true]);
});

test('transient model failures resume after committed tools without replaying them',async t=>{
 const {app,session,state}=await setup(t);
 const model=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId,contextWindow:300000,maxTokens:20000}],tokensPerSecond:1000000});
 state.model.models.setProvider(model.provider);
 model.setResponses([
  fauxAssistantMessage(fauxToolCall('courseware_workflow_get',{}),{stopReason:'toolUse'}),
  fauxAssistantMessage('',{stopReason:'error',errorMessage:'API error (502): Upstream service temporarily unavailable'}),
  fauxAssistantMessage('已恢复模型请求'),
 ]);
 const submitted=await app.agents.submit(session.id,{text:'核对当前课件状态',attachments:[],requestId:'transient-model-failure'});
 await(await state.harness.submission(submitted.submissionId,context)).wait(context);
 const chat=await app.agents.state(session.id);
 assert.equal(chat.failure,null);
 assert.equal(chat.entries.filter(entry=>entry.toolName==='courseware_workflow_get').length,1);
 assert.ok(chat.entries.some(entry=>entry.text==='已恢复模型请求'));
 assert.equal(model.getPendingResponseCount(),0);
});

async function adoptOrdinaryFixture({directory,session,state,tool}) {
 const projectPath='.deckwise-ppt/projects/circle',project=join(directory,projectPath),sessionId=session.id;
 for(const file of ['design_spec.md','spec_lock.md','notes/total.md','svg_output/01_circle.svg']){
  let content=await readFile(join(root,'fixtures/ordinary-courseware',file),'utf8');
  if(file.endsWith('.svg')) content=content.replace('id="circle"','id="circle" aria-label="A circle with no corners"');
  await tool('Write').execute({path:join(projectPath,file.replace('01_circle.svg','01.svg')),content});
 }
 const pages=[
  {pageNumber:1,teaching:{pageType:'slide',phase:'explore',objective:'Distinguish a circle from shapes with corners',durationSeconds:30,requiredObjects:[]}},
 ];
 const workflow=(name,args)=>state.workflow.execute(sessionId,'courseware_'+name,args,()=>true);
 await workflow('presentation_prepare',{projectPath,canvas:{width:1280,height:720},pages});
 const scripts=join(root,'.tools/ppt-master/scripts');
 for(const [script,args] of [['svg_quality_checker.py',['--canonical-authoring','--stage','final','--json']],['total_md_split.py',[]],['finalize_svg.py',[]],['svg_to_pptx.py',[]]]){
  if(script==='svg_to_pptx.py')state.presentationVisualReview={path:projectPath,pages,fingerprint:await presentationSourceFingerprint(directory,projectPath,pages)};
  const result=await tool('Bash').execute({command:['python3',join(scripts,script),project,...args].map(q).join(' '),timeoutMs:120000});
  assert.equal(JSON.parse(result.output[0].text).content.exitCode,0,JSON.stringify(result));
 }
 const source=join(project,'exports',(await readdir(join(project,'exports'))).find(name=>name.endsWith('.pptx')));
 await workflow('presentation_adopt',{path:source,sourceSha256:createHash('sha256').update(await readFile(source)).digest('hex')});
 return {workflow,projectPath};
}

test('ordinary page edits and TTS read the same saved speech IDs with Office closed',async t=>{
 const fixture=await setup(t);
 const {workflow}=await adoptOrdinaryFixture(fixture);
 fixture.app.agents.withNativeCourseware=async(_id,_source,_active,_operation,includeGenerated)=>{
  assert.ok(!includeGenerated,'ordinary teaching edits must use the Host project');
 };
 const page=await workflow('page_teaching_get',{pageNumber:1});
 const applied=await workflow('page_teaching_edit',{kind:'draft',pageNumber:1,pageToken:page.pageToken,
  operationId:'circle-spoken-draft',segments:['Trace the curved edge. The circle has no corners.']});
 assert.ok(applied.saved);
 assert.ok(applied.projectId.startsWith('office-'));
 const mediaPage=await workflow('narration_context',{pageNumbers:[1]});
 assert.deepEqual(mediaPage.pages[0].speeches.map(s=>s.actionId),applied.actionIds);
});

test('ordinary PPTX generates, reviews and saves body narration',async t=>{
 const {app,directory,session,state,tool,connectOffice}=await setup(t);
 await connectOffice();
 const {workflow,projectPath}=await adoptOrdinaryFixture({directory,session,state,tool});
 const sessionId=session.id;
 const context=await workflow('narration_context',{pageNumbers:[1]});
 const speech='Look at the circle on this slide. Its curved edge has no corners.';
 const outline='Introduce the defining property of a circle.';
 let observationAttempts=0, reviewed=false, corrected=false;
 const complete=async({system,messages,data})=>{
  const input=JSON.parse(data??messages[0].content);
  let response;
  if(system.startsWith('Identify teaching objects')){
   observationAttempts++;
   response={summary:'A circle.',issues:[],objects:[{objectId:input.objects[0].objectId}]};
  }else if(input.requestedPageNumbers){
   assert.deepEqual(input.requestedPageNumbers,[1]);
   response={goal:'Recognize a circle',pages:[{pageNumber:1,purpose:'Identify a circle',bridge:'Look at the shape',focus:'Curved edge'}]};
  }else if(input.reviewKind==='narration_semantics'){
   const words=input.blocks.filter(block=>block.type==='speech').map(block=>block.text).join('');
   if(words===outline){corrected=true;return {text:JSON.stringify({issues:[{blockIndex:0,kind:'content',message:'The draft only instructs a teacher. Explain the visible edge directly to the student.',replacementText:speech}]})};}
   assert.equal(words,speech);
   assert.deepEqual(input.correctedBlocks,[0], 'the reviewer receives the corrected block index');
   assert.ok(input.objects.some(object=>object.kind==='shape' && /circle with no corners/i.test(object.role)), 'Verified SVG description reached review with its PPT object');
   assert.ok(input.objects.some(object=>object.kind==='text' && object.text));
   reviewed=true;
   response={issues:[]};
  }else{
   assert.match(system,/Rewrite only this page/);
   response={blocks:[{type:'speech',text:outline}]};
  }
  return {text:JSON.stringify(response)};
 };
 state.narration.complete=complete;
 state.narration.completeVision=complete;
 const generated=await workflow('narration_propose',{pageNumbers:[1],sourceSha256:context.sourceSha256,instruction:'Generate missing body narration.'});
 assert.equal(generated.saved,true,JSON.stringify(generated));
 assert.equal(observationAttempts,0);
 assert.equal(reviewed,true);assert.equal(corrected,true);
 app.agents.auth.getCoursewarePrincipal=()=>({key:'a'.repeat(64),assertCurrent(){}});
 const media=await workflow('media_context',{});
 assert.equal(media.assessmentMedia,undefined);
 const saved=await workflow('narration_context',{pageNumbers:[1]});
 assert.equal(saved.pages[0].speeches.map(action=>action.text).join(''),speech);
 const beforeRetry=observationAttempts;
 const repeated=await workflow('narration_propose',{pageNumbers:[1],sourceSha256:saved.sourceSha256,instruction:'Continue missing body narration'});
 assert.equal(repeated.skippedPages[0].pageNumber,1);
 assert.equal(observationAttempts,beforeRetry);
 const adopted=JSON.parse((await tool('courseware_presentation_preview').execute({path:projectPath})).output[0].text);
 assert.equal(adopted.stage,'teaching');assert.equal(adopted.nextTool,'courseware_media_context');
 const edit=await tool('ppt_add_text').execute({text:'Circle reference',pageNumber:1});
 assert.ok(JSON.parse(edit.output[0].text).saved.sha256);
 const afterEdit=await workflow('narration_context',{pageNumbers:[1]});
 assert.equal(afterEdit.pages[0].speeches.map(action=>action.text).join(''),speech);
 // Generated teaching is saved by the Host; stale embedded notes must not hide it on reopen.
 const post=async(path,body)=>{
  const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;
 };
 await post('/api/editor/open',{sessionId});
 const {token}=await post('/api/editor/connect',{});
 const event=message=>post('/api/editor/event?token='+token,{message});
 await event({type:'document:ready'});
 for(const [type,responseType] of [['document:configure-ui','document:ui-configured'],['document:open-buffer','document:opened']]){
  const command=await waitFor(async()=> (await (await fetch(app.url+'/api/editor/next?token='+token)).json()).command);
  assert.equal(command.type,type);
  if(type==='document:open-buffer')assert.equal(command.payload.useEmbeddedTeaching,undefined);
  await event({id:command.id,type:responseType,payload:{}});
 }
});

test('built-in PPT commands export the original speaker notes and reuse a verified export',async t=>{
 const {app,directory,session,state,tool}=await setup(t);
 const text='Look at the circle. It has no corners.';
 await app.core.call('courseware.task.set',{sessionId:session.id,taskType:'plain',scriptPages:[{pageNumber:1,segments:[text]}]});
 const send=async args=>JSON.parse((await tool('courseware_presentation_run').execute(args)).output[0].text);
 const {projectPath}=await send({operation:'init',title:'Circle',profile:'default',format:'ppt169'});
 assert.equal((await send({operation:'init',title:'Circle again'})).projectPath,projectPath);
 const listing=JSON.parse((await tool('Read').execute({path:projectPath})).output[0].text);
 assert.equal(listing.kind,'directory');
 assert.ok(listing.entries.some(entry=>entry.name==='svg_output'));
 await assert.rejects(()=>tool('Bash').execute({command:'ls '+q(projectPath)}),/用 Read/);
 assert.deepEqual(app.agents.permissions.list(session.id),[]);

 for(const file of ['design_spec.md','spec_lock.md','svg_output/01_circle.svg'])
   await tool('Write').execute({path:join(projectPath,file),content:await readFile(join(root,'fixtures/ordinary-courseware',file),'utf8')});
 await tool('Write').execute({path:join(projectPath,'presentation-plan.json'),content:JSON.stringify({
   version:1,files:[{pageNumber:1,path:'svg_output/01_circle.svg'}],
   pages:[{pageNumber:1,teaching:{pageType:'slide',phase:'explore',objective:'Distinguish a circle from shapes with corners',durationSeconds:30,requiredObjects:[]}}]
 })});
 const measured=await send({operation:'calibrate',roles:[{name:'body',family:'Liberation Sans',size:20}]});
 assert.ok(measured.calibration);
 await assert.rejects(()=>send({operation:'export'}),/最终校验/);
 assert.equal((await send({operation:'validate'})).pages,1);
 await assert.rejects(()=>send({operation:'export'}),/视觉审核/);
 state.reviewPresentationSource=input=>presentationSourceFingerprint(input.workspace,input.projectPath,input.pages);
 await tool('courseware_presentation_preview').execute({path:projectPath});
 const svg=join(directory,projectPath,'svg_output/01_circle.svg'),source=await readFile(svg,'utf8');
 await writeFile(svg,source+'\n');
 await assert.rejects(()=>send({operation:'export'}),/源文件已改动/);
 await writeFile(svg,source);
 await send({operation:'validate'});
 await tool('courseware_presentation_preview').execute({path:projectPath});
 const exported=await send({operation:'export'});
 assert.equal(exported.notesPages,1);
 assert.deepEqual(await send({operation:'export'}),exported);
 assert.deepEqual(app.agents.permissions.list(session.id),[]);
 const bytes=await readFile(join(directory,exported.path));
 assert.equal(await verifyPresentationNotes(bytes,1,[text]),1);
 await assert.rejects(()=>verifyPresentationNotes(bytes,1,['Wrong page']),/备注与讲解词不一致/);
 await (await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text:'导出时先不带演讲者备注。'},model:[{role:'user',content:'导出时先不带演讲者备注。'}]}},context)).wait(context);
 const without=await send({operation:'export'});
 assert.equal(without.notesPages,0);
 await assert.rejects(async()=>verifyPresentationNotes(await readFile(join(directory,without.path)),1,[text]),/缺少第 1 页/);
 await (await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text:'导出时带上备注。'},model:[{role:'user',content:'导出时带上备注。'}]}},context)).wait(context);
 assert.deepEqual(await send({operation:'export'}),exported);

 const adopted=JSON.parse((await tool('courseware_presentation_adopt').execute({path:exported.path,sourceSha256:exported.sourceSha256})).output[0].text);
 assert.equal(adopted.generated,true);
 assert.equal(await verifyPresentationNotes(await readFile(adopted.path),1,[text]),1);
});

test('ordinary generation uses official skill, Host scripts, quality gates, preview, export and Office',async t=>{
 const{app,directory,session,tool}=await setup(t),path='.deckwise-ppt/projects/circle',project=join(directory,path);
 const skill=await tool('Skill').execute({id:'deckwise/ppt-master'});assert.match(JSON.stringify(skill),/Native Host transport/);assert.match(JSON.stringify(skill),/shared saved-narration\/media workflow owns speech and paid audio after adoption/);assert.match(JSON.stringify(skill),/Explicit PPTX-only requests for embedded narration still use the official PPT Master audio workflow/);assert.match(JSON.stringify(skill),/author the pages before inspecting checker internals/);assert.match(JSON.stringify(skill),/do not audit checker internals or speculative warnings before authoring/);assert.match(JSON.stringify(skill),/absolute PPT Master skill directory/);
 const listed=await fetch(app.url+'/api/composer/skills',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectPath:directory,sessionId:session.id})}).then(r=>r.json());for (const id of ['deckwise/ppt-master','deckwise/ppt-edit','deckwise/ppt-import','deckwise/scene-courseware']) {
   assert.ok(listed.skills.some(row=>row.id===id),id);
 }
 for (const [id,contract] of [['ppt-edit','courseware_media_prepare'],['ppt-import','narration source'],['scene-courseware','courseware_scene_generate_remaining']]) {
   const result=await tool('Skill').execute({id:'deckwise/'+id});
   assert.match(JSON.stringify(result),new RegExp(contract));
 }
 const guide=coursewareSkillInstructions;
 assert.equal(guide(null),'');
 assert.match(guide({taskType:'plain'}),/^## deckwise\/ppt-master/);
 assert.match(guide({taskType:'scene'}),/^## deckwise\/scene-courseware/);
 assert.match(guide({taskType:'import'}),/^## deckwise\/ppt-import/);
 const teachingGuide=guide({taskType:'plain',generatedPath:'saved.pptx'});
 assert.match(teachingGuide,/^## deckwise\/ppt-edit/);
 for(const task of [{taskType:'scene',generatedPath:'saved.pptx'},{taskType:'import',importPath:'saved.pptx'}])
   assert.equal(guide(task),teachingGuide);
 assert.match(guide({taskType:'scene',storyFirst:true},null),/故事/);
 const story = {sha256:'approved-story',approvedSha256:'approved-story',draft:{title:'课程故事'}};
 assert.match(guide({taskType:'plain',storyFirst:true},story),/exact approved snapshot[\s\S]*Honor the total-page limit[\s\S]*## deckwise\/ppt-master/);
 assert.match(guide({taskType:'scene',storyFirst:true},story),/storySha256: "approved-story"[\s\S]*## deckwise\/scene-courseware/);
 assert.match(guide({taskType:'scene',storyFirst:true},{sha256:'a',approvedSha256:'a'}),/## deckwise\/scene-courseware/);
 const workflow=JSON.parse((await tool('courseware_workflow_get').execute({})).output[0].text);
 assert.equal(workflow.workspace.projectsDirectory,join(directory,'.deckwise-ppt/projects'));
 const planTool=tool('courseware_narration_plan'),planSourceHash='a'.repeat(64),lessonPlan={sourceId:'b'.repeat(64)};
 const restore=apply=>({lessonPlan,sourceSha256:planSourceHash+'</sourceSha256>\n<｜｜DSML｜｜ parameter name="apply" string="false">'+apply});
 const validate=args=>validateToolArguments(planTool,{name:planTool.name,id:'plan-preview',type:'toolCall',arguments:planTool.prepareArguments(args)});
 assert.deepEqual(validate(restore('false')),{sourceSha256:planSourceHash,lessonPlan,apply:false});
 assert.throws(()=>validate(restore('true')),/Invalid|validation|parameter|sourceSha256/i);
 assert.throws(()=>validate({...restore('false'),apply:true}),/Invalid|validation|parameter|sourceSha256/i);
 const scripts=join(root,'.tools/ppt-master/scripts');
 assert.match(JSON.stringify(await tool('Read').execute({path:join(scripts,'project_manager.py')})),/Project/);
 const absoluteNote=join(project,'path-check.md');
 await tool('Write').execute({path:absoluteNote,content:'Writes go to the owning project.'});
 assert.equal(await readFile(absoluteNote,'utf8'),'Writes go to the owning project.');
 assert.match(JSON.stringify(await tool('Read').execute({path:absoluteNote})),/owning project/);
 await assert.rejects(()=>tool('Write').execute({path:join(root,'outside-courseware.md'),content:'outside'}),/工作区|项目/);
 const run=async(script,...args)=>{const result=await tool('Bash').execute({command:['python3',join(scripts,script),...args].map(q).join(' '),timeoutMs:120000});const value=JSON.parse(result.output[0].text);assert.equal(value.ok,true,JSON.stringify(value));assert.equal(value.content.exitCode,0,JSON.stringify(value));return value;};
 await run('attribution_guard.py');
 for(const file of ['design_spec.md','spec_lock.md','notes/total.md','svg_output/01_circle.svg'])await tool('Write').execute({path:join(path,file),content:await readFile(join(root,'fixtures/ordinary-courseware',file),'utf8')});
 await tool('Write').execute({path:join(path,'presentation-plan.json'),content:JSON.stringify({version:1,files:[{pageNumber:1,path:'svg_output/01_circle.svg'}],pages:[{pageNumber:1,teaching:{pageType:'slide',phase:'explore',objective:'Distinguish a circle from shapes with corners',durationSeconds:30,requiredObjects:[]}}]})});
 await assert.rejects(()=>tool('courseware_presentation_preview').execute({path}),/检查|质量|报告|quality|validation/);
 await run('project_manager.py','validate',project);
 await run('svg_quality_checker.py',project,'--canonical-authoring','--stage','final','--json');
 await run('total_md_split.py',project);await run('finalize_svg.py',project);
 await run('svg_quality_checker.py',project,'--canonical-authoring','--stage','final','--json');
 const agent=await app.agents.get(session.id);agent.reviewPresentationSource=input=>presentationSourceFingerprint(input.workspace,input.projectPath,input.pages);
 await tool('courseware_presentation_preview').execute({path});
 const chat=await app.agents.state(session.id);assert.equal(chat.presentationPreview.path,path);assert.ok(chat.presentationPreview.requestId);
 await assert.rejects(()=>access(join(project,'exports')));
 await run('svg_to_pptx.py',project);
 const exported=(await readdir(join(project,'exports'))).find(name=>name.endsWith('.pptx'));assert.ok(exported);assert.ok((await stat(join(project,'exports',exported))).size>1000);
 const post=async(endpoint,body)=>{const response=await fetch(app.url+endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const value=await response.json();assert.equal(response.status,200,JSON.stringify(value));return value;};
 const state=await app.agents.get(session.id);await state.conversation.submit({type:'write',requestId:'project-path',entry:{kind:'deckwise.import',model:[{role:'user',content:'请继续 '+path,timestamp:Date.now()}]}},context);
 const executeWorkflow=state.workflow.execute;
 try {
   let workflowCalls=0;
   state.workflow.media={execute:async()=>({pages:[{narrationReady:false}]})};
   state.workflow.execute=async ()=>{workflowCalls++;return {};};
   const narration={pageNumbers:[1],sourceSha256:planSourceHash,instruction:'只念一句标题'};
   await assert.rejects(()=>tool('courseware_narration_propose').execute(narration),/Pi.*courseware_page_teaching_edit/);
   await assert.rejects(()=>tool('courseware_narration_propose').execute({...narration,repairRequiredTeaching:true,instruction:'保留原话，只核对对象'}),/Pi.*courseware_page_teaching_edit/);
   assert.equal(workflowCalls,0);
   assert.ok(!state.registry.snapshot().tools().some(row=>row.tool.name==='courseware_media_assessments'));
 } finally {state.workflow.execute=executeWorkflow;}
 const inspected=await post('/api/presentation',{sessionId:session.id,action:'inspect',path});assert.equal(inspected.project.qualityIssue,null);assert.equal(inspected.project.needsPptxRegeneration,false);
 const exportPath=join(project,'exports',exported);
 const testBrowser=process.env.DECKWISE_TEST_CLASSROOM_EFFECTS_BROWSER==='1';
 const shapeIds=new Map();
 if(testBrowser){
  const pptx=await JSZip.loadAsync(await readFile(exportPath));
  const slidePath='ppt/slides/slide1.xml';
  const slide=await pptx.file(slidePath).async('string');
  pptx.file(slidePath,slide.replace(/<p:cNvPr\b[^>]*>/gu,tag=>{
   const name=tag.match(/\bname="(title|circle)"/u);
   if(!name)return tag;
   shapeIds.set(name[1],tag.match(/\bid="(\d+)"/u)[1]);
   return tag.replace(name[0],'name="Duplicate shape"');
  }));
  assert.equal(new Set(shapeIds.values()).size,2);
  await writeFile(exportPath,await pptx.generateAsync({type:'nodebuffer'}));
 }
 const sourceSha256=createHash('sha256').update(await readFile(exportPath)).digest('hex');
 const reportPath=join(project,'validation/svg_quality_report.json'),reportStat=await stat(reportPath);
 const inputStat=await stat(join(project,'design_spec.md'));
 await utimes(reportPath,reportStat.atime,new Date(inputStat.mtimeMs-1000));
 try {
  await assert.rejects(()=>tool('courseware_presentation_adopt').execute({path:exportPath,sourceSha256,pages:[
   {pageNumber:1,teaching:{pageType:'slide',phase:'explore',objective:'Distinguish a circle from shapes with corners',durationSeconds:30,requiredObjects:[]}},
  ]}),/changed after validation/);
 } finally {await utimes(reportPath,reportStat.atime,reportStat.mtime);}
 const adopted=JSON.parse((await tool('courseware_presentation_adopt').execute({path:exportPath,sourceSha256,pages:[
   {pageNumber:1,teaching:{pageType:'slide',phase:'explore',objective:'Distinguish a circle from shapes with corners',durationSeconds:30,requiredObjects:[]}},
 ]})).output[0].text);
 assert.equal(adopted.generated,true);
 assert.equal(adopted.teachingStart,undefined);
 const bash=tool('Bash');
 assert.match(bash.description,/采用后.*courseware_content_review.*ppt_get_presentation_text.*courseware_page_teaching_edit/);
 await assert.rejects(()=>bash.execute({command:'true'}),/已采用.*未执行.*重试也会被拦截.*courseware_content_review.*原生 PPT/);
 app.agents.auth.getCoursewarePrincipal=()=>({key:'a'.repeat(64),assertCurrent(){}});
 const pending=await post('/api/teaching',{sessionId:session.id,action:'narration-context',args:{pageNumbers:[1]}});
 assert.equal(pending.pages[0].teaching.objective,'Distinguish a circle from shapes with corners');
 assert.equal(pending.completion.ready,false);
 assert.ok(pending.completion.issues.some(issue=>issue.code==='NARRATION_MISSING'&&issue.pageNumber===1));
 const editor=await post('/api/editor/open',{sessionId:session.id,theme:'light'});assert.equal(editor.source,adopted.path);
 await assert.rejects(()=>tool('Bash').execute({command:'true'}),/Office|已采用/);
 if(testBrowser){
  const sessionId=session.id;
  const {project}=await post('/api/teaching',{sessionId,action:'context'});
  const {savedObjects}=await app.core.call('courseware.project.context',{sessionId,projectId:project.projectId});
  const target=savedObjects.pages[0].objects.find(object=>object.sourceShapeId===shapeIds.get('title'));
  const circle=savedObjects.pages[0].objects.find(object=>object.sourceShapeId===shapeIds.get('circle'));
  assert.ok(target&&circle);
  assert.equal(target.sourceObjectName,'Duplicate shape');
  assert.equal(circle.sourceObjectName,target.sourceObjectName);
  const samples=20800, wav=Buffer.alloc(44+samples*2);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(samples*2,40);
  for(let i=0;i<samples;i++)wav.writeInt16LE(Math.round(4000*Math.sin(2*Math.PI*340*i/8000)),44+i*2);
  const audioHash=createHash('sha256').update(wav).digest('hex');
  const media=app.agents.auth.coursewareMedia;
  let task;
  media.getTtsModels=async()=>[{model:'tts-contract',voices:[],providerDefaultVoice:true}];
  media.getTtsQuote=async()=>({kind:'tts',model:'tts-contract',maxPoints:1,maxChars:4000,expiresAt:new Date(Date.now()+60000).toISOString()});
  media.submitConfirmedTts=async(key,input,quote,signal,projectId,check,admit)=>{
   await check();await admit();
   const canonical=[input.kind,input.model,input.input,input.voice??null].reduce((text,field)=>`${text}:${field===null?-1:field.length}:${field??''}`,'courseware-media-v1');
   return task={taskId:randomUUID(),idempotencyKey:key,requestHash:createHash('sha256').update(canonical).digest('hex'),kind:'tts',model:input.model,
    state:'ready',feeState:'settled',reservedPoints:1,actualPoints:1,errorCode:null,assetRef:{assetId:'audio-contract',sha256:audioHash,mime:'audio/wav',byteLength:wav.length}};
  };
  media.get=async()=>task;media.download=async()=>({task,bytes:wav});
  const {project:edited}=await state.narration.withSaved(sessionId,undefined,saved=>app.core.call('courseware.teaching.write',{sessionId,write:{
   projectId:saved.project.projectId,pageId:saved.project.pages[0].pageId,
   expectedSourceRevision:saved.project.source.revision,expectedTeachingRevision:saved.project.teachingRevision,actions:[{
    id:'circle-speech',type:'speech',text:'沿着圆的边缘看一圈，再找一找教室里还有哪些物体的轮廓是圆形。',visualCues:[{
     id:'circle-entrance',atMs:0,endMs:600,effect:{type:'element_animation',elementId:target.objectId,effect:'fadeIn'},
    },{
     id:'circle-spotlight',atMs:700,endMs:1300,effect:{type:'spotlight',elementId:circle.objectId},
    },{
     id:'circle-highlight',atMs:1450,endMs:2350,effect:{type:'highlight',elementIds:[circle.objectId]},
    }],
   }]}}));
  const {chromium}=await import('playwright-core');
  const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  const played=[];
  await page.exposeFunction('recordLessonAudio',audio=>played.push(audio));
  await page.addInitScript(()=>{
   const capture=event=>{
    const audio=event.currentTarget;
    if(audio.tagName==='AUDIO')void window.recordLessonAudio({time:audio.currentTime,duration:audio.duration});
   };
   const play=HTMLMediaElement.prototype.play;
   HTMLMediaElement.prototype.play=function(){
    this.addEventListener('ended',capture,true);
    return play.call(this);
   };
  });
  await page.goto(editor.url,{waitUntil:'domcontentloaded'});
  const office=app.agents.editor(sessionId);
  for(let deadline=Date.now()+60000;!office.status().nativeTeaching;){
   assert.ok(Date.now()<deadline&&!office.status().failure,JSON.stringify(office.status()));
   await delay(125);
  }
  const voiced=await post('/api/teaching',{sessionId,action:'media-prepare',args:{kind:'tts',sourceSha256:edited.source.sha256,
   pageNumber:1,actionId:'circle-speech',model:'tts-contract',voice:null}});
  assert.equal(voiced.saved,true);
  assert.notEqual(voiced.sourceSha256,edited.source.sha256,'Last audio should materialize native animation');
  assert.equal(office.sourceHash(),voiced.sourceSha256,'The open editor should load the committed source');
  assert.equal((await office.getContext()).page,1);
  const {savedObjects:preservedObjects}=await app.core.call('courseware.project.context',{sessionId,projectId:project.projectId});
  for(const object of [target,circle]){
   assert.equal(preservedObjects.pages[0].objects.find(item=>item.objectId===object.objectId)?.sourceShapeId,object.sourceShapeId);
  }
  const{revision}=await app.core.call('courseware.classroom.get',{sessionId,projectId:project.projectId});
  assert.equal(revision,null,'Sync should work before opening the separate classroom view');
  const {project:committed}=await post('/api/teaching',{sessionId,action:'context'});
  const fixed=await post('/api/classroom/fixed',{sessionId,action:'build',teachingRevision:committed.teachingRevision,sourceSha256:voiced.sourceSha256});
  if(fixed.status==='review')await post('/api/classroom/fixed',{sessionId,action:'approve',id:fixed.id,codes:[...new Set(fixed.diagnostics.map(diagnostic=>diagnostic.code))]});
  const {url}=await post('/api/classroom/fixed',{sessionId,action:'play',id:fixed.id});
  const token=new URL(url).searchParams.get('token');
  const fixedPackage=await fetch(`${app.url}/classroom-preview/data/${token}/fixed-package`).then(response=>response.json());
  assert.ok(fixedPackage.pages[0].actions.some(action=>action.type==='speech'&&action.audioAssetId==='tts-'+audioHash));
  await post('/api/classroom/fixed',{sessionId,action:'cancel',id:fixed.id});
  let deliveryBytes;
  app.agents.auth.uploadCoursewareDelivery=async bytes=>{
   deliveryBytes=bytes;
   return {fileUrl:'https://example.com/circle.zip',packageHash:createHash('sha256').update(bytes).digest('hex')};
  };
  const remote={synced:true,courseId:42,revisionId:'circle-v1',cloudRevisionId:'circle-v1',version:1};
  app.agents.auth.coursewareDeliveryRequest=async action=>action==='sync'||deliveryBytes?remote:{synced:false};
  const sync={sessionId,title:'认识圆',action:'sync'};
  const delivery=await post('/api/classroom/delivery',sync);
  if(delivery.review)await post('/api/classroom/delivery',{...sync,reviewId:delivery.review.id});
  const archive=await JSZip.loadAsync(deliveryBytes);
  const {classroom}=JSON.parse(await archive.file('meta.json').async('string'));
  const {actions}=classroom.scenes[0];
  const speech=actions.find(action=>action.type==='speech');
  assert.equal(speech.text,edited.pages[0].actions[0].text);
  assert.deepEqual(await archive.file(speech.audioUrl).async('nodebuffer'),wav);
  assert.ok(actions.some(action=>action.type==='element_animation'&&action.effect==='fadeIn'&&action.duration===600));
  assert.deepEqual(actions.filter(action=>action.effect==='fadeIn'&&action.speechCue?.speechActionId===speech.id)
   .map(action=>action.speechCue.atMs),[700,1450]);
  const checked=await post('/api/teaching',{sessionId,action:'media-context'});
  assert.equal(checked.playbackPreflight?.ready,true);
  assert.equal(checked.pages[0].speeches[0].audioAssetId,'tts-'+audioHash);
  const review=savedContentReview({saved:state.narration,sessionId,classroom:state.classroom,assertEditorSaved(){},
   taskRoute:async()=> 'plain',progress:app.core.progress});
  const evidence=await review.evidence(()=>true,[1]);
  assert.ok(JSON.stringify(evidence.pages[0]).includes('Distinguish a circle from shapes with corners'));
  const reviewed=await review.submit(()=>true,{...evidence,pageNumbers:[1],findings:[{pageNumber:1,code:'NARRATION_INCOMPLETE',
   message:'讲解遗漏了圆形与有角图形的对比。',repair:'narration',repairable:true}]});
  assert.equal(reviewed.contentReview.ready,false);
  assert.equal(reviewed.contentReview.issues[0].code,'NARRATION_INCOMPLETE');
  assert.equal(reviewed.contentReview.teachingRevision,checked.teachingRevision);
  const frame=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'));
  const panel=frame.locator('.deckwise-teaching-sidebar');
  try{
   await panel.getByRole('button',{name:'幻灯片放映',exact:true}).click({timeout:20000});
   await frame.waitForFunction(()=>window.Asc.editor.WordControl.m_oLogicDocument.Slides[0].timing.getAllAnimEffects()
    .some(effect=>!effect.isIdle()&&!effect.isAtEnd()),{},{timeout:10000});
   await frame.locator('[data-attention-kind="spotlight"]').waitFor({timeout:10000});
   await frame.locator('[data-attention-kind="highlight"]').waitFor({timeout:10000});
   await panel.getByText('本页教学播放完成',{exact:true}).waitFor({timeout:10000});
   assert.ok(played.some(({time,duration})=>duration>=2.5&&Math.abs(time-duration)<0.1),JSON.stringify(played));
  }catch(error){
   const shapes=await frame.evaluate(()=>{
    const tree=window.Asc.editor.WordControl.m_oLogicDocument.Slides[0].cSld.spTree;
    const report=items=>items.flatMap(shape=>[shape.getUniNvProps?.()?.cNvPr?.id,shape.getUniNvProps?.()?.cNvPr?.name,report(shape.spTree??[])]);
    return report(tree);
   });
   throw Error((await panel.innerText())+'\n'+JSON.stringify({target,shapes})+'\n'+error.message,{cause:error});
  }
  const save=await post('/api/editor/save',{sessionId});
  const afterSave=await post('/api/teaching',{sessionId,action:'media-context'});
  assert.equal(afterSave.sourceSha256,save.sha256);
  assert.equal(afterSave.playbackPreflight?.ready,true);
  assert.deepEqual(afterSave.pages[0].effects,checked.pages[0].effects);
  assert.equal(afterSave.pages[0].speeches[0].audioAssetId,'tts-'+audioHash);

  const checkpoint={id:'circle-checkpoint',type:'interaction_checkpoint',checkpointId:'circle-review',checkpointKind:'chapter_summary',
   chapterId:'circle',chapterTitle:'认识圆',question:'教室里哪个物体的边缘是圆形？',
   referenceAnswer:{summary:'钟表的边缘是圆形。',keyPoints:['钟表']},
   context:{chapterSummary:'找出圆形轮廓',sourceSceneIds:[committed.pages[0].pageId]}};
  const {project:withCheckpoint}=await state.narration.withSaved(sessionId,undefined,saved=>app.core.call('courseware.teaching.write',{sessionId,write:{
   projectId:saved.project.projectId,pageId:saved.project.pages[0].pageId,
   expectedSourceRevision:saved.project.source.revision,expectedTeachingRevision:saved.project.teachingRevision,
   actions:[...saved.project.pages[0].actions,checkpoint],
  }}));
  const mixedReview=savedContentReview({saved:state.narration,sessionId,classroom:state.classroom,assertEditorSaved(){},
   taskRoute:async()=> 'plain',progress:app.core.progress});
  const mixedEvidence=await mixedReview.evidence(()=>true,[1]);
  assert.ok(mixedEvidence.pages[0].actions.some(action=>action.id===checkpoint.id),'Pi evidence includes the oral activity');
  assert.ok(JSON.stringify(mixedEvidence.pages[0].actions).includes('highlight'),'Pi evidence includes saved focus effects');
  assert.ok(JSON.stringify(mixedEvidence.pages[0]).includes('Distinguish a circle from shapes with corners'));
  const mixed=await mixedReview.submit(()=>true,{...mixedEvidence,pageNumbers:[1],findings:[{pageNumber:1,code:'NARRATION_INCOMPLETE',
   message:'讲解遗漏了圆形与有角图形的对比。',repair:'narration',repairable:true}]});
  assert.equal(mixed.contentReview.ready,false);
  assert.equal(mixed.contentReview.teachingRevision,withCheckpoint.teachingRevision);
  assert.deepEqual(mixed.contentReview.issues.map(({code,repair})=>({code,repair})),[{code:'NARRATION_INCOMPLETE',repair:'narration'}]);
  await panel.getByRole('button',{name:'刷新',exact:true}).click();
  await frame.getByLabel('问题',{exact:true}).waitFor({timeout:45000});
  const completedEarlier=played.length;
  await panel.getByRole('button',{name:'幻灯片放映',exact:true}).click();
  const stale=panel.getByText(/Teaching view changed; reload current page/);
  for(const deadline=Date.now()+30000;played.length===completedEarlier&&Date.now()<deadline;){
   assert.equal(await stale.count(),0,'Reading the oral activity invalidated the playback view');
   await delay(100);
  }
  assert.ok(played.slice(completedEarlier).some(({time,duration})=>duration>=2.5&&Math.abs(time-duration)<0.1),await panel.innerText());
 }
});

test('Host shell approval, refusal, cancellation, timeout and readonly modes stay enforced',async t=>{
 const{app,directory,session,state,tool}=await setup(t);await app.core.call('session.configure',{id:session.id,mode:'agent',permissionMode:'ask'});
 let settled=false;const pending=tool('Bash').execute({command:"printf approved > approved.txt"}).finally(()=>settled=true);
 const request=await waitFor(()=>app.agents.permissions.list(session.id)[0]);assert.equal(settled,false);assert.equal(request.toolName,'Bash');
 await app.agents.permissions.resolve(session.id,request.requestId,'allow-once');await pending;assert.equal(await readFile(join(directory,'approved.txt'),'utf8'),'approved');
 const denied=tool('Bash').execute({command:'touch denied.txt'});const deniedCheck=assert.rejects(async()=>{const result=await denied;const value=JSON.parse(result.output[0].text);if(!value.ok)throw Error(value.error??JSON.stringify(value));},/denied|拒绝|permission/i);
 const rejection=await waitFor(()=>app.agents.permissions.list(session.id)[0]);await app.agents.permissions.resolve(session.id,rejection.requestId,'deny');await deniedCheck;await assert.rejects(()=>access(join(directory,'denied.txt')));
 const cancel=new AbortController();const waiting=tool('Bash').execute({command:'touch canceled.txt'},undefined,withAbortSignal(cancel.signal,context));const checked=assert.rejects(waiting,/取消/);
 await waitFor(()=>app.agents.permissions.list(session.id)[0]);cancel.abort();await checked;assert.equal(app.agents.permissions.list(session.id).length,0);await assert.rejects(()=>access(join(directory,'canceled.txt')));
 await app.core.call('session.configure',{id:session.id,mode:'agent',permissionMode:'auto'});
 const running=tool('Bash').execute({command:'sleep 20; touch late.txt'});const killed=assert.rejects(running,/取消/);await waitFor(()=>state.shells.size);await delay(120);await app.agents.abort(session.id);await killed;await assert.rejects(()=>access(join(directory,'late.txt')));
 const timed=await runBash(app.core,session.id,{command:'sleep 5; touch timeout.txt',timeoutMs:1000});assert.equal(timed.ok,false);await assert.rejects(()=>access(join(directory,'timeout.txt')));
 await app.core.call('session.configure',{id:session.id,mode:'chat'});await assert.rejects(()=>runBash(app.core,session.id,{command:'touch readonly.txt'}),/Agent/);await assert.rejects(()=>access(join(directory,'readonly.txt')));
});

test('Plan and Goal modes can search the workspace without enabling Bash',async t=>{
 const{app,directory,session,state,tool}=await setup(t);
 const lesson=join(directory,'第 1 课.md');
 await writeFile(lesson,'课件主题');
 const call=app.core.call.bind(app.core);
 app.core.call=(name,args)=>name==='commandShells.list'
  ? Promise.resolve({effective:{id:'windows-powershell',label:'Windows PowerShell',dialect:'powershell',available:true}})
  : call(name,args);
 await state.refreshExtensions();
 const watch=await state.conversation.watch(context);
 try{assert.match(watch.value.docs['pi.agent'].instructions,/当前 Shell 是 Windows PowerShell.*Get-Content -LiteralPath/);}
 finally{await watch.stop();app.core.call=call;}
 const plugin={fullName:'plugin_fixture_inspect',description:'Inspect lesson metadata',planSafeActions:['inspect'],
  schema:{type:'object',properties:{action:{enum:['inspect','replace']}},required:['action']},execute:async(args,ctx)=>({action:args.action,mode:ctx.mode})};
 app.agents.plugins.tools=()=>[plugin];
 for(const mode of ['plan','goal']){
  const configured=await app.core.call('session.configure',{id:session.id,mode});await state.configure(configured.session);await state.refreshExtensions();
  assert.match((await tool('Glob').execute({path:directory,pattern:'*.md'})).output[0].text,/第 1 课\.md/);
  assert.match((await tool('Grep').execute({path:lesson,pattern:'课件'})).output[0].text,/课件主题/);
  assert.match((await tool('Read').execute({path:lesson})).output[0].text,/课件主题/);
  await assert.rejects(()=>tool('Glob').execute({path:'..',pattern:'*'}),/超出当前工作区/);
  await assert.rejects(()=>tool('Grep').execute({path:'缺少的课件.md',pattern:'课件'}),/找不到路径.*缺少的课件\.md/);
  await assert.rejects(()=>tool('Read').execute({path:'缺少的课件.md'}),/找不到路径.*缺少的课件\.md/);
  assert.deepEqual(JSON.parse((await tool(plugin.fullName).execute({action:'inspect'})).output[0].text),{action:'inspect',mode});
  await assert.rejects(()=>tool(plugin.fullName).execute({action:'replace'}),/禁止执行/);
  await assert.rejects(()=>tool('Bash').execute({command:'touch planning-write.txt'}));
  await assert.rejects(()=>access(join(directory,'planning-write.txt')));
 }
});

test('durable Chat drives initial preview and a separate authorized PPTX export through scripted model calls',async t=>{
 const{app,directory,session,state}=await setup(t),path='.deckwise-ppt/projects/circle',project=join(directory,path);
 const model=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId,contextWindow:300000,maxTokens:20000}],tokensPerSecond:1000000});state.model.models.setProvider(model.provider);
 const call=(name,args)=>fauxAssistantMessage(fauxToolCall(name,args),{stopReason:'toolUse'}),bash=(script,...args)=>call('Bash',{command:['python3',join(root,'.tools/ppt-master/scripts',script),...args].map(q).join(' '),timeoutMs:120000});
 const writes=await Promise.all(['design_spec.md','spec_lock.md','notes/total.md','svg_output/01_circle.svg'].map(async file=>call('Write',{path:join(path,file),content:await readFile(join(root,'fixtures/ordinary-courseware',file),'utf8')})));
 writes.push(call('Write',{path:join(path,'presentation-plan.json'),content:JSON.stringify({version:1,files:[{pageNumber:1,path:'svg_output/01_circle.svg'}],pages:[{pageNumber:1,teaching:{pageType:'slide',phase:'explore',objective:'认识圆',durationSeconds:30,requiredObjects:[]}}]})}));
 model.setResponses([call('courseware_workflow_get',{}),call('Skill',{id:'deckwise/ppt-master'}),bash('attribution_guard.py'),...writes,fauxAssistantMessage('首张页面已保存')]);
 const send=async(text,requestId)=>{const submitted=await app.agents.submit(session.id,{text,attachments:[],requestId});await(await state.harness.submission(submitted.submissionId,context)).wait(context);const chat=await app.agents.state(session.id);assert.equal(chat.failure,null);assert.ok(!chat.entries.some(entry=>entry.role==='toolResult'&&entry.error),JSON.stringify(chat.entries.filter(entry=>entry.error)));return chat;};
 await send('制作一页三年级认识圆的课件，先预览页面','ordinary-preview');
 state.reviewPresentationSource=input=>presentationSourceFingerprint(input.workspace,input.projectPath,input.pages);
 const preview=await waitFor(async()=>{const response=await fetch(app.url+'/api/chat/state?id='+session.id);assert.equal(response.status,200);return (await response.json()).presentationPreview;});
 assert.equal(preview.path,path);await assert.rejects(()=>access(join(project,'exports')));
 model.appendResponses([bash('project_manager.py','validate',project),bash('total_md_split.py',project),bash('finalize_svg.py',project),bash('svg_quality_checker.py',project,'--canonical-authoring','--stage','final','--json'),call('courseware_presentation_preview',{path}),fauxAssistantMessage('页面预览已就绪')]);
 const ready=await send('继续完成页面质量检查','ordinary-check');assert.deepEqual(ready.presentationPreview,preview);
 model.appendResponses([bash('svg_to_pptx.py',project),fauxAssistantMessage('可编辑课件已生成')]);
 const exported=await send('页面内容已确认，请生成可编辑的 PPT 文件','ordinary-export');assert.equal(model.getPendingResponseCount(),0);assert.ok(exported.entries.some(entry=>entry.role==='assistant'&&entry.text==='可编辑课件已生成'));
 const response=await fetch(app.url+'/api/editor/open',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session.id})});const editor=await response.json();assert.equal(response.status,200,JSON.stringify(editor));assert.ok(editor.source.startsWith(join(project,'exports')));
});
