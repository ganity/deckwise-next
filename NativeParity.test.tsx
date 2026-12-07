import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795';
const project={name:'课件项目',path:'/isolated/project'},session={id:'lesson',title:'新建课件',projectPath:project.path,mode:'agent'};
test('PPT import starts in the new task dialog',async()=>{
 let created:any;const {bootstrap,network}=fixtures();
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  ['POST '+base+'/api/session/create']:(request:any)=>{created=JSON.parse(request.body??'{}');bootstrap.sessions.push(session);return {body:{session}};},
  ['POST '+base+'/api/rpc']:(request:any)=>({body:JSON.parse(request.body??'{}').method==='courseware.task.get'?{task:{taskType:'import'}}:{}}),
  [base+'/api/workflow?id=lesson']:{body:{task:{taskType:'import',educationContext:{bodyPageLimit:8}}}},
 }});
 await app.waitFor('id:home-hero');
 expect(app.shows('label:导入已有课件')).toBe(false);
 await app.press('label:＋ 新建任务');
 await app.press('label:已有 PPT 导入');
 await app.press('label:创建任务');
 await app.waitUntil(()=>!!created);
 expect(created.taskType).toBe('import');
 await app.waitFor('id:import-courseware-picker >> label:导入 PPTX');
},60000);
test('free creation opens a conversation with its first draft and no preset workflow',async()=>{
 const {bootstrap,network}=fixtures();
 let created:any,hasTask=false;
 const state={session,entries:[],busy:false,model:{mode:'faux',modelId:'test'},editor:{}};
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  ['POST '+base+'/api/session/create']:(request:any)=>{
   created=JSON.parse(request.body??'{}');bootstrap.sessions.push(session);return {body:{session}};
  },
  ['POST '+base+'/api/composer/skills']:{body:{skills:[{id:'shadow-script',name:'影子讲稿'}]}},
  [base+'/api/chat/state?id=lesson']:()=>({body:{...state,...(hasTask?{taskType:'scene',workflowReview:{key:'task-from-chat',label:'打开课件工作台'}}:{})}}),
  [base+'/api/workflow?id=lesson']:()=>({body:hasTask?{task:{taskType:'scene'}}:{}}),
 }});
 await app.waitFor('id:home-hero');
 await app.press('label:＋ 新建任务');
 await app.press('label:自由创作');
 await app.waitFor('label:选择我的 Skill');
 await app.press('label:选择我的 Skill');
 await app.press('text:影子讲稿');
 await app.type('label:课件需求','先写一份关于影子的讲解词');
 await app.press('label:创建任务');
 await app.waitFor('label:消息');
 expect(created.projectPath).toBe(project.path);
 expect(created.conversationOnly).toBe(true);
 expect(created.taskType).toBe(undefined);
 expect(app.value('label:消息')).toBe('/shadow-script 先写一份关于影子的讲解词');
 hasTask=true;
 await app.waitFor('label:切换到 课件工作区');
 expect(app.requests().filter(request=>request.url.endsWith('/api/session/create')).length).toBe(1);
},60000);
test('imported PPT shows its saved teaching and sends selected materials only after confirmation',async()=>{
 const {bootstrap,network}=fixtures({theme:'light'});bootstrap.sessions.push(session);
 const sourcePath=project.path+'/分数.pptx',material={name:'讲稿.txt',path:'/import/讲稿.txt',kind:'file'};
 const lessonPlan={name:'教案.txt',path:'/import/教案.txt',kind:'file'};let input:any,attachments=0,observedEditorPath='';
 let educationContext={schoolStage:'primary',grade:'三年级'};
 const state={session,entries:[] as any[],busy:false,model:{mode:'faux',modelId:'test'},editor:{sourcePath,ready:false,dirty:false,nativeTeaching:false}};
 const savedTeaching={body:{project:{teachingRevision:3,source:{sha256:'selected-source'},pages:[{pageId:'p1',title:'分一分',actions:[{type:'speech',text:'观察被分成几份。',audioAssetId:'audio-1'}]},{pageId:'p2',actions:[]}]}}};
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  ['POST '+base+'/api/rpc']:(request:any)=>{
   const {method,params}=JSON.parse(request.body??'{}');
   if(method==='courseware.task.updateEducation'){
    expect(params.importedSourcePath).toBe(sourcePath);expect(params.expectedEducationContext).toEqual(educationContext);
    educationContext=params.educationContext;return {body:{task:{educationContext}}};
   }
   return {body:method==='courseware.task.get'?{task:{taskType:'import'}}:{}};
  },
  [base+'/api/chat/state?id=lesson']:()=>{observedEditorPath=state.editor.sourcePath;return {body:state};},
  [base+'/api/workflow?id=lesson']:()=>({body:{task:{taskType:'import',imported:true,sourcePath,educationContext}}}),
  ['POST '+base+'/api/teaching']:savedTeaching,
  ['POST '+base+'/api/editor/teaching-view']:savedTeaching,
  ['POST '+base+'/api/editor/open']:{body:{url:base+'/module.html',nativeWebview:{available:false}}},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},
  ['POST '+base+'/api/classroom']:{body:{classroom:null}},
  ['POST '+base+'/api/classroom/fixed']:(req:any)=>{
   const args=JSON.parse(req.body??'{}');
   if(args.action==='build'){
    expect(args.teachingRevision).toBe(3);
    expect(args.sourceSha256).toBe('selected-source');
    return {body:{id:'fixed',status:'review',diagnostics:[{code:'EFFECT_UNSUPPORTED',message:'固定课堂有一处效果会简化'}]}};
   }
   if(args.action==='approve'){
    expect(args.id).toBe('fixed');expect(args.codes).toEqual(['EFFECT_UNSUPPORTED']);
    return {body:{id:'fixed',status:'ready',snapshotId:'snapshot',buildId:'build'}};
   }
   if(args.action==='play')return {body:{url:base+'/classroom-preview?token=fixed-test'}};
   return {body:{canceled:true}};
  },
  ['POST '+base+'/api/composer/pick/start']:{body:{requestId:'pick-file'}},
  ['POST '+base+'/api/composer/pick/status']:{body:{token:'file-token'}},
  ['POST '+base+'/api/composer/import']:()=>({body:{files:[attachments++===0?material:lessonPlan]}}),
  ['POST '+base+'/api/chat/input']:(request:any)=>{input=JSON.parse(request.body??'{}');state.entries.push({id:'1:0',role:'user',text:input.text});return {body:{submissionId:1}};},
 }});
 await app.waitUntil(()=>app.enabled('label:＋ 新建任务'));
 await app.waitFor('id:project-navigation >> label:新建课件');await app.press('id:project-navigation >> label:新建课件');
 await app.waitFor('id:import-courseware-start');
 expect(app.enabled('label:开始完善课件')).toBe(false);
 expect(app.enabled('label:选择已有讲解词')).toBe(true);
 await app.press('label:选择已有讲解词');await app.waitFor('label:材料类型 讲稿.txt');
 expect(input).toBe(undefined);
 state.editor.sourcePath='/different-project/分数.pptx';state.editor.ready=true;
 await app.waitUntil(()=>observedEditorPath==='/different-project/分数.pptx');
 expect(app.enabled('label:开始完善课件')).toBe(false);
 state.editor.sourcePath='./分数.pptx';
 await app.waitUntil(()=>observedEditorPath==='./分数.pptx');
 expect(app.requests().filter(request=>request.url.endsWith('/api/editor/teaching-view')).length).toBe(0);
 state.editor.nativeTeaching=true;
 await app.waitFor('text:共 2 页 · 讲解已保存 1 页 · 语音已保存 1 页 · 互动 0 页');
 expect(app.shows('id:import-courseware-start >> label:构建预览')).toBe(false);
 await app.press('label:预览已保存讲解');await app.waitFor('id:import-courseware-start >> label:构建预览');
 await app.press('id:import-courseware-start >> label:构建预览');
 await app.waitUntil(()=>app.requests().some(request=>request.url.endsWith('/api/classroom/fixed')));
 await app.waitFor('text:固定课堂有一处效果会简化');
 await app.waitFor('label:确认警告并继续构建');
 expect(app.enabled('label:修改教学对象')).toBe(false);
 expect(app.enabled('label:开始完善课件')).toBe(false);
 expect(app.enabled('label:确认警告并继续构建')).toBe(false);
 await app.press('label:确认 EFFECT_UNSUPPORTED');await app.waitUntil(()=>app.enabled('label:确认警告并继续构建'));
 await app.press('label:确认警告并继续构建');await app.waitFor('label:播放预览');
 await app.press('label:播放预览');await app.waitFor('text:固定课堂播放');
 await app.press('label:关闭课堂播放');await app.waitFor('text:固定课堂播放',{state:'gone'});
 await app.press('label:关闭预览 / 取消');await app.waitFor('label:构建预览');
 expect(app.enabled('label:修改教学对象')).toBe(true);
 expect(app.enabled('label:开始完善课件')).toBe(true);
 await app.waitFor('label:播放已保存课堂');
 expect(app.enabled('label:播放已保存课堂')).toBe(true);
 await app.press('label:播放已保存课堂');
 await app.waitFor('id:import-courseware-start >> label:构建预览');
 await app.waitFor('text:观察被分成几份。');
 await app.press('label:修改教学对象');await app.clear('label:年级');await app.type('label:年级','四年级');await app.press('label:保存');
 await app.waitFor('text:小学 · 四年级');expect(educationContext.grade).toBe('四年级');
 await app.press('label:添加教案');await app.waitFor('label:材料类型 教案.txt');
 await app.type('label:消息','单独保留的对话草稿');
 expect(input).toBe(undefined);await app.press('label:开始完善课件');await app.waitUntil(()=>!!input);
 expect(input.text).toContain('四年级');expect(input.text).toContain('已有讲解词 "讲稿.txt"');
 expect(input.text).toContain('使用 courseware_narration_import 预览');expect(input.text).toContain('apply:false');
 expect(input.text).toContain('资料编号 sourceId');expect(input.text).toContain('使用 courseware_narration_plan');
 expect(input.text).toContain('避免与已有原生动画冲突');expect(input.text).toContain('总页数限制');
 expect(input.text).toContain('完整作答条件');expect(input.text).toContain('避免重复插入');
 expect(input.text).toContain('资料确认并保存后，再调用 courseware_media_context');
 expect(input.text).toContain('continueTeaching:true');
 expect(input.text).toContain('教案 "教案.txt"');expect(input.attachments.map((item:any)=>item.path)).toEqual([material.path,lessonPlan.path]);
 await app.waitFor('id:import-courseware-start',{state:'gone'});expect(app.value('label:消息')).toBe('单独保留的对话草稿');
},60000);
function fixtures(settings:any={theme:'dark'}){
 const bootstrap={settings,projects:[project],groups:[],sessions:[] as typeof session[],providers:[],auth:authenticated,workspace:{path:project.path}};
 return {bootstrap,network:{[base+'/api/bootstrap']:()=>({body:bootstrap}),[base+'/api/fonts']:{body:[]},['POST '+base+'/api/rpc']:{body:{}},[base+'/api/chat/state?id=lesson']:{body:{session,entries:[],busy:false,model:{mode:'faux',modelId:'test'},editor:{}}}}};
}
test('PPT editor sync presents conversion warnings before retrying with the review receipt',async()=>{
 const {bootstrap,network}=fixtures({theme:'light'});bootstrap.sessions.push(session);
 const syncs:any[]=[];
 let synced=false;
 let published=false;
 let editorOpens=0;
 const assignments:string[]=[];
 const teamId='science';
 const sourcePath='/tmp/lesson.pptx';
 const teamReview={groupId:teamId,sourceSha256:'saved-source',recipients:[{userId:2,name:'林老师',role:'VIEWER'}],outsideCollaborators:[]};
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  ['POST '+base+'/api/rpc']:(req:any)=>({body:JSON.parse(req.body??'{}').method==='courseware.task.get'?{task:{taskType:'import',importPath:sourcePath}}:{}}),
  [base+'/api/workflow?id=lesson']:{body:{task:{taskType:'import',sourcePath}}},
  [base+'/api/chat/state?id=lesson']:{body:{session,entries:[],busy:false,model:{mode:'faux',modelId:'test'},editor:{ready:true,connected:true,canSave:true}}},
  ['POST '+base+'/api/editor/open']:()=>{editorOpens++;return {body:{url:base+'/module.html'}};},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},
  ['POST '+base+'/api/team/groups']:{body:[]},
  ['POST '+base+'/api/team']:{body:{projects:[]}},
  ['POST '+base+'/api/team/courseware-assignment']:(req:any)=>{
   const input=JSON.parse(req.body??'{}');
   expect(input.sessionId).toBe(session.id);
   assignments.push(input.action);
   if(input.action==='list')return {body:{groups:[{groupId:teamId,name:'科学组'}]}};
   if(input.action==='review')return {body:teamReview};
   expect(input.review).toEqual(teamReview);
   return {body:{}};
  },
  ['POST '+base+'/api/classroom/delivery']:(req:any)=>{
   const input=JSON.parse(req.body??'{}');
   if(input.action!=='state')syncs.push(input);
   if(input.reviewId)synced=true;
   if(input.action==='publish')published=true;
   if(synced)return {body:{dirty:false,synced:true,revisionId:'draft-1',publishedRevisionId:published?'draft-1':undefined}};
   if(input.action==='state')return {body:{dirty:true,synced:false}};
   return {body:{dirty:true,review:{id:'review-1',diagnostics:[{code:'EFFECT_UNSUPPORTED',message:'平台将简化一处进入动画'}]}}};
  },
 }});
 await app.waitFor('id:project-navigation >> label:新建课件');
 app.onDialog(()=> '确认归属');
 await app.rightClick('id:project-navigation >> label:新建课件');await app.chooseMenuItem('归属团队 > 科学组');
 await app.waitFor('text:课件已归属「科学组」');
 expect(assignments).toEqual(['list','review','confirm']);expect(syncs.length).toBe(0);
 expect(editorOpens).toBe(0);expect(app.shows('id:office-surface')).toBe(false);
 await app.press('id:project-navigation >> label:新建课件');
 if(!app.shows('label:课件编辑'))await app.press('label:展开工作面板');
 await app.press('label:课件编辑');
 await app.waitFor('id:office-toolbar >> label:同步');
 expect(app.shows('id:office-toolbar >> label:团队')).toBe(false);
 expect(app.shows('text:归属团队')).toBe(false);
 expect(app.shows('label:查看团队')).toBe(false);
 await app.press('id:office-toolbar >> label:发布');
 await app.waitFor('text:待同步');expect(app.enabled('label:正式发布')).toBe(false);expect(syncs.length).toBe(0);
 await app.press('id:office-toolbar >> label:同步');
 await app.waitFor('text:平台将简化一处进入动画');expect(syncs.length).toBe(1);
 expect(app.shows('text:课件已同步到培训平台')).toBe(false);
 await app.press('label:确认同步');await app.waitFor('text:课件已同步到培训平台（平台草稿）');
 await app.waitFor('text:草稿已同步');
 expect(syncs.length).toBe(2);expect(syncs[1].reviewId).toBe('review-1');
 await app.press('label:正式发布');await app.waitFor('text:课件已发布到培训平台');
 await app.waitFor('text:已发布');
 expect(syncs[2].action).toBe('publish');
},60000);

test('WiseOffice requires a new confirmation after the cloud draft changes',async()=>{
 const {bootstrap,network}=fixtures({theme:'light'});bootstrap.sessions.push(session);
 const syncs:any[]=[];
 let cloudRevisionId='cloud-1';
 let dirty=false,workflowReads=0,saves=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  [base+'/api/workflow?id=lesson']:()=>{workflowReads++;return {body:{task:{taskType:'import',sourcePath:'/tmp/lesson.pptx'}}};},
  [base+'/api/chat/state?id=lesson']:()=>({body:{session,entries:[],busy:false,model:{mode:'faux',modelId:'test'},editor:{ready:true,connected:true,canSave:true,nativeTeaching:true,teachingOpen:true,dirty,teachingProgress:{audio:0,ready:0,total:12}}}}),
  ['POST '+base+'/api/editor/open']:{body:{url:base+'/module.html',nativeWebview:{available:false}}},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},
  ['POST '+base+'/api/editor/save']:()=>{saves++;dirty=false;return {body:{bytes:123}};},
  ['POST '+base+'/api/classroom/delivery']:(req:any)=>{
   const input=JSON.parse(req.body??'{}');
   const state={dirty:true,synced:false,cloudRevisionId,revisionId:'local-1'};
   if(input.action==='state')return {body:state};
   syncs.push(input);
   return {body:{...state,review:{id:'review-'+cloudRevisionId,diagnostics:[{code:'EFFECT_UNSUPPORTED',message:'平台将简化一处进入动画'}]}}};
  },
 }});
 await app.waitFor('id:project-navigation >> label:新建课件');await app.press('id:project-navigation >> label:新建课件');
 if(!app.shows('label:课件编辑'))await app.press('label:展开工作面板');
 await app.press('label:课件编辑');
 await app.waitFor('id:office-toolbar >> label:发布');
 await app.waitFor('id:office-toolbar >> label:同步');
 expect(app.shows('id:office-toolbar >> label:教学')).toBe(false);
 expect(app.shows('id:office-toolbar >> label:检查')).toBe(false);
 for(const label of ['同步到培训平台','发布到培训平台','构建固定版本','构建预览']){
  expect(app.shows('id:office-toolbar >> label:'+label)).toBe(false);
 }
 expect(app.shows('id:office-toolbar >> id:fixed-courseware')).toBe(false);
 await app.press('label:最大化工作面板');await app.waitFor('label:还原工作面板');
 await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:同步'));
 expect(app.shows('id:office-surface >> text:编辑器就绪')).toBe(false);
 expect(app.shows('id:office-surface >> text:音频 0/12 页 · 教学审核 0/12 页')).toBe(false);
 expect(app.shows('id:office-error')).toBe(false);
 await app.screenshot('.tools/results/office-toolbar-sync-publish.png');
 await app.press('label:还原工作面板');
 const beforeRefresh=workflowReads;
 await app.press('id:office-toolbar >> label:更多编辑操作');await app.chooseMenuItem('刷新状态');await app.waitUntil(()=>workflowReads>beforeRefresh);
 dirty=true;
 await app.waitUntil(()=>!app.enabled('id:office-toolbar >> label:同步'));
 await app.press('id:office-toolbar >> label:发布');
 expect(app.enabled('id:office-toolbar >> label:同步')).toBe(false);
 expect(app.enabled('id:courseware-delivery >> label:正式发布')).toBe(false);
 await app.press('id:office-toolbar >> label:保存');
 await app.waitUntil(()=>saves===1&&app.enabled('id:office-toolbar >> label:同步'));
 await app.press('id:office-toolbar >> label:同步');
 await app.waitFor('id:courseware-delivery >> label:覆盖草稿');
 expect(syncs.length).toBe(0);
 await app.press('label:覆盖草稿');
 await app.waitFor('text:平台将简化一处进入动画');
 expect(syncs[0].expectedCloudRevisionId).toBe('cloud-1');
 cloudRevisionId='cloud-2';
 await app.press('label:确认同步');
 await app.waitFor('label:确认同步',{state:'gone'});
 expect(syncs.length).toBe(1);
 await app.waitFor('text:云端草稿已变化，请重新同步并确认当前版本。');
 await app.press('id:office-toolbar >> label:同步');
 await app.press('label:覆盖草稿');
 await app.waitFor('label:确认同步');
 expect(syncs[1].expectedCloudRevisionId).toBe('cloud-2');
 expect(syncs[1].reviewId).toBe(undefined);
},60000);
test('home project switcher opens a conversation in the selected project',async()=>{
 const {bootstrap,network}=fixtures({theme:'light'});
 const next={name:'分数教学',path:'/isolated/math'};
 const nextSession={...session,projectPath:next.path};
 bootstrap.projects.push(next);
 let newTask:any;
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  ['POST '+base+'/api/session/create']:request=>{
   newTask=JSON.parse(request.body??'{}');
   bootstrap.sessions.push(nextSession);
   return {body:{session:nextSession}};
  },
  [base+'/api/chat/state?id=lesson']:{body:{session:nextSession,entries:[],busy:false,model:{mode:'faux',modelId:'test'},editor:{}}},
 }});
 await app.waitFor('id:home-hero >> label:切换项目');
 expect(app.shows('id:home-hero >> text:课件项目')).toBe(true);
 expect(app.shows('label:登录 DeckWise AI')).toBe(false);
 await app.press('id:home-hero >> label:切换项目');
 await app.waitFor('text:克隆 Git 项目');
 expect(app.spanStyle('text:克隆 Git 项目').color).toBe('#1a1c1fff');
 await app.screenshot('.tools/results/parity-audit-home-project.png');
 await app.keyboard.press('down');
 await app.keyboard.press('enter');
 await app.waitFor('label:消息');
 expect(newTask.projectPath).toBe(next.path);
 expect(newTask.conversationOnly).toBe(true);
 await app.waitFor('id:home-hero >> text:分数教学');
});
test('original quickstart opens the task dialog and creates only a reviewed chat draft',async()=>{
 const {bootstrap,network}=fixtures();let created:any;
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,['POST '+base+'/api/session/create']:request=>{created=JSON.parse(request.body??'{}');bootstrap.sessions.push(session);return {body:{session}};}}});
 await app.waitFor('id:home-hero');await app.screenshot('.tools/results/parity-native-home-dark.png');
 await app.press('label:课堂讲解');await app.waitFor('label:课件需求');
 expect(app.value('label:课件需求')).toBe('');expect(app.shows('label:普通 PPT 生成')).toBe(true);
 await app.screenshot('.tools/results/parity-native-task-dark.png');await app.press('label:创建任务');await app.waitFor('label:消息');
 expect(created.taskType).toBe('plain');expect(created.educationContext.bodyPageLimit).toBe(undefined);expect(app.value('label:消息')).toContain('认识分数');
 expect(app.requests().some(request=>request.url.endsWith('/api/chat/input'))).toBe(false);
});
test('task form keeps conditional education fields and story decisions in their original scope',async()=>{
 const {bootstrap,network}=fixtures({theme:'light'});let created:any;
 const app=await open('./App.tsx',{width:1440,height:1000,network:{...network,['POST '+base+'/api/session/create']:request=>{created=JSON.parse(request.body??'{}');bootstrap.sessions.push(session);return {body:{session}};}}});
 await app.waitFor('id:home-hero');await app.press('label:＋ 新建任务');await app.press('label:场景式课件生成');
 await app.waitFor('text:从主题或教材开始设计课件。');await app.press('label:先设计教学故事');
 await app.screenshot('.tools/results/task-creation-modes.png');
 await app.scroll('id:task-dialog-body',430);await app.press('label:学段');await app.press('text:幼儿园');await app.press('label:学科');await app.press('text:英语');await app.press('label:全英文教学');
 await app.scroll('id:task-dialog-body',570);
 await app.type('label:风格描述（可自行修改）','纸质纹理\n哑光蓝');
 expect(app.value('label:风格描述（可自行修改）')).toBe('纸质纹理\n哑光蓝');
 expect(app.shows('text:按需求 / 自定义')).toBe(true);
 await app.press('label:创建任务');await app.waitUntil(()=>!!created);
 expect(created.educationContext.visualStyle).toBe('纸质纹理\n哑光蓝');expect(created.storyFirst).toBe(true);expect(created.taskType).toBe('scene');expect(created.educationContext.schoolStage).toBe('kindergarten');expect(created.educationContext.subject).toBe('english');expect(created.educationContext.fullEnglishTeaching).toBe(true);expect(created.educationContext.bodyPageLimit).toBe(undefined);
});
test('new task is available from the keyboard and search without creating on open or cancel',async()=>{
 const {network}=fixtures();
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('label:新任务需求');await app.type('label:新任务需求','保留首页草稿');
 await app.keyboard.press('ctrl+n');await app.waitFor('text:新建课件任务');
 await app.keyboard.press('escape');await app.waitFor('text:新建课件任务',{state:'gone'});
 expect(app.value('label:新任务需求')).toBe('保留首页草稿');
 await app.press('label:搜索');await app.press('id:global-search >> label:新建任务');
 await app.waitFor('text:新建课件任务');await app.waitFor('id:global-search',{state:'gone'});
 await app.press('label:取消');
 expect(app.requests().some(r=>r.url.endsWith('/api/session/create'))).toBe(false);
});
test('host reconnect clears the offline banner',async()=>{
 const {bootstrap,network}=fixtures();
 let online=false;
 const app=await open('./App.tsx',{network:{...network,
  [base+'/api/bootstrap']:()=>online?{body:bootstrap}:{status:503,body:{error:'暂时离线'}},
 }});
 const banner='text:业务 Host 未连接：暂时离线';
 await app.waitFor(banner);
 online=true;
 await app.waitFor(banner,{state:'gone',timeout:16000});
 await app.waitFor('id:project-navigation >> text:课件项目');
},30000);
test('changing shortcut settings updates live bindings and can disable or reset them',async()=>{
 const {bootstrap,network}=fixtures();
 let saved:Record<string,string|null>={};
 const app=await open('./App.tsx',{platform:'linux',width:1440,height:960,network:{...network,
  [base+'/api/bootstrap']:()=>({body:{...bootstrap,settings:{...bootstrap.settings,keybindings:saved}}}),
  ['POST '+base+'/api/rpc']:request=>{
   const input=JSON.parse(request.body??'{}');if(input.method==='settings.set')saved=input.params.keybindings;
   return {body:{}};
  },
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:快捷键');
 await app.keyboard.press('ctrl+[');await app.waitFor('text:字体大小');
 await app.keyboard.press('ctrl+]');await app.waitFor('label:更改“新建任务”快捷键');
 await app.press('label:更改“新建任务”快捷键');
 await app.clear('label:快捷键组合');await app.paste('label:快捷键组合',{text:'Ctrl+K'});await app.press('label:保存快捷键');
 await app.waitFor('text:已分配给“搜索”。');
 await app.clear('label:快捷键组合');await app.paste('label:快捷键组合',{text:'Ctrl+Shift+N'});await app.press('label:保存快捷键');
 await app.waitUntil(()=>saved.newTask==='Mod+Shift+N');await app.waitFor('label:快捷键组合',{state:'gone'});
 await app.keyboard.press('ctrl+n');expect(app.shows('text:新建课件任务')).toBe(false);
 await app.keyboard.press('ctrl+shift+n');await app.waitFor('text:新建课件任务');await app.keyboard.press('escape');
 await app.press('label:禁用“新建任务”快捷键');await app.waitUntil(()=>saved.newTask===null);await app.waitFor('text:未绑定');
 await app.keyboard.press('ctrl+shift+n');expect(app.shows('text:新建课件任务')).toBe(false);
 await app.press('label:恢复“新建任务”的默认快捷键');await app.waitUntil(()=>!('newTask' in saved));await app.waitFor('text:未绑定',{state:'gone'});
 await app.keyboard.press('ctrl+n');await app.waitFor('text:新建课件任务');
});
test('global search shows recent tasks and opens a matching settings page',async()=>{
 const {bootstrap,network}=fixtures();
 const recent={...session,title:'分数练习课程',updatedAt:new Date().toISOString()};
 bootstrap.sessions.push(recent);
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  ['POST '+base+'/api/rpc']:{body:{hits:[],nextOffset:null}},
 }});
 await app.waitFor('label:分数练习课程');await app.press('label:搜索');
 await app.waitFor('id:global-search >> label:打开 分数练习课程');
 await app.type('label:搜索对话内容','主题');await app.waitFor('id:global-search >> label:主题');
 await app.press('id:global-search >> label:主题');await app.waitFor('id:settings-navigation');
 await app.waitFor('id:global-search',{state:'gone'});
},60000);
test('original settings index finds row keywords and font scale changes actual native text',async()=>{
 const {bootstrap,network}=fixtures({theme:'dark'});
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,['POST '+base+'/api/rpc']:request=>{const {method,params}=JSON.parse(request.body??'{}');if(method==='settings.set')Object.assign(bootstrap.settings,params);return {body:{}};}}});
 await app.waitFor('label:设置');await app.press('label:设置');await app.waitFor('text:外观');await app.screenshot('.tools/results/parity-native-settings-dark.png');
 await app.type('label:搜索设置','字体');expect(app.shows('label:通用')).toBe(true);expect(app.shows('label:快捷键')).toBe(false);await app.clear('label:搜索设置');
 await app.press('label:超大杯');await app.waitUntil(()=>app.spanStyle('text:字体大小').fontSize>16);expect(Math.round(app.spanStyle('text:字体大小').fontSize*10)).toBe(161);
 await app.press('label:字体');await app.press('text:Geist');await app.waitUntil(()=>!!bootstrap.settings.fontFamily);expect(Math.round(app.spanStyle('text:字体大小').fontSize*10)).toBe(161);
});

test('capability list preserves original level filters, description search and row mutation scope',async()=>{
 const {bootstrap,network}=fixtures({theme:'dark'});const mutations:any[]=[];
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,['POST '+base+'/api/rpc']:request=>{
  const {method,params}=JSON.parse(request.body??'{}');
  if(method==='skills.list')return {body:{skills:[{id:'shared-id',name:params.level==='project'?'项目教学':'全局工具',description:params.level==='project'?'分数和小数课件':'通用能力',enabled:true}]}};
  mutations.push({method,params});return {body:{}};
 }}});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:Skills');await app.waitFor('text:项目教学');
 expect(app.shows('text:全局工具')).toBe(true);await app.screenshot('.tools/results/parity-native-skills-dark.png');
 await app.type('label:搜索扩展','小数');expect(app.shows('text:项目教学')).toBe(true);expect(app.shows('text:全局工具')).toBe(false);
 await app.press('label:启用 项目教学');await app.waitUntil(()=>mutations.some(item=>item.method==='skills.setEnabled'));
 const changed=mutations.find(item=>item.method==='skills.setEnabled');expect(changed.params.level).toBe('project');expect(changed.params.projectPath).toBe(project.path);
 await app.press('label:清除扩展搜索');await app.press('label:显示全局扩展');expect(app.shows('text:全局工具')).toBe(true);expect(app.shows('text:项目教学')).toBe(false);
 await app.press('label:更多操作 全局工具');await app.chooseMenuItem('移动到项目');await app.waitUntil(()=>mutations.some(item=>item.method==='skills.transfer'));
 const moved=mutations.find(item=>item.method==='skills.transfer');expect(moved.params.from.level).toBe('global');expect(moved.params.to.level).toBe('project');
});


test('story and script tabs are scoped to the source used for the task',async()=>{
 const {bootstrap,network}=fixtures();bootstrap.sessions.push(session);
 let task:any={taskType:'plain',storyFirst:true};
 const story={revision:1,sha256:'story',approvedSha256:'story',bound:false,draft:{
  title:'森林教学故事',summary:'一段故事',setting:'森林',characters:[],objectives:[],beats:[],assumptions:[],
 }};
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  ['POST '+base+'/api/rpc']:{body:{task}},
  ['POST '+base+'/api/presentation']:{body:{}},
  [base+'/api/workflow?id=lesson']:()=>({body:{task,story,plan:task.taskType==='scene'?{title:'森林场景规划',sha256:'plan',pages:[]}:null}}),
 }});
 await app.waitFor('label:新建课件');await app.press('label:新建课件');
 await app.waitFor('label:教学故事');await app.press('label:教学故事');
 await app.waitFor('text:森林教学故事');
 expect(app.shows('label:教学讲稿')).toBe(false);
 task={taskType:'scene',creation:{mode:'script',scriptName:'森林讲稿.txt'},scriptPages:[{pageNumber:1,segments:['先看森林里的树。','再观察树下的影子。']}]};
 await app.waitFor('text:森林场景规划');
 expect(app.shows('label:教学故事')).toBe(false);
 await app.press('label:教学讲稿');await app.waitFor('id:teaching-script >> text:再观察树下的影子。');
 await app.waitFor('id:teaching-script >> text:森林讲稿.txt · 1 页正文');
 task={taskType:'scene',creation:{mode:'script'}};
 await app.waitFor('label:教学讲稿',{state:'gone'});
 await app.waitFor('id:courseware-workflow-scroll');
});

test('an older assessment-only task opens courseware planning',async()=>{
 const {bootstrap,network}=fixtures();bootstrap.sessions.push(session);
 const task={taskType:'scene',canonicalProjectId:'quiz-only'};
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  ['POST '+base+'/api/rpc']:{body:{task}},
  [base+'/api/workflow?id=lesson']:{body:{task}},
 }});
 await app.waitFor('label:新建课件');await app.press('label:新建课件');
 await app.waitFor('id:courseware-workflow-scroll >> text:尚未提交课件规划');
 expect(app.shows('label:Quiz 与互动')).toBe(false);
 expect(app.requests().some(request=>request.url.endsWith('/api/classroom'))).toBe(false);
});

test('paginated script previews its words and creates a scene task with the supplied body count',async()=>{
 const {bootstrap,network}=fixtures();
 const pages=[{pageNumber:1,segments:['圆没有角。','观察圆的边。']},{pageNumber:2,segments:['用手指画一个圆。']}];
 let created:any;
 let scriptStatus:'pending'|'canceled'|'selected'='pending';
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  ['POST '+base+'/api/courseware/script/pick/start']:{body:{requestId:'script'}},
  ['POST '+base+'/api/courseware/script/pick/status']:()=>({body:scriptStatus==='pending'?{pending:true}:scriptStatus==='canceled'?{canceled:true}:{name:'圆.md',pages}}),
  ['POST '+base+'/api/session/create']:(request:any)=>{created=JSON.parse(request.body);bootstrap.sessions.push(session);return {body:{session}};},
  [base+'/api/workflow?id=lesson']:{body:{task:{taskType:'scene',scriptPages:pages}}},
 }});
 await app.waitFor('id:home-hero');
 await app.press('label:＋ 新建任务');
 await app.press('label:普通 PPT 生成');
 await app.press('label:按讲解词生成');
 expect(app.enabled('label:创建任务')).toBe(false);
 await app.press('label:上传讲解词（TXT / Markdown）');
 await app.waitUntil(()=>!app.enabled('label:取消'));
 expect(app.enabled('label:关闭')).toBe(false);
 scriptStatus='canceled';
 await app.waitUntil(()=>app.enabled('label:取消'));
 expect(app.enabled('label:创建任务')).toBe(false);
 scriptStatus='selected';
 await app.press('label:上传讲解词（TXT / Markdown）');
 await app.waitFor('text:圆.md · 2 页正文，交互页另计。');
 await app.press('label:讲解词第 2 页');
 await app.waitFor('text:用手指画一个圆。');
 await app.press('label:已有 PPT 导入');
 expect(app.shows('label:讲解词第 2 页')).toBe(false);
 await app.press('label:场景式课件生成');
 await app.press('label:创建任务');
 await app.waitUntil(()=>!!created);
 expect(created.taskType).toBe('scene');expect(created.storyFirst).toBe(false);
 expect(created.scriptPages).toEqual(pages);expect(created.educationContext.bodyPageLimit).toBe(2);
 await app.waitFor('label:消息');
 expect(app.value('label:消息')).toContain('保留原文和顺序');
 expect(app.requests().some(request=>request.url.endsWith('/api/chat/input'))).toBe(false);
},60000);
