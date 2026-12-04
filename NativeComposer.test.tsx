import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795';
const project={name:'教学项目',path:'/isolated/project'},session={id:'composer-session',title:'新建任务',projectPath:project.path,mode:'agent'};
function fixture(){
 const bootstrap={settings:{theme:'dark'},projects:[project],sessions:[] as typeof session[],groups:[],providers:[],auth:authenticated,workspace:{path:project.path}};
 const network:any={
  [base+'/api/bootstrap']:()=>({body:bootstrap}),[base+'/api/fonts']:{body:[]},['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/composer/pick']:{body:{canceled:true}},
 };
 return {bootstrap,network};
}
test('conversation placeholder changes when switching tasks and resets after leaving',async()=>{
 const {bootstrap,network}=fixture(),other={...session,id:'other-session',title:'另一任务'};bootstrap.sessions.push(session,other);
 for(const item of [session,other])network[base+'/api/chat/state?id='+item.id]={body:{session:item,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');
 await app.waitFor('text:输入课件主题、年级、学科和风格，或上传教案');await app.press('id:project-navigation >> label:另一任务');await app.waitFor('text:例如：小学三年级数学《认识分数》，15 页，清新插画风');
 await app.press('id:project-navigation >> label:新建任务');await app.waitFor('text:Shift+Enter 换行 · 点击发送提交');
 await app.press('label:管理项目');await app.waitFor('label:新建项目');await app.press('id:project-navigation >> label:另一任务');await app.waitFor('text:输入课件主题、年级、学科和风格，或上传教案');
});
test('unavailable managed model permits switching without an extra composer row',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);
 (bootstrap as any).providers=[{id:'configured',name:'自定义服务',enabled:true,hasSecret:true,models:[{id:'custom-model'}]}];
 let active:any=session;
 network[base+'/api/chat/state?id='+session.id]=()=>({body:{session:active,entries:[],busy:false,model:active.providerId
  ?{mode:'custom',modelId:'custom-model',ready:true}:{mode:'managed',modelId:'deepseek-v4-1-flash',ready:false},editor:{}}});
 network['POST '+base+'/api/rpc']=(request:any)=>{
  const {method,params}=JSON.parse(request.body);
  if(method==='session.configure'){active={...active,...params};return {body:{session:active}};}
  return {body:{}};
 };
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');
 await app.waitFor('label:模型与思考级别');
 expect(app.shows('label:登录 DeckWise AI')).toBe(false);
 expect(app.shows('label:配置模型')).toBe(false);
 await app.type('label:消息','保留这个需求');expect(app.enabled('label:发送')).toBe(false);
 await app.press('label:模型与思考级别');await app.press('label:选择模型');await app.press('label:自定义服务 · custom-model');
 await app.waitUntil(()=>app.enabled('label:发送'));
 expect(app.value('label:消息')).toBe('保留这个需求');
});

test('home plus opens the attachment picker; cancel creates neither a task nor a conversation',async()=>{
 const {network}=fixture();const app=await open('./App.tsx',{width:1440,height:960,network});
 await app.waitFor('id:home-attach');expect(app.shows('label:展开工作面板')).toBe(true);expect(app.enabled('label:展开工作面板')).toBe(false);await app.type('label:新任务需求','保留草稿');await app.press('id:home-attach');
 expect(app.shows('label:课件需求')).toBe(false);
 await app.waitUntil(()=>app.requests().some(r=>r.url.endsWith('/api/composer/pick')));
 await app.waitUntil(()=>app.enabled('id:home-attach'));
 expect(app.requests().some(r=>r.url.endsWith('/api/session/create'))).toBe(false);
 expect(app.value('label:新任务需求')).toBe('保留草稿');
});

test('large paste below the configured threshold is not truncated before sending',async()=>{
 const {bootstrap,network}=fixture();(bootstrap.settings as any).largePasteThreshold=100000;let submitted:any;
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};
 network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:新任务需求');const text='课程资料'.repeat(10000);
 await app.paste('label:新任务需求',{text});expect(app.value('label:新任务需求')).toBe(text);await app.press('label:发送');await app.waitUntil(()=>!!submitted);expect(submitted.text).toBe(text);
});

test('Shift Enter inserts a newline without sending when Enter sends',async()=>{
 const {bootstrap,network}=fixture();let submitted:any;
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:新任务需求');
 await app.type('label:新任务需求','第一行');await app.keyboard.press('shift+enter');await app.type('label:新任务需求','第二行');expect(submitted).toBe(undefined);expect(app.value('label:新任务需求')).toBe('第一行\n第二行');await app.keyboard.press('enter');await app.waitUntil(()=>!!submitted);expect(submitted.text).toBe('第一行\n第二行');
});

test('modified enter sends when enter is configured for newline',async()=>{
 const {bootstrap,network}=fixture();(bootstrap.settings as any).enterToSend=false;bootstrap.sessions.push(session);let submitted:any;
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');
 await app.type('label:消息','第一行');await app.keyboard.press('enter');await app.type('label:消息','第二行');expect(submitted).toBe(undefined);await app.keyboard.press('mod+enter');await app.waitUntil(()=>!!submitted);expect(submitted.text).toBe('第一行\n第二行');
});

test('Alt Enter sends normally when the conversation is idle',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);let submitted:any;
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');
 await app.type('label:消息','空闲消息');await app.keyboard.press('alt+enter');await app.waitUntil(()=>!!submitted);expect(submitted.text).toBe('空闲消息');expect(submitted.mode).toBe('followUp');
});

test('Alt Enter dismisses autocomplete and keeps the draft when sending fails',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/composer/files']={body:{entries:[{path:'lesson.md',kind:'file'}]}};
 network['POST '+base+'/api/chat/input']={status:400,body:{error:'发送失败'}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');
 await app.type('label:消息','@less');await app.waitFor('label:引用 lesson.md');await app.keyboard.press('alt+enter');await app.waitFor('text:发送失败');await app.waitFor('id:composer-file-menu',{state:'gone'});expect(app.value('label:消息')).toBe('@less');
});

test('modified enter accepts autocomplete before sending',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);let submitted:any;
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/composer/files']={body:{entries:[{path:'lesson.md',kind:'file'}]}};
 network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');
 await app.type('label:消息','@less');await app.waitFor('label:引用 lesson.md');await app.keyboard.press('mod+enter');expect(app.value('label:消息')).toBe('@lesson.md ');expect(submitted).toBe(undefined);
});



test('an initial Chinese comma opens slash input without changing later punctuation',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/skills']={body:{skills:[]}};
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('label:新任务需求');await app.type('label:新任务需求','、');expect(app.value('label:新任务需求')).toBe('/');await app.waitFor('label:命令 compact');
 await app.clear('label:新任务需求');await app.type('label:新任务需求','数学、语文');expect(app.value('label:新任务需求')).toBe('数学、语文');
});

test('agent-mode command changes the session mode before sending its prompt',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);const calls:any[]=[];let submitted:any;
 network['POST '+base+'/api/rpc']=(request:any)=>{const call=JSON.parse(request.body);calls.push(call);return {body:call.method==='session.configure'?{session:{...session,mode:'agent'}}:{}};};
 network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 network[base+'/api/chat/state?id='+session.id]={body:{session:{...session,mode:'chat'},entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');
 await app.type('label:消息','/agent-mode 讲解分数');await app.press('label:发送');await app.waitUntil(()=>!!submitted);
 expect(calls.some(call=>call.method==='session.configure'&&call.params.mode==='agent')).toBe(true);expect(submitted.text).toBe('讲解分数');
});

test('agent-mode on home updates the default without creating a conversation',async()=>{
 const {network}=fixture();const calls:any[]=[];
 network['POST '+base+'/api/rpc']=(request:any)=>{calls.push(JSON.parse(request.body));return {body:{}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:新任务需求');await app.type('label:新任务需求','/agent-mode');await app.keyboard.press('escape');await app.press('label:发送');
 await app.waitUntil(()=>calls.some(call=>call.method==='settings.set'));expect(app.value('label:新任务需求')).toBe('');expect(app.requests().some(request=>request.url.endsWith('/api/session/create'))).toBe(false);
});

test('new command reuses the latest empty task without sending',async()=>{
 const {bootstrap,network}=fixture();const empty={...session,messageCount:0,updatedAt:'2026-01-01T00:00:00Z'};bootstrap.sessions.push(empty);
 network[base+'/api/chat/state?id='+empty.id]={body:{session:empty,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:新任务需求');await app.type('label:新任务需求','/new');await app.keyboard.press('escape');await app.press('label:发送');
 await app.waitFor('label:消息');expect(app.requests().some(request=>request.url.endsWith('/api/session/create')||request.url.endsWith('/api/chat/input'))).toBe(false);
});

test('new command does not reuse a stale empty summary with live messages',async()=>{
 const {bootstrap,network}=fixture();const stale={...session,messageCount:0,updatedAt:'2026-01-01T00:00:00Z'},next={...session,id:'new-session'};bootstrap.sessions.push(stale);let created=0;
 network['POST '+base+'/api/session/create']=()=>{created++;bootstrap.sessions.push(next);return {body:{session:next}};};
 network[base+'/api/chat/state?id='+stale.id]={body:{session:stale,entries:[{id:'1:0',role:'user',text:'已有内容'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network[base+'/api/chat/state?id='+next.id]={body:{session:next,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:新任务需求');await app.type('label:新任务需求','/new');await app.keyboard.press('escape');await app.press('label:发送');
 await app.waitFor('label:消息');expect(created).toBe(1);
});

test('new command from a nonempty task creates a conversation',async()=>{
 const {bootstrap,network}=fixture();const current={...session,messageCount:1,updatedAt:'2026-01-01T00:00:00Z'},next={...session,id:'new-session'};bootstrap.sessions.push(current);let created:any;
 network['POST '+base+'/api/session/create']=(request:any)=>{created=JSON.parse(request.body);bootstrap.sessions.push(next);return {body:{session:next}};};
 network[base+'/api/chat/state?id='+current.id]={body:{session:current,entries:[{id:'1:0',role:'assistant',text:'旧任务'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network[base+'/api/chat/state?id='+next.id]={body:{session:next,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('text:旧任务');
 await app.type('label:消息','/new');await app.keyboard.press('escape');await app.press('label:发送');await app.waitFor('text:旧任务',{state:'gone'});await app.waitFor('label:消息');expect(created.conversationOnly).toBe(true);expect(created.projectPath).toBe(project.path);
});

test('home attachment selection materializes a conversation and imports once without sending',async()=>{
 const {bootstrap,network}=fixture();let created:any,imported:any;
 network['POST '+base+'/api/composer/pick']={body:{token:'picker-capability'}};
 network['POST '+base+'/api/session/create']=(request:any)=>{created=JSON.parse(request.body);bootstrap.sessions.push(session);return {body:{session}};};
 network['POST '+base+'/api/composer/import']=(request:any)=>{imported=JSON.parse(request.body);return {body:{files:[{path:'/scratch/lesson.md',name:'教案.md',kind:'file'}]}};};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});
 await app.waitFor('id:home-attach');await app.type('label:新任务需求','根据教案制作');await app.press('id:home-attach');
 await app.waitFor('id:chat-attach');await app.waitFor('text:教案.md');
 expect(created.conversationOnly).toBe(true);expect(imported.sessionId).toBe(session.id);expect(imported.token).toBe('picker-capability');
 expect(app.value('label:消息')).toBe('根据教案制作【附件 教案.md】');
 expect(app.requests().some(r=>r.url.endsWith('/api/chat/input'))).toBe(false);
 await app.press('label:材料转课件');expect(app.value('label:消息')).toBe('根据上传的教案制作小学五年级语文课件，约 20 页，国风水墨风格，突出课堂互动与课后练习。');await app.waitFor('text:教案.md');
 await app.press('label:移除附件 教案.md');expect(app.shows('text:教案.md')).toBe(false);
});

function visualSettingsFixture(){
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);
 const batches:any[]=[],previewRequests=new Map<number,number>();
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/composer/files']={body:{entries:[{path:'lesson.md',kind:'file'}]}};
 network['POST '+base+'/api/composer/visual-settings']=(req:any)=>{
  const input=JSON.parse(req.body);
  if(input.action==='libraries')return {body:[{id:1,name:'课堂人物',revision:3},{id:2,name:'环境',revision:1}]};
  if(input.action==='images')return {body:input.libraryId===1?
    [{id:21,name:'主角',description:'第一套设定',images:[{id:31,name:'正面.png'},{id:32,name:'侧面.png'}]}]:
    [{id:22,name:'背景',images:[{id:33,name:'森林.png'}]}]};
  if(input.action==='preview'){
   const count=(previewRequests.get(input.imageId)??0)+1;
   previewRequests.set(input.imageId,count);
   if(input.imageId===32&&count===1)return {status:400,body:{error:'临时失败'}};
   return {body:{preview:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8UZnKwMDAxMDAwMDAAAAWxQHa17gv5wAAAABJRU5ErkJggg=='}};
  }
  batches.push(input);
  const names:Record<number,string>={31:'正面',32:'侧面',33:'森林'};
  return {body:{files:input.selections.map(({imageId}:any)=>({path:'/scratch/setting_'+names[imageId]+'.png',name:'setting_'+names[imageId]+'.png',kind:'image'}))}};
 };
 return {network,batches,previewRequests};
}

test('visual settings retries a failed thumbnail and attaches a confirmed batch',async()=>{
 const {network,batches,previewRequests}=visualSettingsFixture();
 const app=await open('./App.tsx',{width:1440,height:960,network});
 await app.press('id:project-navigation >> label:新建任务');await app.waitFor('id:chat-attach');
 await app.type('label:消息','参考用于封面');
 await app.press('label:视觉设定库');await app.waitFor('label:选择设定图 正面.png');
 await app.waitFor('id:visual-setting-preview');
 await app.press('label:重试预览 侧面.png');await app.waitUntil(()=>app.count('id:visual-setting-preview')===2);
 expect(previewRequests.get(32)).toBe(2);
 await app.press('label:选择设定图 正面.png');await app.press('label:选择设定图 侧面.png');
 await app.press('label:选择设定图 正面.png');await app.waitFor('label:添加 1 张');
 await app.press('label:选择设定图 正面.png');await app.waitFor('label:添加 2 张');
 expect(batches.length).toBe(0);
 await app.press('label:添加 2 张');await app.waitFor('label:移除附件 setting_侧面.png');await app.waitFor('label:移除附件 setting_正面.png');
 expect(batches).toEqual([{action:'attach',libraryId:1,revision:3,sessionId:session.id,selections:[{itemId:21,imageId:32},{itemId:21,imageId:31}]}]);
 expect(app.value('label:消息')).toBe('参考用于封面【附件 setting_侧面.png】 【附件 setting_正面.png】');
},60000);

test('visual settings shortcut chooses a series once and inserts a single image at the @ token',async()=>{
 const {network,batches,previewRequests}=visualSettingsFixture();
 const app=await open('./App.tsx',{width:1100,height:800,network});
 await app.press('id:project-navigation >> label:新建任务');await app.waitFor('id:chat-attach');
 await app.type('label:消息','请看 @');
 await app.waitFor('label:从视觉设定库选图');await app.waitFor('label:引用 lesson.md');await app.keyboard.press('enter');
 await app.waitFor('label:打开系列 环境');
 await app.press('label:打开系列 环境');await app.waitFor('label:添加设定图 森林.png');await app.waitFor('id:visual-setting-preview');
 await app.press('label:添加设定图 森林.png');await app.waitFor('label:移除附件 setting_森林.png');await app.waitFor('id:composer-visual-settings',{state:'gone'});
 expect(app.value('label:消息')).toBe('请看 【附件 setting_森林.png】');
 await app.type('label:消息',' 然后 @');
 await app.press('label:从视觉设定库选图');await app.waitFor('label:添加设定图 森林.png');
 expect(app.shows('label:打开系列 环境')).toBe(false);
 expect(previewRequests.get(33)).toBe(1);
 await app.press('label:切换系列');await app.waitFor('label:打开系列 课堂人物');
 await app.press('label:打开系列 课堂人物');await app.press('label:添加设定图 正面.png');
 await app.waitFor('label:移除附件 setting_正面.png');
 expect(app.value('label:消息')).toBe('请看 【附件 setting_森林.png】 然后 【附件 setting_正面.png】');
 expect(batches.map(item=>item.selections)).toEqual([[{itemId:22,imageId:33}],[{itemId:21,imageId:31}]]);
 expect(app.requests().some(r=>r.url.endsWith('/api/chat/input'))).toBe(false);
},60000);

test('plan and goal commands change the current task and show approval and question cards',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);let mode='agent',plan:any,question:any,answer:any,resolution:any;
 network[base+'/api/chat/state?id='+session.id]=()=>({body:{session:{...session,mode},entries:[],busy:!!question,planning:{plans:plan?[plan]:[]},question,model:{mode:'managed',modelId:'test'},editor:{}}});
 network['POST '+base+'/api/rpc']=(req:any)=>{
  const {method,params}=JSON.parse(req.body);
  if(method==='session.configure')mode=params.mode;
  if(method==='plans.resolve'){resolution=params;plan=undefined;mode='agent';}
  return {body:{session:{...session,mode}}};
 };
 network['POST '+base+'/api/chat/answer']=(req:any)=>{answer=JSON.parse(req.body);question=undefined;return {body:{ok:true}};};
 const app=await open('./App.tsx',{width:1440,height:960,network});
 await app.press('id:project-navigation >> label:新建任务');await app.waitFor('id:chat-attach');
 await app.type('label:消息','/plan-mode');await app.waitFor('label:命令 plan-mode');await app.press('label:发送');
 await app.waitUntil(()=>mode==='plan');
 await app.clear('label:消息');await app.type('label:消息','/goal-mode');await app.press('label:发送');
 await app.waitUntil(()=>mode==='goal');
 question={requestId:'ask-id',questions:[{question:'请选择学段',multiSelect:false,options:[{label:'小学',description:'五年级'}]}]};
 await app.waitFor('id:ask-tool-card');await app.press('label:小学');await app.press('label:提交答案');await app.waitUntil(()=>!!answer);
 expect(answer).toEqual({sessionId:session.id,requestId:'ask-id',answers:[['小学']]});
 plan={id:'plan-id',kind:'goal',title:'目标',markdown:'# 目标\n验证 PPTX',question:'同意？',turnId:'turn-id',toolCallId:'tool-id',version:1,artifact:{relativePath:'.pi/goal/goal.md'}};
 await app.waitFor('id:plan-approval');await app.press('label:批准并执行');await app.waitUntil(()=>!!resolution);
 expect(resolution).toEqual({sessionId:session.id,proposalId:'plan-id',turnId:'turn-id',toolCallId:'tool-id',version:1,action:'approve',targetPermissionMode:'ask'});
});

test('quickstart opens the task dialog while retaining an existing task draft',async()=>{
 const {bootstrap,network}=fixture();const empty={...session,messageCount:0,updatedAt:'2026-01-01T00:00:00Z'};bootstrap.sessions.push(empty);let created=0,submitted:any;
 network['POST '+base+'/api/composer/pick']={body:{token:'picker-capability'}};
 network['POST '+base+'/api/composer/import']={body:{files:[{path:'/scratch/lesson.pdf',name:'教案.pdf',kind:'file'}]}};
 network['POST '+base+'/api/session/create']=()=>{created++;return {body:{session:empty}};};
 network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 network[base+'/api/chat/state?id='+empty.id]={body:{session:empty,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');
 await app.waitFor('label:消息');await app.type('label:消息','旧草稿');await app.press('label:联网搜索');await app.press('id:chat-attach');await app.waitFor('text:教案.pdf');
 await app.press('label:首页');await app.waitFor('label:材料转课件');await app.press('label:材料转课件');await app.waitFor('text:新建课件任务');
 expect(app.value('label:课件需求')).toBe('');
 expect(app.value('label:新任务需求')).toContain('根据上传的教案');
 await app.press('label:取消');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:移除附件 教案.pdf');
 expect(app.value('label:消息')).toBe('旧草稿【附件 教案.pdf】');expect(created).toBe(0);
 await app.press('label:发送');await app.waitUntil(()=>!!submitted);expect(submitted.webSearchEnabled).toBe(true);expect(submitted.attachments[0].name).toBe('教案.pdf');
});

test('Alt Enter sends a new task from home',async()=>{
 const {bootstrap,network}=fixture();let submitted:any;
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};
 network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:新任务需求');await app.type('label:新任务需求','新课件');await app.keyboard.press('alt+enter');await app.waitUntil(()=>!!submitted);expect(submitted.text).toBe('新课件');expect(submitted.sessionId).toBe(session.id);
});

test('home send submits the draft and enhancement is separate and undoable',async()=>{
 const {bootstrap,network}=fixture();let submitted:any;
 network['POST '+base+'/api/composer/enhance']={body:{enhancedDraft:'优化后的教学要求'}};
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};
 network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});
 await app.waitFor('id:home-attach');await app.type('label:新任务需求','我的原始草稿');await app.press('label:优化提示词');
 await app.waitFor('label:撤销优化');expect(app.value('label:新任务需求')).toBe('优化后的教学要求');
 expect(app.requests().some(r=>r.url.endsWith('/api/chat/compact')||r.url.endsWith('/api/chat/input'))).toBe(false);
 await app.press('label:撤销优化');expect(app.value('label:新任务需求')).toBe('我的原始草稿');
 await app.press('label:联网搜索');await app.press('label:发送');await app.waitUntil(()=>!!submitted);
 expect(submitted.text).toBe('我的原始草稿');expect(submitted.webSearchEnabled).toBe(true);expect(submitted.sessionId).toBe(session.id);
 expect(app.shows('label:课件需求')).toBe(false);
});

test('attachment-only chat submit preserves metadata and clears accepted draft',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);let submitted:any;
 network['POST '+base+'/api/composer/pick']={body:{token:'picker-capability'}};
 network['POST '+base+'/api/composer/import']={body:{files:[{path:'/scratch/lesson.pdf',name:'教案.pdf',kind:'file'}]}};
 network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('label:新建任务');
 await app.press('id:project-navigation >> label:新建任务');await app.waitFor('id:chat-attach');await app.press('id:chat-attach');await app.waitFor('text:教案.pdf');
 await app.press('label:发送');await app.waitUntil(()=>!!submitted);
 expect(submitted.text).toBe('【附件 教案.pdf】');expect(submitted.attachments[0].name).toBe('教案.pdf');
 await app.waitFor('label:移除附件 教案.pdf',{state:'gone'});
});

test('failed home send keeps the draft and reuses a request id only for the same content',async()=>{
 const {bootstrap,network}=fixture();const inputs:any[]=[];
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};
 network['POST '+base+'/api/chat/input']=(request:any)=>{inputs.push(JSON.parse(request.body));return {status:503,body:{error:'本地测试暂时不可用'}};};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','保留失败的草稿');await app.press('label:发送');
 await app.waitFor('text:本地测试暂时不可用');expect(app.value('label:新任务需求')).toBe('保留失败的草稿');
 await app.press('label:发送');await app.waitUntil(()=>inputs.length===2);expect(inputs[1].requestId).toBe(inputs[0].requestId);
 await app.clear('label:新任务需求');await app.type('label:新任务需求','修改后的草稿');await app.press('label:发送');await app.waitUntil(()=>inputs.length===3);
 expect(inputs[2].requestId===inputs[0].requestId).toBe(false);expect(app.requests().filter(r=>r.url.endsWith('/api/session/create')).length).toBe(1);
});

test('a late prompt enhancement cannot overwrite new user edits',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/enhance']={delay:2500,body:{enhancedDraft:'已经过时的结果'}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','原始要求');await app.press('label:优化提示词');
 await app.waitFor('label:优化中…');await app.clear('label:新任务需求');await app.type('label:新任务需求','我刚修改的新要求');await app.waitFor('label:优化提示词');
 expect(app.value('label:新任务需求')).toBe('我刚修改的新要求');expect(app.shows('label:撤销优化')).toBe(false);
});

test('accepted home send keeps new text typed while the request was pending',async()=>{
 const {bootstrap,network}=fixture();
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};
 network['POST '+base+'/api/chat/input']={delay:2500,body:{submissionId:'receipt'}};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','第一条请求');await app.press('label:发送');
 await app.waitUntil(()=>app.requests().some(r=>r.url.endsWith('/api/chat/input')));await app.clear('label:新任务需求');await app.type('label:新任务需求','留给下一条的新内容');
 await app.waitFor('label:消息');expect(app.value('label:消息')).toBe('留给下一条的新内容');
});

for(const [sendDelay,pasteDelay] of [[2500,300],[700,2200]])test(`home preserves pasted attachment while sending (${sendDelay}/${pasteDelay})`,async()=>{
 const {bootstrap,network}=fixture();(bootstrap.settings as any).largePasteThreshold=3;
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};
 network['POST '+base+'/api/chat/input']={delay:sendDelay,body:{submissionId:'receipt'}};
 network['POST '+base+'/api/composer/paste']={delay:pasteDelay,body:{files:[{path:'/scratch/paste.txt',name:'粘贴文本.txt',kind:'file'}]}};
 network['POST '+base+'/api/clipboard-paste']={body:{ok:true}};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','第一条请求');await app.press('label:发送');await app.waitUntil(()=>app.requests().some(r=>r.url.endsWith('/api/chat/input')));
 await app.paste('label:新任务需求',{text:'这是后续的长文本'});await app.waitFor('label:移除附件 粘贴文本.txt');await app.waitFor('label:消息');
 expect(app.shows('label:移除附件 粘贴文本.txt')).toBe(true);
 await app.waitUntil(()=>app.requests().some(r=>r.url.endsWith('/api/clipboard-paste')&&r.body?.includes('这是后续的长文本')));
});

test('a failed send keeps a later pasted attachment and the draft on home',async()=>{
 const {bootstrap,network}=fixture();(bootstrap.settings as any).largePasteThreshold=3;
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};
 network['POST '+base+'/api/chat/input']={delay:700,status:503,body:{error:'发送失败，请重试'}};
 network['POST '+base+'/api/composer/paste']={delay:2200,body:{files:[{path:'/scratch/paste.txt',name:'粘贴文本.txt',kind:'file'}]}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','第一条请求');await app.press('label:发送');await app.waitUntil(()=>app.requests().some(r=>r.url.endsWith('/api/chat/input')));
 await app.paste('label:新任务需求',{text:'这是后续的长文本'});await app.waitFor('text:发送失败，请重试');await app.waitFor('label:移除附件 粘贴文本.txt');
 expect(app.value('label:新任务需求')).toBe('第一条请求');expect(app.shows('label:消息')).toBe(false);
});

test('model picker filters unavailable providers and uses original account labels and model aliases',async()=>{
 const {bootstrap,network}=fixture();
 (bootstrap as any).providers=[
 {id:'ready',name:'Vendor',oauthAccountLabel:'教学账户',enabled:true,hasSecret:true,models:[{id:'lesson-model',alias:'课件专用模型',thinkingLevels:['off','minimal','xhigh','max']}]},
 {id:'disabled',name:'已禁用服务',enabled:false,hasSecret:true,models:[{id:'disabled-model'}]},
 {id:'no-key',name:'没有凭据',enabled:true,hasSecret:false,models:[{id:'no-key-model'}]},
 ];
 network['POST '+base+'/api/rpc']={body:{models:[{modelId:'lesson-model',displayName:'Discovered model',modalities:{input:['image']}}]}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:home-attach');await app.press('label:模型与思考级别');await app.press('label:选择模型');
 await app.waitFor('label:教学账户 · 课件专用模型');await app.waitFor('text:视觉');await app.type('label:搜索模型','不存在的模型');await app.waitFor('text:没有匹配的模型');await app.clear('label:搜索模型');await app.type('label:搜索模型','lesson-model');await app.waitFor('label:教学账户 · 课件专用模型');await app.screenshot('.tools/results/chat-model-menu-desktop.png');expect(app.shows('text:已禁用服务 · disabled-model')).toBe(false);expect(app.shows('text:没有凭据 · no-key-model')).toBe(false);
 await app.press('label:教学账户 · 课件专用模型');await app.waitFor('label:选择思考级别');await app.press('label:选择思考级别');
 await app.waitFor('text:max');expect(app.shows('text:minimal')).toBe(true);expect(app.shows('text:xhigh')).toBe(true);expect(app.shows('text:medium')).toBe(false);
 await app.press('label:思考 max');await app.waitFor('label:选择模型');await app.press('label:模型与思考级别');await app.type('label:新任务需求','保留模型设置');
 expect(app.shows('text:课件专用模型')).toBe(true);await app.screenshot('.tools/results/chat-home-desktop.png');
});

test('model and thinking menus support keyboard navigation and selection',async()=>{
 const {bootstrap,network}=fixture();
 (bootstrap as any).providers=[{id:'keyboard',name:'键盘服务',enabled:true,hasSecret:true,supportsReasoning:true,supportedThinkingLevels:['off','low','high'],models:[{id:'alpha',alias:'甲模型',thinkingLevels:['off','low','high']},{id:'beta',alias:'乙模型',thinkingLevels:['off','low','high']}]}];
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:home-attach');await app.press('label:模型与思考级别');await app.press('label:选择模型');await app.waitFor('label:键盘服务 · 甲模型');
 await app.type('label:搜索模型','beta');await app.keyboard.press('enter');await app.waitFor('text:乙模型');
 await app.waitFor('label:选择思考级别');await app.press('label:选择思考级别');await app.waitFor('label:思考 high');await app.keyboard.press('enter');await app.waitFor('label:选择模型');await app.waitFor('text:· high');
 await app.press('label:选择模型');await app.waitFor('label:搜索模型');expect(app.value('label:搜索模型')).toBe('');await app.keyboard.press('left');await app.waitFor('label:选择思考级别');
 await app.press('label:选择模型');await app.waitFor('label:键盘服务 · 甲模型');await app.hover('label:键盘服务 · 甲模型');await app.keyboard.press('enter');await app.waitFor('label:选择思考级别');await app.waitFor('text:甲模型');
 await app.press('label:选择思考级别');await app.waitFor('label:思考 low');await app.hover('label:思考 low');await app.keyboard.press('enter');await app.waitFor('label:选择模型');await app.waitFor('text:· low');
});

test('model menu closes when the host disconnects',async()=>{
 const {bootstrap,network}=fixture();let reads=0;
 network[base+'/api/bootstrap']=()=>++reads===1?{body:bootstrap}:{status:503,body:{error:'disconnected'}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:home-attach');
 await app.press('label:模型与思考级别');await app.press('label:选择模型');await app.waitFor('label:搜索模型');
 await app.waitFor('label:搜索模型',{state:'gone',timeout:15000});expect(app.enabled('label:模型与思考级别')).toBe(false);
});

test('model keyboard navigation reveals the highlighted row in a long list',async()=>{
 const {bootstrap,network}=fixture();
 (bootstrap as any).providers=[{id:'many',name:'模型服务',enabled:true,hasSecret:true,models:Array.from({length:20},(_,i)=>({id:'model-'+i,alias:'模型 '+String(i).padStart(2,'0')}))}];
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:home-attach');await app.press('label:模型与思考级别');await app.press('label:选择模型');await app.waitFor('label:模型服务 · 模型 00');
 await app.keyboard.press('up');await app.wait(500);await app.screenshot('.tools/results/model-menu-scroll.png');await app.keyboard.press('enter');await app.waitFor('label:选择模型');await app.waitFor('text:模型 19');
});

test('model menu remains usable in a short window',async()=>{
 const {bootstrap,network}=fixture();
 (bootstrap as any).providers=[{id:'short',name:'模型服务',enabled:true,hasSecret:true,models:Array.from({length:20},(_,i)=>({id:`model-${i}`,alias:`模型 ${String(i).padStart(2,'0')}`}))}];
 const app=await open('./App.tsx',{width:800,height:300,network});await app.waitFor('id:home-attach');await app.press('label:模型与思考级别');await app.press('label:选择模型');await app.waitFor('label:搜索模型');
 await app.screenshot('.tools/results/model-short-before.png');await app.keyboard.press('up');await app.wait(500);await app.screenshot('.tools/results/model-short-after.png');await app.keyboard.press('enter');await app.waitFor('text:模型 19');await app.waitFor('label:选择模型');await app.press('label:选择模型');await app.wait(500);await app.screenshot('.tools/results/model-short-selected.png');
});

test('autocomplete fits a short narrow window',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/files']={body:{entries:Array.from({length:20},(_,i)=>({path:`file-${String(i).padStart(2,'0')}.md`,kind:'file'}))}};
 const app=await open('./App.tsx',{width:600,height:300,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','@');await app.waitFor('label:引用 file-19.md');await app.keyboard.press('up');await app.wait(500);await app.screenshot('.tools/results/autocomplete-short.png');await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:新任务需求')==='@file-19.md ');
});

test('skill autocomplete fits a short narrow window',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/skills']={body:{skills:Array.from({length:20},(_,i)=>({id:`skill-${String(i).padStart(2,'0')}`,name:`技能 ${i}`}))}};
 const app=await open('./App.tsx',{width:600,height:300,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','/skill-');await app.waitFor('label:Skill skill-19');await app.keyboard.press('up');await app.wait(500);await app.screenshot('.tools/results/skill-autocomplete-short.png');await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:新任务需求')==='/skill-19 ');
});

test('changing file query resets the highlighted result',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/files']={body:{entries:[{path:'alpha.md',kind:'file'},{path:'beta.md',kind:'file'}]}};network['POST '+base+'/api/composer/skills']={body:{skills:[{id:'alpha',name:'alpha'},{id:'beta',name:'beta'}]}};
 const app=await open('./App.tsx',{width:800,height:600,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','@');await app.waitFor('label:引用 beta.md');await app.keyboard.press('down');await app.type('label:新任务需求','alpha');await app.waitFor('label:引用 alpha.md');await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:新任务需求')==='@alpha.md ');
});

test('changing skill query resets the highlighted result',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/skills']={body:{skills:[{id:'alpha',name:'alpha'},{id:'beta',name:'beta'}]}};
 const app=await open('./App.tsx',{width:800,height:600,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','/');await app.waitFor('label:Skill beta');await app.keyboard.press('up');await app.type('label:新任务需求','alpha');await app.waitFor('label:Skill alpha');await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:新任务需求')==='/alpha ');
});

test('slash menu groups application commands and all skills',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/skills']={body:{skills:Array.from({length:55},(_,i)=>({id:`skill-${String(i).padStart(2,'0')}`,name:`技能 ${i}`}))}};
 const app=await open('./App.tsx',{width:800,height:600,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','/');await app.waitFor('text:应用命令');await app.waitFor('text:技能');await app.waitFor('label:Skill skill-54');await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:新任务需求')==='/new ');
});

test('application commands can be completed after existing text',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/skills']={body:{skills:[]}};
 const app=await open('./App.tsx',{width:800,height:600,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','说明 /comp');await app.waitFor('label:命令 compact');await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:新任务需求')==='说明 /compact ');
});

test('prompt templates appear before application commands and complete their name',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/skills']={body:{templates:[{id:'review',name:'review',kind:'template',description:'检查文件',argumentHint:'<文件>'}],skills:[{id:'lesson',name:'课件技能',description:'生成课件'}]}};
 const app=await open('./App.tsx',{width:800,height:600,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','/');await app.waitFor('text:提示词模板');await app.waitFor('label:模板 review');await app.waitFor('text:<文件>');await app.waitFor('text:课件技能');await app.waitFor('text:生成课件');await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:新任务需求')==='/review ');
});

test('global templates are available without a selected project',async()=>{
 const {bootstrap,network}=fixture();bootstrap.projects=[];bootstrap.workspace={path:''};network['POST '+base+'/api/composer/skills']={body:{templates:[{id:'global-review',name:'global-review',kind:'template'}],skills:[]}};
 const app=await open('./App.tsx',{width:800,height:600,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','/global');await app.waitFor('label:模板 global-review');await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:新任务需求')==='/global-review ');
});

test('typing while file index loads shares one request',async()=>{
 const {network}=fixture();let calls=0;network['POST '+base+'/api/composer/files']=()=>{calls++;return {delay:1000,body:{entries:[{path:'lesson.md',kind:'file'}]}};};
 const app=await open('./App.tsx',{width:800,height:600,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','@');await app.waitUntil(()=>calls===1);await app.type('label:新任务需求','less');await app.waitFor('label:引用 lesson.md');expect(calls).toBe(1);await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:新任务需求')==='@lesson.md ');
});

test('plugin slash command executes locally and keeps its draft on failure',async()=>{
 const {network}=fixture();let calls=0;network['POST '+base+'/api/composer/skills']={body:{commands:[{id:'sample.open',name:'打开样例',kind:'plugin'}],skills:[]}};network['POST '+base+'/api/plugins']=()=>{calls++;return calls===1?{status:400,body:{error:'执行失败'}}:{body:{events:[{type:'toast',message:'已执行'}]}};};
 const app=await open('./App.tsx',{width:800,height:600,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','/sample');await app.waitFor('label:插件命令 sample.open');await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:新任务需求')==='/sample.open ');await app.press('label:发送');await app.waitFor('text:执行失败');expect(app.value('label:新任务需求')).toBe('/sample.open ');await app.press('label:发送');await app.waitUntil(()=>app.value('label:新任务需求')==='');expect(calls).toBe(2);expect(app.requests().some(request=>request.url.endsWith('/api/chat/input'))).toBe(false);
});

test('editing the draft while plugin commands load cancels the pending submission',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/skills']={delay:1200,body:{commands:[{id:'sample.open',name:'打开样例',kind:'plugin'}],skills:[]}};network['POST '+base+'/api/plugins']={body:{events:[]}};
 const app=await open('./App.tsx',{width:800,height:600,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','/sample.open');await app.press('label:发送');await app.type('label:新任务需求',' 修改');await app.wait(1600);expect(app.value('label:新任务需求')).toBe('/sample.open 修改');expect(app.requests().some(request=>request.url.endsWith('/api/plugins')||request.url.endsWith('/api/chat/input'))).toBe(false);
});

test('switching projects while plugin commands load cancels the pending submission',async()=>{
 const {bootstrap,network}=fixture(),otherProject={name:'另一项目',path:'/isolated/other'},other={...session,id:'other-plugin-session',title:'另一会话',projectPath:otherProject.path};bootstrap.projects.push(otherProject);bootstrap.sessions.push(session,other);
 for(const item of [session,other])network[base+'/api/chat/state?id='+item.id]={body:{session:item,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/composer/skills']={delay:1200,body:{commands:[{id:'sample.open',name:'打开样例',kind:'plugin'}],skills:[]}};network['POST '+base+'/api/plugins']={body:{events:[]}};
 const app=await open('./App.tsx',{width:1000,height:700,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');await app.type('label:消息','/sample.open');await app.press('label:发送');await app.press('id:project-navigation >> label:另一会话');await app.waitFor('label:消息');await app.wait(1600);expect(app.requests().some(request=>request.url.endsWith('/api/plugins')||request.url.endsWith('/api/chat/input'))).toBe(false);
});

test('a plugin panel event does not navigate a different conversation',async()=>{
 const {bootstrap,network}=fixture(),other={...session,id:'plugin-late-session',title:'另一会话'};bootstrap.sessions.push(session,other);
 for(const item of [session,other])network[base+'/api/chat/state?id='+item.id]={body:{session:item,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/composer/skills']={body:{commands:[{id:'sample.open',name:'打开样例',kind:'plugin'}],skills:[]}};network['POST '+base+'/api/plugins']={delay:1200,body:{events:[{type:'panel',pluginId:'pi.file-manager'}]}};
 const app=await open('./App.tsx',{width:1000,height:700,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');await app.type('label:消息','/sample');await app.waitFor('label:插件命令 sample.open');await app.keyboard.press('enter');await app.press('label:发送');await app.waitUntil(()=>app.requests().some(request=>request.url.endsWith('/api/plugins')));await app.press('id:project-navigation >> label:另一会话');await app.waitFor('label:消息');await app.wait(1600);expect(app.shows('label:消息')).toBe(true);await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');expect(app.value('label:消息')).toBe('');
});

test('returning to a conversation before its plugin finishes clears the completed command',async()=>{
 const {bootstrap,network}=fixture(),other={...session,id:'plugin-return-session',title:'另一会话'};bootstrap.sessions.push(session,other);
 for(const item of [session,other])network[base+'/api/chat/state?id='+item.id]={body:{session:item,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/composer/skills']={body:{commands:[{id:'sample.open',name:'打开样例',kind:'plugin'}],skills:[]}};network['POST '+base+'/api/plugins']={delay:2200,body:{events:[]}};
 const app=await open('./App.tsx',{width:1000,height:700,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');await app.type('label:消息','/sample');await app.waitFor('label:插件命令 sample.open');await app.keyboard.press('enter');await app.press('label:发送');await app.waitUntil(()=>app.requests().some(request=>request.url.endsWith('/api/plugins')));await app.press('id:project-navigation >> label:另一会话');await app.waitFor('label:消息');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');await app.waitUntil(()=>app.value('label:消息')==='');
});

test('plugin completion preserves edits made after returning to its conversation',async()=>{
 const {bootstrap,network}=fixture(),other={...session,id:'plugin-edit-session',title:'另一会话'};bootstrap.sessions.push(session,other);
 for(const item of [session,other])network[base+'/api/chat/state?id='+item.id]={body:{session:item,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/composer/skills']={body:{commands:[{id:'sample.open',name:'打开样例',kind:'plugin'}],skills:[]}};network['POST '+base+'/api/plugins']={delay:2400,body:{events:[]}};
 const app=await open('./App.tsx',{width:1000,height:700,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');await app.type('label:消息','/sample');await app.waitFor('label:插件命令 sample.open');await app.keyboard.press('enter');await app.press('label:发送');await app.waitUntil(()=>app.requests().some(request=>request.url.endsWith('/api/plugins')));await app.press('id:project-navigation >> label:另一会话');await app.waitFor('label:消息');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');await app.type('label:消息',' 新内容');await app.wait(2700);expect(app.value('label:消息')).toBe('/sample.open  新内容');
});

test('plugin failure after leaving a conversation remains visible and keeps the draft',async()=>{
 const {bootstrap,network}=fixture(),other={...session,id:'plugin-failure-session',title:'另一会话'};bootstrap.sessions.push(session,other);
 for(const item of [session,other])network[base+'/api/chat/state?id='+item.id]={body:{session:item,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/composer/skills']={body:{commands:[{id:'sample.open',name:'打开样例',kind:'plugin'}],skills:[]}};network['POST '+base+'/api/plugins']={delay:1500,status:400,body:{error:'插件执行失败'}};
 const app=await open('./App.tsx',{width:1000,height:700,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');await app.type('label:消息','/sample');await app.waitFor('label:插件命令 sample.open');await app.keyboard.press('enter');await app.press('label:发送');await app.waitUntil(()=>app.requests().some(request=>request.url.endsWith('/api/plugins')));await app.press('id:project-navigation >> label:另一会话');await app.waitFor('text:插件执行失败');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:消息');expect(app.value('label:消息')).toBe('/sample.open ');
});

test('context inspector shows unknown capacity without NaN',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,usage:{latest:{input:200,output:100}},model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1000,height:700,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:上下文剩余 —%，共 — tokens');await app.press('label:上下文剩余 —%，共 — tokens');await app.waitFor('text:剩余 — tokens');await app.waitFor('text:— / — tokens');expect(app.shows('text:NaN%')).toBe(false);
});

test('thinking keyboard navigation reveals its selection in a short window',async()=>{
 const {bootstrap,network}=fixture();
 (bootstrap as any).providers=[{id:'reasoning',name:'推理服务',enabled:true,hasSecret:true,supportsReasoning:true,supportedThinkingLevels:['off','minimal','low','medium','high','xhigh'],models:[{id:'reasoner',alias:'推理模型',thinkingLevels:['off','minimal','low','medium','high','xhigh'],defaultThinkingLevel:'off'}]}];
 const app=await open('./App.tsx',{width:800,height:300,network});await app.waitFor('id:home-attach');await app.press('label:模型与思考级别');await app.press('label:选择模型');await app.press('label:推理服务 · 推理模型');await app.press('label:选择思考级别');await app.waitFor('label:思考 xhigh');
 await app.keyboard.press('up');await app.wait(500);await app.screenshot('.tools/results/thinking-short-after.png');await app.keyboard.press('enter');await app.waitFor('text:xhigh');await app.press('label:选择思考级别');await app.wait(500);await app.screenshot('.tools/results/thinking-short-selected.png');
});

test('home model switch adopts binding defaults and reasoning menus follow the original canonical levels',async()=>{
 const {bootstrap,network}=fixture();
 (bootstrap as any).providers=[{id:'reasoning',name:'推理服务',enabled:true,hasSecret:true,supportsReasoning:true,supportedThinkingLevels:['off','low','high'],models:[{id:'reasoner',alias:'推理模型',thinkingLevels:['off','low','high'],defaultThinkingLevel:'low'},{id:'plain',alias:'普通模型',thinkingLevels:['off']}]}];
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:home-attach');
 await app.press('label:模型与思考级别');await app.press('label:选择模型');await app.press('label:推理服务 · 推理模型');
 await app.waitFor('label:选择思考级别');await app.press('label:选择思考级别');expect(app.shows('label:思考 不传递')).toBe(false);
 await app.press('label:返回模型菜单');expect(app.shows('text:low')).toBe(true);
 await app.press('label:选择模型');await app.press('label:推理服务 · 普通模型');
 await app.waitFor('label:选择思考级别');await app.press('label:选择思考级别');
 expect(app.shows('label:思考 不传递')).toBe(false);expect(app.shows('label:思考 off')).toBe(true);expect(app.shows('label:思考 high')).toBe(false);
});

test('existing chat switches from a custom provider to a specific managed model',async()=>{
 const {bootstrap,network}=fixture();
 let active:any={...session,title:'模型切换会话',providerId:'custom',modelId:'custom-model'};
 bootstrap.sessions.push(active);
 (bootstrap as any).providers=[
  {id:'custom',name:'自定义服务',enabled:true,hasSecret:true,models:[{id:'custom-model'}]},
  {id:'deckwise-managed',name:'DeckWise AI',enabled:true,hasOauth:true,type:'managed',defaultModelId:'teaching-fast',models:[{id:'teaching-fast'},{id:'teaching-pro'}]},
 ];
 network[base+'/api/chat/state?id='+session.id]=()=>({body:{session:active,entries:[],busy:false,model:{mode:'custom',modelId:active.modelId},editor:{}}});
 network['POST '+base+'/api/rpc']=(request:any)=>{const body=JSON.parse(request.body);if(body.method==='session.configure')active={...active,...body.params};return {body:{session:active}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('id:project-navigation >> label:模型切换会话');await app.press('id:project-navigation >> label:模型切换会话');await app.waitFor('id:chat-attach');
 await app.press('label:模型与思考级别');await app.press('label:选择模型');await app.type('label:搜索模型','teaching-pro');
 await app.press('label:DeckWise AI · teaching-pro');await app.waitUntil(()=>active.modelId==='teaching-pro');
 expect(active.providerId).toBe('deckwise-managed');await app.waitFor('text:teaching-pro');
});

test('existing conversation clamps thinking on model switch and uses configured session from host',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);let configured:any;
 let active:any={...session,providerId:'r',modelId:'old',thinkingLevel:'max',supportsReasoning:true,supportedThinkingLevels:['off','max']};
 (bootstrap as any).providers=[{id:'r',name:'教学服务',enabled:true,hasSecret:true,models:[{id:'old',thinkingLevels:['off','max']},{id:'new',alias:'新模型',thinkingLevels:['off','low','high'],defaultThinkingLevel:'low'}]}];
 network[base+'/api/chat/state?id='+session.id]=()=>({body:{session:active,entries:[],busy:false,model:{mode:'custom',modelId:active.modelId},editor:{}}});
 network['POST '+base+'/api/rpc']=(request:any)=>{const body=JSON.parse(request.body);if(body.method==='session.configure'){configured=body.params;active={...active,...body.params,supportsReasoning:true,supportedThinkingLevels:['off','low','high']};return {body:{session:active}};}return {body:{}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('id:chat-attach');
 await app.press('label:模型与思考级别');await app.press('label:选择模型');await app.press('label:教学服务 · 新模型');
 await app.waitUntil(()=>!!configured);expect(configured.modelId).toBe('new');expect(configured.thinkingLevel).toBe('high');
 await app.waitFor('label:选择思考级别');await app.press('label:选择思考级别');expect(app.shows('label:思考 max')).toBe(false);expect(app.shows('label:思考 high')).toBe(true);
});

test('conversation copies exact user text and assistant markdown and renders multiline draft',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[{id:'u-copy',role:'user',text:'我的教学需求'},{id:'a-copy',role:'assistant',text:'回答包含 **重点** 和 `代码`。'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:复制消息 u-copy');
 await app.press('label:复制消息 u-copy');expect(app.clipboard()).toBe('我的教学需求');
 await app.press('label:复制消息 a-copy');expect(app.clipboard()).toBe('回答包含 **重点** 和 `代码`。');
 await app.paste('label:消息',{text:'第一行\n第二行\n第三行\n第四行\n第五行\n第六行\n第七行\n第八行'});
 expect(app.value('label:消息')).toContain('第八行');await app.screenshot('.tools/results/deep-replica-messages.png');
 await app.clear('label:消息');await app.screenshot('.tools/results/deep-replica-input-empty.png');
 expect(app.requests().some(r=>r.url.endsWith('/api/chat/input'))).toBe(false);
});
test('plain text paste is recorded in clipboard history',async()=>{
 const {network}=fixture();network['POST '+base+'/api/clipboard-paste']={body:{ok:true}};
 const app=await open('./App.tsx',{width:1000,height:700,network});await app.waitFor('id:home-attach');await app.paste('label:新任务需求',{text:'粘贴的文本'});
 await app.waitUntil(()=>app.requests().some(r=>r.url.endsWith('/api/clipboard-paste')&&r.body?.includes('粘贴的文本')));expect(app.value('label:新任务需求')).toBe('粘贴的文本');
});
test('plugin clipboard requests use the native clipboard',async()=>{
 const {network}=fixture();let polls=0;
 network[base+'/api/plugin-clipboard']=()=>({body:{operation:++polls===1?{id:'write',operation:'write',text:'插件剪贴板'}:polls===2?{id:'read',operation:'read'}:null}});
 network['POST '+base+'/api/plugin-clipboard']={body:{accepted:true}};
 const app=await open('./App.tsx',{width:1000,height:700,network});await app.waitFor('id:home-attach');
 await app.waitUntil(()=>app.requests().some(r=>r.body?.includes('"id":"read"')&&r.body.includes('插件剪贴板')));
 expect(app.clipboard()).toBe('插件剪贴板');
 expect(app.requests().filter(r=>r.url.endsWith('/api/plugin-clipboard')&&r.body?.includes('"id":"write"')).length).toBe(1);
});

test('model discovery enriches configured rows with badges and family search without enabling other models',async()=>{
 const {bootstrap,network}=fixture();
 (bootstrap as any).providers=[{id:'catalog',name:'VendorName',oauthAccountLabel:'账户名称',enabled:true,hasSecret:true,models:[{id:'chosen',alias:'配置别名',thinkingLevels:['off','high'],supportsImages:true}]}];
 network['POST '+base+'/api/rpc']=(request:any)=>JSON.parse(request.body).method==='providers.listModels'?{body:{models:[{modelId:'chosen',displayName:'discovered',family:'family-search',reasoning:true,capabilities:['text','reasoning','vision'],contextWindow:200000},{modelId:'not-configured',displayName:'不应出现',capabilities:['text']}]}}:{body:{}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:home-attach');await app.press('label:模型与思考级别');await app.press('label:选择模型');
 await app.waitFor('text:200K');expect(app.shows('text:推理')).toBe(true);expect(app.shows('text:视觉')).toBe(true);expect(app.shows('text:不应出现')).toBe(false);
 await app.type('label:搜索模型','family-search');await app.waitFor('label:账户名称 · 配置别名');await app.clear('label:搜索模型');await app.type('label:搜索模型','VendorName');expect(app.shows('label:账户名称 · 配置别名')).toBe(true);
 await app.clear('label:搜索模型');await app.screenshot('.tools/results/deep-replica-model-metadata.png');
 await app.press('label:返回模型菜单');await app.press('label:选择模型');
 expect(app.requests().filter(r=>r.body&&JSON.parse(r.body).method==='providers.listModels').length).toBe(1);
});

test('home paste replaces selected text before moving the draft into its new session',async()=>{
 const {bootstrap,network}=fixture();(bootstrap.settings as any).largePasteThreshold=3;
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};
 network['POST '+base+'/api/composer/paste']={body:{files:[{path:'/scratch/paste.txt',name:'粘贴文本.txt',kind:'file'}]}};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','待替换');await app.keyboard.press('mod+a');await app.paste('label:新任务需求',{text:'这是一段长文本'});
 await app.waitFor('label:移除附件 粘贴文本.txt');expect(app.value('label:消息')).toBe('');
});

test('editing the home draft during paste is not overwritten by the earlier selection',async()=>{
 const {bootstrap,network}=fixture();(bootstrap.settings as any).largePasteThreshold=3;
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};
 network['POST '+base+'/api/composer/paste']={delay:1500,body:{files:[{path:'/scratch/paste.txt',name:'粘贴文本.txt',kind:'file'}]}};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','旧文字');await app.keyboard.press('mod+a');await app.paste('label:新任务需求',{text:'这是一段长文本'});
 await app.clear('label:新任务需求');await app.type('label:新任务需求','新的草稿');await app.waitFor('label:移除附件 粘贴文本.txt');expect(app.value('label:消息')).toBe('新的草稿');
});

test('opening a dropped folder makes it the project for a new conversation',async()=>{
 const {bootstrap,network}=fixture(),folder={path:'/isolated/folder',name:'材料项目'};let created:any;
 network['POST '+base+'/api/composer/classify']={body:{items:[{uri:'file:///isolated/folder',path:folder.path,isDirectory:true}]}};
 network['POST '+base+'/api/project/open']=()=>{bootstrap.projects.push(folder);return {body:{}};};
 network['POST '+base+'/api/session/create']=(request:any)=>{created=JSON.parse(request.body);bootstrap.sessions.push({...session,projectPath:folder.path});return {body:{session:{...session,projectPath:folder.path}}};};
 network['POST '+base+'/api/chat/input']={body:{}};
 network[base+'/api/chat/state?id='+session.id]={body:{session:{...session,projectPath:folder.path},entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:home-attach');await app.dropFiles('id:composer',['file:///isolated/folder']);await app.press('label:作为项目打开');
 await app.waitFor('label:项目 材料项目');await app.type('label:新任务需求','新项目消息');await app.press('label:发送');await app.waitUntil(()=>!!created);expect(created.projectPath).toBe(folder.path);
});

test('a mixed home drop keeps folder choice after the conversation is created',async()=>{
 const {bootstrap,network}=fixture();network['POST '+base+'/api/composer/classify']={body:{items:[{uri:'file:///tmp/folder',path:'/tmp/folder',isDirectory:true},{uri:'file:///tmp/lesson.pdf',path:'/tmp/lesson.pdf',isDirectory:false}]}};
 network['POST '+base+'/api/session/create']=()=>{bootstrap.sessions.push(session);return {body:{session}};};network['POST '+base+'/api/composer/drop']={body:{files:[{path:'/scratch/lesson.pdf',name:'教案.pdf',kind:'file'}]}};
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:home-attach');await app.dropFiles('id:composer',['file:///tmp/folder','file:///tmp/lesson.pdf']);await app.waitFor('label:移除附件 教案.pdf');expect(app.shows('label:仅引用路径')).toBe(true);
});

test('compact on home requires an existing conversation and preserves the draft',async()=>{
 const {network}=fixture();network['POST '+base+'/api/composer/skills']={body:{skills:[]}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:home-attach');await app.type('label:新任务需求','/compact');await app.waitFor('label:命令 compact');await app.keyboard.press('escape');await app.press('label:发送');await app.waitFor('text:请先打开一个会话再压缩上下文');expect(app.value('label:新任务需求')).toBe('/compact');expect(app.requests().some(request=>request.url.endsWith('/api/session/create')||request.url.endsWith('/api/chat/input'))).toBe(false);
});

test('context usage appears as a circle with the latest request percentage',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,usage:{input:19009,output:3835,contextTokens:32000,contextWindow:128000,latest:{input:20000,output:2000,cacheRead:10000,cacheWrite:0},compaction:{generation:2,summaryTokens:1500}},model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('label:新建任务');
 await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:上下文剩余 75%，共 96K tokens');
 expect(app.shows('text:75%')).toBe(true);await app.screenshot('.tools/results/context-native-ring.png');await app.press('label:上下文剩余 75%，共 96K tokens');await app.waitFor('text:剩余 96K tokens');await app.screenshot('.tools/results/context-native-popover.png');expect(app.shows('text:输入 20K')).toBe(true);expect(app.shows('text:输出 2K')).toBe(true);expect(app.shows('text:缓存命中率 33%')).toBe(true);expect(app.shows('text:本轮没有调用工具')).toBe(true);expect(app.shows('text:已压缩 2 次 · 摘要')).toBe(true);expect(app.shows('text:~1.5K')).toBe(true);
 expect(app.shows('label:展开工作面板')).toBe(true);expect(app.shows('label:课件')).toBe(false);await app.press('label:展开工作面板');await app.waitFor('label:关闭工作面板');expect(app.shows('label:展开工作面板')).toBe(false);await app.press('label:关闭工作面板');await app.waitFor('label:展开工作面板');
});

test('context indicator shows empty and exhausted windows without exceeding 100 percent',async()=>{
 const {bootstrap,network}=fixture(),other={...session,id:'full-context',title:'上下文已满'};bootstrap.sessions.push(session,other);
 const state=(item:any,contextTokens:number)=>({body:{session:item,entries:[],busy:false,usage:{input:0,output:0,contextTokens,contextWindow:128000,latest:{input:0,output:0}},model:{mode:'managed',modelId:'test'},editor:{}}});
 network[base+'/api/chat/state?id='+session.id]=state(session,0);network[base+'/api/chat/state?id='+other.id]=state(other,150000);
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');
 await app.waitFor('label:上下文剩余 100%，共 128K tokens');await app.screenshot('.tools/results/context-empty.png');
 await app.press('id:project-navigation >> label:上下文已满');await app.waitFor('label:上下文剩余 0%，共 0 tokens');await app.screenshot('.tools/results/context-full.png');
});

test('context details remain scrollable in a short window',async()=>{
 const {bootstrap,network}=fixture();(bootstrap.settings as any).fontScale=1.5;bootstrap.sessions.push(session);
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,usage:{input:200,output:100,contextTokens:32000,contextWindow:128000,latest:{input:200,output:100,cacheRead:30,cacheWrite:10,reasoningTokens:20},compaction:{generation:2,summaryTokens:1500}},model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:800,height:300,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');
 await app.waitFor('label:上下文剩余 75%，共 96K tokens');await app.press('label:上下文剩余 75%，共 96K tokens');await app.waitFor('id:context-usage-scroll');
 await app.screenshot('.tools/results/context-short-before-scroll.png');await app.scroll('id:context-usage-scroll',600);await app.waitFor('text:已压缩 2 次 · 摘要');await app.screenshot('.tools/results/context-short-window.png');
});

test('context inspector displays compaction information from chat state',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,usage:{input:200,output:100,contextTokens:32000,contextWindow:128000,latest:{input:200,output:100},compaction:{generation:2,summaryTokens:1500}},model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');
 await app.waitFor('label:上下文剩余 75%，共 96K tokens');await app.press('label:上下文剩余 75%，共 96K tokens');await app.waitFor('text:已压缩 2 次 · 摘要');expect(app.shows('text:~1.5K')).toBe(true);
});

test('context readout follows the used preference',async()=>{
 const {bootstrap,network}=fixture();(bootstrap.settings as any).contextUsageDisplay='used';bootstrap.sessions.push(session);
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,usage:{input:200,output:100,contextTokens:32000,contextWindow:128000,latest:{input:200,output:100}},model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('label:新建任务');
 await app.press('id:project-navigation >> label:新建任务');await app.waitFor('label:上下文已用 25%，共 32K tokens');expect(app.shows('text:25%')).toBe(true);
});

test('narrow composer keeps model and context controls on one row with accessible menus',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,usage:{input:200,output:100,contextTokens:32000,contextWindow:128000,latest:{input:200,output:100}},model:{mode:'managed',modelId:'very-long-example-model-name'},editor:{}}};
 const app=await open('./App.tsx',{width:720,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');
 await app.waitFor('label:上下文剩余 75%，共 96K tokens');expect(app.shows('text:75%')).toBe(false);expect(app.shows('text:DeckWise AI · very-long-example-model-name')).toBe(false);
 await app.screenshot('.tools/results/context-narrow.png');await app.press('label:上下文剩余 75%，共 96K tokens');await app.waitFor('text:剩余 96K tokens');await app.screenshot('.tools/results/context-narrow-popover.png');await app.keyboard.press('escape');await app.press('label:模型与思考级别');await app.waitFor('label:选择模型');
});

test('resizing the work panel updates the composer and restores the full controls',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,usage:{input:200,output:100,contextTokens:32000,contextWindow:128000,latest:{input:200,output:100}},model:{mode:'managed',modelId:'example-model'},editor:{}}};
 network[base+'/api/workflow?id='+session.id]={body:{}};network['POST '+base+'/api/work-panel/width']={body:{}};
 const app=await open('./App.tsx',{width:1250,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');await app.waitFor('text:75%');
 await app.press('label:展开工作面板');await app.waitFor('label:调整工作面板宽度');await app.drag('label:调整工作面板宽度',{x:-135,y:0});
 await app.press('label:上下文剩余 75%，共 96K tokens');await app.waitFor('text:剩余 96K tokens');await app.screenshot('.tools/results/context-work-panel-open.png');await app.keyboard.press('escape');
 await app.waitFor('text:75%',{state:'gone'});await app.press('label:模型与思考级别');await app.waitFor('label:选择模型');await app.keyboard.press('escape');
 await app.drag('label:调整工作面板宽度',{x:135,y:0});await app.waitFor('text:75%');await app.press('label:关闭工作面板');expect(app.shows('text:75%')).toBe(true);
});

test('resizing the work panel closes the open context inspector',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,usage:{contextTokens:32000,contextWindow:128000,latest:{input:200,output:100}},model:{mode:'managed',modelId:'test'},editor:{}}};
 network[base+'/api/workflow?id='+session.id]={body:{}};network['POST '+base+'/api/work-panel/width']={body:{}};
 const app=await open('./App.tsx',{width:1250,height:800,network});await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');
 await app.press('label:展开工作面板');await app.waitFor('label:调整工作面板宽度');await app.press('label:上下文剩余 75%，共 96K tokens');await app.waitFor('text:剩余 96K tokens');
 await app.drag('label:调整工作面板宽度',{x:-100,y:0});await app.waitFor('text:剩余 96K tokens',{state:'gone'});
 await app.press('label:上下文剩余 75%，共 96K tokens');await app.waitFor('text:剩余 96K tokens');await app.screenshot('.tools/results/context-after-resize.png');
});

test('top bar truncates long task titles and hides usage before the first response',async()=>{
 const {bootstrap,network}=fixture(),longSession={...session,title:'abcdefghij😀后续标题'};bootstrap.sessions.push(longSession);
 network[base+'/api/chat/state?id='+session.id]={body:{session:longSession,entries:[],busy:false,usage:{input:0,output:0,total:0},model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('label:abcdefghij😀后续标题');
 await app.press('label:abcdefghij😀后续标题');await app.waitFor('id:chat-attach');
 expect(app.shows('text:abcdefghij…')).toBe(true);expect(app.shows('label:上下文剩余 —%，共 — tokens')).toBe(false);
});

test('transcribing an audio attachment appends to the live draft without sending it',async()=>{
 const {bootstrap,network}=fixture();bootstrap.sessions.push(session);
 network[base+'/api/chat/state?id='+session.id]={body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/composer/pick']={body:{token:'audio-picker'}};
 network['POST '+base+'/api/composer/import']={body:{files:[{path:'/scratch/lesson.wav',name:'课堂录音.wav',kind:'file'}]}};
 let request:any;
 network['POST '+base+'/api/speech/transcribe']=(input:any)=>{
  request=JSON.parse(input.body);
  return {delay:500,body:{text:'这是小学数学课的录音。'}};
 };
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('id:project-navigation >> label:新建任务');await app.press('id:project-navigation >> label:新建任务');
 await app.waitFor('label:消息');await app.type('label:消息','保留草稿');await app.press('id:chat-attach');
 await app.waitFor('label:转写音频 课堂录音.wav');await app.press('label:转写音频 课堂录音.wav');
 await app.waitUntil(()=>app.value('label:消息')?.includes('这是小学数学课的录音。')===true);
 expect(app.value('label:消息')).toBe('保留草稿【附件 课堂录音.wav】\n这是小学数学课的录音。');
 expect(request).toEqual({sessionId:session.id,path:'/scratch/lesson.wav'});
 expect(app.requests().some(r=>r.url.endsWith('/api/chat/input'))).toBe(false);
});
