import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795';

test('same-task tabs and settings retain the editor until a real close',async()=>{
 const lesson={id:'office-tabs',title:'课件切换验证',projectPath:'/isolated/project',mode:'agent'};
 const other={...lesson,id:'other-task',title:'另一个课件任务'};
 const activity:string[]=[];
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{hostInstance:'office-host',settings:{theme:'light'},projects:[{path:lesson.projectPath,name:'测试项目'}],sessions:[lesson,other],groups:[],providers:[],auth:authenticated}},
  ['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/team']:{body:{projects:[]}},
  ['POST '+base+'/api/team/groups']:{body:[]},
  [base+'/api/workflow?id='+lesson.id]:{body:{task:{taskType:'import',imported:true,sourcePath:'lesson.pptx'}}},
  [base+'/api/chat/state?id='+lesson.id]:{body:{session:lesson,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{ready:true,connected:true,dirty:true}}},
  [base+'/api/chat/state?id='+other.id]:{body:{session:other,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  ['POST '+base+'/api/editor/open']:()=>{activity.push('open');return {body:{url:base+'/module.html?deckwise=1'}};},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},
  ['POST '+base+'/api/editor/close']:request=>{
   expect(JSON.parse(request.body??'{}')).toEqual({sessionId:lesson.id,save:true});
   activity.push('close');
   return {body:{closed:true}};
  },
 }});
 await app.waitFor('label:课件切换验证');await app.press('label:课件切换验证');
 await app.press('label:展开工作面板');await app.press('label:课件编辑');await app.waitUntil(()=>activity.length>0);
 await app.press('label:课件规划');await app.waitFor('id:courseware-workflow-scroll');expect(app.shows('label:教学故事')).toBe(false);
 await app.waitFor('text:导入现有 PPT');
 await app.press('label:课件编辑');await app.waitFor('id:office-surface');
 await app.press('label:设置');await app.waitFor('id:settings-content');
 await app.press('label:账户');
 await app.press('label:返回对话');await app.waitFor('id:office-surface');
 expect(activity).toEqual(['open']);

 await app.press('label:管理教学团队');
 await app.waitFor('id:work-panel >> label:切换到 教学团队');
 await app.waitFor('id:work-panel >> label:新建团队');
 expect(app.shows('id:main-pane >> id:chat-surface')).toBe(true);
 await app.press('label:切换到 课件工作区');await app.waitFor('id:office-surface');
 await app.press('label:切换到 教学团队');await app.waitFor('label:新建团队');
 await app.press('label:关闭 教学团队');await app.waitFor('id:office-surface');
 expect(activity).toEqual(['open']);

 await app.press('label:添加工具');await app.waitFor('label:文件');
 await app.press('label:切换到 课件工作区');await app.waitFor('id:office-surface');
 expect(activity).toEqual(['open']);
 await app.press('label:关闭工作面板');await app.waitFor('id:work-panel',{state:'gone'});
 expect(activity).toEqual(['open','close']);

 await app.press('label:展开工作面板');await app.waitFor('id:office-surface');await app.waitUntil(()=>activity.length===3);
 await app.press('label:课件规划');await app.waitFor('id:courseware-workflow-scroll');expect(app.shows('label:教学故事')).toBe(false);
 await app.press('label:另一个课件任务');await app.waitFor('id:chat-surface');
 await app.waitUntil(()=>activity.length===4);
 expect(activity).toEqual(['open','close','open','close']);
},60000);

test('changing the app language saves and reopens the editor in the new language',async()=>{
 const session={id:'editor-language',title:'编辑器语言',projectPath:'/isolated/project',mode:'agent'};
 const activity:string[]=[];
 let language='zh-CN';
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:()=>({body:{hostInstance:'language-host',settings:{language},projects:[{path:session.projectPath,name:'测试项目'}],sessions:[session],groups:[],providers:[],auth:authenticated}}),
  ['POST '+base+'/api/rpc']:request=>{
   const {method,params}=JSON.parse(request.body??'{}');
   if(method==='settings.set'&&params.language){language=params.language;activity.push('settings:'+language);}
   return {body:{}};
  },
  [base+'/api/workflow?id='+session.id]:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{dirty:true}}},
  ['POST '+base+'/api/editor/open']:request=>{
   const {locale}=JSON.parse(request.body??'{}');
   activity.push('open:'+locale);
   return {body:{url:base+'/module.html?deckwise=1&locale='+locale}};
  },
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},
  ['POST '+base+'/api/editor/close']:request=>{
   expect(JSON.parse(request.body??'{}')).toEqual({sessionId:session.id,save:true});
   activity.push('close');
   return {body:{closed:true}};
  },
 }});
 await app.waitFor('label:编辑器语言');await app.press('label:编辑器语言');
 await app.press('label:展开工作面板');await app.press('label:课件编辑');
 await app.waitUntil(()=>activity.length===1);
 await app.press('label:设置');await app.press('label:语言');await app.press('label:English');
 await app.waitFor('label:Back to app');await app.press('label:Back to app');
 await app.waitUntil(()=>activity.length===4);
 expect(activity).toEqual(['open:zh-CN','close','settings:en','open:en']);
});

test('quit waits for editor save and leaves the window open when save fails',async()=>{
 const session={id:'quit-session',title:'退出保存课件',projectPath:'/isolated/project',mode:'agent'};
 let opened=false,attempts=0;
 const app=await open('./App.tsx',{platform:'macos',width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{hostInstance:'quit-host',settings:{theme:'light'},projects:[{path:session.projectPath,name:'测试项目'}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{dirty:true}}},
  [base+'/api/workflow?id='+session.id]:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  ['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/editor/open']:()=>{opened=true;return {body:{url:base+'/module.html?deckwise=1'}};},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},
  ['POST '+base+'/api/editor/close']:request=>{
   expect(JSON.parse(request.body??'{}')).toEqual({sessionId:session.id,save:true});
   return ++attempts===1?{status:400,body:{error:'保存尚未确认'}}:{body:{closed:true}};
  },
 }});
 await app.waitFor('label:退出保存课件');await app.press('label:退出保存课件');
 await app.press('label:展开工作面板');await app.press('label:课件编辑');await app.waitUntil(()=>opened);
 await app.quitRequest();await app.waitFor('text:保存尚未确认');
 expect(app.window('main').state()?.visible).toBe(true);
 await app.quitRequest();expect(attempts).toBe(2);
});
test('an editor opening failure can be retried without leaving the task',async()=>{
 let opens=0;
 const session={id:'retry-session',title:'打开重试课件',projectPath:'/isolated/project',mode:'agent'};
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{hostInstance:'same-host',settings:{theme:'light'},projects:[{path:session.projectPath,name:'测试项目'}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  ['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/workflow?id='+session.id]:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  ['POST '+base+'/api/editor/open']:()=>++opens===1
   ?{status:400,body:{error:'后台课件正在处理，请稍后重试切换编辑器；任务会继续运行'}}
   :{body:{url:base+'/module.html?deckwise=1',nativeWebview:{testOnlySandboxBypass:true}}},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},
 }});
 await app.waitFor('label:打开重试课件');await app.press('label:打开重试课件');await app.press('label:展开工作面板');await app.press('label:课件编辑');
 await app.waitFor('label:重试打开课件');expect(opens).toBe(1);
 await app.press('label:重试打开课件');
 await app.waitUntil(()=>opens===2);await app.waitFor('label:课件未能打开',{state:'gone'});
});

test('Host restart exposes recovery without silently replacing unsaved courseware',async()=>{
 let instance='first',opens=0;
 const session={id:'reconnect-session',title:'重连验收课件',projectPath:'/isolated/project',mode:'agent'};
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:()=>({body:{hostInstance:instance,settings:{theme:'light'},projects:[{path:session.projectPath,name:'测试项目'}],sessions:[session],groups:[],providers:[],auth:authenticated}}),
  ['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/workflow?id='+session.id]:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  [base+'/api/chat/state?id='+session.id]:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{dirty:true}}},
  ['POST '+base+'/api/editor/open']:()=>{opens++;return {body:{url:base+'/module.html?deckwise=1'}};},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},
 }});
 await app.waitFor('label:重连验收课件');await app.press('label:重连验收课件');await app.press('label:展开工作面板');await app.press('label:课件编辑');
 await app.waitUntil(()=>opens===1);instance='second';
 await app.waitFor('label:重新连接已保存课件',{timeout:15000});expect(opens).toBe(1);
 app.onDialog(()=> '取消');await app.press('label:重新连接已保存课件');expect(opens).toBe(1);
 expect(app.dialogs().at(-1)?.title).toBe('重新连接课件？');
 app.onDialog(()=> '打开已保存课件');await app.press('label:重新连接已保存课件');
 await app.waitUntil(()=>opens===2);await app.waitFor('label:重新连接已保存课件',{state:'gone'});
});
