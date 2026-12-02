import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../backend/server.mjs';
import {root} from '../backend/core.mjs';
import * as domain from '../backend/domain.mjs';
import * as authoring from '../.tools/business/pptx-worker/authoring.mjs';

const directory=await mkdtemp(join(root,'.tools/results/native-checkpoint-'));
process.env.DECKWISE_NEXT_MODEL_MODE='faux';
const app=await startServer({port:0,directory});let browser;
const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const value=await response.json();assert.equal(response.status,200,JSON.stringify(value));return value;};
try {
 const {project}=await post('/api/project/create',{name:'互动检查'});
 const {session}=await post('/api/session/create',{projectPath:project.path,taskType:'scene'});
 const plan={title:'互动检查',bodyPageLimit:1,pages:[{title:'互动提问',visibleText:[],visualIntent:'互动模板',narration:'',teaching:{phase:'practice',objective:'讨论',durationSeconds:30,requiredObjects:[],pageType:'interactive',question:{text:'原始互动问题',response:{kind:'discussion',options:[],answerIndices:[]},referenceAnswer:{summary:'原始参考',keyPoints:['原始关键点']},constraintPrompt:'简短回答'}}}]};
 if(process.env.DECKWISE_TEST_EMPTY_KEYPOINTS==='1')plan.pages[0].teaching.question.referenceAnswer.keyPoints=[];
 const json=JSON.stringify(plan),sha=createHash('sha256').update(json).digest('hex');
 const dir=join(project.path,'.deckwise-ppt/scenes',session.id);await mkdir(dir,{recursive:true});await writeFile(join(dir,'plan.json'),json);
 await app.core.call('courseware.scenePlan.approve',{sessionId:session.id,sha256:sha});
 const deck=await domain.buildSceneCourseDeck({sessionId:session.id,modelKey:'unused',pages:domain.parseSceneCoursePlan(json).pages,visuals:[],canvas:{width:1000,height:562.5}},async()=>{throw Error('unexpected model call');},authoring);
 const staged=await domain.stageGeneratedSceneCourse({workspace:project.path,sessionId:session.id,title:plan.title,...deck,sceneMapping:deck.mapping,sceneProof:{planSha256:sha,principalKey:'a'.repeat(64),selectedIntentIds:[]},host:app.core});
 const wav=Buffer.alloc(1644);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(1600,40);
 const audioSha=createHash('sha256').update(wav).digest('hex');let ttsTask,submissions=0;
 const auth=app.agents.auth;auth.getCoursewarePrincipal=()=>({key:'a'.repeat(64),assertCurrent(){}});
 auth.coursewareMedia.getTtsModels=async()=>[{model:'fixture-tts',voices:['fixture-voice']}];
 auth.coursewareMedia.getTtsQuote=async()=>({kind:'tts',model:'fixture-tts',maxPoints:1,maxChars:4000,expiresAt:new Date(Date.now()+60000).toISOString()});
 auth.coursewareMedia.findTts=async()=>ttsTask??null;
 auth.coursewareMedia.submitConfirmedTts=async(key,input,quote,signal,projectId,check,admit)=>{await check();await admit();submissions++;ttsTask={taskId:'fixture-tts',state:'ready',assetRef:{assetId:'fixture-audio',mime:'audio/wav',sha256:audioSha,byteLength:wav.length}};return ttsTask;};
 auth.coursewareMedia.get=async()=>ttsTask;auth.coursewareMedia.download=async()=>({task:ttsTask,bytes:wav});
 let referenceInput;
 const state=await app.agents.get(session.id);
 state.classroom.input.completeReference=async (_sessionId,data)=>{referenceInput=JSON.parse(data);return JSON.stringify({summary:'更新后的参考答案',keyPoints:['更新后的关键点'],constraintPrompt:'更新后的约束'});};
 await post('/api/classroom',{sessionId:session.id,action:'initialize'});
 const editor=await post('/api/editor/open',{sessionId:session.id,theme:'dark'});
 browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1440,height:960}}),requests=new Map(),replies=[],themeCommands=[];
 page.on('request',request=>{if(new URL(request.url()).pathname==='/api/editor/event'){try{const message=request.postDataJSON()?.message;if(message?.type==='document:teaching-request')requests.set(message.id,message.payload.operation);}catch{}}});
 page.on('response',response=>{if(new URL(response.url()).pathname==='/api/editor/next')void response.json().then(({command})=>{if(command?.type==='document:teaching-response')replies.push(command);if(command?.type==='document:configure-ui'&&command.payload.theme)themeCommands.push(command.payload.theme);}).catch(()=>{});});
 await page.goto(editor.url,{waitUntil:'domcontentloaded'});
 const deadline=Date.now()+120000;while(!replies.some(reply=>requests.get(reply.id)==='open')&&Date.now()<deadline)await delay(200);
 const opened=replies.find(reply=>requests.get(reply.id)==='open');assert.ok(opened&&!opened.payload.error,JSON.stringify(opened));assert.ok(opened.payload.result.assessment,'checkpoint did not open in assessment mode');
 const sourceBefore=createHash('sha256').update(await readFile(staged.path)).digest('hex');
 const generatedCandidate=await post('/api/editor/candidate',{sessionId:session.id,action:'generate-fade'});
 assert.equal(createHash('sha256').update(await readFile(staged.path)).digest('hex'),sourceBefore,'candidate generation changed the source');
 const candidateId=generatedCandidate.candidateId;
 const candidateReview=await post('/api/editor/candidate',{sessionId:session.id,action:'review',candidateId});
 assert.equal(candidateReview.candidateId,candidateId);assert.equal(candidateReview.lineageVerified,true);
 const candidateIdentity={sessionId:session.id,projectId:candidateReview.projectId,candidateId};
 const statuses=()=>post('/api/chat/candidate-status',{sessionId:session.id,candidates:[{candidateId,projectId:candidateReview.projectId}]});
 assert.equal((await statuses()).candidates[0].status,'needs-review');
 const candidateFile=await app.core.call('courseware.sourceCandidate.preview',{...candidateIdentity});
 const originalCandidate=await readFile(candidateFile.path);
 assert.notEqual(createHash('sha256').update(originalCandidate).digest('hex'),sourceBefore);
 const transition=execFileSync('python3',['-c','import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1]); print(z.read("ppt/slides/slide1.xml").decode())',candidateFile.path],{encoding:'utf8'});
 assert.match(transition,/<p:fade\s*\/>/);
 const changedPreview=await post('/api/editor/candidate',{sessionId:session.id,action:'preview',reviewId:candidateReview.reviewId});
 await writeFile(candidateFile.path,Buffer.concat([originalCandidate,Buffer.from('changed')]));
 const changedPage=await browser.newPage();await changedPage.goto(changedPreview.url,{waitUntil:'domcontentloaded'});
 const changedHealth=new URL('/health',changedPreview.url);let changedStatus;const changedDeadline=Date.now()+90000;
 try{do{await delay(200);changedStatus=await(await fetch(changedHealth)).json();}while(!changedStatus.ready&&!changedStatus.failure&&Date.now()<changedDeadline);assert.match(changedStatus.failure,/候选课件内容已变化/);}
 finally{await writeFile(candidateFile.path,originalCandidate);await changedPage.close();await post('/api/editor/candidate',{sessionId:session.id,action:'close-preview',reviewId:candidateReview.reviewId});}
 const preview=await post('/api/editor/candidate',{sessionId:session.id,action:'preview',reviewId:candidateReview.reviewId});
 const previewPage=await browser.newPage();await previewPage.goto(preview.url,{waitUntil:'domcontentloaded'});
 const previewHealth=new URL('/health',preview.url);let previewStatus;const previewDeadline=Date.now()+90000;
 do{await delay(200);previewStatus=await(await fetch(previewHealth)).json();}while(!previewStatus.ready&&!previewStatus.failure&&Date.now()<previewDeadline);
 assert.equal(previewStatus.ready,true,JSON.stringify(previewStatus));assert.equal(previewStatus.readOnly,true);assert.equal(previewStatus.canSave,false);
 await post('/api/editor/candidate',{sessionId:session.id,action:'reject',reviewId:candidateReview.reviewId});
 await assert.rejects(fetch(previewHealth));await previewPage.close();
 const rejected=await app.core.call('courseware.sourceCandidate.get',{sessionId:session.id,projectId:candidateReview.projectId,candidateId});assert.equal(rejected.status,'rejected');
 assert.equal((await statuses()).candidates[0].status,'rejected');
 const adoptionCandidate=await post('/api/editor/candidate',{sessionId:session.id,action:'generate-fade'});
 const adoptionReview=await post('/api/editor/candidate',{sessionId:session.id,action:'review',candidateId:adoptionCandidate.candidateId});
 assert.equal(adoptionReview.lineageVerified,true);
 await post('/api/editor/candidate',{sessionId:session.id,action:'adopt',reviewId:adoptionReview.reviewId});
 assert.equal(createHash('sha256').update(await readFile(staged.path)).digest('hex'),adoptionReview.outputSha256);
 assert.equal((await app.core.call('courseware.sourceAdoption.forPath',{sessionId:session.id,sourcePath:staged.path})).adoption,null);
 const adopted=await app.core.call('courseware.sourceCandidate.get',{sessionId:session.id,projectId:adoptionReview.projectId,candidateId:adoptionCandidate.candidateId});assert.equal(adopted.status,'adopted');
 assert.equal((await post('/api/chat/candidate-status',{sessionId:session.id,candidates:[{projectId:adoptionReview.projectId,candidateId:adoptionCandidate.candidateId}]})).candidates[0].status,'adopted');
 const recoveryCandidate=await post('/api/editor/candidate',{sessionId:session.id,action:'generate-fade'});
 const recoveryReview=await post('/api/editor/candidate',{sessionId:session.id,action:'review',candidateId:recoveryCandidate.candidateId});
 let preparedRecovery;
 await state.narration.withSaved(session.id,undefined,async saved=>{
   preparedRecovery=await app.core.call('courseware.sourceAdoption.prepare',{sessionId:session.id,jobId:saved.jobId,candidateId:recoveryCandidate.candidateId,sourcePath:staged.path});
 });
 const preRecoveryHash=createHash('sha256').update(await readFile(staged.path)).digest('hex');
 await post('/api/editor/close',{sessionId:session.id});
 await post('/api/editor/open',{sessionId:session.id});
 assert.equal((await app.core.call('courseware.sourceAdoption.forPath',{sessionId:session.id,sourcePath:staged.path})).adoption,null);
 assert.equal(createHash('sha256').update(await readFile(staged.path)).digest('hex'),preRecoveryHash);
 assert.equal(preparedRecovery.adoption.status,'pending');assert.equal(recoveryReview.lineageVerified,true);
 await page.reload({waitUntil:'domcontentloaded'});
 const recoveryDeadline=Date.now()+90000;let recoveryStatus;
 do{await delay(200);recoveryStatus=(await(await fetch(app.url+'/api/chat/state?id='+session.id)).json()).editor;}while(!recoveryStatus.ready&&Date.now()<recoveryDeadline);
 assert.equal(recoveryStatus.ready,true,JSON.stringify(recoveryStatus));
 const interruptedCandidate=await post('/api/editor/candidate',{sessionId:session.id,action:'generate-fade'});
 const interruptedReview=await post('/api/editor/candidate',{sessionId:session.id,action:'review',candidateId:interruptedCandidate.candidateId});
 let interrupted;
 await state.narration.withSaved(session.id,undefined,async saved=>{interrupted=await app.core.call('courseware.sourceAdoption.prepare',{sessionId:session.id,jobId:saved.jobId,candidateId:interruptedCandidate.candidateId,sourcePath:staged.path});});
 await domain.installSourceCandidate(project.path,staged.path,interrupted.adoption.adoptionId,interrupted.path,interrupted.adoption.sourceSha256,interrupted.adoption.outputSha256);
 await post('/api/editor/close',{sessionId:session.id});await post('/api/editor/open',{sessionId:session.id});
 assert.equal((await app.core.call('courseware.sourceAdoption.forPath',{sessionId:session.id,sourcePath:staged.path})).adoption,null);
 assert.equal(createHash('sha256').update(await readFile(staged.path)).digest('hex'),interruptedReview.outputSha256);
 await page.reload({waitUntil:'domcontentloaded'});
 const interruptedDeadline=Date.now()+90000;
 do{await delay(200);recoveryStatus=(await(await fetch(app.url+'/api/chat/state?id='+session.id)).json()).editor;}while(!recoveryStatus.ready&&Date.now()<interruptedDeadline);
 assert.equal(recoveryStatus.ready,true,JSON.stringify(recoveryStatus));
 const invalidCandidate=await fetch(app.url+'/api/editor/candidate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:session.id,action:'reject',reviewId:'unknown'})});
 assert.notEqual(invalidCandidate.status,200,'unknown candidate review must not be rejected');
 let inspection=await post('/api/editor/inspect',{sessionId:session.id,action:'start'});
 const canceledId=inspection.checkId;await post('/api/editor/inspect',{sessionId:session.id,action:'cancel',checkId:canceledId});
 inspection=await post('/api/editor/inspect',{sessionId:session.id,action:'start'});assert.notEqual(inspection.checkId,canceledId);
 const inspectionEnd=Date.now()+90000;
 while(inspection.status==='RUNNING'&&Date.now()<inspectionEnd){await delay(200);inspection=await post('/api/editor/inspect',{sessionId:session.id,action:'status',checkId:inspection.checkId});}
 assert.equal(inspection.status,'SUCCEEDED',JSON.stringify(inspection));assert.equal(inspection.pages,1);assert.equal(inspection.sourceSha256,createHash('sha256').update(await readFile(staged.path)).digest('hex'));
 assert.equal(themeCommands[0],'dark');await post('/api/editor/theme',{sessionId:session.id,theme:'light'});await page.waitForTimeout(300);assert.equal(themeCommands.at(-1),'light');
 let frame=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'));assert.ok(frame);
 const questionField=frame.getByLabel('问题',{exact:true});
 if(await questionField.isDisabled()){
   const saved=await app.core.call('courseware.classroom.get',{sessionId:session.id,projectId:staged.project.projectId});
   const elements=saved.classroom.scenes[0].content.canvas.elements.filter(element=>element.type==='text'&&element.content.includes('原始互动问题'));
   assert.equal(elements.length,1,'expected one question text box');
   await frame.getByLabel('问题对应的画布文本').selectOption(elements[0].id);
 }
 await questionField.fill('修改后的互动问题');
 let first;const firstEnd=Date.now()+90000;while(Date.now()<firstEnd){await delay(250);try{first=await app.core.call('courseware.classroom.get',{sessionId:session.id,projectId:staged.project.projectId});}catch(error){if(!String(error).includes('save is pending'))throw error;}if(first?.classroom.scenes[0].actions.some(item=>item.question==='修改后的互动问题'))break;}
 assert.ok(first?.classroom.scenes[0].actions.some(item=>item.question==='修改后的互动问题'),JSON.stringify(replies.filter(reply=>reply.payload.error)));
 const readyEnd=Date.now()+90000;while(Date.now()<readyEnd){frame=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'));const status=(await (await fetch(app.url+'/api/chat/state?id='+session.id)).json()).editor;if(status?.ready&&await frame?.getByLabel('问题',{exact:true}).inputValue({timeout:500}).catch(()=>null)==='修改后的互动问题')break;await delay(200);}
 assert.equal(await frame.getByText('检测到旧草稿',{exact:false}).count(),0,'committed draft was incorrectly reported as stale');
 await frame.getByPlaceholder('例如：只回答与本章相关的内容，用简短的语言回答。留空则按默认方式回答。').fill('用一句话回答');
 const end=Date.now()+90000;let result,action;
 while(Date.now()<end){await delay(250);try{result=await app.core.call('courseware.classroom.get',{sessionId:session.id,projectId:staged.project.projectId});action=result.classroom.scenes[0].actions.find(item=>item.type==='interaction_checkpoint');}catch(error){if(!String(error).includes('save is pending'))throw error;}if(action?.question==='修改后的互动问题'&&action?.constraintPrompt==='用一句话回答')break;}
 assert.equal(action?.question,'修改后的互动问题',JSON.stringify(replies.filter(reply=>reply.payload.error)));assert.equal(action?.constraintPrompt,'用一句话回答');
 await post('/api/editor/save',{sessionId:session.id});
 const slideText=execFileSync('python3',['-c','import sys,zipfile,xml.etree.ElementTree as E\nz=zipfile.ZipFile(sys.argv[1]);print("".join(E.fromstring(z.read("ppt/slides/slide1.xml")).itertext()))',staged.path],{encoding:'utf8'});
 assert.ok(slideText.includes('修改后的互动问题'),'saved PPT is missing the updated checkpoint question');
 await page.reload({waitUntil:'domcontentloaded'});
 const reopen=Date.now()+90000;let reopened;
 while(Date.now()<reopen){reopened=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'));if(await reopened?.getByLabel('问题',{exact:true}).inputValue({timeout:500}).catch(()=>null)==='修改后的互动问题')break;await delay(200);}
 assert.equal(await reopened.getByLabel('问题',{exact:true}).inputValue(),'修改后的互动问题');
 assert.equal(themeCommands.at(-1),'light','editor theme was not preserved after reload');
 assert.equal(await reopened.getByPlaceholder('例如：只回答与本章相关的内容，用简短的语言回答。留空则按默认方式回答。').inputValue(),'用一句话回答');
 await reopened.getByRole('button',{name:'根据当前问题更新参考答案'}).click();
 const referenceEnd=Date.now()+90000;let referenceAction;
 while(Date.now()<referenceEnd){await delay(250);try{const view=await app.core.call('courseware.classroom.get',{sessionId:session.id,projectId:staged.project.projectId});referenceAction=view.classroom.scenes[0].actions.find(item=>item.type==='interaction_checkpoint');}catch(error){if(!String(error).includes('save is pending'))throw error;}if(referenceAction?.referenceAnswer?.summary==='更新后的参考答案')break;}
 assert.equal(referenceInput?.question,'修改后的互动问题');assert.equal(referenceInput?.constraintPrompt,'用一句话回答');
 assert.equal(referenceAction?.referenceAnswer?.summary,'更新后的参考答案',JSON.stringify(replies.filter(reply=>reply.payload.error)));assert.deepEqual(referenceAction.referenceAnswer.keyPoints,['更新后的关键点']);assert.equal(referenceAction.constraintPrompt,'更新后的约束');
 await page.reload({waitUntil:'domcontentloaded'});
 const referenceReopen=Date.now()+90000;while(Date.now()<referenceReopen){reopened=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'));if(await reopened?.getByLabel('参考答案',{exact:true}).inputValue({timeout:500}).catch(()=>null)==='更新后的参考答案')break;await delay(200);}
 assert.equal(await reopened.getByLabel('参考答案',{exact:true}).inputValue(),'更新后的参考答案');assert.equal(await reopened.getByLabel('关键点 1',{exact:true}).inputValue(),'更新后的关键点');
 await reopened.getByRole('button',{name:'生成语音',exact:true}).click();
 const audioEnd=Date.now()+90000;let audioView;
 while(Date.now()<audioEnd){await delay(250);try{audioView=await app.core.call('courseware.classroom.get',{sessionId:session.id,projectId:staged.project.projectId});}catch(error){if(!String(error).includes('save is pending'))throw error;}if(audioView?.classroom.scenes[0].actions.some(item=>item.audioId==='tts-'+audioSha))break;}
 assert.ok(audioView?.classroom.scenes[0].actions.some(item=>item.audioId==='tts-'+audioSha),JSON.stringify(replies.filter(reply=>reply.payload.error)));assert.equal(submissions,1);
 assert.equal(createHash('sha256').update(await readFile(join(project.path,'.deckwise-ppt/classroom-assets',audioSha+'.wav'))).digest('hex'),audioSha);
 await reopened.getByRole('button',{name:'重新生成语音',exact:true}).waitFor({timeout:60000});
 await reopened.locator('[data-preview-command="play"]').click();
 const playback=reopened.locator('[data-teaching-question]');await playback.waitFor({timeout:20000}).catch(async error=>{console.error('preview status:',await reopened.locator('.deckwise-teaching-sidebar').innerText().catch(()=>''));console.error('teaching errors:',replies.filter(reply=>reply.payload.error));throw error;});
 assert.ok((await playback.innerText()).includes('修改后的互动问题'));
 const audioReply=replies.find(reply=>requests.get(reply.id)==='classroom:audio:preview');assert.ok(audioReply&&!audioReply.payload.error,'checkpoint audio preview failed');
 await playback.getByRole('button',{name:'继续教学',exact:true}).click();await playback.waitFor({state:'detached'});
 await page.reload({waitUntil:'domcontentloaded'});
 const audioReopen=Date.now()+90000;let speechFrame;while(Date.now()<audioReopen){speechFrame=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'));if(await speechFrame?.getByRole('button',{name:'重新生成语音',exact:true}).isVisible().catch(()=>false))break;await delay(250);}
 assert.ok(speechFrame&&await speechFrame.getByRole('button',{name:'重新生成语音',exact:true}).isVisible(),'checkpoint narration missing after reopen');
 console.log('PASS: checkpoint TTS archive, playback and reopen');
 console.log('PASS: verified fade candidate, read-only WiseOffice preview and rejection');
 console.log('PASS: verified fade candidate adopted and editor reopened');
 console.log('PASS: pending adoption recovered on editor reopen');
 console.log('PASS: installed candidate recovered and committed on editor reopen');
 console.log('PASS: checkpoint reference generation and reopen');
 console.log('PASS: editor theme configuration, change and reload');
 console.log('PASS: saved PPTX inspection and source hash');
 console.log('PASS: canceled inspection can immediately be restarted');
 console.log('PASS: native checkpoint edit, save and reopen');
} finally {await browser?.close();await app.close();}
