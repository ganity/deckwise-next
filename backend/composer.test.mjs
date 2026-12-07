import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {composerPicker,attachmentInput,pasteComposerFiles,copyForkAttachments} from './composer.mjs';
import {startServer} from './server.mjs';
import {Agents} from './agents.mjs';
import {root} from './core.mjs';
import {PROMPT_ENHANCEMENT_SYSTEM_PROMPT,PROMPT_ENHANCEMENT_USER_PREFIX} from './composer-prompts.mjs';
import {fauxAssistantMessage,fauxProvider,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';

test('file selection waits outside the HTTP request and preserves cancellation and failures',async()=>{
 let finish,fail;
 const picker=composerPicker('/tmp',()=>new Promise((resolve,reject)=>{finish=resolve;fail=reject;}));
 const first=picker.start();
 assert.deepEqual(picker.status(first.requestId),{pending:true});
 assert.throws(()=>picker.start(),/已打开/);
 assert.throws(()=>picker.status('other'),/已失效/);
 finish([]);await delay(0);
 assert.deepEqual(picker.status(first.requestId),{canceled:true});
 assert.deepEqual(picker.status(first.requestId),{canceled:true});
 const second=picker.start();
 assert.throws(()=>picker.status(first.requestId),/已失效/);
 fail(Error('picker failed'));await delay(0);
 assert.throws(()=>picker.status(second.requestId),/picker failed/);
});

test('picker cancel has no import, selected originals are copied with one-use owner-bound tokens',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/composer-picker-'));
 const source=join(directory,'教学材料.md');await writeFile(source,'真实教案内容');
 assert.deepEqual(await composerPicker(directory,async()=>[]).pick(),{canceled:true});
 const picker=composerPicker(directory,async()=>[source]);const selected=await picker.pick();
 const imported=await picker.import('session-one',selected.token);
 assert.equal(imported.files[0].name,'教学材料.md');assert.notEqual(imported.files[0].path,source);
 assert.equal(await readFile(imported.files[0].path,'utf8'),'真实教案内容');assert.equal(await readFile(source,'utf8'),'真实教案内容');
 await assert.rejects(picker.import('session-one',selected.token),/unavailable/);
 const other=composerPicker(directory,async()=>[]);await assert.rejects(other.import('two',(await picker.pick()).token),/unavailable/);
 await assert.rejects(picker.import('one','arbitrary-source-path'),/invalid/);
});

test('attachments feed actual text, image blocks and parsed documents to the model within session roots',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/composer-input-')),projectPath=join(directory,'project');await mkdir(projectPath);
 const session={id:'one',projectPath};const text=join(projectPath,'课件.md'),image=join(projectPath,'图片.png'),pdf=join(projectPath,'教案.pdf');
 await writeFile(text,'八页正文，互动另外增加');await writeFile(image,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jr1cAAAAASUVORK5CYII=','base64'));await writeFile(pdf,'pdf');
 let parsed,cleaned;const auth={parseDocument:async path=>{parsed=path;return {semanticText:'解析后的教案正文',cleanupUrls:['transient-doc']};},cleanupDocuments:async urls=>{cleaned=urls;}};
 const result=await attachmentInput(directory,session,{text:'读取资料【附件 图片.png】作为参考',attachments:[{path:text,name:'课件.md',kind:'file'},{path:image,name:'图片.png',kind:'image',mimeType:'image/png',token:'【附件 图片.png】'},{path:pdf,name:'教案.pdf',kind:'file'}]},true,auth);
 assert.match(result.content[0].text,/【附件 图片.png】 对应文件 "图片.png"（下方图片 1）/);
 assert.equal(result.attachments[1].token,'【附件 图片.png】');
 assert.match(result.content[0].text,/八页正文，互动另外增加/);assert.match(result.content[0].text,/解析后的教案正文/);assert.equal(result.content[1].type,'image');assert.equal(result.content[1].mimeType,'image/png');assert.equal(result.attachments.length,3);assert.equal(parsed,pdf);assert.deepEqual(cleaned,['transient-doc']);
 await symlink('/etc/passwd',join(projectPath,'escape.txt'));
 await assert.rejects(attachmentInput(directory,session,{text:'',attachments:[{path:join(projectPath,'escape.txt'),name:'escape.txt',kind:'file'}]},false,auth));
 await assert.rejects(attachmentInput(directory,{id:'other',projectPath}, {text:'',attachments:[{path:join(directory,'scratch/one/private.txt'),name:'private.txt',kind:'file'}]},false,auth));
 const source=await readFile(join(root,'backend/vendor/agent-runtime/prompt-templates.ts'),'utf8');assert.ok(source.includes(PROMPT_ENHANCEMENT_SYSTEM_PROMPT));assert.ok(source.includes('"Draft:\\n"'));assert.equal(PROMPT_ENHANCEMENT_USER_PREFIX,'Draft:\n');
});

test('teaching attachments preserve verbatim document text and accept UTF-8 scripts up to the material limit',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/composer-material-'));
 const session={id:'lesson',projectPath:directory};
 const doc=join(directory,'讲稿.docx'),plain=join(directory,'完整讲稿.txt');
 const script='第 1 页：按原稿讲解。\n'+'课堂讲解。'.repeat(20000);
 assert.ok(Buffer.byteLength(script)>262144);
 await writeFile(doc,'document');
 await writeFile(plain,script);
 const documents={text:'第 1 页：这句话必须逐字保留。',semanticText:'摘要只说这是一段讲解。'};
 const saved=[];
 const record=async(name,text,parser)=>{saved.push({name,text,parser});return {sourceId:'source-'+saved.length};};
 const auth={parseDocument:async()=>documents};
 const result=await attachmentInput(directory,session,{text:'使用原稿',attachments:[doc,plain]},false,auth,record);
 assert.deepEqual(saved,[{name:'讲稿.docx',text:documents.text,parser:'document-service/1'},
  {name:'完整讲稿.txt',text:script,parser:'utf8/1'}]);
 assert.match(result.content,/资料编号 source-1/);
 assert.match(result.content,/资料编号 source-2/);
 assert.doesNotMatch(result.content,/摘要只说/);
 const invalid=join(directory,'损坏讲稿.txt');await writeFile(invalid,Buffer.from([0xff]));
 await assert.rejects(attachmentInput(directory,session,{attachments:[invalid]},false,auth,record),/UTF-8/);
});

test('a revision completed while an attachment is parsed does not send into the new conversation',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/composer-revision-race-')),projectPath=join(directory,'project');await mkdir(projectPath);
 const path=join(projectPath,'资料.pdf');await writeFile(path,'pdf');
 let started,release;const parsing=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
 const agents=new Agents(null,{parseDocument:async()=>{started();await gate;return {text:'资料正文'};}},directory);
 let submitted=false;const state={session:{id:'source',projectPath},model:{model:null,webSearch:{supported:false}},conversation:{submit:async()=>{submitted=true;}},refreshExtensions:async()=>{}};
 agents.sessions.set('source',state);agents.state=async()=>({busy:false});
 const send=agents.submit('source',{text:'处理附件',requestId:'race',attachments:[{path,name:'资料.pdf',kind:'file'}]});
 await parsing;state.conversation={submit:async()=>{submitted=true;}};release();
 await assert.rejects(send,/会话修订已改变/);assert.equal(submitted,false);
});

test('project slash template expands for the model while preserving the visible user input',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/composer-template-')),projectPath=join(directory,'project');await mkdir(join(projectPath,'.pi/prompts'),{recursive:true});
 await writeFile(join(projectPath,'.pi/prompts/review.md'),'---\ndescription: 检查文件\nargument-hint: <文件>\n---\n检查 $1，重点 $2');
 let draft;const agents=new Agents(null,{},directory),state={session:{id:'source',projectPath},model:{model:null,webSearch:{supported:false}},conversation:{submit:async value=>{draft=value;return {id:1,wait:async()=>{}};}},refreshExtensions:async()=>{}};
 agents.sessions.set('source',state);agents.state=async()=>({busy:false});await agents.submit('source',{text:'/review "教学 材料" 格式',requestId:'template'});
 assert.equal(draft.content,'检查 教学 材料，重点 格式');assert.equal(draft.entry.data.text,'/review "教学 材料" 格式');
});

test('skill slash invocation requests the Skill tool and preserves the user text',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/composer-skill-')),projectPath=join(directory,'project');await mkdir(projectPath);
 let draft;const core={call:async method=>{assert.equal(method,'skills.active');return {skills:[{id:'lesson'}]};}},agents=new Agents(core,{},directory),state={session:{id:'source',projectPath},model:{model:null,webSearch:{supported:false}},conversation:{submit:async value=>{draft=value;return {id:1,wait:async()=>{}};}},refreshExtensions:async()=>{}};
 agents.sessions.set('source',state);agents.state=async()=>({busy:false});await agents.submit('source',{text:'/lesson 制作课件',requestId:'skill'});
 assert.match(draft.content,/Call the `Skill` tool with id "lesson"/);assert.match(draft.content,/制作课件$/);assert.equal(draft.entry.data.text,'/lesson 制作课件');
});

test('a project template takes precedence over a skill with the same name',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/composer-template-priority-')),projectPath=join(directory,'project');await mkdir(join(projectPath,'.pi/prompts'),{recursive:true});await writeFile(join(projectPath,'.pi/prompts/lesson.md'),'模板内容 $1');
 let draft;const core={call:async()=>({skills:[{id:'lesson'}]})},agents=new Agents(core,{},directory),state={session:{id:'source',projectPath},model:{model:null,webSearch:{supported:false}},conversation:{submit:async value=>{draft=value;return {id:1,wait:async()=>{}};}},refreshExtensions:async()=>{}};
 agents.sessions.set('source',state);agents.state=async()=>({busy:false});await agents.submit('source',{text:'/lesson 内容',requestId:'priority'});assert.equal(draft.content,'模板内容 内容');
});

test('a new submission waits until an in-flight stop finishes',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/composer-stop-race-')),projectPath=join(directory,'project');await mkdir(projectPath);
 let release,entered;const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve);let submitted=false;
 const agents=new Agents(null,{},directory),state={epoch:0,session:{id:'source',projectPath},model:{model:null,webSearch:{supported:false}},conversation:{abort:async()=>{entered();await gate;},submit:async()=>{submitted=true;return {id:1,wait:async()=>{}};}},refreshExtensions:async()=>{}};
 agents.sessions.set('source',state);agents.state=async()=>({busy:false});
 const stopping=agents.abort('source');await started;const sending=agents.submit('source',{text:'新任务',requestId:'after-stop'});
 await new Promise(resolve=>setTimeout(resolve,20));assert.equal(submitted,false);release();await stopping;await sending;assert.equal(submitted,true);
});

test('stop cancels a submission still preparing its attachment',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/composer-stop-preparing-')),projectPath=join(directory,'project');await mkdir(projectPath);
 const path=join(projectPath,'资料.pdf');await writeFile(path,'pdf');
 let started,release;const parsing=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);let submitted=false;
 const agents=new Agents(null,{parseDocument:async()=>{started();await gate;return {text:'资料正文'};}},directory);
 const state={epoch:0,session:{id:'source',projectPath},model:{model:null,webSearch:{supported:false}},conversation:{abort:async()=>{},submit:async()=>{submitted=true;return {id:1,wait:async()=>{}};}},refreshExtensions:async()=>{}};
 agents.sessions.set('source',state);agents.state=async()=>({busy:true});
 const sending=agents.submit('source',{text:'处理附件',requestId:'before-stop',attachments:[{path,name:'资料.pdf',kind:'file'}]});
 await parsing;await agents.abort('source');release();
 await assert.rejects(sending,/已取消/);assert.equal(submitted,false);
});

test('real Host attachment flow creates an ordinary conversation, sends attachment-only input and deduplicates',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>{delete process.env.DECKWISE_NEXT_MODEL_MODE;});
 const directory=await mkdtemp(join(root,'.tools/results/composer-host-')),source=join(directory,'材料.md');await writeFile(source,'附件里的真实教学材料');
 const app=await startServer({port:0,directory,pickFiles:async()=>[source]});t.after(()=>app.close());
 const post=async(path,input,status=200)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const result=await response.json();assert.equal(response.status,status,JSON.stringify(result));return result;};
 const globalCommands=await post('/api/composer/skills',{});assert.ok(Array.isArray(globalCommands.skills));assert.ok(Array.isArray(globalCommands.templates));
 const project=(await post('/api/project/create',{name:'附件项目'})).project;
 const folder=join(directory,'folder');await mkdir(folder);const classified=await post('/api/composer/classify',{uris:[pathToFileURL(folder).href,pathToFileURL(source).href]});assert.deepEqual(classified.items.map(item=>item.isDirectory),[true,false]);
 await post('/api/project/open',{path:folder});await post('/api/project/open',{path:folder});await post('/api/project/open',{path:'/tmp'},400);
 const session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true,thinkingLevel:'low'})).session;
 await app.core.call('settings.set',{largePasteThreshold:321});assert.equal((await app.core.call('settings.get')).largePasteThreshold,321);
 const pasted=await post('/api/composer/paste',{sessionId:session.id,files:[{name:'截图.png',data:Buffer.from('actual pasted bytes').toString('base64')}]});
 assert.equal(await readFile(pasted.files[0].path,'utf8'),'actual pasted bytes');
 await writeFile(join(project.path,'教学计划.md'),'项目内资料');
 const index=await post('/api/composer/files',{projectPath:project.path,sessionId:session.id});assert.ok(index.entries.some(entry=>entry.path==='教学计划.md'));
 await post('/api/composer/files',{projectPath:folder,sessionId:session.id},400);await post('/api/composer/files',{projectPath:'/tmp'},400);
 assert.equal(session.thinkingLevel,'low');
 const task=await app.core.call('courseware.task.get',{sessionId:session.id});assert.ok(!task.task);
 const picked=await post('/api/composer/pick',{}),imported=await post('/api/composer/import',{sessionId:session.id,token:picked.token});
 await post('/api/composer/import',{sessionId:session.id,token:picked.token},400);
 const input={sessionId:session.id,text:'',attachments:imported.files,requestId:'attachment-only-1'};
 const receipt=await post('/api/chat/input',input);assert.deepEqual(await post('/api/chat/input',input),receipt);
 let state;for(let n=0;n<200;n++){state=await app.agents.state(session.id);if(!state.busy&&state.entries.some(e=>e.role==='assistant'))break;await delay(50);}
 assert.equal(state.persistenceError,null);const user=state.entries.find(e=>e.role==='user');assert.equal(user.text,'');assert.equal(user.attachments[0].name,'材料.md');assert.equal(state.entries.filter(e=>e.role==='user').length,1);
 const retry={sessionId:session.id,entryId:user.id,text:'',requestId:'attachment-retry-1'};
 const retried=await post('/api/chat/revise',retry);assert.ok(retried.submissionId);
 for(let n=0;n<200;n++){state=await app.agents.state(session.id);if(!state.busy&&state.entries.some(e=>e.role==='assistant'))break;await delay(50);}
 assert.equal(state.entries.find(e=>e.role==='user').attachments[0].name,'材料.md');
 assert.deepEqual(await post('/api/chat/revise',retry),retried);
});

test('hosted search is opt-in per request and keeps the PPT tool definition',async t=>{
 const {createServer}=await import('node:http');const payloads=[];
 const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;payloads.push(JSON.parse(body));res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'local payload capture'}}));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));const baseUrl='http://127.0.0.1:'+server.address().port+'/v1';
 const {resolveModels}=await import('./models.mjs');
 const core={call:async method=>method==='providers.get'?{provider:{id:'test-search',type:'custom',name:'local-test',apiStyle:'responses',baseUrl,defaultModelId:'test-model'}}:{secretValue:'not-a-real-key'}};
 const selected=await resolveModels(core,{}, {providerId:'test-search'});
 for(const enabled of [false,true,false]){
  const messages=[{role:'user',content:'读取课件',timestamp:Date.now()}];
  await selected.models.complete(selected.model,{messages:enabled?selected.webSearch.mark(messages):messages,tools:[{name:'ppt_get_text',description:'Read PPT text',parameters:{type:'object',properties:{}}}]},{});
 }
 assert.equal(payloads.length,3);assert.equal(payloads[0].tools.some(tool=>tool.type==='web_search'),false);
 assert.equal(payloads[1].tools.some(tool=>tool.type==='web_search'),true);assert.ok(payloads[1].tools.some(tool=>tool.name==='ppt_get_text'));
 assert.equal(payloads[2].tools.some(tool=>tool.type==='web_search'),false);
 const tools=['courseware_presentation_preview','ppt_save','courseware_media_context','courseware_scene_compile','Read'].map(name=>({name,description:name,parameters:{type:'object',properties:{}}}));
 for(const task of [{taskType:'plain'},{taskType:'plain',generatedPath:'/lesson.pptx'},{taskType:'scene'}]){
   const messages=selected.webSearch.mark([{role:'user',content:'继续',timestamp:Date.now()}],{search:false,task});
   await selected.models.complete(selected.model,{messages,tools},{});
 }
 assert.deepEqual(payloads.slice(3).map(p=>p.tools.map(t=>t.name)),[
   ['courseware_presentation_preview','Read'],['courseware_presentation_preview','ppt_save','courseware_media_context','Read'],['courseware_scene_compile','Read']
 ]);
 const completions=await resolveModels({call:async method=>method==='providers.get'?{provider:{id:'plain',type:'custom',apiStyle:'chat_completions',baseUrl:'http://127.0.0.1:1/v1',defaultModelId:'plain'}}:{secretValue:'fake'}},{},{providerId:'plain'});assert.equal(completions.webSearch.supported,false);
 const {nativeWebSearchTransport}=await import('../native/origin/native-web-search-transport.ts');
 const route=(baseUrl,enabled=true)=>nativeWebSearchTransport({apiStyle:'chat_completions',baseUrl,enabled});
 assert.deepEqual(route('https://api.deepseek.com/v1'),{apiStyle:'anthropic_messages',baseUrl:'https://api.deepseek.com/anthropic'});
 assert.deepEqual(route('https://api.x.ai/v1'),{apiStyle:'responses',baseUrl:'https://api.x.ai/v1'});
 for(const [url,enabled] of [['https://api.openai.com/v1',false],['https://api.openai.com/v1/relay',true],['https://api.openai.com.example.org/v1',true]])assert.deepEqual(route(url,enabled),{apiStyle:'chat_completions',baseUrl:url});
});

test('Durable chat passes the web search choice for each submitted turn',async t=>{
 const {createServer}=await import('node:http'),payloads=[];
 const modelServer=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  payloads.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'local capture'}}));
 });
 await new Promise(resolve=>modelServer.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>modelServer.close(resolve)));
 const directory=await mkdtemp(join(root,'.tools/results/composer-search-')),app=await startServer({port:0,directory});
 t.after(()=>app.close());
 const provider=(await app.core.call('providers.create',{name:'Search capture',type:'custom',protocol:'openai',baseUrl:'http://127.0.0.1:'+modelServer.address().port+'/v1',authKind:'api-key',apiStyle:'responses',defaultModelId:'local-search',secretValue:'local-test-key'})).provider;
 const {BACKGROUND_CONTEXT:context}=await import('@earendil-works/chord/context');
 const {session}=await app.core.call('session.create',{title:'联网开关',mode:'agent',providerId:provider.id,modelId:'local-search'});
 const state=await app.agents.get(session.id);
 for(const [index,webSearchEnabled] of [true,false].entries()){
  const result=await app.agents.submit(session.id,{text:'查找课件资料 '+index,requestId:'search-'+index,webSearchEnabled});
  await (await state.harness.submission(result.submissionId,context)).wait(context);
  await state.conversation.waitForIdle(context);
 }
 assert.equal(payloads.length,2);
 assert.ok(payloads[0].tools.some(tool=>tool.type==='web_search'));
 assert.ok(payloads[0].tools.some(tool=>tool.name==='ppt_get_text'));
 assert.ok(!payloads[1].tools.some(tool=>tool.type==='web_search'));
});

test('planning questions, rejection and approved execution use Host and Durable',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/chat-approvals-')),app=await startServer({port:0,directory});
 t.after(()=>app.close());
 const post=async(path,input,code=200)=>{
  const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
  const result=await response.json();assert.equal(response.status,code,JSON.stringify(result));return result;
 };
 const {project}=await post('/api/project/create',{name:'审批'});
 const {session}=await post('/api/session/create',{projectPath:project.path,conversationOnly:true,mode:'plan'});
 const {id:sessionId}=session;
 const until=async predicate=>{
  let snapshot;
  for(let attempt=0;attempt<150;attempt++){
   snapshot=await app.agents.state(sessionId);
   if(predicate(snapshot))return snapshot;
   await delay(40);
  }
  assert.fail(JSON.stringify({busy:snapshot?.busy,failure:snapshot?.failure,entries:snapshot?.entries}));
 };
 const proposal=(name,title)=>fauxToolCall(name,{title,markdown:'# 教学计划\n- 验收课件',question:'可以继续吗？'});
 for(const [mode,tool] of [['plan','SubmitPlan'],['goal','SubmitGoal']]){
  await post('/api/rpc',{method:'session.configure',params:{id:sessionId,mode}});
  const state=await app.agents.get(sessionId);
  const faux=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId}],tokensPerSecond:100000});
  state.model.models.setProvider(faux.provider);
  faux.setResponses([
   fauxAssistantMessage(fauxToolCall('asktool',{questions:[{question:'请选择学段',options:['幼儿园',{label:'小学',description:'包含五年级'}]}]}),{stopReason:'toolUse'}),
   transcript=>{
    assert.match(transcript.messages.at(-1).content[0].text,/小学/);
    return fauxAssistantMessage(proposal(tool,'第一次'),{stopReason:'toolUse'});
   },
   fauxAssistantMessage(proposal(tool,'修订版'),{stopReason:'toolUse'}),
   transcript=>{
    assert.match(JSON.stringify(transcript.messages.findLast(message=>message.role==='user')),/执行已批准/);
    return fauxAssistantMessage('已验证');
   },
  ]);
  const send=(text,step,code=200)=>post('/api/chat/input',{sessionId,text,requestId:mode+'-'+step},code);
  await send('先澄清学段','ask');
  const {question}=await until(value=>value.question);
  const {BACKGROUND_CONTEXT:context}=await import('@earendil-works/chord/context');
  const watch=await state.conversation.watch(context);
  try{
   const tools=watch.value.docs['pi.agent'].tools;
   for(const name of [tool,'Read','Glob','Grep'])assert.ok(tools.includes(name),name);
   for(const name of ['Write','Bash'])assert.ok(!tools.includes(name),name);
  }
  finally{await watch.stop();}
  await post('/api/chat/answer',{sessionId,requestId:question.requestId,answers:[['幼儿园','小学']]},400);
  await post('/api/chat/answer',{sessionId,requestId:question.requestId,answers:[['小学']]});
  const answered=await app.agents.visualHost(sessionId,state).readChatSettingMessages(sessionId);
  assert.ok(answered.messages.some(entry=>entry.role==='user'&&entry.text==='请选择学段\n小学'));
  const pending=async()=> (await until(value=>!value.busy&&value.planning?.plans.length)).planning.plans[0];
  const draft=await pending();
  assert.equal(draft.kind,mode);
  assert.match(await readFile(join(project.path,draft.artifact.relativePath),'utf8'),/验收课件/);
  await send('审批时禁止再次发送','blocked',400);
  const resolve=(item,action,code=200)=>post('/api/rpc',{method:'plans.resolve',params:{sessionId,proposalId:item.id,turnId:item.turnId,toolCallId:item.toolCallId,version:item.version,action,...(action==='approve'?{targetPermissionMode:'ask'}:{})}},code);
  await resolve(draft,'reject');
  await send('修订计划','revise');
  const revised=await pending();assert.notEqual(revised.id,draft.id);
  const {execution}=await resolve(revised,'approve');
  const finished=await until(value=>value.session.mode==='agent'&&!value.busy&&value.entries.filter(entry=>entry.role==='assistant'&&entry.text==='已验证').length===(mode==='plan'?1:2));
  assert.equal(finished.failure,null);
  await app.agents.planHandoffs.get(sessionId);
  const resolved=await resolve(revised,'approve');
  assert.equal(resolved.execution.id,execution.id);assert.equal(resolved.execution.state,'completed');
 }
});

test('omit thinking strips reasoning controls from all supported API styles without removing tools',async t=>{
 const {createServer}=await import('node:http');const payloads=[];
 const server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;payloads.push(JSON.parse(body));res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'local capture'}}));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const {resolveModels}=await import('./models.mjs');
 for(const apiStyle of ['responses','chat_completions','anthropic']){
  const core={call:async method=>method==='providers.get'?{provider:{id:'local',type:'custom',name:'local',apiStyle,baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',defaultModelId:'test-model',supportsReasoning:true}}:{secretValue:'local-test-key'}};
  const model=await resolveModels(core,{}, {providerId:'local',thinkingLevel:'omit'});
  await model.models.complete(model.model,{messages:[{role:'user',content:'test',timestamp:Date.now()}],tools:[{name:'ppt_get_text',description:'Read PPT',parameters:{type:'object',properties:{}}}]},{reasoning:'high'});
 }
 assert.equal(payloads.length,3);
 for(const payload of payloads){for(const key of ['reasoning','reasoning_effort','thinking','enable_thinking'])assert.equal(key in payload,false,key);assert.equal(payload.output_config?.effort,undefined);assert.equal(payload.tools.length,1);}
});


test('prompt enhancement forwards a long draft to the configured model without truncation',async t=>{
 const {createServer}=await import('node:http');let payload;
 const modelServer=createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'local capture'}}));});
 await new Promise(resolve=>modelServer.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>modelServer.close(resolve)));
 const directory=await mkdtemp(join(root,'.tools/results/enhance-long-')),app=await startServer({port:0,directory});t.after(()=>app.close());
 const provider=(await app.core.call('providers.create',{name:'Local capture',type:'custom',protocol:'openai',baseUrl:'http://127.0.0.1:'+modelServer.address().port+'/v1',authKind:'api-key',apiStyle:'responses',defaultModelId:'local-model',secretValue:'local-test-key'})).provider;
 const draft='课程资料'.repeat(180000);const response=await fetch(app.url+'/api/composer/enhance',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({providerId:provider.id,modelId:'local-model',draft})});
 assert.equal(response.status,400);assert.ok(payload);const actual=payload.input.at(-1).content[0].text,expected=PROMPT_ENHANCEMENT_USER_PREFIX+draft;assert.equal(actual.length,expected.length);assert.equal(actual===expected,true,`first mismatch ${[...expected].findIndex((ch,i)=>ch!==actual[i])}`);
});

test('video prompt enhancement rewrites the draft and rejects altered media references',async t=>{
 const {createServer}=await import('node:http');let payload,reply='镜头缓慢推近 @图片1，按 @视频2 的动作演出。';
 const modelServer=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);payload=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const chunk=(delta,finish_reason)=>({id:'video-prompt',object:'chat.completion.chunk',created:1,model:payload.model,choices:[{index:0,delta,finish_reason}]});
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.end([chunk({role:'assistant',content:reply},null),chunk({},'stop')].map(value=>'data: '+JSON.stringify(value)+'\n\n').join('')+'data: [DONE]\n\n');
 });
 await new Promise(resolve=>modelServer.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>modelServer.close(resolve)));
 const directory=await mkdtemp(join(root,'.tools/results/enhance-video-')),app=await startServer({port:0,directory});t.after(()=>app.close());
 const {provider}=await app.core.call('providers.create',{name:'Local video prompt',type:'custom',protocol:'openai',baseUrl:'http://127.0.0.1:'+modelServer.address().port+'/v1',authKind:'api-key',apiStyle:'chat_completions',defaultModelId:'local-model',secretValue:'local-test-key'});
 const draft='拍 @图片1，模仿 @视频2 的动作';
 const enhance=()=>fetch(app.url+'/api/composer/enhance',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({purpose:'video',providerId:provider.id,modelId:'local-model',draft})});
 const success=await enhance();assert.equal(success.status,200);assert.deepEqual(await success.json(),{enhancedDraft:reply});
 assert.ok(payload.messages.some(message=>message.role==='system'&&message.content.includes('camera movement')));
 assert.equal(payload.messages.at(-1).content,PROMPT_ENHANCEMENT_USER_PREFIX+draft);
 reply='镜头缓慢推近 @图片1，按 @视频3 的动作演出。';
 const rejected=await enhance();assert.equal(rejected.status,400);assert.match((await rejected.json()).error,/改动了素材引用/);
});

test('pasted bytes become isolated session attachments and invalid payloads are rejected',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/composer-paste-'));
 const result=await pasteComposerFiles(directory,'paste-one',[{name:'截图.png',data:Buffer.from('image bytes').toString('base64')}]);
 assert.equal(result.files[0].kind,'image');assert.equal(result.files[0].name,'截图.png');assert.equal(await readFile(result.files[0].path,'utf8'),'image bytes');
 assert.ok(result.files[0].path.includes('/scratch/paste-one/pasted/'));
 await assert.rejects(pasteComposerFiles(directory,'paste-one',[{name:'x',data:'invalid!'}]),/无效/);
});

test('a scratch attachment remains private to its session until explicitly copied',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/fork-attachment-'));
 const source=await pasteComposerFiles(directory,'source',[{name:'资料.txt',data:Buffer.from('分支附件内容').toString('base64')}]);
 const file=source.files[0],auth={};
 const original=await attachmentInput(directory,{id:'source'},{text:'',attachments:[file]},false,auth);
 assert.equal(original.attachments[0].ref,file.path);
 await assert.rejects(attachmentInput(directory,{id:'child'},{text:'',attachments:[file]},false,auth),/outside the session roots/);
 const mapping=await copyForkAttachments(directory,'source','child',[original.attachments[0],original.attachments[0]]);
 assert.equal(Object.keys(mapping).length,1);
 const child=await attachmentInput(directory,{id:'child'},{text:'',attachments:[{...file,path:mapping[file.path]}]},false,auth);
 assert.match(child.content,/分支附件内容/);assert.notEqual(child.attachments[0].ref,original.attachments[0].ref);
 await assert.rejects(copyForkAttachments(directory,'source','child',[{ref:join(directory,'scratch/source/missing.txt')}]),/不存在或已改变/);
 await symlink('/etc/passwd',join(directory,'scratch/source/escape.txt'));
 await assert.rejects(copyForkAttachments(directory,'source','child',[{ref:join(directory,'scratch/source/escape.txt')}]),/不存在或已改变/);
 await assert.rejects(copyForkAttachments(directory,'source','source',[original.attachments[0]]),/无效分支会话/);
 await assert.rejects(copyForkAttachments(directory,'missing','child',[{ref:join(directory,'scratch/missing/file.txt')}]),/不存在或已改变/);
});
