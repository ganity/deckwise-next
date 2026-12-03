import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../backend/server.mjs';
import {root} from '../backend/core.mjs';
import * as domain from '../backend/domain.mjs';
import * as authoring from '../.tools/business/pptx-worker/authoring.mjs';

const directory=await mkdtemp(join(root,'.tools/results/native-assessment-'));
process.env.DECKWISE_NEXT_MODEL_MODE='faux';
const app=await startServer({port:0,directory});let browser;
const post=async(path,input)=>{const r=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const value=await r.json();assert.equal(r.status,200,JSON.stringify(value));return value;};
try {
 const {project}=await post('/api/project/create',{name:'原生互动'});
 const {session}=await post('/api/session/create',{projectPath:project.path,taskType:'scene'});
 const plan={title:'原生互动',bodyPageLimit:1,pages:[{title:'Quiz',visibleText:[],visualIntent:'Quiz template',narration:'',teaching:{phase:'practice',objective:'练习',durationSeconds:30,requiredObjects:[],pageType:'quiz'},quiz:{type:'quiz',interactionMode:'classroom_instant_feedback',questions:[{id:'test-q',type:'single',question:'原始问题',options:[{value:'A',label:'选项一'},{value:'B',label:'选项二'}],answer:['A']}]}}]};
 if(process.env.DECKWISE_TEST_ASSESSMENT_NAVIGATION==='1'){const second=structuredClone(plan.pages[0]);second.title='第二题';second.quiz.questions[0].id='second-q';second.quiz.questions[0].question='第二页问题';plan.pages.push(second);}
 const planJson=JSON.stringify(plan),planSha256=createHash('sha256').update(planJson).digest('hex');
 const planDir=join(project.path,'.deckwise-ppt/scenes',session.id);await mkdir(planDir,{recursive:true});await writeFile(join(planDir,'plan.json'),planJson);
 await app.core.call('courseware.scenePlan.approve',{sessionId:session.id,sha256:planSha256});
 const deck=await domain.buildSceneCourseDeck({sessionId:session.id,modelKey:'unused',pages:domain.parseSceneCoursePlan(planJson).pages,visuals:[],canvas:{width:1000,height:562.5}},async()=>{throw Error('unexpected model call');},authoring);
 const staged=await domain.stageGeneratedSceneCourse({workspace:project.path,sessionId:session.id,title:plan.title,...deck,sceneMapping:deck.mapping,sceneProof:{planSha256,principalKey:'a'.repeat(64),selectedIntentIds:[]},host:app.core});
 const {projectId:classroomProjectId,classroom}=await post('/api/classroom',{sessionId:session.id,action:'initialize'});
 assert.equal(classroom.scenes.filter(scene=>scene.type==='quiz').length,plan.pages.length);
 const fixtureImage=await readFile(join(root,'assets/deckwise-mark-light.png'));let imageTask,submissions=0;
 if(process.env.DECKWISE_TEST_IMAGE_GENERATION==='1'){
   const auth=app.agents.auth;auth.getCoursewarePrincipal=()=>({key:'a'.repeat(64),assertCurrent(){}});
   auth.coursewareMedia.getImageModels=async()=>[{model:'fixture-image'}];
   auth.coursewareMedia.getImageQuote=async()=>({maxPoints:1,maxChars:8000,expiresAt:new Date(Date.now()+60000).toISOString()});
   auth.coursewareMedia.findImage=async()=>imageTask??null;
   auth.coursewareMedia.submitConfirmedImage=async(key,request,quote,signal,projectId,check,admit)=>{await check();await admit();submissions++;imageTask={taskId:'fixture-image',state:'ready',assetRef:{mime:'image/png',sha256:createHash('sha256').update(fixtureImage).digest('hex'),byteLength:fixtureImage.length}};return imageTask;};
   auth.coursewareMedia.getImage=async()=>imageTask;auth.coursewareMedia.downloadImage=async()=>({task:imageTask,bytes:fixtureImage});
 }
 let ttsTask,ttsSubmissions=0,ttsSha;
 if(process.env.DECKWISE_TEST_TTS_GENERATION==='1'||process.env.DECKWISE_TEST_CLASSROOM_PREVIEW==='1'){
   const wav=Buffer.alloc(44+16000);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
   for(let sample=0;sample<8000;sample++)wav.writeInt16LE(Math.round(2000*Math.sin(2*Math.PI*440*sample/8000)),44+sample*2);
   ttsSha=createHash('sha256').update(wav).digest('hex');const auth=app.agents.auth;auth.getCoursewarePrincipal=()=>({key:'a'.repeat(64),assertCurrent(){}});
   auth.coursewareMedia.getTtsModels=async()=>[{model:'fixture-tts',voices:['fixture-voice']}];
   auth.coursewareMedia.getTtsQuote=async()=>({kind:'tts',model:'fixture-tts',maxPoints:1,maxChars:4000,expiresAt:new Date(Date.now()+60000).toISOString()});
   auth.coursewareMedia.findTts=async()=>ttsTask??null;
   auth.coursewareMedia.submitConfirmedTts=async(key,input,quote,signal,projectId,check,admit)=>{await check();await admit();ttsSubmissions++;ttsTask={taskId:'fixture-tts',state:'ready',assetRef:{assetId:'fixture-audio',mime:'audio/wav',sha256:ttsSha,byteLength:wav.length}};return ttsTask;};
   auth.coursewareMedia.get=async()=>ttsTask;auth.coursewareMedia.download=async()=>({task:ttsTask,bytes:wav});
 }
 const editor=await post('/api/editor/open',{sessionId:session.id});
 browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1440,height:960}});const requests=new Map(),contexts=new Map(),replies=[];
 const finishedAudio=[];
 if(process.env.DECKWISE_TEST_CLASSROOM_PREVIEW==='1'){
   await page.exposeFunction('recordFinishedAssessmentAudio',duration=>finishedAudio.push(duration));
   await page.addInitScript(()=>{
     const createObjectURL=URL.createObjectURL, play=HTMLMediaElement.prototype.play;
     const questionAudio=new Set();
     let blocked=false;
     URL.createObjectURL=function(blob){
       const url=createObjectURL.call(URL,blob);
       if(blob.type==='audio/wav'&&blob.size===16044)questionAudio.add(url);
       return url;
     };
     HTMLMediaElement.prototype.play=function(){
       if(this.tagName==='AUDIO'){
         if(!blocked&&questionAudio.has(this.src)){
           blocked=true;
           return Promise.reject(new DOMException('Gesture required','NotAllowedError'));
         }
         let duration;
         this.addEventListener('playing',()=>{duration=this.duration;},{once:true});
         this.addEventListener('ended',()=>void window.recordFinishedAssessmentAudio(duration??this.duration),{once:true,capture:true});
       }
       return play.call(this);
     };
   });
 }
 const playbackDiagnostics=[];
 page.on('response',response=>{if(response.status()>=400||response.url().includes('teaching-preview.mjs'))playbackDiagnostics.push([response.status(),new URL(response.url()).pathname]);});
 page.on('console',message=>{if(message.type()==='error')playbackDiagnostics.push(message.text());});
 page.on('pageerror',error=>playbackDiagnostics.push(error.message));
 let operation=0, deletedScene;
 if(process.env.DECKWISE_TEST_ASSESSMENT_COPY==='1')await page.route('**/api/editor/event?**',async route=>{
   const request=route.request();let event;try{event=request.postDataJSON();}catch{}
   if(event?.message?.type==='document:teaching-request'&&event.message.payload.operation==='classroom:write'){
     const classroom=event.message.payload.args.classroom;
     if(operation===0){const copy=structuredClone(classroom.scenes[0]);copy.id='copy-quiz';copy.order=1;copy.content.questions[0].question='复制的题目';copy.metadata={copiedFromNativePageId:copy.metadata.nativePageId};classroom.scenes.push(copy);}
     else if(operation===1){classroom.scenes.reverse();classroom.scenes.forEach((scene,index)=>scene.order=index);}
     else if(operation===2){deletedScene=structuredClone(classroom.scenes.pop());}
     else if(operation===3){classroom.scenes.push(deletedScene);classroom.scenes.forEach((scene,index)=>scene.order=index);}
     operation++;
     await route.continue({postData:JSON.stringify(event)});return;
   }
   await route.continue();
 });
 page.on('request',request=>{if(new URL(request.url()).pathname==='/api/editor/event'){try{const message=request.postDataJSON()?.message;if(message?.type==='document:teaching-request'){requests.set(message.id,message.payload.operation);contexts.set(message.id,message.payload.context);}}catch{}}});
 page.on('response',response=>{if(new URL(response.url()).pathname==='/api/editor/next')void response.json().then(({command,catalogCommand})=>{
   for(const reply of [command,catalogCommand])if(reply?.type==='document:teaching-response')replies.push(reply);
 }).catch(()=>{});});
 await page.goto(editor.url,{waitUntil:'domcontentloaded'});
 const office=app.agents.editor(session.id),deadline=Date.now()+120000;
 while(!office.status().nativeTeaching&&Date.now()<deadline){
   if(office.status().failure)throw Error(office.status().failure);
   await delay(200);
 }
 assert.ok(office.status().nativeTeaching,JSON.stringify(office.status()));
 let frame=page.frames().find(frame=>frame.url().includes('/presentationeditor/main/index.html'));assert.ok(frame);
 await frame.getByRole('textbox',{name:'问题',exact:true}).waitFor({timeout:20000}).catch(async error=>{
   console.error('Teaching status:',await frame.locator('.deckwise-teaching-sidebar').innerText().catch(()=>''),replies.map(reply=>({operation:requests.get(reply.id),error:reply.payload.error,project:reply.payload.result?.project?.projectId,current:reply.payload.result?.pageId,assessment:!!reply.payload.result?.assessment})));
   console.error('Canonical classroom:',classroomProjectId,classroom.scenes.map(scene=>({id:scene.id,type:scene.type,page:scene.metadata?.nativePageId})));
   throw error;
 });
 if(process.env.DECKWISE_TEST_ASSESSMENT_NAVIGATION==='1'){
   const field=()=>frame.getByRole('textbox',{name:'问题'});
   const waitQuestion=async value=>{const end=Date.now()+30000;let actual;while(Date.now()<end){frame=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'))??frame;actual=await field().inputValue({timeout:500}).catch(()=>null);if(actual===value)return;await delay(100);}console.error('editor context:',await app.agents.editor(session.id).getContext().catch(error=>String(error)));console.error('teaching errors:',replies.filter(reply=>reply.payload.error));assert.equal(actual,value);};
   const waitSavedQuestion=async value=>{
     const deadline=Date.now()+30000;
     while(Date.now()<deadline){
       const reply=replies.findLast(reply=>requests.get(reply.id)==='classroom:write'&&
         reply.payload.result?.classroom?.scenes[0]?.content.questions?.[0]?.question===value);
       if(reply)return reply;
       await delay(100);
     }
     assert.fail(`Quiz autosave did not commit "${value}": ${JSON.stringify(replies.filter(reply=>reply.payload.error))}`);
   };
   await field().fill('跨页草稿');
   await app.agents.editor(session.id).configurePage(2);await waitQuestion('第二页问题');
   const offscreenSave=await waitSavedQuestion('跨页草稿');
   assert.equal(contexts.get(offscreenSave.id)?.page,2,'autosave did not run while the other slide was selected');
   await app.agents.editor(session.id).configurePage(1);await waitQuestion('跨页草稿');
   assert.equal(await field().inputValue(),'跨页草稿','page navigation lost the Quiz draft');
   const panel=frame.locator('.deckwise-teaching-sidebar');
   const undo=panel.getByRole('button',{name:'撤销',exact:true}),redo=panel.getByRole('button',{name:'重做',exact:true});
   const waitEnabled=async (button, message)=>{
     const deadline=Date.now()+30000;
     while(await button.isDisabled()&&Date.now()<deadline)await delay(100);
     assert.equal(await button.isDisabled(),false,message);
   };
   await waitEnabled(undo,'page navigation lost undo history after autosave');
   await app.agents.editor(session.id).configurePage(2);await waitQuestion('第二页问题');
   await app.agents.editor(session.id).configurePage(1);await waitQuestion('跨页草稿');
   await waitEnabled(undo,'reopening the saved Quiz page reset undo history');
   await undo.click();await waitQuestion('原始问题');
   await waitSavedQuestion('原始问题');
   await waitEnabled(redo,'undo did not retain redo history');
   await redo.click();await waitQuestion('跨页草稿');
   console.log('PASS: Quiz draft and undo/redo survive page navigation');
 }
 const writesBeforeEdit=new Set([...requests].filter(([,operation])=>operation==='classroom:write').map(([id])=>id));
 const question=frame.getByRole('textbox',{name:'问题'});await question.fill('修改后的真实问题');await question.blur();
 if(process.env.DECKWISE_TEST_ASSESSMENT_COPY==='1'){
   const end=Date.now()+90000;let result;
   while(Date.now()<end){await delay(250);try{result=await app.core.call('courseware.classroom.get',{sessionId:session.id,projectId:classroomProjectId});}catch(error){if(!String(error).includes('save is pending'))throw error;}if(result?.classroom.scenes.length===2||replies.some(reply=>requests.get(reply.id)==='classroom:write'&&reply.payload.error))break;}
   assert.equal(result?.classroom.scenes.length,2,JSON.stringify(replies.filter(reply=>reply.payload.error)));
   await page.waitForFunction(()=>document.readyState==='complete');
   const wait=Date.now()+90000;let status;do{await delay(300);status=(await (await fetch(app.url+'/api/chat/state?id='+session.id)).json()).editor;}while(!status?.ready&&Date.now()<wait);
   assert.ok(status?.ready,JSON.stringify(status));await post('/api/editor/save',{sessionId:session.id});
   await post('/api/chat/input',{sessionId:session.id,text:'读取 PPT',requestId:randomUUID()});
   let current;const endRead=Date.now()+60000;do{await delay(200);current=await app.agents.state(session.id);}while(current.busy&&Date.now()<endRead);
   const read=current.entries.find(entry=>entry.toolName==='ppt_get_text');assert.ok(read&&!read.isError,JSON.stringify(current));assert.equal(JSON.parse(read.text).totalSlides,2);
   for(const [label,expectedIds] of [['重排',['copy-quiz',result.classroom.scenes[0].id]],['删除',['copy-quiz']],['恢复',['copy-quiz',result.classroom.scenes[0].id]]]){
     const priorOperation=operation;
     const activeFrame=page.frames().find(frame=>frame.url().includes('/presentationeditor/main/index.html'));
     const field=activeFrame.getByRole('textbox',{name:'问题'});await field.waitFor({state:'visible',timeout:90000});await field.fill(`验证${label}`);await field.blur();
     const until=Date.now()+90000;let latest;
     while(Date.now()<until){await delay(300);try{latest=await app.core.call('courseware.classroom.get',{sessionId:session.id,projectId:classroomProjectId});}catch(error){if(!String(error).includes('save is pending'))throw error;}
       if(operation>priorOperation && latest && JSON.stringify(latest.classroom.scenes.map(scene=>scene.id))===JSON.stringify(expectedIds))break;}
     assert.deepEqual(latest?.classroom.scenes.map(scene=>scene.id),expectedIds,`${label} failed`);
     const readyBy=Date.now()+90000;do{await delay(300);status=(await (await fetch(app.url+'/api/chat/state?id='+session.id)).json()).editor;}while(!status?.ready&&Date.now()<readyBy);
     assert.ok(status?.ready,`${label}: ${JSON.stringify(status)}`);await post('/api/editor/save',{sessionId:session.id});
     const slides=JSON.parse(execFileSync('python3',['-c','import json,sys,zipfile,xml.etree.ElementTree as E\nz=zipfile.ZipFile(sys.argv[1]); n=sorted((x for x in z.namelist() if __import__("re").fullmatch(r"ppt/slides/slide[0-9]+\\.xml",x)), key=lambda x:int(__import__("re").search(r"slide([0-9]+)",x).group(1))); print(json.dumps(["".join(E.fromstring(z.read(x)).itertext()) for x in n],ensure_ascii=False))',staged.path],{encoding:'utf8'}));
     assert.equal(slides.length,expectedIds.length,`${label}: PPT page count`);
     assert.ok(slides[0].includes(label==='重排'?'复制的题目':`验证${label}`),`${label}: PPT page order or content`);
     if(label==='恢复')assert.ok(slides[1].includes('验证重排'),'restored PPT page lost its content');
   }
   await post('/api/chat/input',{sessionId:session.id,text:'读取 PPT',requestId:randomUUID()});
   do{await delay(200);current=await app.agents.state(session.id);}while(current.busy);
   const last=current.entries.filter(entry=>entry.toolName==='ppt_get_text').at(-1);assert.ok(last&&!last.isError);assert.equal(JSON.parse(last.text).totalSlides,2);
   console.log('PASS: reorder, delete and restore saved PPT pages');
   console.log('PASS: Quiz copy committed and editor reopened');process.exitCode=0;
 } else {
 const currentWrite=reply=>requests.get(reply.id)==='classroom:write'&&!writesBeforeEdit.has(reply.id);
 const endWrite=Date.now()+60000;while(!replies.some(reply=>currentWrite(reply)&&!reply.payload.error)&&Date.now()<endWrite)await delay(200);
 const write=replies.find(reply=>currentWrite(reply)&&!reply.payload.error);if(!write){const reply=replies.find(reply=>requests.get(reply.id)==='classroom:write');console.error('Assessment context',contexts.get(reply?.id),await office.getContext().catch(error=>String(error)));}assert.ok(write,`quiz write did not succeed: ${JSON.stringify(replies.filter(reply=>reply.payload.error))}`);
 const saved=await post('/api/classroom',{sessionId:session.id,action:'open'});assert.equal(saved.classroom.scenes[0].content.questions[0].question,'修改后的真实问题');
 const beforeCleanSave=createHash('sha256').update(await readFile(staged.path)).digest('hex');
 const receipt=await post('/api/editor/save',{sessionId:session.id});assert.equal(receipt.sha256,beforeCleanSave,'a clean save changed the classroom source revision');
 await post('/api/chat/input',{sessionId:session.id,text:'读取 PPT',requestId:randomUUID()});
 let state;const endRead=Date.now()+60000;do{await delay(200);state=await app.agents.state(session.id);}while(state.busy&&Date.now()<endRead);
 const read=state.entries.find(entry=>entry.toolName==='ppt_get_text');assert.ok(read&&!read.isError,JSON.stringify(state));assert.ok(read.text.includes('修改后的真实问题'),'updated question is missing from the live slide');
 const idle=Date.now()+30000;while(Date.now()<idle){if([...requests.keys()].every(id=>replies.some(reply=>reply.id===id)))break;await delay(200);}
 const image=await readFile(join(root,'assets/deckwise-mark-light.png'));
 frame=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'))??frame;
 await frame.locator('input[type=file][aria-label="题目图片"]').setInputFiles({name:'question.png',mimeType:'image/png',buffer:image},{timeout:15000}).catch(async error=>{
   console.error('After Quiz save:',await frame.locator('.deckwise-teaching-sidebar').innerText().catch(()=>''),replies.slice(-8).map(reply=>({op:requests.get(reply.id),error:reply.payload.error,teaching:reply.payload.result?.teaching,assessment:!!reply.payload.result?.assessment})));
   throw error;
 });
 const endImage=Date.now()+60000;while(!replies.some(reply=>requests.get(reply.id)==='classroom:image')&&Date.now()<endImage)await delay(200);
 const imageReply=replies.find(reply=>requests.get(reply.id)==='classroom:image');assert.ok(imageReply,`image upload did not respond: ${JSON.stringify(replies.filter(reply=>reply.payload.error))}`);assert.ok(!imageReply.payload.error,imageReply.payload.error);
 const imageState=await post('/api/classroom',{sessionId:session.id,action:'open'});assert.ok(imageState.classroom.scenes[0].content.questions[0].image?.src);
 await post('/api/editor/save',{sessionId:session.id});
 const embedded=JSON.parse(execFileSync('python3',['-c','import io,json,sys,zipfile\nfrom PIL import Image\nz=zipfile.ZipFile(sys.argv[1]);print(json.dumps([list(Image.open(io.BytesIO(z.read(n))).size) for n in z.namelist() if n.startswith("ppt/media/") and n.endswith(".png")]))',staged.path],{encoding:'utf8'}));assert.ok(embedded.some(([width,height])=>width>1&&height>1),'uploaded question image was not embedded in PPT');
 await page.reload({waitUntil:'domcontentloaded'});
 const reopenDeadline=Date.now()+90000;let reopenedFrame;
 while(Date.now()<reopenDeadline){reopenedFrame=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'));if(reopenedFrame&&await reopenedFrame.locator('img[alt="题目图片"]').isVisible().catch(()=>false))break;await delay(250);}
 const displayed=reopenedFrame?.locator('img[alt="题目图片"]');assert.ok(displayed&&await displayed.isVisible(),'uploaded image did not appear after reopening');
 assert.ok(await displayed.evaluate(image=>image.complete&&image.naturalWidth>0),'uploaded image failed to load after reopening');
 console.log('PASS: edited question and uploaded image persisted in the PPTX and teaching sidebar');
 if(process.env.DECKWISE_TEST_TTS_GENERATION==='1'||process.env.DECKWISE_TEST_CLASSROOM_PREVIEW==='1'){
   await reopenedFrame.getByRole('button',{name:'生成语音'}).first().click();
   const deadline=Date.now()+90000;let result;
   do{await delay(300);try{result=await app.core.call('courseware.classroom.get',{sessionId:session.id,projectId:classroomProjectId});}catch(error){if(!String(error).includes('save is pending'))throw error;}}while(!result?.classroom.scenes[0].actions?.some(action=>action.audioId==='tts-'+ttsSha)&&Date.now()<deadline);
   assert.ok(result?.classroom.scenes[0].actions?.some(action=>action.audioId==='tts-'+ttsSha),`audio was not adopted: ${JSON.stringify(replies.filter(reply=>reply.payload.error))}`);assert.equal(ttsSubmissions,1);
   assert.equal(createHash('sha256').update(await readFile(join(project.path,'.deckwise-ppt/classroom-assets',ttsSha+'.wav'))).digest('hex'),ttsSha);
   await page.reload({waitUntil:'domcontentloaded'});
   const until=Date.now()+90000;let speechFrame;while(Date.now()<until){speechFrame=page.frames().find(item=>item.url().includes('/presentationeditor/main/index.html'));if(speechFrame&&await speechFrame.getByText('语音已就绪').first().isVisible().catch(()=>false))break;await delay(250);}
   assert.ok(speechFrame&&await speechFrame.getByText('语音已就绪').first().isVisible(),'speech binding missing after reopening');reopenedFrame=speechFrame;
   console.log('PASS: mock TTS submission, audio archive and binding after reopen');
 }
 if(process.env.DECKWISE_TEST_CLASSROOM_PREVIEW==='1'){
   assert.equal(office.status().teachingProgress?.audio,1,'saved Quiz question audio must count in the editor progress');
   await reopenedFrame.getByRole('button',{name:'画布预览',exact:true}).click();
   const blocked=reopenedFrame.getByText('播放器需要一次点击才能播放语音，请手动继续或重试播放。',{exact:true});
   await blocked.waitFor();
   await reopenedFrame.getByRole('button',{name:'继续播放',exact:true}).click();
   await blocked.waitFor({state:'hidden'});
   const quiz=reopenedFrame.locator('[data-teaching-quiz]');await quiz.waitFor({timeout:30000}).catch(async error=>{console.error('preview status:',await reopenedFrame.locator('.deckwise-teaching-sidebar').innerText().catch(()=>''));console.error('teaching operations:',[...requests.values()].slice(-20),replies.filter(reply=>reply.payload.error));console.error('playback diagnostics:',playbackDiagnostics.slice(-12));await page.screenshot({path:join(directory,'preview-error.png')});throw error;});
   const audioReply=replies.find(reply=>requests.get(reply.id)==='classroom:audio:preview');assert.ok(audioReply&&!audioReply.payload.error,'question audio preview failed');
   const audioDeadline=Date.now()+5000;
   while(!finishedAudio.some(duration=>duration>0.9)&&Date.now()<audioDeadline)await delay(50);
   assert.ok(finishedAudio.some(duration=>duration>0.9),`Quiz question audio did not finish: ${JSON.stringify(finishedAudio)}`);
   const renderedQuestion=quiz.getByText('修改后的真实问题',{exact:true});
   await renderedQuestion.waitFor({state:'visible'});
   assert.equal(await renderedQuestion.textContent(),'修改后的真实问题');
   await quiz.getByRole('button').filter({hasText:'选项二'}).click();
   await quiz.getByRole('status').filter({hasText:/再试一次|再想一想/}).waitFor({timeout:10000}).catch(async error=>{console.error('Quiz controls:',await quiz.textContent().catch(()=>''));throw error;});
   await quiz.getByRole('button').filter({hasText:'选项一'}).click();
   await quiz.getByRole('status').filter({hasText:'回答正确'}).waitFor();
   await quiz.getByRole('button',{name:'教师继续',exact:true}).click();await quiz.waitFor({state:'detached'});
   assert.ok(![...requests.values()].some(operation=>['classroom:play','classroom:preview-course'].includes(operation)));
   console.log('PASS: WiseOffice recovered blocked Quiz audio, played to completion, handled both answers and continued teaching');
 }
 if(process.env.DECKWISE_TEST_IMAGE_GENERATION==='1'){
   await reopenedFrame.getByText('生成选项配图',{exact:true}).click();
   await reopenedFrame.getByRole('button',{name:'读取图片模型'}).click();
   await reopenedFrame.getByRole('option',{name:'fixture-image'}).waitFor({state:'attached'});
   await reopenedFrame.getByRole('button',{name:'获取配图报价'}).click();
   const confirm=reopenedFrame.getByRole('button',{name:'确认报价并生成配图'});await confirm.waitFor({state:'visible'});await confirm.click();
   await reopenedFrame.getByText('配图状态：ready').waitFor({timeout:30000});
   await reopenedFrame.getByRole('button',{name:'刷新并应用配图'}).click();
   const end=Date.now()+60000;let generated;do{await delay(250);try{generated=await app.core.call('courseware.classroom.get',{sessionId:session.id,projectId:classroomProjectId});}catch(error){if(!String(error).includes('save is pending'))throw error;}}while(!generated?.classroom.scenes[0].content.questions[0].options[0].image&&Date.now()<end);
   assert.ok(generated?.classroom.scenes[0].content.questions[0].options[0].image,'generated option image was not adopted');assert.equal(submissions,1);
   await post('/api/editor/save',{sessionId:session.id});
   const embeddedAfter=JSON.parse(execFileSync('python3',['-c','import io,json,sys,zipfile\nfrom PIL import Image\nz=zipfile.ZipFile(sys.argv[1]);print(json.dumps([list(Image.open(io.BytesIO(z.read(n))).size) for n in z.namelist() if n.startswith("ppt/media/") and n.endswith(".png")]))',staged.path],{encoding:'utf8'}));
   assert.ok(embeddedAfter.filter(([width,height])=>width>1&&height>1).length>=2,'generated option image was not embedded in PPT');
   console.log('PASS: mock image quote, confirmed submission and adoption');
 }
 await page.screenshot({path:join(directory,'assessment.png')});await writeFile(join(directory,'result.json'),JSON.stringify({passed:true,checks:['assessment sidebar opens','question edit commits classroom and live slide','subsequent PPT save succeeds','live PPT text contains updated question']},null,2));console.log('PASS: Quiz edit, live slide and subsequent PPT save');
 }
} finally {await browser?.close();await app.close();}
