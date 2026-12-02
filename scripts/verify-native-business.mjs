import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../backend/server.mjs';
import {root} from '../backend/core.mjs';
import {savedNarrationKey} from '../native/saved-narration.mjs';
// Narration verification requires deterministic tool selection and must not call a paid model.
if(process.env.DECKWISE_TEST_PAGE_NARRATION==='1'||process.env.DECKWISE_TEST_CHANGE_PLAN==='1'){
 assert.ok(!process.env.DECKWISE_NEXT_MODEL_MODE||process.env.DECKWISE_NEXT_MODEL_MODE==='faux','Narration verification requires faux model mode');
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';
}
const directory=await mkdtemp(join(root,'.tools/results/native-end-to-end-'));
const app=await startServer({port:0,directory,...(process.env.DECKWISE_TEST_IMPORT_PICKER==='1'?{pickFiles:async()=>[join(root,'fixtures/real-courseware/source.pptx')]}:{})});
const report={directory,checks:[]};let browser;
const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;};
const rpc=(method,params)=>post('/api/rpc',{method,params});
try{
 const {project}=await post('/api/project/create',{name:'真实课件闭环'});
 const {session}=await post('/api/session/create',{title:'12 页真实课件',projectPath:project.path,taskType:'import',educationContext:{bodyPageLimit:8}});
 report.sessionId=session.id;
 let importPath='fixtures/real-courseware/source.pptx';
 if(process.env.DECKWISE_TEST_IMPORT_PICKER==='1'){const selected=await post('/api/composer/pick',{});const files=(await post('/api/composer/import',{sessionId:session.id,token:selected.token})).files;assert.equal(files.length,1);importPath=files[0].path;}
 const imported=await post('/api/import',{sessionId:session.id,path:importPath});
 let parsed;do{await delay(150);parsed=await post('/api/import/status',{jobId:imported.jobId});}while(parsed.status==='RUNNING');
 assert.equal(parsed.status,'SUCCEEDED',JSON.stringify(parsed));assert.equal(parsed.pages,12);
 const opened=await post('/api/import/open',{sessionId:session.id,jobId:imported.jobId});assert.equal(opened.project.pages.length,12);report.checks.push('real 12-page PPTX parsed and project attached');
 const teaching=await post('/api/teaching',{sessionId:session.id,action:'context'});assert.equal(teaching.project.pages.length,12);
 if(process.env.DECKWISE_TEST_EDIT_NARRATION==='1'||process.env.DECKWISE_TEST_TEACHING_HISTORY==='1'){
   const page=teaching.project.pages[0],baseline={pageId:page.pageId,expectedSourceRevision:teaching.project.source.revision,expectedTeachingRevision:teaching.project.teachingRevision};
   const speeches=page.actions.filter(action=>action.type==='speech');const edits=Object.fromEntries(speeches.length?speeches.map((action,index)=>[action.id,`验证讲解 ${index+1}`]):[['new','验证讲解 1']]);
   await post('/api/teaching',{sessionId:session.id,action:'write-narration',args:{...baseline,edits}});
   const changed=await post('/api/teaching',{sessionId:session.id,action:'context'}),actions=changed.project.pages[0].actions;
   assert.ok(actions.some(action=>action.type==='speech'&&action.text==='验证讲解 1'));
   assert.deepEqual(actions.filter(action=>action.type!=='speech'),page.actions.filter(action=>action.type!=='speech'));
   const stale=await fetch(app.url+'/api/teaching',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session.id,action:'write-narration',args:{...baseline,edits}})});assert.equal(stale.status,400);assert.match((await stale.json()).error,/版本已改变/);
   report.checks.push('narration edits preserve other actions and reject stale revisions');
 }
 const editor=await post('/api/editor/open',{sessionId:session.id});
 await mkdir(join(root,'.tools/tmp'),{recursive:true});process.env.TMPDIR=join(root,'.tools/tmp');
 browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1440,height:960}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const teachingRequests=new Map(),teachingReplies=[];
 if(process.env.DECKWISE_TEST_NATIVE_TEACHING==='1'||process.env.DECKWISE_TEST_PAGE_NARRATION==='1'||process.env.DECKWISE_TEST_DIRECT_FADE==='1'){
   page.on('request',request=>{if(new URL(request.url()).pathname==='/api/editor/event'){try{const message=request.postDataJSON()?.message;if(message?.type==='document:teaching-request')teachingRequests.set(message.id,message.payload.operation);}catch{}}});
   page.on('response',response=>{if(new URL(response.url()).pathname==='/api/editor/next')void response.json().then(({command})=>{if(command?.type==='document:teaching-response')teachingReplies.push(command);}).catch(()=>{});});
 }
 await page.goto(editor.url,{waitUntil:'domcontentloaded'});
 assert.equal(await page.evaluate(()=>crossOriginIsolated&&typeof SharedArrayBuffer==='function'),true);
 let state;const deadline=Date.now()+150000;
 do{await delay(300);state=await (await fetch(app.url+'/api/chat/state?id='+session.id)).json();if(state.editor?.failure)throw Error(state.editor.failure);}while(!state.editor?.ready&&Date.now()<deadline);
 assert.equal(state.editor?.ready,true,JSON.stringify(state));
 if(process.env.DECKWISE_TEST_REDO_VISUALS==='1'){
   const action=(name,args={})=>post('/api/editor/visual-review',{sessionId:session.id,action:name,...args});
   const open=app.agents.editor(session.id),before=await open.getContext();
   const review=await action('visual-prepare');
   assert.equal(review.pageNumber,before.page);
   assert.match(review.original.preview,/^data:image\/png;base64,/);
   assert.match(review.nativeTextless.preview,/^data:image\/png;base64,/);
   assert.equal(review.original.width,review.nativeTextless.width);
   assert.equal((await open.getContext()).page,before.page);
   assert.equal((await action('visual-approve',{reviewId:review.reviewId})).approved,true);
   const tool=await open.runCandidateTool('ppt_get_narration_context',{},()=>true);
   assert.ok(tool.capabilities.includes('page-pptx'));
   assert.equal(open.sourceHash(),review.sourceSha256);
   await action('clear');
   assert.ok(!(await open.runCandidateTool('ppt_get_narration_context',{},()=>true)).capabilities.includes('page-pptx'));
   report.checks.push('readonly rendering compares original and textless images and gates redo');
 }
 if(process.env.DECKWISE_TEST_STYLE_BATCH==='1'){
   await post('/api/editor/page',{sessionId:session.id,page:2});
   const reviewAction=(action,args={})=>post('/api/editor/visual-review',{sessionId:session.id,action,...args});
   const candidateAction=(action,args={})=>post('/api/editor/candidate',{sessionId:session.id,action,...args});
   const office=app.agents.editor(session.id);
   const run=(name,args={})=>office.runCandidateTool(name,args,()=>true);
   const original=office.sourceHash();
   const agent=await app.agents.get(session.id);
   agent.complete=async({data})=>{
     const {slideId,sourceHash,canvas,pageText,visualMasterAssetId,cleanPlateAssetId}=JSON.parse(data);
     return {text:JSON.stringify({version:1,slideId,sourceHash,canvas,visualMasterAssetId,cleanPlateAssetId,elements:[
       {id:'courseware-title',type:'native_text',bboxPx:[80,80,1000,160],zIndex:1,content:pageText.split('\n').find(line=>line.trim())??'课堂活动',
         style:{fontFace:'Arial',fontSizePt:32,color:'#173B65',align:'left'}},
     ]})};
   };
   const originalReview=await reviewAction('visual-prepare');
   await reviewAction('visual-approve',{reviewId:originalReview.reviewId});
   const {baseline}=await run('ppt_get_narration_context');
   const representative=await run('ppt_propose_page_redo',{kind:'page-pptx',baseline,instruction:'统一为蓝色标题与大字号'});
   assert.equal(representative.applied,false);
   const style=await reviewAction('style-prepare',{candidateId:representative.candidateId});
   assert.match(style.preview.preview,/^data:image\/png;base64,/);
   const pageIds=[style.pageId,style.pages.find(item=>item.pageNumber===5).pageId];
   await reviewAction('style-approve',{reviewId:style.reviewId,pageIds});
   const context=await run('ppt_get_narration_context');
   assert.deepEqual(context.styleBatch.pageIds,pageIds);
   const batch=await run('ppt_propose_page_style_batch',{kind:'page-style-batch',baseline:context.baseline,styleBatch:context.styleBatch});
   assert.deepEqual(batch.targetPageIds,pageIds);
   assert.equal(batch.applied,false);
   const reviewed=await candidateAction('review',{candidateId:batch.candidateId});
   assert.equal(reviewed.lineageVerified,true);
   assert.equal(reviewed.pageCount,12);
   await candidateAction('reject',{reviewId:reviewed.reviewId});
   assert.equal(office.sourceHash(),original);
   assert.equal((await office.getContext()).page,2);
   report.checks.push('readonly representative and exactly two style-batch targets compiled into a verified isolated PPTX candidate');
 }
 if(process.env.DECKWISE_TEST_CHANGE_PLAN==='1'){
   await post('/api/editor/page',{sessionId:session.id,page:2});
   const agent=await app.agents.get(session.id);
   const {fauxProvider,fauxAssistantMessage,fauxToolCall}=await import('@earendil-works/pi-ai/providers/faux');
   const fixture=fauxProvider({models:[{id:'deckwise-demo',contextWindow:128000,maxTokens:1000}]});
   const staged=(name,args)=>fauxAssistantMessage(fauxToolCall(name,args,{id:randomUUID()}),{stopReason:'toolUse'});
   const open=app.agents.editor(session.id);
   const {editor:{editGeneration,page:target}}=await open.runCandidateTool('ppt_get_narration_context',{},()=>true);
   assert.equal(target,2);
   fixture.setResponses([
     staged('ppt_get_presentation_text',{maxChars:40}),
     staged('ppt_record_change_plan',{editGeneration,changes:[
       {label:'添加渐隐切换',toolName:'ppt_set_slide_fade'},
       {label:'添加复习提示',toolName:'ppt_add_slide_text'},
     ]}),
     staged('ppt_set_slide_fade',{editGeneration}),
     fauxAssistantMessage('第一项修改已响应，第二项仍待执行。'),
   ]);
   agent.model.models.setProvider(fixture.provider);
   await post('/api/chat/input',{sessionId:session.id,text:'记录两项修改并只执行第一项',requestId:randomUUID()});
   const timeout=Date.now()+90000;let turn;
   do{
     await delay(200);
     for(const pending of app.agents.permissions.list(session.id))await app.agents.permissions.resolve(session.id,pending.requestId,'allow-once');
     turn=await app.agents.state(session.id);
   }while(turn.busy&&Date.now()<timeout);
   assert.equal(turn.busy,false);
   assert.equal(turn.failure,null,JSON.stringify(turn.failure));
   for(const name of ['ppt_record_change_plan','ppt_set_slide_fade']){
     const entry=turn.entries.find(item=>item.toolName===name);
     assert.ok(entry&&!entry.isError, JSON.stringify(turn.entries.map(({toolName,text,isError})=>({toolName,text:text?.slice(0,320),isError}))));
   }
   const plan=JSON.parse(turn.entries.find(item=>item.toolName==='ppt_record_change_plan').text);
   const binding=await app.agents.editor(session.id).getContext();
   const recorded=await app.core.call('courseware.project.context',{sessionId:session.id,projectId:'office-'+binding.documentId});
   const change=recorded.chatChanges.find(item=>item.changeGroupId===plan.changeGroupId);
   assert.deepEqual(change.plan.items.map(item=>item.status),['native-unsaved','not-recorded']);
   assert.equal(change.operations.length,1);
   assert.equal(change.operations[0].outcome.state,'acknowledged');
   assert.equal(change.operations[0].outcome.page,2);
   assert.equal(app.agents.editor(session.id).status().dirty,true);
   await post('/api/editor/save',{sessionId:session.id});
   report.checks.push('Pi Durable declared two planned changes and recorded one native WiseOffice response and one omitted step');
 }
 if(process.env.DECKWISE_TEST_EDIT_NARRATION==='1'){
   const result=await fetch(app.url+'/api/editor/image',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session.id,action:'prepare',source:'canvas',operation:'insert',intentId:'fixture-image'})});
   assert.equal(result.status,400);
   assert.match((await result.json()).error,/frozen after narration starts/);
   report.checks.push('saved narration freezes reviewed image placement before any asset lookup');
 }
 if(process.env.DECKWISE_TEST_EMBEDDED_IMAGE_TOOLS==='1'){
   const media=app.agents.auth.coursewareMedia;
   app.agents.auth.getCoursewarePrincipal=()=>({key:'fixture',assertCurrent(){}});
   media.getImageModels=async()=>[{model:'fixture-image-model',supportsReferenceImage:true}];
   media.getImageQuote=async()=>({maxChars:4000,maxPoints:1,expiresAt:new Date(Date.now()+60000).toISOString()});
   const {createCanvas}=await import('../backend/node_modules/@napi-rs/canvas/index.js');
   const artwork=createCanvas(120,80),pixels=artwork.getContext('2d');
   pixels.fillStyle='black';pixels.fillRect(0,0,120,80);
   pixels.fillStyle='gold';pixels.fillRect(25,25,70,30);
   const bytes=artwork.toBuffer('image/png');
   const task={state:'ready',taskId:'fixture-task',idempotencyKey:'fixture-request',requestHash:'a'.repeat(64),assetRef:{mime:'image/png',byteLength:bytes.length}};
   let submissions=0;
   media.submitConfirmedImage=async()=>{submissions++;return task;};
   media.getImage=async()=>task;
   media.downloadImage=async()=>({task,bytes});
   const frame=page.frameLocator('iframe[name="frameEditor"]');
   await frame.getByRole('button',{name:'AI 图片工具',exact:true}).click({timeout:30000});
   await frame.getByRole('button',{name:'插入 AI 图片艺术字',exact:true}).click();
   await frame.getByRole('option',{name:'fixture-image-model',exact:true}).waitFor({state:'attached',timeout:15000});
   await frame.getByPlaceholder('例如：一起去探索！').fill('课程示例');
   await frame.getByRole('button',{name:'自定义风格',exact:true}).click();
   await frame.getByLabel('补充要求',{exact:true}).fill('金色方形字');
   await frame.getByRole('button',{name:'生成预览',exact:true}).click();
   await frame.getByRole('img',{name:'生成效果预览',exact:true}).waitFor({state:'visible',timeout:25000});
   await frame.getByRole('button',{name:'应用到本页',exact:true}).click();
   await frame.getByText('艺术字已插入',{exact:true}).waitFor({state:'visible',timeout:15000});
   assert.equal(submissions,1);
   report.checks.push('embedded WiseOffice generated, previewed and inserted fixture WordArt through the local host');
 }
 if(process.env.DECKWISE_TEST_TEACHING_HISTORY==='1'){
   const frame=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'));assert.ok(frame);
   const counts=await frame.evaluate(()=>{const doc=window.Asc.editor.WordControl.m_oLogicDocument;const before=doc.GetSlidesCount();doc.deleteSlides([doc.Slides[0]]);return [before,doc.GetSlidesCount()];});
   assert.deepEqual(counts,[12,11]);
   await post('/api/editor/save',{sessionId:session.id});
   const current=await post('/api/teaching',{sessionId:session.id,action:'context'});assert.equal(current.project.pages.length,11);
   const history=await post('/api/teaching',{sessionId:session.id,action:'history'});
   const entry=history.entries.find(item=>item.pageId===teaching.project.pages[0].pageId&&item.actions.some(action=>action.text==='验证讲解 1'));
   assert.ok(entry,JSON.stringify(history));
   const target=current.project.pages.find(item=>!item.locked&&item.actions.every(action=>action.type==='audio_clip'));assert.ok(target,'no empty target page');
   const args={pageId:target.pageId,expectedSourceRevision:current.project.source.revision,expectedTeachingRevision:current.project.teachingRevision,historyPageId:entry.pageId,historyRevision:entry.teachingRevision};
   await post('/api/teaching',{sessionId:session.id,action:'restore-history',args});
   const restored=await post('/api/teaching',{sessionId:session.id,action:'context'});const actions=restored.project.pages.find(item=>item.pageId===target.pageId).actions;
   assert.ok(actions.some(action=>action.type==='speech'&&action.text==='验证讲解 1'));assert.deepEqual(actions.filter(action=>action.type==='audio_clip'),target.actions);
   const stale=await fetch(app.url+'/api/teaching',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session.id,action:'restore-history',args})});assert.equal(stale.status,400);
   report.checks.push('deleted real slide teaching history restored without overwriting audio; stale restore rejected');
 }
 if(process.env.DECKWISE_TEST_DIRECT_FADE==='1'){
   const initial=Date.now()+90000;while(!teachingReplies.some(reply=>teachingRequests.get(reply.id)==='open')&&Date.now()<initial)await delay(200);
   const count=teachingReplies.filter(reply=>teachingRequests.get(reply.id)==='open').length;await post('/api/editor/page',{sessionId:session.id,page:2});
   const ready=Date.now()+30000;while(teachingReplies.filter(reply=>teachingRequests.get(reply.id)==='open').length<=count&&Date.now()<ready)await delay(200);
   assert.ok(teachingReplies.filter(reply=>teachingRequests.get(reply.id)==='open').length>count);
   await post('/api/chat/input',{sessionId:session.id,text:'原版直接渐隐',requestId:randomUUID()});let turn;const end=Date.now()+180000;
   do{await delay(200);for(const pending of app.agents.permissions.list(session.id))app.agents.permissions.resolve(session.id,pending.requestId,'allow-once');turn=await app.agents.state(session.id);}while(turn.busy&&Date.now()<end);
   assert.equal(turn.busy,false);assert.equal(turn.failure,null);const result=turn.entries.find(entry=>entry.toolName==='ppt_set_slide_fade');assert.ok(result&&!result.isError,JSON.stringify(turn));
   await post('/api/editor/save',{sessionId:session.id});
   const xml=(await import('node:child_process')).execFileSync('python3',['-c','import sys,zipfile\nprint(zipfile.ZipFile(sys.argv[1]).read("ppt/slides/slide2.xml").decode())',imported.path],{encoding:'utf8'});
   assert.match(xml,/<p:fade(?:\s|\/|>)/);report.checks.push('direct fade inspected, authorized, applied and saved on real page 2');
 }
 if(process.env.DECKWISE_TEST_PAGE_NARRATION==='1'){
   const teachingEnd=Date.now()+90000;while(!teachingReplies.some(reply=>teachingRequests.get(reply.id)==='open')&&Date.now()<teachingEnd)await delay(200);
   const teachingOpen=teachingReplies.find(reply=>teachingRequests.get(reply.id)==='open');assert.ok(teachingOpen&&!teachingOpen.payload.error,JSON.stringify(teachingOpen));
   const openCount=teachingReplies.filter(reply=>teachingRequests.get(reply.id)==='open').length;
   await post('/api/editor/page',{sessionId:session.id,page:2});
   const pageEnd=Date.now()+30000;while(teachingReplies.filter(reply=>teachingRequests.get(reply.id)==='open').length<=openCount&&Date.now()<pageEnd)await delay(200);
   assert.ok(teachingReplies.filter(reply=>teachingRequests.get(reply.id)==='open').length>openCount,'page teaching did not finish opening');
   const agent=await app.agents.get(session.id);agent.complete=async()=>({text:JSON.stringify({blocks:[{type:'speech',text:'这是第二页的讲解词验证内容。'}]})});
   await post('/api/chat/input',{sessionId:session.id,text:'生成本页讲解词：用简洁语言讲解本页',requestId:randomUUID()});
   const turnEnd=Date.now()+120000;let turn;do{await delay(200);for(const pending of app.agents.permissions.list(session.id))app.agents.permissions.resolve(session.id,pending.requestId,'allow-once');turn=await app.agents.state(session.id);}while(turn.busy&&Date.now()<turnEnd);
   assert.equal(turn.busy,false);assert.equal(turn.failure,null);const call=turn.entries.find(entry=>entry.toolName==='ppt_propose_page_narration');assert.ok(call&&!call.isError,JSON.stringify(turn));const result=JSON.parse(call.text);
   assert.equal(result.saved,true);assert.equal(result.applied,true);assert.equal(result.audioReady,false);assert.equal(result.pageNumber,2);
   assert.ok(savedNarrationKey(turn.entries),'actual Pi Durable narration receipt did not trigger native teaching refresh');
   const updated=await post('/api/teaching',{sessionId:session.id,action:'context'});
   assert.ok(JSON.stringify(updated.project.pages[1].actions).includes('这是第二页的讲解词验证内容。'));
   const teachingFrame=page.frames().find(frame=>frame.url().includes('/presentationeditor/main/index.html'));assert.ok(teachingFrame);
   await teachingFrame.getByRole('button',{name:'刷新',exact:true}).click();
   await teachingFrame.getByRole('textbox',{name:'第 1 段讲解'}).waitFor({state:'visible',timeout:15000});
   assert.equal(await teachingFrame.getByRole('textbox',{name:'第 1 段讲解'}).inputValue(),'这是第二页的讲解词验证内容。','native teaching sidebar did not refresh');
   await post('/api/editor/close',{sessionId:session.id});const reopened=await post('/api/editor/open',{sessionId:session.id});
   await page.goto(reopened.url,{waitUntil:'domcontentloaded'});const end=Date.now()+90000;
   do{await delay(300);state=await(await fetch(app.url+'/api/chat/state?id='+session.id)).json();}while(!state.editor?.ready&&Date.now()<end);
   assert.equal(state.editor?.ready,true);const after=await post('/api/teaching',{sessionId:session.id,action:'context'});
   assert.ok(JSON.stringify(after.project.pages[1].actions).includes('这是第二页的讲解词验证内容。'));
   report.checks.push('Pi Durable generated current-page narration with fixture model, persisted and reopened');
 }
 if(process.env.DECKWISE_TEST_FADE==='1'){
   const hash=bytes=>createHash('sha256').update(bytes).digest('hex');const before=hash(await readFile(imported.path));
   await post('/api/editor/page',{sessionId:session.id,page:2});
   await post('/api/chat/input',{sessionId:session.id,text:'生成淡入候选',requestId:randomUUID()});
   const end=Date.now()+120000;let task;
   do{await delay(200);for(const pending of app.agents.permissions.list(session.id))app.agents.permissions.resolve(session.id,pending.requestId,'allow-once');task=await app.agents.state(session.id);}while(task.busy&&Date.now()<end);
   assert.equal(task.busy,false,'candidate turn did not finish');assert.equal(task.failure,null);
   const tool=task.entries.find(entry=>entry.toolName==='ppt_propose_page_fade');assert.ok(tool&&!tool.isError,JSON.stringify(task));
   const candidate=JSON.parse(tool.text);
   assert.equal(candidate.saved,false);assert.equal(candidate.reviewState,'needs-review');
   const review=await post('/api/editor/candidate',{sessionId:session.id,action:'review',candidateId:candidate.candidateId});
   assert.equal(review.lineageVerified,true);assert.equal(review.pageCount,12);assert.equal(hash(await readFile(imported.path)),before);
   await post('/api/editor/candidate',{sessionId:session.id,action:'reject',reviewId:review.reviewId});
   report.checks.push('Pi Durable tool generated a verified fade candidate from real 12-page PPTX; rejection preserved the source');
   const next=await post('/api/editor/candidate',{sessionId:session.id,action:'generate-fade'});
   const reviewed=await post('/api/editor/candidate',{sessionId:session.id,action:'review',candidateId:next.candidateId});
   assert.equal(reviewed.lineageVerified,true);await post('/api/editor/candidate',{sessionId:session.id,action:'adopt',reviewId:reviewed.reviewId});
   assert.equal(hash(await readFile(imported.path)),reviewed.outputSha256);
   assert.equal((await app.core.call('courseware.sourceAdoption.forPath',{sessionId:session.id,sourcePath:imported.path})).adoption,null);
   assert.equal((await post('/api/teaching',{sessionId:session.id,action:'context'})).project.pages.length,12);
   report.checks.push('real 12-page PPTX fade candidate adopted, teaching committed and editor reopened');
 }
 if(process.env.DECKWISE_TEST_NATIVE_TEACHING==='1'){
   const end=Date.now()+30000;while(!state.editor?.nativeTeaching&&Date.now()<end){await delay(200);state=await (await fetch(app.url+'/api/chat/state?id='+session.id)).json();}
   assert.equal(state.editor?.nativeTeaching,true,'native teaching handshake failed');
   const deadline=Date.now()+90000;while(!teachingReplies.some(reply=>teachingRequests.get(reply.id)==='open')&&Date.now()<deadline)await delay(200);
   const reply=teachingReplies.find(reply=>teachingRequests.get(reply.id)==='open');assert.ok(reply,'teaching open did not respond');assert.ok(!reply.payload.error,reply.payload.error);assert.equal(reply.payload.result.project.pages.length,12);
   report.checks.push('native teaching sidebar opens the real 12-page teaching project');
   const frame=page.frames().find(frame=>frame.url().includes('/presentationeditor/main/index.html'));assert.ok(frame);
   await frame.getByText('添加讲解',{exact:true}).click();
   await frame.getByRole('textbox',{name:'第 1 段讲解'}).fill('这是一段真实课件教学保存验证。');
   await frame.getByRole('button',{name:'保存本页教学'}).click();
   const endWrite=Date.now()+60000;while(!teachingReplies.some(reply=>teachingRequests.get(reply.id)==='write')&&Date.now()<endWrite)await delay(200);
   const write=teachingReplies.find(reply=>teachingRequests.get(reply.id)==='write');assert.ok(write,'teaching write did not respond');assert.ok(!write.payload.error,write.payload.error);
   const savedTeaching=await post('/api/teaching',{sessionId:session.id,action:'context'});
   assert.ok(JSON.stringify(savedTeaching.project.pages[0].actions).includes('这是一段真实课件教学保存验证。'));
   report.checks.push('native sidebar teaching edit is saved to the original courseware project');
   assert.equal((await post('/api/editor/teaching',{sessionId:session.id,open:false})).teachingOpen,false);
   assert.equal(await frame.getByText('添加讲解',{exact:true}).isVisible(),false);
   assert.equal((await post('/api/editor/teaching',{sessionId:session.id,open:true})).teachingOpen,true);
   await frame.getByText('添加讲解',{exact:true}).waitFor({state:'visible'});
   report.checks.push('teaching sidebar can be closed and reopened');
   await page.screenshot({path:join(directory,'teaching.png')});
 }
 report.checks.push('WiseOffice ready with page lineage and cross-origin isolation');
 const before=await readFile(imported.path);
 const saved=await post('/api/editor/save',{sessionId:session.id});assert.ok(saved.sha256);
 const bytes=await readFile(imported.path);assert.equal(createHash('sha256').update(bytes).digest('hex'),saved.sha256);
 if(process.env.DECKWISE_TEST_EMBEDDED_IMAGE_TOOLS==='1'){
   const {execFileSync}=await import('node:child_process');
   const xml=execFileSync('python3',['-c','import sys,zipfile; print(zipfile.ZipFile(sys.argv[1]).read("ppt/slides/slide1.xml").decode())',imported.path],{encoding:'utf8'});
   assert.match(xml,/deckwise-art-text\/1/);
   assert.match(xml,/课程示例/);
   report.checks.push('embedded WordArt metadata preserved in the saved PPTX');
 }
 const reopened=await post('/api/teaching',{sessionId:session.id,action:'context'});assert.equal(reopened.project.pages.length,process.env.DECKWISE_TEST_TEACHING_HISTORY==='1'?11:12);assert.equal(reopened.project.source.sha256,saved.sha256);
 if(process.env.DECKWISE_TEST_NATIVE_TEACHING==='1')assert.ok(JSON.stringify(reopened.project.pages[0].actions).includes('这是一段真实课件教学保存验证。'),'teaching edit was lost after PPT save');
 assert.equal(reopened.project.educationContext.bodyPageLimit,8);
 const pending=await app.core.call('courseware.nativeSave.forPath',{sessionId:session.id,sourcePath:imported.path});assert.equal(pending.save,null);
 report.checks.push(`durable native-save receipt committed to actual source; ${reopened.project.pages.length} pages and body quota preserved`);
 await page.screenshot({path:join(directory,'office.png')});
 if(process.env.DECKWISE_NEXT_VERIFY_REAL_MODEL==='1'){
   const input={sessionId:session.id,text:'只读取当前课件的文字，不修改、不保存、不生成图片或语音。调用 ppt_get_text，告诉我总页数，并从实际文字中列出 Quiz 或练习页面的主题。',requestId:randomUUID()};
   await post('/api/chat/input',input);
   const end=Date.now()+150000;do{await delay(300);state=await app.agents.state(session.id);}while(state.busy&&Date.now()<end);
   assert.equal(state.busy,false);assert.equal(state.failure,null);const result=state.entries.find(e=>e.toolName==='ppt_get_text');assert.ok(result,JSON.stringify(state));assert.equal(JSON.parse(result.text).totalSlides,12);assert.ok(!result.isError);
   report.checks.push('actual DeckWise managed model calls bound PPT text tool and reads 12 pages');
   report.model=state.model;report.answer=state.entries.filter(e=>e.role==='assistant').map(e=>e.text).join('\n');
 }
 report.saved=saved;report.sourceBytes=before.length;report.editorErrors=errors;report.passed=true;
 console.log(JSON.stringify(report,null,2));
}finally{await browser?.close();await app.close();await writeFile(join(directory,'report.json'),JSON.stringify(report,null,2));}
