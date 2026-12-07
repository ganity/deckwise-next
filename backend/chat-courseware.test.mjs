import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fauxAssistantMessage,fauxProvider,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {startServer} from './server.mjs';
import {root} from './core.mjs';
import {assertChatCreation,chatCreationStage,chatSpeakerNotes,assertChatPage,coursewareMessages,scriptFromMessages,narrationFromMessage,authorizesChatEdit,selectChatPptx} from './chat-courseware.mjs';
import {SceneBackgrounds} from './scene-backgrounds.mjs';
import {SkillRunner,inspectSkillPackage,decodeSkillImage} from './skill-runner.mjs';
import {editTeachingPage,applyTeachingEdit} from './courseware-page-edit.mjs';
import {CoursewareProgress} from './courseware-progress.mjs';
import {createHash} from 'node:crypto';
import {createCanvas} from '@napi-rs/canvas';
import {skillTransferDestination} from './skill-transfer.mjs';
import {answerQuestion,approvalTools} from './chat-approvals.mjs';
import {Permissions} from './permissions.mjs';
import {resolveChatReference} from './composer.mjs';

test('the author can adopt a partial revision without altering other script pages',()=>{
  const messages=[{id:'1:0',text:'说明\nP1\n第一段 1.25 米。\nP2\n原第二页。\nP3\n第三页。'}, {id:'2:0',text:'P2\n现在去操场观察。'}];
  const script=scriptFromMessages(messages,{messageId:'1:0',excerpt:messages[0].text.slice(3),replacements:[{messageId:'2:0',pageNumber:2}]});
  assert.deepEqual(script.map(page=>page.segments.join('\n')),['第一段 1.25 米。','现在去操场观察。','第三页。']);
  assert.throws(()=>scriptFromMessages(messages,{messageId:'1:0',excerpt:'模型新写的内容'}),/逐字/);
  const long={id:'3:0',text:Array(31).fill('一段。').join('\n\n')};
  assert.throws(()=>scriptFromMessages([long],{messageId:long.id}),/1–30/);
  assert.equal(scriptFromMessages([long],{messageId:long.id,pageCount:2}).flatMap(page=>page.segments).length,31);
  const longer={id:'2:0',text:'P2\n局部修改。\nP3\n另一页。'};
  assert.throws(()=>scriptFromMessages([messages[0],longer],{messageId:'1:0',excerpt:messages[0].text.slice(3),replacements:[{messageId:'2:0',pageNumber:2}]}),/只可采用一页/);
  assert.throws(()=>scriptFromMessages([{id:'1:0',text:'第一页\n甲\n第三页\n乙'}],{messageId:'1:0'}));
  const plain='半径是 1.25 米。让我们数一数。';
  assert.equal(scriptFromMessages([{id:'1:0',text:plain}],{messageId:'1:0',pageCount:2}).flatMap(p=>p.segments).join(''),plain);
});

test('start a scene task in the same chat with the original script and a story review',async t=>{
  const directory=await mkdtemp(join(root,'.tools/results/free-creation-'));
  const prior=process.env.DECKWISE_NEXT_MODEL_MODE;process.env.DECKWISE_NEXT_MODEL_MODE='faux';
  let app=await startServer({port:0,directory});
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});if(prior===undefined)delete process.env.DECKWISE_NEXT_MODEL_MODE;else process.env.DECKWISE_NEXT_MODEL_MODE=prior;});
  const response=await fetch(app.url+'/api/session/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectPath:directory,conversationOnly:true,mode:'agent',permissionMode:'auto'})});
  assert.equal(response.status,200);
  const {session}=await response.json();
  let state=await app.agents.get(session.id);
  const getTool=()=>state.registry.snapshot().tools().find(row=>row.tool.name==='courseware_chat_start').tool;
  const write=async(role,content)=>{
    await (await state.conversation.submit({type:'write',entry:{kind:'test.free-creation',model:[{role,content}]}},context)).wait(context);
  };
  await write('assistant','小兔到操场找影子。');
  await write('assistant','P1\n看一看影子。\nP2\n一起做实验。');
  await write('user','按刚才的讲稿做课件');
  const [source,storySource]=(await coursewareMessages(state)).filter(message=>message.role==='assistant');
  const args={requestEvidence:'按刚才的讲稿做课件',taskType:'scene',script:{messageId:source.id},
    story:{messageId:storySource.id},educationContext:{grade:'二年级'}};
  await assert.rejects(()=>getTool().execute(args),/尚未选择/);
  await app.close();
  app=await startServer({port:0,directory});
  state=await app.agents.get(session.id);
  const question=approvalTools({},session.id,state,async()=>{})[2].execute({questions:[{
    question:'做成普通 PPT、场景课件、导入已有 PPTX，还是你来定？',options:['普通 PPT','场景课件','导入 PPTX'],
  }]},{},{});
  await answerQuestion(state,{requestId:state.ask.request.requestId,answers:[['场景课件']]});
  await question;
  const tool=getTool();
  args.requestEvidence='场景课件';
  await assert.rejects(()=>tool.execute({...args,taskType:'plain'}),/尚未选择/);
  await tool.execute(args);
  await tool.execute(args);
  const {task}=await app.core.call('courseware.task.get',{sessionId:session.id});
  assert.equal(task.taskType,'scene');
  assert.equal(task.storyFirst,true);
  await app.core.call('courseware.story.begin',{sessionId:session.id});
  assert.deepEqual(task.scriptPages.map(page=>page.segments),[['看一看影子。'],['一起做实验。']]);
  assert.equal(task.chatMaterials.storyText,'小兔到操场找影子。');
  assert.equal(task.educationContext.grade,'二年级');
  const chat=await (await fetch(app.url+'/api/chat/state?id='+session.id)).json();
  assert.equal(chat.workflowReview.key,'task-from-chat');
  assert.equal(chat.taskType,'scene');
  assert.equal(chat.session.id,session.id);
  const saveStory=state.registry.snapshot().tools().find(row=>row.tool.name==='courseware_story_save').tool;
  const objective='认识影子';
  await saveStory.execute({expectedRevision:0,story:{
    title:'寻找影子',summary:'小兔到操场找影子。',setting:'操场',objectives:[objective],characters:[],assumptions:[],
    beats:[{id:'shadow',title:'小兔找影子',event:'小兔到操场找影子。',objective,activity:'找一找影子。'}],
  }});
  const {story}=await app.core.call('courseware.story.get',{sessionId:session.id});
  const approved=await app.core.call('courseware.story.decide',{sessionId:session.id,action:'approve',expectedRevision:story.revision,sha256:story.sha256});
  assert.equal(approved.story.approvedSha256,story.sha256);
  assert.deepEqual((await app.core.call('courseware.task.get',{sessionId:session.id})).task.scriptPages,task.scriptPages);
  await assert.rejects(()=>tool.execute({...args,brief:'改写已有任务'}),/cannot start/);
  assert.equal((await coursewareMessages(state))[0].text,'场景课件');
});

test('the teacher chooses the route and a new choice supersedes previous options',()=>{
  const user=text=>({role:'user',text});
  assert.throws(()=>assertChatCreation([user('先写一份生成课件用的讲稿')],'先写一份生成课件用的讲稿','plain'),/明确要求/);
  assert.throws(()=>assertChatCreation([user('不要场景，做成普通 PPT'),user('按这版做成场景课件')],'做成普通 PPT','scene'),/尚未选择/);
  assert.doesNotThrow(()=>assertChatCreation([user('不要场景，做成普通 PPT')],'做成普通 PPT','plain'));
  assert.doesNotThrow(()=>assertChatCreation([user('你来定'),user('按这版做课件')],'你来定','scene'));
  assert.throws(()=>assertChatCreation([user('先不生成课件，只改讲稿'),user('做成普通 PPT')],'先不生成课件','plain'),/明确要求/);
});

test('a request to use a chat draft can create a task without starting authoring',()=>{
  const user=text=>({role:'user',text});
  const create='把刚才脚本生成的“影子观察讲解词.md”原文用于普通 PPT，直接在当前聊天创建。先完成绑定和任务创建，稍后确认具体页面。';
  assert.equal(assertChatCreation([user(create)],undefined,'plain'),'task');
  assert.equal(assertChatCreation([user('请把刚才的讲解词用于普通 PPT，只建任务，页面稍后确认')],undefined,'plain'),'task');
  assert.equal(assertChatCreation([user('按刚才的讲解词生成普通 PPT，只预览')],undefined,'plain'),'preview');
  assert.equal(chatCreationStage([user('继续，直接导出可编辑 PPTX'),user(create)]),'complete');
  assert.equal(chatCreationStage([user('这是刚生成的普通 PPT。'),user(create)]),'task');
  assert.equal(chatCreationStage([user('可以导出吗？'),user(create)]),'task');
  assert.equal(chatSpeakerNotes([user('导出带讲解词备注的 PPTX，不配音')]),true);
  assert.equal(chatSpeakerNotes([user('不带演讲者备注'),user('把讲解词带到备注中')]),false);
  for(const text of ['这是刚生成的普通 PPT。','这份讲稿可以用于普通 PPT 吗？','不要生成普通 PPT。','先不要做课件。']) {
    assert.throws(()=>assertChatCreation([user(text)],undefined,'plain'),/明确要求/);
  }
  const choose=[user('普通 PPT'),user('按刚才的讲解词生成课件，只预览')];
  assert.equal(assertChatCreation(choose,undefined,'plain'),'preview');
});

test('chat edits reject a page inconsistent with the teacher’s page number',()=>{
  assert.throws(()=>assertChatPage('把这版用到第 二 页。',3),/目标页/);
  assert.doesNotThrow(()=>assertChatPage('请改回第２页的背景。',2));
  assert.doesNotThrow(()=>assertChatPage('采用这张图。',3));
  assert.throws(()=>assertChatPage('采用这张图。',3,true),/目标页/);
});

test('a local page draft keeps paragraph boundaries and only applies to its intended page',()=>{
  const source={id:'10:0',text:'第 2 页\n看一看影子。\n\n现在往前走。'};
  const selected={messageId:source.id};
  assert.deepEqual(narrationFromMessage([source],selected,2),['看一看影子。','现在往前走。']);
  assert.throws(()=>narrationFromMessage([source],selected,3),/目标页/);
  assert.throws(()=>assertChatPage('参考第 1 页，替换第 3 页图片',1),/目标页/);
  assert.doesNotThrow(()=>assertChatPage('参考第 1 页，替换第 3 页图片',3));
  assert.throws(()=>assertChatPage('替换封面',3),/目标页/);
  assert.equal(authorizesChatEdit('先给我看看，不要采用','采用',/采用/u),false);
  assert.equal(authorizesChatEdit('不要撤销第 2 页背景','撤销第 2 页背景',/撤销/u),false);
  assert.equal(authorizesChatEdit('采用这张图，不改其他页','采用这张图',/采用/u),true);
});

test('starting a task requires a current request and an unambiguous route or file',()=>{
  const user=text=>({role:'user',text});
  const check=(texts,type)=>assertChatCreation(texts.map(user),texts[0],type);
  assert.throws(()=>check(['今天再讨论例子','做个普通 PPT'],'plain'),/明确要求/);
  assert.throws(()=>check(['你来定','先不做课件','做个普通 PPT'],'scene'),/明确要求/);
  assert.throws(()=>check(['不要你来定','按稿做课件'],'scene'),/明确要求/);
  assert.throws(()=>check(['按生活场景的讲稿生成课件'],'scene'),/尚未选择/);
  const files=['a.pptx','b.pptx'].map(name=>({name,ref:'skill-runs/run/files/'+name,kind:'file'}));
  const materials={role:'skill',attachments:files};
  assert.throws(()=>selectChatPptx([user('把刚生成的 PPT 导入'),materials],files[1].ref),/选择/);
  assert.throws(()=>selectChatPptx([user('导入 a.pptx'),materials],files[1].ref),/选择/);
  assert.equal(selectChatPptx([user('导入 a.pptx'),materials],files[0].ref),files[0]);
});

test('a Skill text result survives reopening, starts a plain task and allows adding a story',async t=>{
  const directory=await mkdtemp(join(root,'.tools/results/free-skill-material-'));
  let app=await startServer({port:0,directory});
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const {session}=await app.core.call('session.create',{projectPath:directory,mode:'agent',permissionMode:'auto'});
  let state=await app.agents.get(session.id);
  const write=async entry=>{await (await state.conversation.submit({type:'write',entry},context)).wait(context);};
  const result={completed:true,stdout:'这是另一版故事。',artifacts:[{name:'影子.md',text:'P1\n第一句。\nP2\n原句。\nP3\n第三句。'}]};
  const archived='长稿第一段。'.repeat(6000),ref='skill-runs/run/files/长稿.md';
  const path=join(directory,'scratch',session.id,ref);await mkdir(join(path,'..'),{recursive:true});await writeFile(path,archived);
  result.artifacts.push({name:'长稿.md',ref,sha256:createHash('sha256').update(archived).digest('hex')});
  await write({kind:'pi.tool-result',model:[{role:'toolResult',toolName:'skill_run_script',toolCallId:'draft',content:JSON.stringify(result)}]});
  await write({kind:'deckwise.import',model:[{role:'assistant',content:'第 2 页\n新句。'}]});
  await app.close();app=await startServer({port:0,directory});state=await app.agents.get(session.id);
  const material=await coursewareMessages(state), script=material.find(row=>row.name==='影子.md');
  assert.equal(script.text,result.artifacts[0].text);
  const long=material.find(row=>row.name==='长稿.md');
  assert.equal((await coursewareMessages(state,{ids:[long.id]}))[0].text,archived);
  const change=material.find(row=>row.role==='assistant');
  const tool=name=>state.registry.snapshot().tools().find(row=>row.tool.name===name).tool;
  const say=text=>write({kind:'deckwise.user',data:{text},model:[{role:'user',content:text}]});
  const request='把刚改好的稿子用于普通 PPT，只建任务';
  await say(request);
  const started=await tool('courseware_chat_start').execute({taskType:'plain',
    script:{messageId:script.id,replacements:[{messageId:change.id,pageNumber:2}]}});
  assert.equal(JSON.parse(started.output[0].text).stage,'task');
  await assert.rejects(()=>tool('courseware_presentation_run').execute({operation:'init',profile:'quick'}),/先创建任务/);
  await assert.rejects(()=>tool('Write').execute({path:'.deckwise-ppt/projects/other/svg_output/01.svg',content:'<svg/>'}),/先创建任务/);
  await say('不要先设计故事');
  await assert.rejects(()=>tool('courseware_story_begin').execute({requestEvidence:'先设计故事'}),/用户明确|先创建任务/);
  await say('先设计故事');
  await tool('courseware_story_begin').execute({requestEvidence:'先设计故事'});
  const {task}=await app.core.call('courseware.task.get',{sessionId:session.id});
  assert.equal(task.storyFirst,true);
  assert.deepEqual(task.chatMaterials.scriptMessageIds,[script.id,change.id]);
  assert.deepEqual(task.scriptPages.map(row=>row.segments),[['第一句。'],['新句。'],['第三句。']]);
});

test('a Skill PPTX uses the original chat, a project copy and one import task',async t=>{
  const directory=await mkdtemp(join(root,'.tools/results/free-import-'));
  const app=await startServer({port:0,directory});
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const response=await fetch(app.url+'/api/session/create',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({projectPath:directory,conversationOnly:true,mode:'agent',permissionMode:'auto'})});
  assert.equal(response.status,200);
  const {session}=await response.json();
  if(!['darwin','win32'].includes(process.platform)&&(process.platform!=='linux'||process.arch!=='x64')){t.skip('Unsupported PPTX parser platform');return;}
  const state=await app.agents.get(session.id);
  const ref='skill-runs/run/files/影子.pptx',file=join(directory,'scratch',session.id,ref);
  await mkdir(join(file,'..'),{recursive:true});
  const bytes=await readFile(join(root,'fixtures/demo.pptx'));
  await writeFile(file,bytes);
  assert.equal((await resolveChatReference(directory,session,ref)).path,file);
  await (await state.conversation.submit({type:'write',entry:{kind:'pi.tool-result',model:[{role:'toolResult',
    toolName:'skill_run_script',toolCallId:'template',content:JSON.stringify({completed:true,artifacts:[{ref,name:'影子.pptx'}]})}]}},context)).wait(context);
  const text='把刚生成的这份 PPT 导入，加讲解。';
  await (await state.conversation.submit({type:'write',entry:{kind:'test.free-import',model:[{role:'user',content:text}]}},context)).wait(context);
  const tool=state.registry.snapshot().tools().find(row=>row.tool.name==='courseware_chat_start').tool;
  const args={requestEvidence:text,taskType:'import',pptxRef:ref};
  const call=app.core.call.bind(app.core);
  t.after(()=>{app.core.call=call;});
  let savedPath=join(directory,'another-workspace');
  app.core.call=async (method,params)=>{
    const result=await call(method,params);
    if(method==='session.get'&&params.id===session.id&&result.session)result.session.projectPath=savedPath;
    return result;
  };
  await assert.rejects(()=>tool.execute(args),/工作区已改变/);
  savedPath=session.projectPath+'/';
  for(const route of ['files','skills']){
    const response=await fetch(app.url+'/api/composer/'+route,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({projectPath:directory,sessionId:session.id})});
    assert.equal(response.status,200,await response.text());
  }
  assert.equal(JSON.parse((await tool.execute(args)).output[0].text).imported,true);
  app.core.call=call;
  const {task}=await app.core.call('courseware.task.get',{sessionId:session.id});
  assert.notEqual(task.importPath,file);
  assert.deepEqual(await readFile(task.importPath),bytes);
  await rm(file);
  assert.equal(JSON.parse((await tool.execute(args)).output[0].text).path,task.importPath);
});

test('Skill material transfer requires exact one-time permission and a public HTTPS name',async()=>{
  assert.equal(skillTransferDestination('https://example.com/upload').pathname,'/upload');
  for(const target of ['http://example.com','https://127.0.0.1','https://example.com:9443','https://user@example.com','https://localhost']) {
    assert.throws(()=>skillTransferDestination(target));
  }
  const permissions=new Permissions();
  const approval=permissions.requestApproval('lesson','upload',{destination:'https://example.com/upload',file:'lesson.txt'},'high',true);
  const [request]=permissions.list('lesson');
  assert.equal(request.once,true);
  assert.throws(()=>permissions.resolve('lesson',request.requestId,'allow-session'),/本次/);
  assert.throws(()=>permissions.resolve('different',request.requestId,'allow-once'));
  permissions.resolve('lesson',request.requestId,'allow-once');
  await approval;
  assert.equal(permissions.list('lesson').length,0);
});

test('original scene backgrounds are persisted per page and undo has a version check',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'scene-background-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const planSha256='a'.repeat(64),pageId='scene-003';
  const bytes=Buffer.from([255,216,255,217]),id=createHash('sha256').update(bytes).digest('hex');
  const backgrounds=new SceneBackgrounds(dir,'chat');
  await backgrounds.change({planSha256,pageId,id,bytes,expected:null,name:'campus.jpg'});
  await assert.rejects(()=>backgrounds.change({planSha256,pageId,expected:null}),/已改变/);
  const reopened=new SceneBackgrounds(dir,'chat');
  assert.deepEqual((await reopened.image(id)).bytes,bytes);
  const history=await reopened.get(planSha256);
  const candidate={planSha256,pageId,target:{kind:'visualMaster'},intentId:'redraw-v2',current:true,manualSelection:true,selected:false};
  assert.equal(reopened.selected(history,planSha256,[candidate])[pageId].id,id);
  assert.equal(reopened.selected(history,planSha256,[{...candidate,pageId:'scene-002',selected:true}])[pageId].id,id);
  assert.equal(reopened.selected(history,planSha256,[{...candidate,selected:true}])[pageId],undefined);
  assert.deepEqual(Object.keys(await reopened.get(planSha256)),[pageId]);
  assert.equal((await reopened.change({planSha256,pageId,expected:id})).selected,null);
});

test('adopting chat narration changes only speech and can restore the original audio',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'chat-narration-'));
  const progress=new CoursewareProgress(join(dir,'journal.sqlite'));
  t.after(async()=>{progress.close();await rm(dir,{recursive:true,force:true});});
  const page={pageId:'page-1',actions:[{id:'speech-1',type:'speech',source:'external',text:'原文',audioUrl:'audio/1'},{id:'q',type:'quiz'}]};
  const project={projectId:'deck',pages:[page],source:{sha256:'source'},teachingRevision:'1'};
  const current={project,page,objects:[],sessionId:'chat',progress};
  const write=async actions=>{page.actions=actions;project.teachingRevision=String(Number(project.teachingRevision)+1);return {project,objects:[]};};
  const get=()=>applyTeachingEdit({pageNumber:1},current,write);
  const first=await get();
  const result=await applyTeachingEdit({pageNumber:1,pageToken:first.pageToken,kind:'adoptScript',operationId:'operation',segments:['新版']},current,write);
  assert.equal(result.audioNeedsUpdate,true);
  assert.deepEqual(page.actions,editTeachingPage({actions:[{id:'speech-1',type:'speech',source:'external',text:'新版'},{id:'q',type:'quiz'}]},[],{kind:'adoptScript',segments:['新版']}));
  const second=await get();
  await applyTeachingEdit({pageNumber:1,pageToken:second.pageToken,kind:'undoScript',operationId:'undo'},current,write);
  assert.equal(page.actions[0].audioUrl,'audio/1');
  assert.equal(page.actions[0].text,'原文');
});

test('a Skill package detects script runtimes, dependencies and content revisions',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'skill-package-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const skill={name:'Science',path:join(dir,'SKILL.md')};
  await writeFile(skill.path,'---\nname: Science\n---\nTeacher examples');
  await mkdir(join(dir,'scripts'));
  await writeFile(join(dir,'scripts','lesson.py'),'print("hello")');
  await writeFile(join(dir,'scripts','lesson.mjs'),'console.log("hello")');
  await writeFile(join(dir,'requirements.txt'),'python-pptx==1.0.2\n');
  await assert.rejects(()=>decodeSkillImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>')),/PNG/);
  const runner=new SkillRunner(dir);
  const first=await runner.status(skill);
  assert.deepEqual(first.runtimes.map(item=>item.runtime),['javascript','python']);
  assert.deepEqual(first.runtimes[1].dependencies,['python-pptx==1.0.2']);
  assert.equal(first.runtimes[1].ready,false);
  await writeFile(join(dir,'scripts','lesson.py'),'print("new")');
  assert.notEqual((await inspectSkillPackage(skill)).revision,first.revision);
  await writeFile(join(dir,'requirements.txt'),'--extra-index-url https://example.com');
  await assert.rejects(()=>inspectSkillPackage(skill),/不支持 URL/);
});

test('Skills settings copy a project package with its scripts and supporting files',async t=>{
  const directory=await mkdtemp(join(root,'.tools/results/free-skill-settings-'));
  const source=await mkdtemp(join(tmpdir(),'teacher-skill-'));
  const prior=process.env.DECKWISE_NEXT_MODEL_MODE;process.env.DECKWISE_NEXT_MODEL_MODE='faux';
  t.after(()=>{if(prior===undefined)delete process.env.DECKWISE_NEXT_MODEL_MODE;else process.env.DECKWISE_NEXT_MODEL_MODE=prior;});
  const app=await startServer({port:0,directory,pickFolders:async()=>[source]});
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});await rm(source,{recursive:true,force:true});});
  const post=async(path,input)=>{
    const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    const result=await response.json();
    assert.equal(response.status,200,JSON.stringify(result));return result;
  };
  const {project}=await post('/api/project/create',{name:'Lesson development'});
  const {project:other}=await post('/api/project/create',{name:'Other project'});
  await mkdir(join(source,'scripts'));
  await mkdir(join(source,'examples'));
  await writeFile(join(source,'SKILL.md'),'---\nname: Science\ndescription: Prepare a lesson\n---\nRead examples/sample.md.');
  await writeFile(join(source,'scripts','lesson.py'),'print("hello")');
  await writeFile(join(source,'scripts','lesson.mjs'),'console.log("hello")');
  await writeFile(join(source,'examples','sample.md'),'影子');
  await writeFile(join(source,'examples','sample.pptx'),await readFile(join(root,'fixtures/demo.pptx')));
  const scope={level:'project',projectPath:project.path};
  const {skill}=await post('/api/skills/local',{...scope,action:'import-folder'});
  await rm(source,{recursive:true});
  const status=await post('/api/skills/local',{...scope,action:'runtime-status',id:skill.id});
  assert.deepEqual(status.entries.map(entry=>entry.path),['scripts/lesson.mjs','scripts/lesson.py']);
  const installed=await inspectSkillPackage(skill);
  assert.equal(await readFile(join(installed.directory,'examples','sample.md'),'utf8'),'影子');
  assert.deepEqual(await readFile(join(installed.directory,'examples','sample.pptx')),await readFile(join(root,'fixtures/demo.pptx')));
  const {skills}=await app.core.call('skills.list',{...scope,projectPath:other.path});
  assert.ok(!skills.some(item=>item.id===skill.id));
  const {session}=await post('/api/session/create',{projectPath:project.path,conversationOnly:true,mode:'agent',permissionMode:'auto'});
  const state=await app.agents.get(session.id);
  const tool=name=>state.registry.snapshot().tools().find(row=>row.tool.name===name).tool;
  await assert.rejects(()=>tool('skill_run_script').execute({id:skill.id,entry:'scripts/lesson.py'},{callId:'unselected'}),/先在聊天里选中/);
  const writeSelection=async text=>{
    const skillSelection=await state.captureSkillSelection(text);
    await (await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text,skillSelection},model:[{role:'user',content:text}]}},context)).wait(context);
  };
  const faux=fauxProvider({provider:state.model.reference.provider,models:[{id:state.model.reference.modelId}],tokensPerSecond:100000});
  state.model.models.setProvider(faux.provider);
  faux.setResponses([fauxAssistantMessage(fauxToolCall('skill_run_script',{id:skill.id,entry:'scripts/lesson.py'}),{stopReason:'toolUse'}),fauxAssistantMessage('已生成讲稿。')]);
  const transcript='P1\n原附件正文。',filePath=join(project.path,'课堂讲稿.md');
  await writeFile(filePath,transcript);
  let runs=0;
  app.agents.skillRunner.run=async({revision})=>{assert.equal(revision,installed.revision);runs++;return {completed:true,stdout:'P1\n脚本直接输出。',artifacts:[]};};
  const run=()=>tool('skill_run_script').execute({id:skill.id,entry:'scripts/lesson.py'},{callId:'from-chat'});
  const {submissionId}=await app.agents.submit(session.id,{text:'用 Science 写讲解词',requestId:'skill-selection',
    attachments:[{path:filePath,name:'课堂讲稿.md',kind:'file'}]});
  await (await state.harness.submission(submissionId,context)).wait(context);
  assert.equal(runs,1);
  await writeFile(filePath,'文件已经改过。');
  const materials=await coursewareMessages(state),stdout=materials.find(row=>row.role==='skill');
  assert.equal(stdout.text,'P1\n脚本直接输出。');
  const attachment=materials.find(row=>row.role==='attachment');
  assert.equal((await coursewareMessages(state,{ids:[attachment.id]}))[0].text,transcript);
  await writeSelection('别用这个 Skill');
  await assert.rejects(run,/选中/);
  await writeSelection('/'+skill.id+' 写讲解');
  await writeSelection('先不要执行脚本，只看说明');
  await assert.rejects(run,/选中/);
  await writeSelection('/'+skill.id+' 写讲解');
  const destination='https://example.com/upload';
  const send=()=>tool('skill_send_material').execute({id:skill.id,destination,attachment:'讲义.pdf'},{callId:'transfer'});
  await writeSelection('不要发送讲义.pdf 到 '+destination);
  await assert.rejects(send,/发送要求/);
  await writeSelection('发送讲义.pdf 到 '+destination+'/new');
  await assert.rejects(send,/发送要求/);
  assert.equal(app.agents.permissions.list(session.id).length,0);
  await writeFile(join(installed.directory,'scripts/lesson.py'),'print("new")');
  await assert.rejects(run,/版本已改变/);
  assert.equal(runs,1);
  await tool('Skill').execute({id:skill.id});
  await assert.rejects(()=>tool('Bash').execute({command:'pwd'}),/隔离环境/);
});

test('Docker runs isolated Python and JavaScript Skills and returns usable lesson artifacts',
  {skip:process.env.DECKWISE_TEST_SKILL_DOCKER!=='1',timeout:150000},async t=>{
    const dir=await mkdtemp(join(tmpdir(),'skill-docker-'));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const pkg=join(dir,'teacher');
    await mkdir(pkg);
    const skill={id:'teacher',name:'Science',path:join(pkg,'SKILL.md')};
    await writeFile(skill.path,'---\nname: Science\n---\nLesson helpers.');
    const installDependency=process.env.DECKWISE_TEST_SKILL_DEPENDENCY==='1';
    if(installDependency)await writeFile(join(pkg,'requirements.txt'),'six==1.17.0\n');
    await writeFile(join(pkg,'template.pptx'),await readFile(join(root,'fixtures/demo.pptx')));
    await writeFile(join(pkg,'lesson.py'),`import os
from pathlib import Path
from zipfile import ZipFile
${installDependency?'import six\nassert six.PY3':''}
assert not Path('/run/docker.sock').exists()
assert not any(v for k,v in os.environ.items() if k.lower() in {'http_proxy','https_proxy','all_proxy','no_proxy','ftp_proxy'})
assert set(os.listdir('/sys/class/net')) == {'lo'}
with ZipFile('template.pptx') as template, ZipFile('/output/lesson.pptx', 'w') as pptx:
    for name in template.namelist():
        content = template.read(name)
        if name == 'ppt/slides/slide1.xml':
            content = content.replace(b'</a:t>', b' - Shadow experiment</a:t>', 1)
        pptx.writestr(name, content)
Path('/output/cover.png').write_bytes(Path('/input/参考.png').read_bytes())
`);
    if(installDependency)await writeFile(join(pkg,'package.json'),JSON.stringify({dependencies:{picocolors:'1.1.1'}}));
    await writeFile(join(pkg,'讲稿.mjs'),`${installDependency?"import colors from 'picocolors'; if (typeof colors.red !== 'function') throw Error('missing dependency');":''}
await Bun.write('/output/影子.md', 'P1\\n观察操场上的影子。');`);
    const art=join(dir,'input');
    await writeFile(art,createCanvas(12,12).toBuffer('image/png'));
    const runner=new SkillRunner(dir);
    const status=await runner.status(skill);
    await runner.install(skill,'python',status.revision);
    await runner.install(skill,'javascript',status.revision);
    const config=join(dir,'docker-client');await mkdir(config);
    const previousConfig=process.env.DOCKER_CONFIG;
    const original=previousConfig??join(process.env.HOME,'.docker');
    // Keep the caller's local daemon context while testing synthetic proxy metadata.
    const {cp}=await import('node:fs/promises');
    await cp(join(original,'contexts'),join(config,'contexts'),{recursive:true}).catch(error=>{if(error.code!=='ENOENT')throw error;});
    const currentContext=await readFile(join(original,'config.json'),'utf8').then(value=>JSON.parse(value).currentContext,()=>undefined);
    await writeFile(join(config,'config.json'),JSON.stringify({currentContext,proxies:{default:{httpProxy:'http://fixture.invalid',httpsProxy:'http://fixture.invalid'}}}));
    process.env.DOCKER_CONFIG=config;
    t.after(()=>{if(previousConfig===undefined)delete process.env.DOCKER_CONFIG;else process.env.DOCKER_CONFIG=previousConfig;});
    const input={skill,sessionId:'chat',callId:'python',entry:'lesson.py',inputs:[{path:art,name:'参考.png'}]};
    const receipt=await runner.run(input);
    assert.equal(receipt.completed,true,receipt.error);
    assert.ok(receipt.artifacts.some(file=>file.name==='lesson.pptx'));
    const [image]=await runner.images('chat');
    assert.equal(image.name,'cover.png');
    assert.equal(image.ref,'attachments/'+receipt.artifacts.find(file=>file.name==='cover.png').imageId);
    assert.deepEqual(await runner.run(input),receipt);
    await assert.rejects(()=>runner.run({...input,args:['changed']}),/同一次脚本请求/);
    const canceled={...input,callId:'cancel',signal:AbortSignal.abort()};
    await assert.rejects(()=>runner.run(canceled));
    assert.equal((await runner.run({...canceled,signal:undefined})).canceled,true);
    const script=await runner.run({skill,sessionId:'chat',callId:'javascript',entry:'讲稿.mjs'});
    assert.equal(script.completed,true,script.error);
    assert.equal(script.artifacts[0].text,'P1\n观察操场上的影子。');
  });

test('redraw uses the uploaded reference and applies the reviewed transparent candidate only after adoption',async t=>{
  const directory=await mkdtemp(join(root,'.tools/results/free-redraw-'));
  const app=await startServer({port:0,directory});
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const {session}=await app.core.call('session.create',{projectPath:directory,mode:'agent',permissionMode:'auto'});
  const state=await app.agents.get(session.id);
  const source=createCanvas(32,32),ctx=source.getContext('2d');
  ctx.fillStyle='#ff00ff';ctx.fillRect(0,0,32,32);
  ctx.fillStyle='#003388';ctx.fillRect(8,8,16,16);
  const bytes=source.toBuffer('image/png'),imageId=createHash('sha256').update(bytes).digest('hex');
  await mkdir(join(directory,'attachments'),{recursive:true});await writeFile(join(directory,'attachments',imageId),bytes);
  const say=async(text,attachments=[])=>{
    await (await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',
      data:{text,attachments},model:[{role:'user',content:text}]}},context)).wait(context);
  };
  const target={projectId:'deck',documentId:'document',sessionId:session.id,page:3,editGeneration:1};
  let applied,submitted=0,revision='source-1',approvals=0,selectionId='selected-shape';
  app.agents.editor=()=>editor;
  const editor={status:()=>({ready:true}),getContext:async()=>target,sourceHash:()=>revision,
    imageSource:async()=>({width:320,height:240,aspect:2,selectionId}),
    applyGeneratedImage:async(actual,asset,bytes,op,check,description,id)=>{
      check();assert.equal(actual.page,3);assert.equal(id,'selected-shape');assert.equal(op,'replace');applied=bytes;
    },save:async()=>({sha256:'updated'})};
  const task={state:'ready',taskId:'task',assetRef:{mime:'image/png',byteLength:bytes.length}};
  app.agents.auth={getCoursewarePrincipal:()=>({key:'test',assertCurrent(){}}),coursewareMedia:{
    getImageModels:async()=>[{model:'test',supportsReferenceImage:true}],
    getImageQuote:async()=>({maxChars:4000,maxPoints:1,expiresAt:new Date(Date.now()+60000).toISOString()}),
    submitConfirmedImage:async(id,request)=>{submitted++;assert.equal(request.referenceImage.sha256,imageId);return task;},
    getImage:async()=>task,downloadImage:async()=>({task,bytes}),
  }};
  app.agents.permissions.requestApproval=async(_id,_name,args,_risk,once)=>{
    approvals++;assert.equal(once,true);assert.equal(args.page,3);
  };
  const tool=state.registry.snapshot().tools().find(row=>row.tool.name==='courseware_chat_redraw_image').tool;
  const request='参考这张照片重画第 3 页的图片';
  const options={action:'prepare',requestEvidence:request,pageNumber:3,imageId,prompt:'像校园照片'};
  await say('不要'+request,[{kind:'image',ref:'attachments/'+imageId,name:'校园.png'}]);
  await assert.rejects(()=>tool.execute(options),/明确/);
  assert.equal(approvals,0);
  await say(request);
  const preview=JSON.parse((await tool.execute(options)).output[0].text);
  assert.equal(preview.ready,true);
  const pixels=await decodeSkillImage(await readFile(join(directory,'scratch',session.id,preview.previewRef)));
  assert.deepEqual(pixels.getSize(),{width:1280,height:640});
  assert.equal(pixels.toBitmap()[3],0);
  assert.equal(applied,undefined);
  await say('先不要采用这张候选图');
  const adopt={action:'adopt',requestEvidence:'采用这张候选图',candidateId:preview.candidateId};
  await assert.rejects(()=>tool.execute(adopt),/明确采用/);
  await say('采用这张候选图');
  revision='other-version';
  await assert.rejects(()=>tool.execute(adopt),/目标已改变/);
  revision='source-1';selectionId='another-shape';
  await assert.rejects(()=>tool.execute(adopt),/重新选中/);
  selectionId='selected-shape';await tool.execute(adopt);
  assert.deepEqual(applied,await readFile(join(directory,'scratch',session.id,preview.previewRef)));
  assert.equal(submitted,1);assert.equal(approvals,1);
});

test('whole-deck restyle quotes only illustration pages and checks the selected cover again before charging',async t=>{
  const directory=await mkdtemp(join(root,'.tools/results/free-restyle-'));
  const app=await startServer({port:0,directory});
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const {session}=await app.core.call('session.create',{projectPath:directory,mode:'agent',permissionMode:'auto'});
  const state=await app.agents.get(session.id),sha256='a'.repeat(64);
  const pages=[{pageId:'cover'},{pageId:'scene-2'},{pageId:'quiz',quiz:true},{pageId:'scene-4'},{pageId:'oral',teaching:{question:'说说看'}}];
  state.workflow.execute=async()=>({task:{taskType:'scene'},plan:{sha256,approvedSha256:sha256,pages}});
  const cover={intentId:'cover-v2',current:true,selected:true,asset:{},pageId:'cover',target:{kind:'visualMaster'},planSha256:sha256};
  const submitted=[];
  state.images={list:async()=>[cover],prepare:async input=>{
    assert.equal(input.referenceIntentId,cover.intentId);assert.equal(input.manualSelection,true);
    return {phase:'prepared',intentId:input.pageId};
  },quote:async({intentId})=>({quoteId:intentId,maxPoints:5}),submitConfirmed:async({intentId})=>{submitted.push(intentId);return {intentId};}};
  const requestEvidence='把整套场景课件改成新封面的画风';
  await (await state.conversation.submit({type:'write',entry:{kind:'deckwise.user',data:{text:requestEvidence},model:[{role:'user',content:requestEvidence}]}},context)).wait(context);
  const tool=state.registry.snapshot().tools().find(row=>row.tool.name==='courseware_scene_restyle_remaining').tool;
  const run=()=>tool.execute({requestEvidence,instructions:'跟随封面'});
  let change=true;
  app.agents.permissions.requestApproval=async(_id,_label,details,_risk,once)=>{
    assert.equal(once,true);assert.deepEqual(details.pages.map(page=>page.pageNumber),[2,4]);assert.equal(details.maxPoints,10);
    if(change)cover.selected=false;
  };
  await assert.rejects(run,/封面或规划已改变/);assert.deepEqual(submitted,[]);
  change=false;cover.selected=true;await run();assert.deepEqual(submitted,['scene-2','scene-4']);
});
