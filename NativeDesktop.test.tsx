import {authenticated} from './fixtures/desktop-auth.mjs';
import { expect, open, test } from 'nsh/test';
const base='http://127.0.0.1:8795';
const project={id:1,name:'验证项目',path:'/isolated/project'};
const session={id:'native-session',title:'八页正文课件',projectPath:project.path,mode:'agent'};
const bootstrap={settings:{theme:'light',enterToSend:true},projects:[project],sessions:[session],groups:[],providers:[],auth:authenticated,workspace:{path:project.path}};

for (const startup of ['available', 'current', 'offline'] as const) {
 test('startup update check: '+startup,async()=>{
  let checks=0;
  const offer={version:'0.1.3',url:'https://example.test/update-windows-x86_64.zip',canInstall:true,shell:true,notes:'版本测试说明'};
  const app=await open('./App.tsx',{width:1200,height:800,platform:'windows',modules:{
   'nsh/updater':{
    shellInfo:{version:'0.1.2',nshVersion:'0.8.0',packages:false},
    checkForUpdate:()=>{
     checks++;
     if(checks===1&&startup==='offline')throw Error('offline');
     return startup==='current'?null:offer;
    },
   },
  },network:{[base+'/api/bootstrap']:{body:{...bootstrap,desktopUpdates:true}}}});
  await app.waitUntil(()=>checks===1);
  if(startup==='available'){
   await app.waitFor('id:app-update-indicator');
   await app.press('label:发现新版本 v0.1.3');
  }else{
   expect(app.shows('id:app-update-indicator')).toBe(false);
   await app.press('label:版本信息');
  }
  if(startup==='offline'){
   expect(app.shows('text:无法检查更新，请稍后重试')).toBe(false);
   await app.press('label:检查更新');
  }
  await app.waitFor(startup==='current'?'text:当前已是最新稳定版':'text:发现新版本 0.1.3');
  expect(checks).toBe(startup==='offline'?2:1);
  if(startup!=='current'){
   expect(app.shows('text:版本测试说明')).toBe(true);
   expect(app.shows('label:下载并在退出时安装')).toBe(true);
  }
  expect(app.requests().some(request=>request.url.endsWith('/api/app/desktop-update'))).toBe(false);
 });
}

for (const action of ['关闭窗口', '退出并安装']) {
 test('Windows 更新就绪后'+action+'会正常退出',async()=>{
  const updateRequests:string[]=[];
  let unpacked=false;
  const app=await open('./App.tsx',{width:1200,height:800,platform:'windows',modules:{
   'nsh/updater':{
    shellInfo:{version:'0.1.1',nshVersion:'0.8.0',packages:false},
    checkForUpdate:()=>({version:'0.1.2',url:'https://example.test/update-windows-x86_64.zip',canInstall:true,shell:true}),
   },
  },network:{
   [base+'/api/bootstrap']:{body:{...bootstrap,desktopUpdates:true}},
   ['POST '+base+'/api/app/desktop-update']:request=>{
    const {action}=JSON.parse(request.body??'{}');
    updateRequests.push(action);
    if(action==='start'||action==='status')return {body:{state:unpacked?'ready':'preparing'}};
    return {body:{ok:true}};
   },
  }});
  await app.waitFor('label:设置');
  await app.window('main').pressClose();
  expect(app.quit()).toBe(false);
  await app.reopen();
  await app.press('label:设置');
  await app.press('label:关于');
  await app.press('label:检查更新');
  await app.waitFor('label:下载并在退出时安装');
  await app.press('label:下载并在退出时安装');
  await app.waitFor('text:正在校验并解包更新…');
  unpacked=true;
  await app.waitFor('label:下载并在退出时安装',{state:'gone'});
  if(action==='关闭窗口')await app.window('main').pressClose();
  else await app.press('label:退出并安装');
  expect(app.quit()).toBe(true);
  expect(updateRequests.filter(action=>action!=='status').join(',')).toBe('prepare,start,prepare');
  expect(updateRequests.includes('status')).toBe(true);
 });
}

async function chooseCreativeType(app:Awaited<ReturnType<typeof open>>,label:string){
 await app.press('label:创作类型');
 await app.press('label:'+label);
 await app.waitFor('label:'+label,{state:'gone'});
}

test('plugin launcher displays notifications retained during background refresh',async()=>{
 const network:any={[base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/plugins']:{body:{plugins:[],commands:[],events:[{type:'toast',message:'插件加载完成'},{type:'toast',message:'第二条通知'}]}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:插件启动器');await app.waitFor('text:插件加载完成');await app.waitFor('text:第二条通知');await app.press('label:关闭通知 插件加载完成');await app.waitFor('text:插件加载完成',{state:'gone'});expect(app.shows('text:第二条通知')).toBe(true);
});
test('hovering a plugin notification pauses its dismissal',async()=>{
 const network:any={[base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/plugins']:{body:{plugins:[],commands:[],events:[{type:'toast',message:'悬停通知'}]}}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:插件启动器');await app.waitFor('label:关闭通知 悬停通知');
 await app.hover('label:关闭通知 悬停通知');await new Promise(resolve=>setTimeout(resolve,4500));expect(app.shows('text:悬停通知')).toBe(true);
 await app.hover('label:搜索插件');await app.waitFor('text:悬停通知',{state:'gone',timeout:5000});
});
test('background plugin notifications appear without opening the launcher',async()=>{
 let polls=0;const network:any={[base+'/api/bootstrap']:{body:bootstrap},[base+'/api/plugin-events']:()=>({body:{events:++polls===2?[{type:'toast',message:'后台插件通知'}]:[]}})};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('text:后台插件通知');expect(app.shows('label:关闭通知 后台插件通知')).toBe(true);
});
test('a batch of plugin panel requests reports each unsupported panel',async()=>{
 let polls=0;const network:any={[base+'/api/bootstrap']:{body:bootstrap},[base+'/api/plugin-events']:()=>({body:{events:++polls===2?[{type:'panel',pluginId:'one',title:'面板甲'},{type:'panel',pluginId:'two',title:'面板乙'}]:[]}})};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('text:该插件提供 HTML 窗口，尚无对应原生界面适配：面板甲');await app.waitFor('text:该插件提供 HTML 窗口，尚无对应原生界面适配：面板乙');
});
test('a plugin command with no events does not invent a notification',async()=>{
 const network:any={[base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/plugins']:(request:any)=>({body:JSON.parse(request.body??'{}').action==='command'?{events:[]}:{plugins:[],commands:[{id:'test.run',title:'测试命令',pluginId:'test'}],events:[]}})};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:插件启动器');await app.waitFor('label:运行命令');await app.press('label:运行命令');await app.waitUntil(()=>app.requests().some(r=>r.body?.includes('"action":"command"')));expect(app.shows('text:插件命令已执行')).toBe(false);
});

test('sidebar creates a branch of the entire conversation',async()=>{
 const child={...session,id:'branch-session',title:'八页正文课件（分支）'};let submitted:any;
 const network:any={[base+'/api/bootstrap']:{body:{...bootstrap,sessions:[session]}},['POST '+base+'/api/rpc']:{body:{}},[base+'/api/chat/state?id='+child.id]:{body:{session:child,entries:[{id:'1:0',role:'assistant',text:'完整分支历史'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}}};
 network['POST '+base+'/api/chat/fork']=(request:any)=>{submitted=JSON.parse(request.body);network[base+'/api/bootstrap']={body:{...bootstrap,sessions:[session,child]}};return {body:{session:child}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:八页正文课件');await app.rightClick('label:八页正文课件');await app.chooseMenuItem('从此处分支');await app.waitFor('text:完整分支历史');expect(submitted.sessionId).toBe(session.id);expect(submitted.entryId).toBe(undefined);
});

test('sidebar pins, archives and restores a task',async()=>{
 let sidebar:any={sessions:{},showArchived:false};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},
  ['POST '+base+'/api/session/sidebar']:request=>{const input=JSON.parse(request.body??'{}');sidebar=input.id?{...sidebar,sessions:{...sidebar.sessions,[input.id]:{...sidebar.sessions[input.id],[input.key]:input.value}}}:{...sidebar,[input.key]:input.value};return {body:sidebar};},
 }});
 await app.waitFor('label:八页正文课件');await app.rightClick('label:八页正文课件');await app.chooseMenuItem('置顶');await app.waitFor('text:置顶任务');
 await app.rightClick('label:八页正文课件');await app.chooseMenuItem('归档任务');await app.waitFor('label:八页正文课件',{state:'gone'});
 await app.press('label:排序任务');await app.chooseMenuItem('显示已归档');await app.waitFor('label:八页正文课件');
 await app.rightClick('label:八页正文课件');await app.chooseMenuItem('恢复任务');
 expect(sidebar.sessions[session.id].archived).toBe(false);expect(sidebar.sessions[session.id].pinned).toBe(true);
});

test('task hover action opens the same session menu',async()=>{
 let sidebar:any={sessions:{},showArchived:false};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},
  ['POST '+base+'/api/session/sidebar']:request=>{const input=JSON.parse(request.body??'{}');sidebar={...sidebar,sessions:{[input.id]:{[input.key]:input.value}}};return {body:sidebar};},
 }});
 await app.waitFor('label:八页正文课件');await app.hover('label:八页正文课件');await app.press('label:任务操作 八页正文课件');await app.chooseMenuItem('置顶任务');
 await app.waitFor('text:置顶任务');await app.waitFor('text:验证项目');expect(sidebar.sessions[session.id].pinned).toBe(true);
});

test('task full name appears in the conversation header and on hover in the sidebar',async()=>{
 const title='影子从哪来 · 三页真实实验';
 const lesson={...session,title};
 const app=await open('./App.tsx',{width:800,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessions:[lesson]}},
  [base+'/api/chat/state?id='+lesson.id]:{body:{session:lesson,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  ['POST '+base+'/api/rpc']:{body:{}},
 }});
 const task='label:'+title;
 const text='text:'+title;
 await app.waitFor(task);
 await app.press(task);
 await app.waitFor('id:conversation-topbar');
 await app.hover('label:搜索');
 await app.waitUntil(()=>app.count(text)===2);
 await app.hover(task);
 await app.waitUntil(()=>app.count(text)===3);
 await app.hover('label:搜索');
 await app.waitUntil(()=>app.count(text)===2);
});

test('project expansion follows its saved sidebar preference',async()=>{
 let sidebar:any={sessions:{},projects:{[project.path]:{collapsed:true}},showArchived:false};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessionSidebar:sidebar}},
  ['POST '+base+'/api/session/sidebar']:request=>{const input=JSON.parse(request.body??'{}');sidebar={...sidebar,projects:{[input.projectPath]:{collapsed:input.value}}};return {body:sidebar};},
 }});
 await app.waitFor('label:项目 验证项目');await app.waitFor('label:八页正文课件',{state:'gone'});
 await app.press('label:项目 验证项目');await app.waitFor('label:八页正文课件');expect(sidebar.projects[project.path].collapsed).toBe(false);
 await app.press('label:项目 验证项目');await app.waitFor('label:八页正文课件',{state:'gone'});expect(sidebar.projects[project.path].collapsed).toBe(true);
});

test('project context menu pins and unpins without changing its tasks',async()=>{
 let sidebar:any={sessions:{},projects:{},showArchived:false};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessionSidebar:sidebar}},
  ['POST '+base+'/api/session/sidebar']:request=>{const input=JSON.parse(request.body??'{}');sidebar={...sidebar,projects:{[input.projectPath]:{...sidebar.projects[input.projectPath],[input.key]:input.value}}};return {body:sidebar};},
 }});
 await app.waitFor('label:项目 验证项目');await app.rightClick('label:项目 验证项目');await app.chooseMenuItem('置顶项目');await app.waitFor('label:八页正文课件');expect(sidebar.projects[project.path].pinned).toBe(true);
 await app.rightClick('label:项目 验证项目');await app.chooseMenuItem('取消置顶项目');expect(sidebar.projects[project.path].pinned).toBe(false);await app.waitFor('label:八页正文课件');
});

test('editing a project updates its displayed name and preserves tasks',async()=>{
 let sidebar:any={sessions:{},projects:{},showArchived:false};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessionSidebar:sidebar}},
  ['POST '+base+'/api/session/sidebar']:request=>{const input=JSON.parse(request.body??'{}');sidebar={...sidebar,projects:{[input.projectPath]:{[input.key]:input.value.trim()}}};return {body:sidebar};},
 }});
 await app.waitFor('label:项目 验证项目');await app.rightClick('label:项目 验证项目');await app.chooseMenuItem('编辑项目');await app.waitFor('label:项目名称');
 await app.clear('label:项目名称');await app.type('label:项目名称','数学课程');await app.press('label:保存');await app.waitFor('label:项目 数学课程');await app.waitFor('label:八页正文课件');expect(sidebar.projects[project.path].name).toBe('数学课程');
});

test('archived projects and pinned tasks can be shown and restored',async()=>{
 let sidebar:any={sessions:{[session.id]:{pinned:true}},projects:{},showArchived:false};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessionSidebar:sidebar}},['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/session/sidebar']:request=>{const input=JSON.parse(request.body??'{}');sidebar=input.projectPath?{...sidebar,projects:{...sidebar.projects,[input.projectPath]:{...sidebar.projects[input.projectPath],[input.key]:input.value}}}:{...sidebar,[input.key]:input.value};return {body:sidebar};},
 }});
 await app.waitFor('label:项目 验证项目');await app.waitFor('label:八页正文课件');await app.rightClick('label:项目 验证项目');await app.chooseMenuItem('归档项目');
 await app.waitFor('label:项目 验证项目',{state:'gone'});await app.waitFor('label:八页正文课件',{state:'gone'});expect(sidebar.projects[project.path].archived).toBe(true);
 await app.press('label:排序任务');await app.chooseMenuItem('显示已归档');await app.waitFor('label:项目 验证项目');await app.waitFor('label:八页正文课件');
 await app.rightClick('label:项目 验证项目');await app.chooseMenuItem('恢复项目');expect(sidebar.projects[project.path].archived).toBe(false);
});

test('archiving the active project selects the first visible pinned project without opening a task',async()=>{
 const other={id:2,name:'普通项目',path:'/isolated/other'},pinned={id:3,name:'置顶项目',path:'/isolated/pinned'};
 let sidebar:any={sessions:{},projects:{[pinned.path]:{pinned:true}},showArchived:false};const calls:any[]=[];
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,projects:[project,other,pinned],sessionSidebar:sidebar}},
  ['POST '+base+'/api/rpc']:request=>{calls.push(JSON.parse(request.body??'{}'));return {body:{}};},
  ['POST '+base+'/api/session/sidebar']:request=>{const input=JSON.parse(request.body??'{}');sidebar={...sidebar,projects:{...sidebar.projects,[input.projectPath]:{archived:input.value}}};return {body:sidebar};},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[{id:'1:0',role:'assistant',text:'原任务内容'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.waitFor('text:原任务内容');
 await app.rightClick('label:项目 验证项目');await app.chooseMenuItem('归档项目');await app.waitFor('label:项目 验证项目',{state:'gone'});
 expect(calls.filter(call=>call.method==='workspace.set').at(-1).params.path).toBe(pinned.path);await app.waitFor('text:原任务内容',{state:'gone'});await app.waitFor('id:home-hero');
});

test('archiving the last active project clears the workspace',async()=>{
 const calls:any[]=[];
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:request=>{calls.push(JSON.parse(request.body??'{}'));return {body:{}};},
  ['POST '+base+'/api/session/sidebar']:{body:{sessions:{},projects:{[project.path]:{archived:true}},showArchived:false}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[{id:'1:0',role:'assistant',text:'原任务内容'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.waitFor('text:原任务内容');
 await app.rightClick('label:项目 验证项目');await app.chooseMenuItem('归档项目');await app.waitFor('label:项目 验证项目',{state:'gone'});
 expect(calls.some(call=>call.method==='workspace.clear')).toBe(true);await app.waitFor('text:原任务内容',{state:'gone'});await app.waitFor('id:home-hero');
});

test('project history shows original time groups and remaining count',async()=>{
 const start=new Date();start.setHours(0,0,0,0);const day=86400000;
 const sessions=Array.from({length:11},(_,index)=>({...session,id:'history-'+index,title:'历史任务 '+index,updatedAt:new Date(start.getTime()-(index===0?0:index===1?day:index===2?3*day:index===3?10*day:20*day)).toISOString()}));
 const app=await open('./App.tsx',{width:1200,height:900,network:{[base+'/api/bootstrap']:{body:{...bootstrap,sessions}}}});
 await app.waitFor('text:昨天');await app.waitFor('text:近 7 天');await app.waitFor('text:近 14 天');await app.waitFor('text:更早');await app.waitFor('text:加载更多（1 条）…');
 await app.press('label:显示更多任务');await app.waitFor('label:历史任务 10');await app.waitFor('label:显示更多任务',{state:'gone'});
});

test('sidebar updates background running and permission status',async()=>{
 let permission=false,running=true;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},
  [base+'/api/chat/sidebar-status']:()=>({body:{[session.id]:{running,permission}}}),
 }});
 await app.waitFor('label:处理中');permission=true;await app.waitFor('label:等待权限',{timeout:5000});
 running=false;permission=false;await app.waitFor('label:等待权限',{state:'gone',timeout:5000});await app.waitFor('label:处理中',{state:'gone'});
});

test('unread task outcome clears after opening the conversation',async()=>{
 const latest={id:7,conversationId:3,outcome:'failed'};let saved:any;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/sidebar-status']:{body:{[session.id]:{running:false,permission:false,latest}}},
  ['POST '+base+'/api/session/sidebar']:request=>{saved=JSON.parse(request.body??'{}');return {body:{sessions:{[session.id]:{readOutcome:saved.value}},projects:{},showArchived:false}};},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:任务失败');await app.press('label:八页正文课件');await app.waitFor('label:任务失败',{state:'gone'});await app.waitUntil(()=>!!saved,{timeout:5000});
 expect(saved.key).toBe('readOutcome');expect(saved.value.id).toBe(7);
});

test('a result completed while visible is read when leaving before the next poll',async()=>{
 const other={...session,id:'other-visible-test',title:'下一个任务'},latest={id:21,conversationId:1,outcome:'completed'};let settled=false,saved:any;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessions:[session,other]}},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/sidebar-status']:()=>({body:{[session.id]:settled?{running:false,permission:false,latest}:{running:true,permission:false}}}),
  ['POST '+base+'/api/session/sidebar']:request=>{saved=JSON.parse(request.body??'{}');return {body:{sessions:{[session.id]:{readOutcome:saved.value}},projects:{},showArchived:false}};},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[{id:'1:0',role:'assistant',text:'当前会话'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/chat/state?id='+other.id]:{body:{session:other,entries:[{id:'1:0',role:'assistant',text:'其他会话'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.waitFor('text:当前会话');settled=true;
 await app.press('label:下一个任务');await app.waitFor('text:其他会话');expect(saved.key).toBe('readOutcome');expect(saved.value.id).toBe(21);
 await app.waitFor('label:任务已完成',{state:'gone'});
});

test('inactive window keeps a completed current task unread until focus returns',async()=>{
 const latest={id:34,conversationId:1,outcome:'completed'};let settled=false,saved=0;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/sidebar-status']:()=>({body:{[session.id]:settled?{running:false,permission:false,latest}:{running:true,permission:false}}}),
  ['POST '+base+'/api/session/sidebar']:request=>{saved++;const input=JSON.parse(request.body??'{}');return {body:{sessions:{[session.id]:{readOutcome:input.value}},projects:{},showArchived:false}};},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[{id:'1:0',role:'assistant',text:'正在查看'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.waitFor('text:正在查看');await app.setLifecycle('inactive');settled=true;
 await app.waitFor('label:任务已完成',{timeout:5000});expect(saved).toBe(0);
 await app.setLifecycle('active');await app.waitUntil(()=>saved>0,{timeout:5000});await app.waitFor('label:任务已完成',{state:'gone'});
});

test('archiving the active task selects another task in the same project',async()=>{
 const other={...session,id:'other-session',title:'另一个任务'};let archived=false;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessions:[session,other]}},['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/session/sidebar']:request=>{const input=JSON.parse(request.body??'{}');archived=input.value;return {body:{sessions:{[input.id]:{archived}},showArchived:false}};},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[{id:'1:0',role:'assistant',text:'原任务内容'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/chat/state?id='+other.id]:{body:{session:other,entries:[{id:'1:0',role:'assistant',text:'替代任务内容'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.waitFor('text:原任务内容');
 await app.rightClick('label:八页正文课件');await app.chooseMenuItem('归档任务');await app.waitFor('text:替代任务内容');await app.waitFor('label:八页正文课件',{state:'gone'});expect(archived).toBe(true);
});

test('archiving the only active task creates a plain replacement',async()=>{
 const replacement={...session,id:'replacement-session',title:'新建任务'};let created:any;let sidebar:any={sessions:{},showArchived:false};
 const network:any={
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/session/sidebar']:(request:any)=>{const input=JSON.parse(request.body??'{}');sidebar={...sidebar,sessions:{[input.id]:{archived:input.value}}};return {body:sidebar};},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[{id:'1:0',role:'assistant',text:'原任务内容'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/chat/state?id='+replacement.id]:{body:{session:replacement,entries:[{id:'1:0',role:'assistant',text:'空任务已打开'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 };
 network['POST '+base+'/api/session/create']=(request:any)=>{created=JSON.parse(request.body??'{}');network[base+'/api/bootstrap']={body:{...bootstrap,sessions:[session,replacement],sessionSidebar:sidebar}};return {body:{session:replacement}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.waitFor('text:原任务内容');
 await app.rightClick('label:八页正文课件');await app.chooseMenuItem('归档任务');await app.waitFor('text:空任务已打开');await app.waitFor('label:八页正文课件',{state:'gone'});
 expect(created.projectPath).toBe(project.path);expect(created.conversationOnly).toBe(true);expect(sidebar.sessions[session.id].archived).toBe(true);
});

test('chat candidate receipt opens the corresponding review in the PPT panel',async()=>{
 const receipt={kind:'page-fade',reviewState:'needs-review',applied:false,saved:false,baseline:{sessionId:'editor',coursewareProjectId:'project-1'},candidateId:'candidate-123',outputSha256:'a'.repeat(64)};let reviewed:any,previewed:any;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/workflow?id=native-session']:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  [base+'/api/chat/state?id=native-session']:{body:{entries:[{id:'1:0',role:'toolResult',toolName:'ppt_propose_page_fade',text:JSON.stringify(receipt)}],busy:false,session,model:{mode:'managed',modelId:'real'},editor:{ready:true,connected:true}}},
  ['POST '+base+'/api/editor/open']:{body:{url:'http://127.0.0.1:8795/module.html',nativeWebview:{available:false}}},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/chat/candidate-status']:{body:{candidates:[{candidateId:'candidate-123',status:'needs-review'}]}},
  ['POST '+base+'/api/editor/candidate']:request=>{const input=JSON.parse(request.body??'{}');if(input.action==='review'){reviewed=input;return {body:{reviewId:'review-1',candidateId:input.candidateId,kind:'page-fade',lineageVerified:true,targetPages:[{pageNumber:2,pageId:'page'}]}};}if(input.action==='preview'){previewed=input;return {body:{url:base+'/candidate.html',nativeWebview:{testOnlySandboxBypass:true}}};}return {body:{ok:true}};},
 }});
 await app.waitFor('id:home-hero');await app.press('label:八页正文课件');await app.waitFor('label:审阅页面渐隐候选');await app.press('label:审阅页面渐隐候选');
 await app.waitFor('text:来源校验：已验证',{timeout:20000});expect(reviewed.candidateId).toBe('candidate-123');
 await app.press('label:预览候选');await app.waitFor('id:pptx-candidate-preview');expect(previewed.reviewId).toBe('review-1');
 expect(app.enabled('label:采用候选')).toBe(false);
 await app.press('label:确认检查候选');expect(app.enabled('label:采用候选')).toBe(true);
 await app.press('label:拒绝候选');await app.waitFor('label:审阅页面渐隐候选',{state:'gone'});
},60000);

test('chat hides an already rejected candidate after restoring history',async()=>{
 const receipt={kind:'page-fade',reviewState:'needs-review',applied:false,saved:false,baseline:{sessionId:'editor',coursewareProjectId:'project-1'},candidateId:'old-candidate',outputSha256:'a'.repeat(64)};
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id=native-session']:{body:{entries:[{id:'1:0',role:'toolResult',toolName:'ppt_propose_page_fade',text:JSON.stringify(receipt)}],busy:false,session,model:{mode:'managed',modelId:'real'},editor:{}}},
  ['POST '+base+'/api/chat/candidate-status']:{body:{candidates:[{candidateId:'old-candidate',status:'rejected'}]}},
 }});
 await app.waitFor('id:home-hero');await app.press('label:八页正文课件');
 await app.waitUntil(()=>app.requests().some(request=>request.url.endsWith('/api/chat/candidate-status')));
 await app.waitFor('label:审阅页面渐隐候选',{state:'gone'});
});

test('portable candidate review explains why adoption is unavailable',async()=>{
 const receipt={kind:'page-fade',reviewState:'needs-review',applied:false,saved:false,baseline:{sessionId:'editor',coursewareProjectId:'portable-project'},candidateId:'portable-candidate',outputSha256:'a'.repeat(64)};
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/workflow?id=native-session']:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  [base+'/api/chat/state?id=native-session']:{body:{entries:[{id:'1:0',role:'toolResult',toolName:'ppt_propose_page_fade',text:JSON.stringify(receipt)}],busy:false,session,model:{mode:'managed',modelId:'real'},editor:{ready:true,connected:true}}},
  ['POST '+base+'/api/editor/open']:{body:{url:'http://127.0.0.1:8795/module.html',nativeWebview:{available:false}}},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/chat/candidate-status']:{body:{candidates:[{candidateId:'portable-candidate',status:'needs-review'}]}},
  ['POST '+base+'/api/editor/candidate']:{body:{reviewId:'review-portable',candidateId:'portable-candidate',projectId:'portable-project',kind:'page-fade',lineageVerified:true,targetPages:[]}},
 }});
 await app.waitFor('id:home-hero');await app.press('label:八页正文课件');await app.waitFor('label:审阅页面渐隐候选');await app.press('label:审阅页面渐隐候选');
 await app.waitFor('text:便携课件暂不支持采用候选；仍可预览或拒绝。');await app.press('label:确认检查候选');
 expect(app.enabled('label:采用候选')).toBe(false);expect(app.enabled('label:拒绝候选')).toBe(true);expect(app.enabled('label:预览候选')).toBe(true);
});

test('native routes render and forms call the business Host without a renderer WebView',async()=>{
  const skills:any[]=[];
  const app=await open('./App.tsx',{width:1440,height:960,network:{
    [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/editor/close']:{body:{closed:true}},
    ['POST '+base+'/api/rpc']:request=>{const {method,params}=JSON.parse(request.body??'{}');if(method==='skills.list')return {body:{skills}};if(method==='skills.create'){skills.push({id:'new-skill',name:params.skill.name,enabled:true});return {body:{skill:skills[0]}};}return {body:{}};},
    [base+'/api/chat/state?id=native-session']:{body:{entries:[],busy:false,failure:null,model:{mode:'managed',modelId:'real'},editor:{ready:false,connected:false}}},
  }});
  await app.waitFor('id:home-hero');
  await app.press('id:project-navigation >> label:管理项目');
  await app.waitFor('text:验证项目');
  await app.press('id:main-pane >> label:新建项目');
  await app.type('label:项目名称','隔离原生项目');
  expect(app.value('label:项目名称')).toBe('隔离原生项目');
  await app.press('label:取消');
  await app.press('label:设置');await app.press('label:Skills');
  await app.waitFor('text:还没有Skill');
  await app.press('label:添加Skill');
  await app.type('label:名称','原生 Skill');
  expect(app.value('label:名称')).toBe('原生 Skill');
  await app.type('label:描述','用于课件');
  await app.press('label:取消');
  await app.press('label:AI 偏好');
  await app.waitFor('text:回车发送消息');
  await app.press('label:回车发送消息');
  expect(app.requests().some(r=>r.body?.includes('settings.set'))).toBe(true);
  await app.press('label:返回对话');await app.waitFor('id:project-navigation');await app.waitFor('id:home-hero');await app.press('label:八页正文课件');
  await app.waitFor('text:DeckWise AI · real');
});

test('default model can be searched and saved from the managed catalog',async()=>{
 const provider={id:'deckwise-managed',name:'DeckWise AI',type:'managed',enabled:true,hasOauth:true,defaultModelId:'teaching-fast',models:[{id:'teaching-fast'},{id:'teaching-pro',alias:'教学模型'}]};
 let settings:any={...bootstrap.settings,defaultProviderId:provider.id,defaultModelId:'teaching-fast'};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:()=>({body:{...bootstrap,providers:[provider],settings}}),
  ['POST '+base+'/api/rpc']:request=>{
   const {method,params}=JSON.parse(request.body??'{}');
   if(method==='settings.set')settings={...settings,...params};
   if(method==='providers.modelCatalogStatus')return {body:{status:{source:'bundled',modelCount:200}}};
   if(method==='providers.refreshModelCatalog')return {body:{refreshed:true,status:{source:'remote',modelCount:210}}};
   return {body:{}};
  },
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:模型与服务商');
 await app.waitFor('text:DeckWise AI · teaching-fast');await app.press('label:更换默认模型');await app.type('label:筛选模型','teaching-pro');
 await app.press('label:DeckWise AI · 教学模型');await app.waitUntil(()=>settings.defaultModelId==='teaching-pro');
 await app.waitFor('text:DeckWise AI · 教学模型');await app.screenshot('.tools/results/model-settings-managed.png');
 await app.press('label:更新模型目录');await app.waitFor('text:模型目录已更新');
});

test('scene model settings save independent pool and MXAPI choices',async()=>{
 let settings:any={...bootstrap.settings};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:()=>({body:{...bootstrap,settings}}),
  ['POST '+base+'/api/scene/master-models']:{body:[{model:'scene-master'}]},
  ['POST '+base+'/api/scene/layer-models']:{body:[{model:'scene-layers'},{model:'mxapi-layers-draw-5-5'}]},
  ['POST '+base+'/api/rpc']:request=>{
   const {method,params}=JSON.parse(request.body??'{}');
   if(method==='settings.set')settings={...settings,...params};
   return {body:{}};
  },
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:模型与服务商');
 for(const [title,option] of [['场景主图模型','按 llm-ha 模型池权重分配'],['图片分层模型','mxapi-layers-draw-5-5']]){
  await app.press('label:更改'+title);await app.waitFor('label:保存');await app.press('label:'+title);
  await app.press('text:'+option);await app.press('label:保存');await app.waitFor('label:保存',{state:'gone'});
  await app.waitFor('text:'+option);
 }
 expect(settings.defaultSceneMasterModel).toBe('@pool');
 expect(settings.defaultSceneLayerModel).toBe('mxapi-layers-draw-5-5');
});

test('managed context window rejects invalid input and saves a valid setting',async()=>{
 let settings:any={...bootstrap.settings},saved:any;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:()=>({body:{...bootstrap,settings}}),
  ['POST '+base+'/api/rpc']:request=>{const {method,params}=JSON.parse(request.body??'{}');if(method==='settings.set'){saved=params;settings={...settings,...params};}return {body:{}};},
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:模型与服务商');await app.waitFor('label:上下文窗口');
 await app.clear('label:上下文窗口');await app.type('label:上下文窗口','-1');expect(saved).toBe(undefined);
 await app.press('label:256k');expect(app.value('label:上下文窗口')).toBe('256000');await app.press('label:保存上下文窗口');await app.waitUntil(()=>!!saved);expect(saved.managedContextWindow).toBe(256000);
});

test('managed context window draft survives unrelated bootstrap refresh',async()=>{
 let loads=0;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:()=>{loads++;return {body:{...bootstrap,settings:{...bootstrap.settings,managedContextWindow:128000}}};},
  ['POST '+base+'/api/rpc']:{body:{}},
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:模型与服务商');
 await app.clear('label:上下文窗口');await app.type('label:上下文窗口','234567');await app.waitUntil(()=>loads>=2,{timeout:16000});
 expect(app.value('label:上下文窗口')).toBe('234567');
});

test('managed context window preserves its draft after save failure and allows retry',async()=>{
 let attempts=0,settings:any={...bootstrap.settings};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:()=>({body:{...bootstrap,settings}}),
  ['POST '+base+'/api/rpc']:request=>{const {method,params}=JSON.parse(request.body??'{}');if(method==='settings.set'){attempts++;if(attempts===1)return {status:500,body:{error:'保存失败'}};settings={...settings,...params};}return {body:{}};},
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:模型与服务商');await app.press('label:256k');await app.press('label:保存上下文窗口');
 await app.waitFor('text:保存失败');expect(app.value('label:上下文窗口')).toBe('256000');await app.press('label:保存上下文窗口');await app.waitUntil(()=>attempts===2);expect(settings.managedContextWindow).toBe(256000);
});

test('cancelling a quickstart preserves the existing homepage draft and task',async()=>{
 const empty={...session,messageCount:0,updatedAt:'2026-01-01T00:00:00Z'};let created=0;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessions:[empty]}},
  ['POST '+base+'/api/session/create']:()=>{created++;return {body:{session:empty}};},
 }});
 await app.waitFor('label:新任务需求');await app.type('label:新任务需求','原草稿');
 await app.press('label:课堂讲解');expect(app.value('label:课件需求')).toBe('');
 await app.press('label:取消');expect(app.value('label:新任务需求')).toBe('原草稿');expect(created).toBe(0);
});

test('home does not silently use another project when no workspace is active',async()=>{
 let created:any;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,workspace:null}},
  ['POST '+base+'/api/session/create']:request=>{created=JSON.parse(request.body??'{}');return {body:{session}};},
 }});
 await app.waitFor('id:home-hero');await app.type('label:新任务需求','保留这段草稿');await app.press('label:发送');
 await app.waitFor('label:项目名称');expect(created).toBe(undefined);await app.press('label:取消');expect(app.value('label:新任务需求')).toBe('保留这段草稿');
 await app.press('label:＋ 新建任务');await app.waitFor('label:创建任务');expect(app.enabled('label:创建任务')).toBe(false);
 await app.scroll('id:task-dialog-body',1100);await app.press('label:项目');await app.keyboard.press('down');await app.keyboard.press('enter');
 await app.waitUntil(()=>app.enabled('label:创建任务'));
 await app.press('label:创建任务');await app.waitUntil(()=>!!created);expect(created.projectPath).toBe(project.path);
});

test('new task continues after creating the first project',async()=>{
 let registered=false,created:any;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:()=>({body:{...bootstrap,projects:registered?[project]:[],sessions:[],workspace:registered?{path:project.path}:null}}),
  ['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/project/create']:()=>{registered=true;return {body:{project}};},
  ['POST '+base+'/api/session/create']:request=>{created=JSON.parse(request.body??'{}');return {body:{session}};},
 }});
 await app.waitFor('label:＋ 新建任务');await app.press('label:＋ 新建任务');await app.type('label:项目名称',project.name);await app.press('label:保存');
 await app.waitFor('text:新建课件任务');expect(created).toBe(undefined);await app.press('label:创建任务');
 await app.waitUntil(()=>!!created);expect(created.projectPath).toBe(project.path);
});

test('new project can start from several folders or Git',async()=>{
 const folders=['/isolated/project','/isolated/materials'];let input:any,created=false;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:()=>({body:{...bootstrap,projects:created?[project]:[],sessions:[],workspace:created?{path:project.path}:null}}),
  ['POST '+base+'/api/project/pick-folders/start']:{body:{requestId:'folders'}},
  ['POST '+base+'/api/project/pick-folders/status']:{body:{folders}},
  ['POST '+base+'/api/project/create']:request=>{input=JSON.parse(request.body??'{}');created=true;return {body:{project}};},
 }});
 await app.waitFor('label:＋ 新建任务');await app.press('label:＋ 新建任务');
 await app.press('label:Git 仓库');
 await app.waitFor('label:Git 仓库地址');await app.waitFor('label:克隆位置');
 await app.paste('label:Git 仓库地址',{text:'https://example.com/team/courseware.git'});
 expect(app.value('label:Git 仓库地址')).toBe('https://example.com/team/courseware.git');
 await app.waitUntil(()=>app.value('label:项目名称')==='courseware');
 await app.press('label:本地文件夹');await app.press('label:添加文件夹');
 await app.waitFor('text:主目录');await app.waitFor('label:移除文件夹 materials');
 await app.type('label:项目名称','联合项目');await app.press('label:保存');
 await app.waitFor('text:新建课件任务');
 expect(input).toEqual({name:'联合项目',source:'local',folders});
});

test('account settings display the signed-in education profile',async()=>{
 let signedOut=false,balanceUnavailable=false;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,auth:{...authenticated,profile:{...authenticated.profile,userName:'林老师',tenantName:'示例学校'}}}},
  ['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/billing/balance']:()=>balanceUnavailable
    ?{status:503,body:{error:'余额暂时不可用'}}
    :{body:{balancePoints:-1.25,asOf:'2026-12-07T00:00:00Z'}},
  ['POST '+base+'/api/auth/logout']:()=>{signedOut=true;return {body:{status:'signedOut'}};},
  ['POST '+base+'/api/auth/start']:{body:{status:'signedOut',message:'请刷新二维码'}},
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:账户');
 await app.waitFor('text:林老师');await app.waitFor('text:示例学校');await app.waitFor('text:管理员');await app.waitFor('text:教育版');await app.waitFor('label:退出登录');
 await app.waitFor('text:-1.25 积分');
 balanceUnavailable=true;
 await app.press('label:刷新余额');
 await app.waitUntil(()=>app.texts().some(text=>text.startsWith('查询失败 · 上次更新')));
 expect(app.shows('text:-1.25 积分')).toBe(true);
 await app.press('label:退出登录');await app.waitFor('id:auth-gate');expect(signedOut).toBe(true);
 expect(app.shows('id:settings-content')).toBe(false);
 await app.waitUntil(()=>app.requests().some(request=>request.url.endsWith('/api/auth/start')));
});

test('settings migration searches archived projects and restores them from Settings',async()=>{
 const other={...project,name:'已归档备课',path:'/isolated/archived'};
 const sidebar={showArchived:false,projects:{[other.path]:{archived:true}},sessions:{}};
 let write:any;
 const app=await open('./App.tsx',{width:1320,height:960,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,projects:[project,other],sessionSidebar:sidebar}},
  ['POST '+base+'/api/session/sidebar']:request=>{
   write=JSON.parse(request.body??'{}');
   return {body:{...sidebar,projects:{[other.path]:{archived:false,pinned:write.key==='pinned'}}}};
  },
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:项目设置');
 await app.waitFor('text:已归档备课');
 await app.type('label:搜索项目','已归档备课');
 await app.waitFor('text:验证项目',{state:'gone'});
 await app.press('label:恢复项目');
 await app.waitUntil(()=>!!write);
 expect(write).toEqual({projectPath:other.path,key:'archived',value:false});
 await app.press('label:置顶项目');
 await app.waitFor('label:取消置顶');
 expect(write).toEqual({projectPath:other.path,key:'pinned',value:true});
 await app.press('label:清除搜索');await app.waitFor('text:验证项目');
});

test('settings migration scans and imports selected history into a project',async()=>{
 let sent:any;
 const app=await open('./App.tsx',{width:1320,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},
  ['POST '+base+'/api/import/sessions/scan']:{body:{sessions:[
   {id:'test-1',source:'pi',title:'旧备课记录',updatedAt:'2026-11-01',messageCount:3},
   {id:'test-2',source:'codex',title:'其他记录',updatedAt:'2026-11-01',messageCount:5},
  ]}},
  ['POST '+base+'/api/import/session']:request=>{sent=JSON.parse(request.body??'{}');return {body:{sessionId:'copied',imported:true}};},
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:导入');
 await app.press('label:扫描本机会话');await app.press('label:选择 旧备课记录');await app.press('label:导入所选会话（1）');
 await app.waitFor('text:已导入 1 个，跳过 0 个，失败 0 个');
 expect(sent).toEqual({candidateId:'test-1',projectPath:project.path});
 await app.press('label:导入模型配置');await app.waitFor('label:扫描本机配置');
});

test('settings migration records a new shortcut from the keyboard',async()=>{
 let keybindings:any;
 const app=await open('./App.tsx',{platform:'linux',width:1320,height:960,network:{
  [base+'/api/bootstrap']:()=>({body:{...bootstrap,settings:{...bootstrap.settings,keybindings}}}),
  ['POST '+base+'/api/rpc']:request=>{
   const {method,params}=JSON.parse(request.body??'{}');
   if(method==='settings.set')keybindings=params.keybindings;
   return {body:{}};
  },
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:快捷键');
 await app.press('label:更改“切换侧边栏”快捷键');
 await app.waitFor('label:快捷键组合');
 await app.keyboard.press('mod+k');
 await app.waitFor('text:已分配给“搜索”。');
 expect(keybindings).toBe(undefined);
 await app.keyboard.press('escape');
 await app.waitFor('label:快捷键组合',{state:'gone'});
 await app.press('label:更改“切换侧边栏”快捷键');
 await app.keyboard.press('mod+shift+y');
 await app.waitUntil(()=>!!keybindings);
 expect(keybindings.toggleSidebar).toBe('Mod+Shift+Y');
 await app.waitFor('label:快捷键组合',{state:'gone'});
});

test('settings migration connects proxy testing, command shell and version checks',async()=>{
 const networkProxy={mode:'custom',url:'http://127.0.0.1:7890/'};
 const shell={id:'bash',label:'Bash',dialect:'posix',available:true,isDefault:true};
 let tested:any;
 const app=await open('./App.tsx',{width:1320,height:960,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,settings:{...bootstrap.settings,networkProxy}}},
  ['POST '+base+'/api/settings/proxy-test']:request=>{tested=JSON.parse(request.body??'{}');return {body:{ok:true}};},
  ['POST '+base+'/api/rpc']:request=>({body:JSON.parse(request.body??'{}').method==='commandShells.list'?{configuredId:shell.id,effective:shell,choices:[shell],fallback:false}:{}}),
 }});
 await app.waitFor('label:设置');await app.press('label:设置');
 await app.waitFor('label:代理 URL');await app.press('label:测试');
 await app.waitFor('text:已连接');expect(tested).toEqual({networkProxy:{mode:'custom',url:'http://127.0.0.1:7890'}});
 await app.press('label:AI 偏好');await app.waitFor('label:命令 Shell');await app.waitFor('text:Bash');
 await app.press('label:关于');await app.press('label:检查更新');await app.waitFor('text:此安装未启用应用内更新');
});

test('creating a project from a conversation opens its empty home',async()=>{
 const createdProject={id:2,name:'新项目',path:'/isolated/new'};let createdTask:any,created=false;
 const network:any={
  [base+'/api/bootstrap']:()=>({body:created?{...bootstrap,projects:[project,createdProject],workspace:{path:createdProject.path}}:bootstrap}),['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[{id:'1:0',role:'assistant',text:'旧会话内容'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  ['POST '+base+'/api/project/create']:()=>{created=true;return {body:{project:createdProject}};},
  ['POST '+base+'/api/session/create']:(request:any)=>{createdTask=JSON.parse(request.body??'{}');return {body:{session:{...session,projectPath:createdProject.path}}};},
 };
 const app=await open('./App.tsx',{width:1440,height:960,network});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.waitFor('text:旧会话内容');
 await app.press('label:新建项目');await app.press('label:空项目');await app.type('label:项目名称','新项目');await app.press('label:保存');
 await app.waitFor('id:home-hero');await app.waitFor('text:旧会话内容',{state:'gone'});
 await app.press('label:＋ 新建任务');await app.press('label:创建任务');await app.waitUntil(()=>!!createdTask);expect(createdTask.projectPath).toBe(createdProject.path);expect(createdTask.taskType).toBe('plain');
});

test('new task defaults to the restored active workspace',async()=>{
 const current={id:2,name:'当前项目',path:'/isolated/current'};let created:any;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,projects:[project,current],workspace:{path:current.path}}},
  ['POST '+base+'/api/session/create']:request=>{created=JSON.parse(request.body??'{}');return {body:{session:{...session,projectPath:current.path}}};},
  ['POST '+base+'/api/rpc']:{body:{}},[base+'/api/chat/state?id=native-session']:{body:{entries:[],busy:false,model:{mode:'managed',modelId:'real'},editor:{}}},
 }});
 await app.waitFor('id:home-hero');await app.press('label:＋ 新建任务');await app.press('label:创建任务');await app.waitUntil(()=>!!created);
 expect(created.projectPath).toBe(current.path);
});

test('a delayed bootstrap cannot undo a later workspace selection',async()=>{
 const otherProject={id:2,name:'另一项目',path:'/isolated/other'},other={...session,id:'other-session',title:'另一任务',projectPath:otherProject.path};let loads=0,created:any;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:()=>{loads++;return {delay:loads===2?3000:0,body:{...bootstrap,projects:[loads>=2?{...project,name:'刷新完成'}:project,otherProject],sessions:[session,other]}};},
  ['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+other.id]:{body:{session:other,entries:[{id:'1:0',role:'assistant',text:'另一项目内容'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  ['POST '+base+'/api/session/create']:request=>{created=JSON.parse(request.body??'{}');return {body:{session:{...session,id:'created',projectPath:created.projectPath}}};},
 }});
 await app.waitFor('label:八页正文课件');await app.waitUntil(()=>loads===2,{timeout:16000});
 await app.press('label:另一任务');await app.waitFor('text:另一项目内容');await app.waitFor('label:项目 刷新完成');await app.press('label:＋ 新建任务');await app.press('label:创建任务');await app.waitUntil(()=>!!created);
 expect(created.projectPath).toBe(otherProject.path);
});

test('project new task button opens the courseware form in that project',async()=>{
 const other={id:2,name:'另一项目',path:'/isolated/other'},next={...session,id:'other-new',projectPath:other.path};let created:any;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,projects:[project,other]}},['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/session/create']:request=>{created=JSON.parse(request.body??'{}');return {body:{session:next}};},
  [base+'/api/chat/state?id='+next.id]:{body:{session:next,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:在 另一项目 新建任务');await app.press('label:在 另一项目 新建任务');await app.waitFor('text:新建课件任务');expect(created).toBe(undefined);
 await app.press('label:创建任务');await app.waitFor('label:消息');
 expect(created.projectPath).toBe(other.path);expect(created.taskType).toBe('plain');
});

test('repeated new task shortcuts keep one form and preserve the entered requirements',async()=>{
 const next={...session,id:'new-session'};let created=0;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessions:[]}},['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/session/create']:()=>{created++;return {delay:1500,body:{session:next}};},
  [base+'/api/chat/state?id='+next.id]:{body:{session:next,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:＋ 新建任务');await app.press('label:＋ 新建任务');await app.type('label:课件需求','一次创建');
 await app.keyboard.press('ctrl+n');expect(app.value('label:课件需求')).toBe('一次创建');expect(created).toBe(0);
 await app.press('label:创建任务');await app.waitFor('label:消息');expect(created).toBe(1);
});

test('opening another task supersedes an in-flight new session',async()=>{
 const other={...session,id:'other-session',title:'另一个任务'},next={...session,id:'new-session'};const calls:any[]=[];let creation:any;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessions:[other]}},
  ['POST '+base+'/api/rpc']:request=>{calls.push(JSON.parse(request.body??'{}'));return {body:{}};},
  ['POST '+base+'/api/session/create']:request=>{creation=JSON.parse(request.body??'{}');return {delay:1500,body:{session:next}};},
  [base+'/api/chat/state?id='+other.id]:{body:{session:other,entries:[{id:'1:0',role:'assistant',text:'选中的任务'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:新任务需求');await app.type('label:新任务需求','/new');await app.keyboard.press('escape');await app.press('label:发送');await app.waitUntil(()=>!!creation);await app.press('label:另一个任务');await app.waitFor('text:选中的任务');await app.waitFor('label:八页正文课件');
 expect(creation.activateWorkspace).toBe(false);expect(calls.filter(call=>call.method==='courseware.task.get').some(call=>call.params.sessionId===next.id)).toBe(false);
});

test('new task after another selection supersedes the earlier in-flight creation',async()=>{
 const other={...session,id:'other-session',title:'另一个任务',updatedAt:'2025-01-01T00:00:00Z'},next={...session,id:'new-session',messageCount:0,updatedAt:'2025-01-02T00:00:00Z'};let created=0;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,sessions:[other]}},['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/session/create']:()=>{created++;return {delay:1500,body:{session:next}};},
  [base+'/api/chat/state?id='+other.id]:{body:{session:other,entries:[{id:'1:0',role:'assistant',text:'选中的任务'}],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/chat/state?id='+next.id]:{body:{session:next,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:新任务需求');await app.type('label:新任务需求','/new');await app.keyboard.press('escape');await app.press('label:发送');await app.waitUntil(()=>created===1);await app.press('label:另一个任务');await app.waitFor('label:消息');
 await app.type('label:消息','/new');await app.keyboard.press('escape');await app.press('label:发送');
 await app.waitFor('label:消息');await app.waitFor('text:选中的任务',{state:'gone'});expect(created).toBe(1);
});

test('new native task keeps body quota separate from interaction pages',async()=>{
  let created:any;
  const provider={id:'deckwise-managed',name:'DeckWise AI',type:'managed',enabled:true,hasOauth:true,defaultModelId:'teaching-fast',models:[{id:'teaching-fast'},{id:'teaching-pro',alias:'教学模型'}]};
  const app=await open('./App.tsx',{width:1440,height:960,network:{
    [base+'/api/bootstrap']:{body:{...bootstrap,providers:[provider]}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
    ['POST '+base+'/api/session/create']:request=>{created=JSON.parse(request.body??'{}');return {body:{session}};},
    ['POST '+base+'/api/rpc']:{body:{}},
    [base+'/api/chat/state?id=native-session']:{body:{entries:[],busy:false,failure:null,model:{mode:'managed',modelId:'real'},editor:{}}},
  }});
  await app.waitFor('id:home-hero');await app.press('label:＋ 新建任务');
  expect(app.value('label:正文页数（Quiz 和互动另外增加）')).toBe('');
  await app.type('label:课件需求','保留创建时填写的需求');
  await app.press('label:场景式课件生成');await app.press('label:任务与模型设置');await app.press('label:模型服务商');
  await app.press('text:DeckWise AI');await app.press('label:模型');await app.press('text:教学模型');
  await app.press('label:创建任务');await app.waitUntil(()=>!!created);
  expect(created.educationContext.bodyPageLimit).toBe(undefined);
  expect(created.taskType).toBe('scene');
  expect(created.providerId).toBe(provider.id);
  expect(created.modelId).toBe('teaching-pro');
  expect(created.creation.brief).toBe('保留创建时填写的需求');
});

test('task types stay visible and teaching requirements show the creation details',async()=>{
 const plain={...session,taskType:'plain',title:'一个标题很长的普通课件任务，用来验证标签在右侧依然可见'};
 const scene={...session,id:'scene',taskType:'scene',title:'影子的故事'};
 const imported={...session,id:'import',taskType:'import',title:'导入的旧课件'};
 let approved=false;
 const app=await open('./App.tsx',{width:1440,height:1000,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,settings:{theme:'dark'},sessions:[plain,scene,imported]}},
  [base+'/api/chat/state?id='+scene.id]:{body:{session:scene,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id='+scene.id]:()=>({body:{task:{taskType:'scene',storyFirst:true,educationContext:{
   schoolStage:'primary',grade:'三年级',subject:'other',customSubjectName:'科学实验',bodyPageLimit:6,
   textbookVersion:'教科版',chapter:'光和影',lessonType:'探究课',visualStyle:'纸质剪影',
  },creation:{mode:'story',brief:'在操场上观察影子的变化。',usesDefaultModel:true,modelId:'teaching-pro'}},
   plan:approved?{sha256:'plan',approvedSha256:'plan',title:'光和影',pages:[{pageId:'cover',title:'封面',visibleText:[]}]}:undefined,
  }}),
  [base+'/api/chat/state?id='+imported.id]:{body:{session:imported,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id='+imported.id]:{body:{task:{taskType:'import',imported:true,sourcePath:'/isolated/project/示例课件.pptx'}}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/scene']:{body:[]},
 }});
 await app.waitFor('text:PM');await app.waitFor('label:场景');await app.waitFor('label:导入');
 await app.press('label:影子的故事');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.waitFor('text:先设计教学故事');
 for(const value of ['验证项目','使用默认模型 · teaching-pro','在操场上观察影子的变化。','小学','科学实验','6 页','教科版','光和影','探究课','纸质剪影'])await app.waitFor('text:'+value);
 await app.screenshot('.tools/results/task-teaching-requirements.png');
 await app.press('label:编辑教学要求');await app.waitFor('label:正文页数（互动和 Quiz 额外增加）');
 await app.press('label:取消');approved=true;
 await app.waitFor('id:scene-preview-workspace',{timeout:15000});await app.press('label:教学要求');
 await app.waitFor('text:先设计教学故事');expect(app.shows('label:编辑教学要求')).toBe(false);
 await app.press('label:关闭');await app.press('label:导入的旧课件');
 if(app.shows('label:展开工作面板'))await app.press('label:展开工作面板');
 await app.press('label:课件规划');
 await app.waitFor('text:导入现有 PPT');await app.waitFor('text:示例课件.pptx');
 expect(app.shows('label:编辑教学要求')).toBe(false);
},60000);

test('every native page is reachable, including teaching controls',async()=>{
 const generic={tasks:[],servers:[],skills:[],plugins:[],subagents:[],pulls:[],entries:[],projects:[],commands:[],tools:[]};
 const app=await open('./App.tsx',{width:1440,height:1100,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/editor/close']:{body:{closed:true}},['POST '+base+'/api/rpc']:{body:generic},[base+'/api/chat/state?id=native-session']:{body:{entries:[],busy:false,model:{mode:'managed',modelId:'real'},session,editor:{}}},
  [base+'/api/workflow?id=native-session']:{body:{task:{taskType:'import',imported:true,educationContext:{bodyPageLimit:8}}}},
  ['POST '+base+'/api/fs/list']:{body:{entries:[]}},['POST '+base+'/api/plugins']:{body:generic},['POST '+base+'/api/market']:{body:{entries:[]}},
  ['POST '+base+'/api/teaching']:request=>{const input=JSON.parse(request.body??'{}');return {body:input.action==='context'?{project:{pages:[],source:{revision:'s1'},teachingRevision:'t1'}}:{narrationReady:true,audioReady:true,teachingReady:true}};},
  ['POST '+base+'/api/canvas']:{body:{projectId:'canvas:native-session',revision:null,document:null}},['POST '+base+'/api/team']:{body:{projects:[]}},['POST '+base+'/api/review']:{body:{diff:''}},['POST '+base+'/api/pulls']:{body:{pulls:[]}},
 }});
 await app.waitFor('id:home-hero');await app.press('label:八页正文课件');await app.waitFor('text:DeckWise AI · real');await app.press('label:展开工作面板');
 await app.press('label:课件规划');
 for(const label of ['教学故事','教学讲稿'])expect(app.shows('label:'+label)).toBe(false);
 for(const label of ['课件概览','教学与讲解','Quiz 与互动'])expect(app.shows('label:'+label)).toBe(false);
 expect(app.shows('label:课堂编辑')).toBe(false);
 for(const label of ['文件','变更审阅','教学团队','媒体画布','SVG 编辑']){await app.press('label:添加工具');await app.press('label:'+label);}
 await app.press('label:关闭工作面板');await app.press('label:Pull Requests');await app.press('label:定时任务');await app.press('label:设置');
 for(const label of ['通用','AI 偏好','快捷键','模型与服务商','导入','项目设置','账户','关于','插件','Skills','MCP','子 Agent','Skill 市场','MCP 市场','插件启动器','插件市场'])await app.press('label:'+label);
 expect(app.requests().some(request=>request.url.endsWith('/api/classroom'))).toBe(false);
});

test('closing a tool tab returns to the persistent courseware workspace',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id='+session.id]:{body:{}},['POST '+base+'/api/fs/list']:{body:{entries:[]}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.press('label:展开工作面板');await app.press('label:添加工具');await app.press('label:文件');
 await app.press('label:关闭 文件');await app.waitFor('label:切换到 课件工作区');expect(app.shows('label:关闭 课件工作区')).toBe(false);
});

test('work panel shortcut toggles while typing and is ignored in settings',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id='+session.id]:{body:{}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.type('label:消息','保留草稿');
 await app.keyboard.press('mod+j');await app.waitFor('label:关闭工作面板');await app.keyboard.press('mod+j');await app.waitFor('label:展开工作面板');expect(app.value('label:消息')).toBe('保留草稿');
 await app.press('label:设置');await app.keyboard.press('mod+j');await app.waitFor('label:通用');await app.press('label:返回对话');await app.waitFor('label:展开工作面板');
});

test('only one work panel toggle is shown in each panel state',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:{[base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},[base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}}}});
 await app.waitFor('id:project-navigation >> label:八页正文课件');await app.press('id:project-navigation >> label:八页正文课件');await app.waitFor('label:消息');
 expect(app.count('label:展开工作面板')).toBe(1);expect(app.count('label:关闭工作面板')).toBe(0);
 await app.press('label:展开工作面板');await app.waitFor('label:关闭工作面板');expect(app.count('label:展开工作面板')).toBe(0);expect(app.count('label:关闭工作面板')).toBe(1);
 await app.press('label:最大化工作面板');await app.waitFor('label:还原工作面板');expect(app.count('label:关闭工作面板')).toBe(1);expect(app.count('label:展开工作面板')).toBe(0);await app.press('label:还原工作面板');await app.waitFor('label:最大化工作面板');
 await app.press('label:关闭工作面板');await app.waitFor('label:展开工作面板');expect(app.count('label:展开工作面板')).toBe(1);expect(app.count('label:关闭工作面板')).toBe(0);
});

test('sidebar shortcut toggles navigation while preserving the composer draft',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.type('label:消息','草稿');
 await app.keyboard.press('mod+b');await app.waitFor('label:展开导航');expect(app.value('label:消息')).toBe('草稿');
 await app.keyboard.press('mod+b');await app.waitFor('label:展开导航',{state:'gone'});await app.waitFor('label:八页正文课件');
});

test('search and settings shortcuts work while composing',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.type('label:消息','草稿');
 await app.keyboard.press('mod+k');await app.waitFor('label:关闭搜索');await app.press('label:关闭搜索');await app.keyboard.press('mod+shift+p');await app.waitFor('label:关闭搜索');await app.press('label:关闭搜索');await app.type('label:消息','继续');
 await app.keyboard.press('mod+,');await app.waitFor('label:返回对话');await app.press('label:返回对话');await app.waitFor('label:消息');expect(app.value('label:消息')).toBe('草稿继续');
});

test('global search executes the selected project command from the keyboard',async()=>{
 let invoked:any;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},
  ['POST '+base+'/api/composer/skills']:{body:{commands:[{id:'plugin.note',name:'查找笔记'}]}},
  ['POST '+base+'/api/rpc']:{body:{hits:[]}},
  ['POST '+base+'/api/plugins']:request=>{invoked=JSON.parse(request.body??'{}');return {body:{}};},
 }});
 await app.waitFor('label:搜索');await app.keyboard.press('mod+k');await app.waitFor('label:搜索对话内容');
 await app.type('label:搜索对话内容','查找笔记');await app.waitFor('label:查找笔记');
 await app.keyboard.press('up');await app.keyboard.press('enter');
 await app.waitUntil(()=>!!invoked);
 expect(invoked).toEqual({action:'command',id:'plugin.note',projectPath:project.path});
 await app.waitFor('label:关闭搜索',{state:'gone'});
});

test('first-run checklist uses the saved dismissal and hides setup for the managed provider',async()=>{
 let dismissed=false;
 const onboarding={showChecklist:true,steps:[{id:'provider',title:'Provider',done:false,action:'settings.providers'},{id:'secret',title:'Key',done:false,action:'settings.providers'},{id:'prompt',title:'Prompt',done:false,action:'chat.focus'}]};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:()=>({body:{...bootstrap,sessions:[],providers:[{id:'deckwise-managed',name:'DeckWise AI',enabled:true,models:[{id:'managed'}]}],onboarding:{...onboarding,showChecklist:!dismissed}}}),
  ['POST '+base+'/api/rpc']:request=>{const {method,params}=JSON.parse(request.body??'{}');if(method==='settings.set')dismissed=params.onboardingDismissed===true;return {body:{}};},
 }});
 await app.waitFor('id:onboarding-checklist');expect(app.shows('label:添加 AI 模型服务')).toBe(false);
 expect(app.shows('label:保存 API 密钥')).toBe(false);await app.press('label:发送第一条消息');
 await app.keyboard.press('a');expect(app.value('label:新任务需求')).toBe('a');
 await app.press('label:关闭开始使用');await app.waitFor('id:onboarding-checklist',{state:'gone'});
 expect(dismissed).toBe(true);
});

test('shortcut settings list the navigation and work panel bindings',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:{[base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}}}});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:快捷键');
 await app.waitFor('text:切换导航栏');await app.waitFor('text:Ctrl/Cmd+B');await app.waitFor('text:切换侧边面板');await app.waitFor('text:Ctrl/Cmd+J');
});

test('shortcut settings show the modified enter binding when enter inserts a newline',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:{[base+'/api/bootstrap']:{body:{...bootstrap,settings:{...bootstrap.settings,enterToSend:false}}},['POST '+base+'/api/rpc']:{body:{}}}});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:快捷键');
 await app.waitFor('text:Ctrl/Cmd+Enter');
});

test('leaving a maximized work panel restores chat on return',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id='+session.id]:{body:{}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.press('label:展开工作面板');await app.press('label:最大化工作面板');
 await app.keyboard.press('mod+,');await app.waitFor('label:返回对话');await app.press('label:返回对话');await app.waitFor('label:消息');await app.waitFor('label:最大化工作面板');
});

test('closing an active work panel tab selects its right neighbor',async()=>{
 const app=await open('./App.tsx',{width:1440,height:900,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id='+session.id]:{body:{}},['POST '+base+'/api/fs/list']:{body:{entries:[]}},['POST '+base+'/api/canvas']:{body:{projectId:'canvas',revision:null,document:null}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.press('label:展开工作面板');
 await app.press('label:添加工具');await app.press('label:文件');await app.press('label:添加工具');await app.press('label:媒体画布');
 await app.press('label:切换到 文件');await app.press('label:关闭 文件');await app.waitFor('label:刷新画布');
});

test('choosing an open tool removes the temporary work panel tab',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id='+session.id]:{body:{}},['POST '+base+'/api/fs/list']:{body:{entries:[]}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.press('label:展开工作面板');
 await app.press('label:添加工具');await app.press('label:文件');await app.waitFor('text:选择文件查看或编辑');
 await app.press('label:添加工具');await app.press('label:文件');await app.waitFor('text:选择文件查看或编辑');await app.waitFor('label:关闭 新工具',{state:'gone'});
 await app.press('label:添加工具');await app.press('label:切换到 文件');await app.waitFor('label:关闭 新工具');await app.press('label:切换到 新工具');await app.press('label:文件');await app.waitFor('label:关闭 新工具',{state:'gone'});
});

test('each add tool action creates an independent launcher tab',async()=>{
 const app=await open('./App.tsx',{width:1440,height:900,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id='+session.id]:{body:{}},['POST '+base+'/api/fs/list']:{body:{entries:[]}},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.press('label:展开工作面板');
 await app.press('label:添加工具');await app.press('label:添加工具');await app.waitUntil(()=>app.count('label:关闭 新工具')===2);
 await app.press('label:文件');await app.waitFor('text:选择文件查看或编辑');expect(app.count('label:关闭 新工具')).toBe(1);
 await app.press('label:切换到 新工具');await app.press('label:文件');await app.waitFor('label:关闭 新工具',{state:'gone'});expect(app.count('label:关闭 文件')).toBe(1);
});

test('native generation page selects library images, inserts media mentions, and switches modes',async()=>{
 const saved:any[]=[], submitted:Record<string,any>={};
 const projectId='canvas:native-session';
 let canvas={projectId,revision:'r1',document:{version:1,projectId,revision:1,viewport:{x:0,y:0,zoom:1},drafts:[]}};
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8UZnKwMDAxMDAwMDAAAAWxQHa17gv5wAAAABJRU5ErkJggg==';
 const refs=[
  {kind:'image',assetId:'canvas-upload:image',revision:'image',label:'角色正面.png',byteLength:500,preview:image},
  {kind:'video',assetId:'canvas-upload:video',revision:'video',label:'动作示范.mp4',durationMs:2010,byteLength:1200},
  {kind:'audio',assetId:'canvas-upload:audio',revision:'audio',label:'配音.mp3',durationMs:3000,byteLength:700},
 ];
 const rear={...refs[0],assetId:'canvas-upload:rear',revision:'rear',label:'角色背面.png'};
 const importedPaths=['角色正面.png','动作示范.mp4','配音.mp3'];
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/rpc']:{body:{}},[base+'/api/chat/state?id=native-session']:{body:{entries:[],busy:false,model:{mode:'managed',modelId:'real'},session,editor:{}}},
  ['POST '+base+'/api/canvas/media']:req=>{
   const {action,args}=JSON.parse(req.body??'{}');
   if(action==='models')return {body:[{model:'seedream',supportsReferenceImage:true}]};
   if(action==='prepare')return {body:{intentId:args.intentId}};
   if(action==='quote')return {body:{quoteId:'image-offer',maxPoints:3}};
   if(action==='submitConfirmed'){submitted.image=args;return {body:{intentId:args.intentId,phase:'submitted'}};}
   return {body:[]};
  },
  ['POST '+base+'/api/canvas/video']:req=>{
   const {action,args}=JSON.parse(req.body??'{}');
   if(action==='models')return {body:[
    {model:'seedance-2-5',supportsMultimodalReference:true},
    {model:'mxapi-seedance2-5',supportsVideoEdit:true},
   ]};
   if(action==='list'&&submitted.video)return {body:[{state:'ready',key:submitted.video.key,title:'原视频'}]};
   if(action==='generatedReference')return {body:{assetId:'canvas-video:'+args.key,revision:'gw-source',label:'原视频',kind:'video'}};
   if(action==='reference')return {body:[...refs,rear].find(ref=>args.path.endsWith(ref.label))};
   if(action==='quote'){
    expect(args.referenceVideoSeconds).toBe(args.operation==='edit'?0:3);
    return {body:{maxPoints:25}};
   }
   if(action==='submit'){submitted[args.operation==='edit'?'videoEdit':'video']=args;return {body:{state:'submitted'}};}
   return {body:[]};
  },
  ['POST '+base+'/api/canvas/mxapi']:req=>{
   const {action,args}=JSON.parse(req.body??'{}');
   if(action==='models')return {body:{generation:['music-v5']}};
   if(action==='quote')return {body:{maxPoints:6}};
   if(action==='submit'){submitted.music=args;return {body:{state:'running'}};}
   return {body:[]};
  },
  ['POST '+base+'/api/composer/visual-settings']:req=>{
   const input=JSON.parse(req.body??'{}');
   if(input.action==='libraries')return {body:[{id:1,name:'角色设定',revision:3}]};
   if(input.action==='images')return {body:[{id:21,name:'主角',images:[{id:31,name:'角色正面.png'},{id:32,name:'角色背面.png'}]}]};
   if(input.action==='preview')return {body:{preview:image}};
   expect(input.selections).toEqual([{itemId:21,imageId:31},{itemId:21,imageId:32}]);
   return {body:{files:[refs[0],rear].map(({label})=>({path:'/scratch/'+label,name:label,kind:'image'}))}};
  },
  ['POST '+base+'/api/composer/pick/start']:{body:{requestId:'upload'}},
  ['POST '+base+'/api/composer/pick/status']:{body:{canceled:false,token:'upload'}},
  ['POST '+base+'/api/composer/import']:()=>({body:{files:importedPaths.map(name=>({path:'/scratch/'+name,name,kind:'file'}))}}),
  ['POST '+base+'/api/canvas']:req=>{
   const input=JSON.parse(req.body??'{}');
   if(input.action==='set'){saved.push(input.args.document.drafts.at(-1));canvas={...canvas,revision:'r2',document:input.args.document};}
   return {body:canvas};
  },
 }});
 await app.waitFor('id:home-hero');await app.press('label:八页正文课件');await app.waitFor('text:DeckWise AI · real');
 await app.press('label:打开画布');await app.waitFor('id:generation-page');await app.waitFor('text:seedream');
 await app.waitFor('label:上传参考图');await app.press('label:从视觉设定库选择');
 await app.press('label:选择设定图 角色正面.png');
 await app.press('label:选择设定图 角色背面.png');
 await app.waitFor('label:添加 2 张');await app.screenshot('.tools/results/native-generation-visual-settings.png');
 expect(app.shows('label:移除图片1')).toBe(false);
 await app.press('label:添加 2 张');
 await app.waitFor('label:移除图片2');await app.waitFor('text:2/4 张图片');
 await app.screenshot('.tools/results/native-generation-reference-images.png');
 await chooseCreativeType(app,'视频生成');await app.waitFor('text:seedance-2-5');
 await app.press('label:画面比例');await app.waitFor('text:当前网关只提供 720P。更新 LLM-HA 后，界面会按模型显示可选分辨率。');
 await app.keyboard.press('escape');await app.waitFor('label:720p',{state:'gone'});
 await app.press('label:上传参考素材');await app.waitFor('label:移除音频1');
 await app.type('label:生成提示词','让@');await app.waitFor('label:插入 @图片1');await app.press('label:插入 @图片1');
 await app.waitUntil(()=>app.value('label:生成提示词')==='让@图片1');
 await app.type('label:生成提示词',' 模仿@');await app.press('label:插入 @视频1');
 await app.type('label:生成提示词',' 的动作，配音参考@');await app.press('label:插入 @音频1');
 const desiredPrompt='让@图片1 模仿@视频1 的动作，配音参考@音频1';
 await app.waitUntil(()=>app.value('label:生成提示词')===desiredPrompt);
 await app.screenshot('.tools/results/native-generation-side-panel.png');
 await app.press('label:最大化工作面板');await app.waitFor('label:还原工作面板');
 await app.screenshot('.tools/results/native-generation.png');
 await app.press('label:生成');
 await app.waitUntil(()=>saved.length===1&&!!submitted.video&&app.enabled('label:创作类型'));
 expect(saved[0].prompt).toBe('让图片1 模仿视频1 的动作，配音参考音频1');
 expect(saved[0].references.map((item:any)=>item.assetId)).toEqual(refs.map(ref=>ref.assetId));
 await chooseCreativeType(app,'音乐生成');await app.waitFor('text:music-v5');
 expect(app.shows('label:从视觉设定库选择')).toBe(false);
 await app.press('label:纯音乐');await app.waitFor('label:歌词');
 await app.type('label:歌词','雨落下来');await app.type('label:生成提示词','柔和木琴');
 await app.screenshot('.tools/results/native-generation-music.png');
 await app.press('label:生成');await app.waitUntil(()=>!!submitted.music&&app.enabled('label:创作类型'));
 expect(submitted.music.lyrics).toBe('雨落下来');expect(submitted.music.tags).toBe('柔和木琴');expect(submitted.music.instrumental).toBe(false);
 await chooseCreativeType(app,'图片生成');await app.waitFor('label:移除图片1');
 await app.press('label:图片尺寸');
 await app.waitFor('text:此模型将按默认尺寸生成。网关提供尺寸选项后，可在这里设置比例和分辨率。');
 await app.keyboard.press('escape');await app.waitFor('text:此模型将按默认尺寸生成。网关提供尺寸选项后，可在这里设置比例和分辨率。',{state:'gone'});
 await app.type('label:生成提示词','保持角色造型，画一张课件封面');
 await app.press('label:生成');await app.wait(1500);await app.waitUntil(()=>!!submitted.image&&app.enabled('label:创作类型'));
 expect(saved[2].references.map((item:any)=>item.assetId)).toEqual([refs[0].assetId,rear.assetId]);
 expect(submitted.image.quoteId).toBe('image-offer');
 await chooseCreativeType(app,'视频生成');await app.waitFor('label:编辑视频');await app.press('label:编辑视频');
 await app.waitFor('text:mxapi-seedance2-5');
 expect(app.shows('label:视频时长')).toBe(false);
 await app.clear('label:生成提示词');await app.type('label:生成提示词','把原视频改成夜景');
 await app.press('label:生成');await app.waitUntil(()=>!!submitted.videoEdit);
 expect(submitted.videoEdit.operation).toBe('edit');
 expect(submitted.videoEdit.durationSeconds).toBe(30);
 expect(saved[3].references[0].assetId).toBe('canvas-video:'+submitted.video.key);
},60_000);

test('switching to a teaching story and back preserves the open PPT',async()=>{
 let continuation:any,opens=0;
 const story={revision:1,sha256:'abc',approvedSha256:'abc',bound:true,draft:{title:'故事标题',summary:'故事摘要',objectives:['学习目标'],setting:'故事背景',characters:[{name:'小熊',description:'主角'}],assumptions:[],beats:[{id:'b1',title:'第一幕',event:'走进森林',objective:'学习目标',activity:'讨论',assessment:{kind:'quiz',question:'森林里有什么？',referenceAnswer:'树木'}}]}};
 story.draft.beats.push(...Array.from({length:10},(_,index)=>({...story.draft.beats[0],id:'later-'+index,title:'后续教学环节 '+(index+1)})));
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/workflow?id=native-session']:{body:{task:{taskType:'scene',storyFirst:true,sourcePath:'lesson.pptx'},story}},
  [base+'/api/chat/state?id=native-session']:{body:{entries:[],busy:false,session,model:{mode:'managed',modelId:'real'},editor:{ready:true,connected:true,canSave:true}}},
  ['POST '+base+'/api/editor/open']:()=>{opens++;return {body:{url:'http://127.0.0.1:8795/module.html',nativeWebview:{available:false}}};},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/chat/input']:request=>{continuation=JSON.parse(request.body??'{}');return {body:{ok:true}};},
 }});
 await app.waitFor('id:home-hero');await app.press('label:八页正文课件');await app.press('label:展开工作面板');await app.press('label:课件编辑');
 await app.waitFor('id:office-toolbar >> label:教学故事');await app.waitUntil(()=>opens===1);
 await app.press('label:教学故事');await app.waitFor('text:故事摘要');
 expect(app.shows('text:走进森林')).toBe(true);expect(app.shows('text:学习目标')).toBe(false);
 await app.press('label:故事情境与角色');await app.waitFor('text:故事背景');expect(app.shows('text:小熊')).toBe(true);
 await app.press('label:教学设计');await app.waitFor('text:学习目标');expect(app.shows('text:走进森林')).toBe(false);
 expect(app.shows('text:Quiz · 结构化题目')).toBe(true);expect(app.shows('text:树木')).toBe(false);
 await app.press('label:参考答案 >> nth=0');await app.waitFor('text:树木');
 await app.screenshot('.tools/results/parity-audit-story-design.png');
 await app.press('label:故事内容');await app.waitFor('text:故事摘要');
 expect(app.shows('label:确认故事并继续')).toBe(false);expect(app.shows('label:改为直接生成')).toBe(false);
 await app.press('label:恢复当前阶段');await app.waitUntil(()=>!!continuation);expect(continuation.sessionId).toBe('native-session');
 await app.press('label:课件编辑');await app.waitFor('id:office-surface');expect(opens).toBe(1);
});

test('changed teaching audience must update the saved story before approval',async()=>{
 let continuation:any;
 const story={revision:1,sha256:'abc',approvedSha256:null,bound:false,educationContext:{grade:'三年级'},draft:{
  title:'保留的故事',summary:'故事摘要',objectives:['认识森林'],setting:'故事背景',characters:[],assumptions:[],
  beats:[{id:'b1',title:'第一幕',event:'走进森林',objective:'认识森林',activity:'讨论'}],
 }};
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/workflow?id=native-session']:{body:{task:{taskType:'scene',educationContext:{grade:'六年级'}},story}},
  [base+'/api/chat/state?id=native-session']:{body:{entries:[],busy:false,session,model:{mode:'managed',modelId:'real'},editor:{}}},
  ['POST '+base+'/api/chat/input']:request=>{continuation=JSON.parse(request.body??'{}');return {body:{ok:true}};},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.press('label:展开工作面板');
 await app.press('label:教学故事');await app.waitFor('text:保留的故事');
 expect(app.shows('label:确认故事并继续')).toBe(false);
 await app.press('label:按新教学要求更新故事');await app.waitUntil(()=>!!continuation);
 expect(continuation.text).toContain('保存后等待我确认');expect(continuation.sessionId).toBe('native-session');
 expect(app.requests().some(request=>request.body?.includes('courseware.story.decide'))).toBe(false);
});

test('closing inspection cancels a running saved PPTX check',async()=>{
 let cancel=false;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/workflow?id=native-session']:{body:{task:{sourcePath:'lesson.pptx'}}},
  [base+'/api/chat/state?id=native-session']:{body:{entries:[],busy:false,session,model:{mode:'managed',modelId:'real'},editor:{ready:true,connected:true,canSave:true}}},
  ['POST '+base+'/api/editor/open']:{body:{url:'http://127.0.0.1:8795/module.html',nativeWebview:{available:false}}},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/editor/inspect']:request=>{const input=JSON.parse(request.body??'{}');if(input.action==='cancel')cancel=input.checkId==='check-1';return {body:{checkId:'check-1',revision:0,status:'RUNNING'}};},
 }});
 await app.waitFor('id:home-hero');await app.press('label:八页正文课件');await app.press('label:展开工作面板');await app.press('label:课件编辑');
 await app.press('label:更多编辑操作');await app.chooseMenuItem('检查');await app.press('label:检查已保存课件');await app.waitFor('label:取消检查');
 await app.press('label:关闭检查');await app.waitUntil(()=>cancel);expect(app.shows('label:取消检查')).toBe(false);
});

test('scene courseware editor waits for the generated PPTX before opening WiseOffice',async()=>{
 let generated=false,opens=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/workflow?id='+session.id]:()=>({body:{task:{taskType:'scene',...(generated?{sourcePath:'scene.pptx'}:{})}}}),
  [base+'/api/chat/state?id='+session.id]:{body:{entries:[],busy:false,session,model:{mode:'managed',modelId:'real'},editor:{}}},
  ['POST '+base+'/api/editor/open']:()=>{opens++;return {body:{url:base+'/module.html',nativeWebview:{available:false}}};},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');await app.press('label:展开工作面板');
 await app.press('label:课件编辑');await app.waitFor('text:课件正在准备');
 expect(opens).toBe(0);
 await app.press('label:查看课件规划');await app.waitFor('id:courseware-workflow-scroll');
 await app.press('label:课件编辑');
 generated=true;
 await app.waitFor('id:office-surface');
 await app.waitUntil(()=>opens===1);
});

test('workflow status does not hide a saved courseware repair after generation',async()=>{
 const course={projectId:'course',teachingRevision:'teaching-1',source:{sha256:'a'.repeat(64)}};
 const completion={ready:false,issues:[{code:'NARRATION_MISSING',pageNumber:2,repairable:true}]};
 let continued:string|undefined;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/workflow?id='+session.id]:{body:{task:{taskType:'plain',generated:true,sourcePath:'lesson.pptx'}}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,model:{mode:'managed',modelId:'real'},editor:{},entries:[
   {id:'1:0',role:'user',text:'检查保存好的课件'},
   {id:'1:1',role:'toolResult',toolName:'courseware_narration_propose',text:JSON.stringify({savedPages:[
    {saved:true,pageNumber:1,pageId:'first',teachingRevision:course.teachingRevision},
    {saved:false,pageNumber:2,pageId:'second',teachingRevision:course.teachingRevision},
   ]})},
   {id:'2:0',role:'toolResult',toolName:'courseware_media_context',text:JSON.stringify({projectId:course.projectId,
    teachingRevision:course.teachingRevision,sourceSha256:course.source.sha256,completion})},
   {id:'3:0',role:'toolResult',toolName:'courseware_workflow_get',text:'{}'},
   {id:'4:0',role:'toolResult',toolName:'courseware_narration_context',text:'{"pageCount":3}'},
  ]}},
  ['POST '+base+'/api/teaching']:{body:{project:course}},
  ['POST '+base+'/api/chat/input']:request=>{continued=JSON.parse(request.body??'{}').text;return {body:{ok:true}};},
 }});
 await app.waitFor('label:八页正文课件');await app.press('label:八页正文课件');
 await app.waitFor('text:本轮已保存第 1 页讲解');
 await app.waitFor('label:第 2 页 · 补齐讲解');
 await app.press('label:第 2 页 · 补齐讲解');
 await app.waitUntil(()=>!!continued);
 expect(continued).toContain('第 2 页 · 补齐讲解');
});

test('creative image opens a single preview that stays open through refresh',async()=>{
 const id='creative-session',key='b2a019d7-27c1-4235-8207-e5319917487b';
 const prompt='一张雪景照片';
 const dataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8UZnKwMDAxMDAwMDAAAAWxQHa17gv5wAAAABJRU5ErkJggg==';
 let polls=0,loads=0;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:bootstrap},
  ['POST '+base+'/api/creative']:request=>{
   const {action}=JSON.parse(request.body??'{}');
   if(action==='list')return {body:{sessions:[{id,title:'图片预览',team:null}]}};
   if(action==='state'){
    polls++;
    return {body:{busy:false,rounds:[{seq:1,request:key,input:{text:prompt,mode:'image'},order:{kind:'image',submitted:true}}],entries:[]}};
   }
   if(action==='image-jobs')return {body:[{intentId:key,phase:'submitted',asset:{mimeType:'image/png'}}]};
   if(action==='thumbnail')return {body:{dataUrl}};
   return {body:{}};
  },
  ['POST '+base+'/api/canvas/media']:request=>{
   if(JSON.parse(request.body??'{}').action==='preview'){loads++;return {body:{dataUrl}};}
   return {body:[{model:'seedream'}]};
  },
  ['POST '+base+'/api/canvas/video']:{body:[]},
  ['POST '+base+'/api/canvas/mxapi']:{body:[]},
 }});
 await app.waitFor('label:创作');await app.press('label:创作');
 await app.waitFor('label:放大图片');await app.press('label:放大图片');
 await app.waitFor('id:canvas-media-preview');
 const opened=polls;
 await app.waitUntil(()=>polls>=opened+2,{timeout:10000});
 expect(loads).toBe(1);
 expect(app.count('id:canvas-media-preview')).toBe(1);
 expect(app.shows('id:canvas-media-preview >> text:'+prompt)).toBe(false);
 await app.screenshot('.tools/results/creative-image-preview.png');
 await app.keyboard.press('escape');
 await app.waitFor('id:canvas-media-preview',{state:'gone'});
 const closed=polls;
 await app.waitUntil(()=>polls>closed);
 expect(app.shows('id:canvas-media-preview')).toBe(false);
 await app.press('label:放大图片');await app.waitFor('id:canvas-media-preview');
 await app.press('label:关闭预览');await app.waitFor('id:canvas-media-preview',{state:'gone'});
 await app.press('label:放大图片');await app.waitFor('id:canvas-media-preview');
 await app.press('id:canvas-preview-backdrop',{position:{x:8,y:100}});
 await app.waitFor('id:canvas-media-preview',{state:'gone'});
});

test('creative workspace sends a follow-up without selecting or reuploading the previous image',async()=>{
 const id='creative-session', first='b2a019d7-27c1-4235-8207-e5319917487b';
 let created=0;
 const longModelName='GPT Image Sunburst 2.6 Flare · 高清长文本与多语言课程海报专业版 Enterprise Image Studio';
 const otherModelName='GPT Image 2.5';
 const rounds=[{seq:1,request:first,input:{text:'生成一张小花海报',mode:'image'},order:{key:first,kind:'image'}}];
 const sent:any[]=[];
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,settings:{...bootstrap.settings,theme:'system'}}},
  ['POST '+base+'/api/creative']:request=>{
   const input=JSON.parse(request.body??'{}');
   switch(input.action){
    case 'list':return {body:{sessions:created?[{id,title:'小花海报',team:null}]:[]}};
    case 'create':created++;return {body:{id}};
    case 'state':return {body:{rounds:[...rounds].reverse(),entries:[],busy:false,draft:null}};
    case 'image-jobs':return {body:[{intentId:first,phase:'submitted',task:{state:'ready'}}]};
    case 'thumbnail':return {body:{dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8UZnKwMDAxMDAwMDAAAAWxQHa17gv5wAAAABJRU5ErkJggg=='}};
    case 'send':sent.push(input);rounds.push({seq:rounds.length+1,request:input.requestId,input:{text:input.text,mode:input.mode},order:{key:input.requestId,kind:input.text.includes('视频')?'video':'image'}});return {body:{}};
    default:return {body:{}};
   }
  },
  ['POST '+base+'/api/canvas/media']:{body:[
   {model:'seedream',displayName:'即梦 5.0 Flash',supportsReferenceImage:true},
   {model:'scene-sunburst',displayName:longModelName,supportsReferenceImage:true},
   {model:'gpt-image-2.5',displayName:otherModelName,supportsReferenceImage:true},
   ...['即梦 5.0 Pro','即梦 5.5','即梦 4.0','GPT Image 2','GPT Image 2.6','GPT Image Sunburst 2.5 Flare',
    ...Array.from({length:12},(_,index)=>'图片模型 '+(index+1)),'Nano 2.1'].map((displayName,index)=>({model:'extra-'+index,displayName})),
  ]},
  ['POST '+base+'/api/canvas/video']:request=>({body:JSON.parse(request.body??'{}').action==='models'?[{model:'seedance-2-5',displayName:'Seedance 视频'}]:[]}),
  ['POST '+base+'/api/canvas/mxapi']:request=>({body:JSON.parse(request.body??'{}').action==='models'?{generation:['music-v5'],displayNames:{'music-v5':'Suno 音乐'}}:[]}),
 }});
 await app.setColorScheme('light');
 await app.waitFor('label:创作');await app.press('label:创作');
 await app.waitFor('id:creative-chat');await app.waitFor('text:生成一张小花海报');
 await app.waitFor('text:已完成');
 expect(app.shows('id:image-generation-activity')).toBe(false);
 await app.waitFor('label:生成模型');
 await app.press('label:创作类型');
 expect(app.shows('label:智能创作')).toBe(false);
 await app.press('label:视频生成');await app.waitFor('label:视频时长');await app.waitFor('text:Seedance 视频');await app.waitFor('label:生成');
 await chooseCreativeType(app,'音乐生成');await app.waitFor('label:纯音乐');await app.waitFor('text:Suno 音乐');
 expect(app.shows('label:视频时长')).toBe(false);
 await chooseCreativeType(app,'图片生成');await app.waitFor('label:生成模型');
 expect(app.shows('label:纯音乐')).toBe(false);
 await app.press('label:生成模型');
 await app.waitFor('label:'+longModelName);
 const longRow=app.layout('label:'+longModelName)!;
 const nextRow=app.layout('label:'+otherModelName)!;
 expect(longRow.width).toBeGreaterThan(300);
 expect(longRow.height).toBeGreaterThan(nextRow.height);
 expect(longRow.y+longRow.height).toBeLessThanOrEqual(nextRow.y+1);
 await app.press('label:'+longModelName);
 await app.waitFor('text:'+longModelName);
 await app.setColorScheme('dark');
 await app.setViewport(700,730);
 expect(app.layout('label:生成')?.clipped).toBe(false);
 expect(app.layout('text:'+longModelName)?.clipped).toBe(false);
 await app.press('label:生成模型');
 await app.waitFor('label:'+longModelName);
 const narrowRow=app.layout('label:'+longModelName)!;
 expect(narrowRow.x+narrowRow.width).toBeLessThanOrEqual(700);
 expect(narrowRow.clipped).toBe(false);
 await app.scroll('label:'+longModelName,800);
 await app.waitUntil(()=>app.layout('label:Nano 2.1')?.clipped===false);
 await app.keyboard.press('escape');
 await app.waitFor('label:'+longModelName,{state:'gone'});
 await app.setViewport(1200,800);
 const followUp='把背景改蓝，小花改红';
 await app.type('label:生成提示词',followUp);
 await app.press('label:生成');
 await app.waitFor('text:把背景改蓝，小花改红');
 expect(sent.length).toBe(1);
 expect(sent[0].mode).toBe('image');
 expect(sent[0].model).toBe('scene-sunburst');
 expect(sent[0].natural).toBe(true);
 expect(sent[0].source).toBe(undefined);
 expect(sent[0].references).toEqual([]);
 expect(created).toBe(1);
 await app.type('label:生成提示词','把第一版做成五秒视频');
 await app.press('label:生成');
 await app.waitFor('label:视频时长');
 expect(sent[1].mode).toBe('image');
});

// Run with --target linux to exercise drag selection and the system clipboard.
test('creative workspace follows the theme and keeps failure details and messages copyable during refresh',async()=>{
 const id='creative-session',first='b2a019d7-27c1-4235-8207-e5319917487b';
 const prompt='生成一张小花海报';
 const reply='前半段是这次创作的简短说明，可以先阅读。这是需要选中的文字，复制后可以粘贴到其他位置。请继续拖动鼠标选择这里。';
 const reason='供应商拒绝生成，结果可能涉及版权限制。';
 let imageState='submitted',imageError:string|undefined,polls=0;
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,settings:{...bootstrap.settings,theme:'system'}}},
  ['POST '+base+'/api/creative']:request=>{
   const {action}=JSON.parse(request.body??'{}');
   if(action==='list')return {body:{sessions:[{id,title:'小花海报',team:null}]}};
   if(action==='state'){
    polls++;
    return {body:{busy:false,rounds:[{seq:1,request:first,input:{text:prompt,mode:'image'},order:{kind:'image',submitted:true}}],
     entries:[{id:'1:0',role:'user',creativeRequestId:first,text:prompt},{id:'1:1',role:'assistant',text:reply}]}};
   }
   if(action==='image-jobs')return {body:[{intentId:first,phase:'submitted'}]};
   return {body:{}};
  },
  ['POST '+base+'/api/canvas/media']:request=>({body:JSON.parse(request.body??'{}').action==='status'
    ? {intentId:first,phase:'submitted',task:{state:imageState,errorCode:imageError,failureReason:imageState==='failed'?reason:undefined}} : [{model:'seedream'}]}),
  ['POST '+base+'/api/canvas/video']:{body:[]},
  ['POST '+base+'/api/canvas/mxapi']:{body:[]},
 }});
 await app.setColorScheme('light');
 await app.waitFor('label:创作');await app.press('label:创作');
 await app.waitFor('text:生成中');
 await app.waitFor('id:image-generation-activity');
 imageError='ASSET_ORIGIN_DENIED';
 await app.waitFor('text:暂未取到图片');
 await app.waitFor('text:供应商已出图，图片域名尚未加入模型的下载白名单。');
 expect(app.shows('id:image-generation-activity')).toBe(false);
 imageError=undefined;
 imageState='failed';
 await app.waitFor('text:'+reason);await app.waitFor('text:'+reply);
 expect(app.shows('id:image-generation-activity')).toBe(false);
 expect(app.viewStyle('id:creative-workspace')?.backgroundColor).toBe('#ffffffff');
 await app.setColorScheme('dark');
 expect(app.viewStyle('id:creative-workspace')?.backgroundColor).toBe('#181818ff');

 await app.press('label:复制消息 '+first);
 await app.waitUntil(()=>app.clipboard()===prompt);
 await app.press('label:复制消息 1:1');
 await app.waitUntil(()=>app.clipboard()===reply);

 await app.drag('text:'+reply,{x:130});
 const afterDrag=polls;
 await app.waitUntil(()=>polls>afterDrag);
 await app.keyboard.press('mod+c');
 await app.type('label:生成提示词','');
 await app.keyboard.press('mod+v');
 const selected=app.value('label:生成提示词')??'';
 expect(selected).toContain('粘贴');
 expect(selected.length<reply.length).toBe(true);

 await app.clear('label:生成提示词');
 await app.drag('text:'+prompt,{x:50});
 await app.keyboard.press('mod+c');
 await app.type('label:生成提示词','');
 await app.keyboard.press('mod+v');
 const selectedPrompt=app.value('label:生成提示词')??'';
 expect(selectedPrompt).toContain('花');
 expect(selectedPrompt.length<prompt.length).toBe(true);
},60_000);

test('creative workspace sends image settings and swapped first and last video frames',async()=>{
 const id='creative-session', sent:any[]=[];
 const original='让镜头慢慢靠近小花', enhanced='镜头缓慢推近，最后停在小花的近景。';
 const picture='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8UZnKwMDAxMDAwMDAAAAWxQHa17gv5wAAAABJRU5ErkJggg==';
 const picked=['封面.png','开场.png','结尾.png'];
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,providers:[
   {id:'local-chat',name:'本地模型',enabled:true,authKind:'none',defaultModelId:'chat-pro',models:[{id:'chat-pro'}]},
  ]}},
  ['POST '+base+'/api/rpc']:{body:{models:[{modelId:'chat-pro',displayName:'课件 Agent Pro'}]}},
  ['POST '+base+'/api/creative']:request=>{
   const input=JSON.parse(request.body??'{}');
   if(input.action==='list')return {body:{sessions:[{id,title:'尺寸和首尾帧',team:null}]}};
   if(input.action==='state')return {body:{rounds:[],entries:[],busy:false}};
   if(input.action==='send')sent.push(input);
   return {body:{}};
  },
  ['POST '+base+'/api/canvas/media']:request=>{
   return {body:[{model:'gpt-image',supportsReferenceImage:true,
     imageOptions:{sizeKey:'resolution',resolutions:['1K','2K','4K'],ratios:['1:1','3:4','16:9','9:16'],
       dimensionsKey:'image_size',customSize:{step:16,minPixels:655360,maxPixels:8294400,maxAspect:3,maxSide:3840}}}]};
  },
  ['POST '+base+'/api/canvas/video']:request=>{
   const {action,args}=JSON.parse(request.body??'{}');
   if(action==='reference'){
    const label=args.path.split('/').at(-1);
    return {body:{kind:'image',assetId:'upload:'+label,revision:label,label,byteLength:512,preview:picture}};
   }
   if(action==='quote')return {body:{maxPoints:25}};
   return {body:[{model:'mxapi-seedance2-mini',supportsFirstLastFrames:true,supportsMultimodalReference:true,maxDurationSeconds:15,
     videoRatios:['16:9','4:3','9:16'],videoResolutions:['480p','720p']}]};
  },
  ['POST '+base+'/api/canvas/mxapi']:{body:[]},
  ['POST '+base+'/api/composer/enhance']:req=>{
   expect(JSON.parse(req.body??'{}')).toEqual({sessionId:id,draft:original,purpose:'video'});
   return {body:{enhancedDraft:enhanced}};
  },
  ['POST '+base+'/api/composer/pick/start']:{body:{requestId:'upload'}},
  ['POST '+base+'/api/composer/pick/status']:{body:{canceled:false,token:'upload'}},
  ['POST '+base+'/api/composer/import']:()=>{
   const name=picked.shift();
   return {body:{files:[{path:'/scratch/'+name,name,kind:'file'}]}};
  },
 }});
 await app.waitFor('label:创作');await app.press('label:创作');
 await app.waitFor('label:图片尺寸');await app.waitFor('text:1 张');
 await app.press('label:插入参考素材');await app.waitFor('text:添加参考素材后即可引用。');
 await app.keyboard.press('escape');await app.waitFor('text:添加参考素材后即可引用。',{state:'gone'});
 await app.press('label:图片尺寸');await app.press('label:3:4');await app.press('label:1K');
 await app.waitUntil(()=>app.value('label:图片宽度')==='880'&&app.value('label:图片高度')==='1184');
 await app.press('label:16:9');await app.press('label:2K');
 await app.waitUntil(()=>app.value('label:图片宽度')==='2736'&&app.value('label:图片高度')==='1536');
 await app.screenshot('.tools/results/creative-image-format.png');
 await app.keyboard.press('escape');await app.waitFor('label:2K',{state:'gone'});
 await app.press('label:生成数量');await app.press('label:2');await app.keyboard.press('escape');
 expect(app.shows('text:费用上限 6 积分')).toBe(false);
 await app.press('label:文字效果增强');await app.waitUntil(()=>app.value('label:生成提示词')==='“”');
 await app.clear('label:生成提示词');await app.press('label:上传参考图');await app.waitFor('label:移除图片1');
 await app.type('label:生成提示词','参考 ');await app.press('label:插入参考素材');await app.press('label:插入 @图片1');
 await app.press('label:生成');await app.waitUntil(()=>sent.length===1);
 expect(sent[0].count).toBe(2);
 expect(sent[0].imageParameters).toEqual({aspect_ratio:'16:9',resolution:'2K'});
 expect(sent[0].prompt).toBe('参考 图片1');
 await app.waitFor('label:创作类型');await chooseCreativeType(app,'视频生成');
 await app.waitFor('text:全能参考');await app.waitFor('text:1 个');
 expect(app.shows('text:费用上限 25 积分')).toBe(false);
 expect(app.enabled('label:优化提示词')).toBe(false);
 await app.waitUntil(()=>app.enabled('label:生成提示词'));
 await app.type('label:生成提示词',original);
 await app.waitUntil(()=>app.value('label:生成提示词')===original);
 await app.waitUntil(()=>app.enabled('label:优化提示词'));
 await app.press('label:优化提示词');await app.waitUntil(()=>app.value('label:生成提示词')===enhanced);
 expect(sent.length).toBe(1);
 await app.press('label:撤销提示词优化');await app.waitUntil(()=>app.value('label:生成提示词')===original);
 await app.clear('label:生成提示词');
 await app.type('label:生成提示词','保留全能参考的草稿');
 await app.press('label:视频模式');await app.press('label:首尾帧');
 await app.waitFor('label:上传首帧');expect(app.shows('label:插入参考素材')).toBe(false);
 expect(app.value('label:生成提示词')).toBe('');
 await app.press('label:上传首帧');await app.waitFor('label:更换首帧');
 await app.press('label:上传尾帧');await app.waitFor('label:更换尾帧');
 await app.press('label:交换首尾帧');
 await app.press('label:画面比例');await app.press('label:4:3');await app.waitFor('label:720p');await app.press('label:480p');
 await app.keyboard.press('escape');await app.waitFor('label:480p',{state:'gone'});
 await app.type('label:生成提示词','从尾图缓慢过渡到首图');
 await app.screenshot('.tools/results/creative-video-frames.png');
 await app.press('label:生成');await app.waitUntil(()=>sent.length===2);
 expect(sent[1].count).toBeUndefined();
 expect(sent[1].natural).toBe(false);
 expect(sent[1].frameRoles).toEqual(['first_frame','last_frame']);
 expect(sent[1].references.map((ref:any)=>ref.label)).toEqual(['结尾.png','开场.png']);
 expect(sent[1].resolution).toBe('480p');
 expect(sent[1].ratio).toBe('4:3');
 await app.press('label:视频模式');await app.press('label:全能参考');
 await app.waitFor('label:插入参考素材');
 expect(app.value('label:生成提示词')).toBe('保留全能参考的草稿');
 await chooseCreativeType(app,'Agent 模式');
 await app.waitFor('text:自动模式');
 await app.press('label:Agent 对话模型');
 await app.waitFor('label:本地模型 · 课件 Agent Pro');
 await app.press('label:本地模型 · 课件 Agent Pro');
 await app.press('label:创作设置');
 await app.waitFor('label:图片设置');
 await app.press('label:Agent 图片模型');
 await app.press('label:gpt-image');
 await app.waitFor('label:16:9');
 await app.press('label:16:9');
 await app.press('label:4K');
 await app.press('label:视频设置');
 await app.waitFor('label:480p');
 await app.press('label:480p');
 await app.screenshot('.tools/results/creative-agent-settings.png');
 await app.keyboard.press('escape');
 await app.press('label:技能');
 await app.press('label:构思画面');
 await app.waitUntil(()=>String(app.value('label:生成提示词')).includes('帮我构思'));
 await app.press('label:发送');
 await app.waitUntil(()=>sent.length===3);
 expect(sent[2].mode).toBe('agent');
 expect(sent[2].natural).toBe(true);
 expect(sent[2].agentModel).toEqual({providerId:'local-chat',modelId:'chat-pro'});
 expect(sent[2].agentSettings.image.model).toBe('gpt-image');
 expect(sent[2].agentSettings.image.imageFormat).toEqual({ratio:'16:9',resolution:'4K'});
 expect(sent[2].agentSettings.video.resolution).toBe('480p');
},60_000);
