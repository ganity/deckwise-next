import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';

const base='http://127.0.0.1:8795';
const sessions=[{id:'one',title:'正在编写的课件',projectPath:'/isolated/project',mode:'agent'},{id:'two',title:'另一份课件',projectPath:'/isolated/project',mode:'agent'}];
const bootstrap={settings:{theme:'light'},projects:[{name:'教学项目',path:'/isolated/project'}],sessions,groups:[],providers:[],auth:authenticated};
const network:any={
 [base+'/api/bootstrap']:{body:bootstrap},
 ['POST '+base+'/api/editor/close']:{body:{closed:true}},
 ['POST '+base+'/api/work-panel/width']:{body:{}},
 ['POST '+base+'/api/rpc']:{body:{}},
 [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene',educationContext:{bodyPageLimit:8}}}},
 ...Object.fromEntries(sessions.map(session=>[base+'/api/chat/state?id='+session.id,{body:{session,entries:[{id:'answer',role:'assistant',text:'这里是当前课件的对话内容'}],busy:false,model:{mode:'managed',modelId:'test-model'},editor:{ready:false,connected:false}}}])),
};

test('import task selects a PPTX and cancellation does not start import',async()=>{
 let picks=0,importedPath='';
 const app=await open('./App.tsx',{width:1600,height:1000,network:{...network,
  ['POST '+base+'/api/rpc']:request=>({body:JSON.parse(request.body??'{}').method==='courseware.task.get'?{task:{taskType:'import'}}:{}}),
  [base+'/api/workflow?id=one']:()=>({body:{task:{taskType:'import',educationContext:{bodyPageLimit:8},...(importedPath?{imported:true,sourcePath:importedPath}:{})}}}),
  ['POST '+base+'/api/teaching']:{body:{project:{pages:Array.from({length:12},(_,index)=>({pageId:`p${index}`,actions:[]}))}}},
  ['POST '+base+'/api/composer/pick/start']:()=>({body:{requestId:'pick-'+(++picks)}}),
  ['POST '+base+'/api/composer/pick/status']:request=>({body:JSON.parse(request.body??'{}').requestId==='pick-1'?{canceled:true}:{canceled:false,token:'selected'}}),
  ['POST '+base+'/api/composer/import']:{body:{files:[{name:'我的课件.pptx',path:'/isolated/selected.pptx'}]}},
  ['POST '+base+'/api/import']:request=>{importedPath=JSON.parse(request.body??'{}').path;return {body:{jobId:'parse'}};},
  ['POST '+base+'/api/import/status']:{body:{status:'SUCCEEDED',pages:12}},
  ['POST '+base+'/api/import/open']:{body:{}},
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');
 const picker='id:import-courseware-picker >> label:导入 PPTX';
 await app.waitFor(picker);expect(app.shows('id:chat-surface >> label:导入 PPTX')).toBe(false);
 await app.press(picker);await app.waitUntil(()=>picks===1);expect(importedPath).toBe('');
 await app.waitUntil(()=>app.enabled(picker));await app.press(picker);await app.waitUntil(()=>importedPath!== '');expect(importedPath).toBe('/isolated/selected.pptx');
 await app.waitFor('text:已导入并解析 12 页课件');await app.waitFor('id:import-courseware-start');
},60000);

test('courseware tools open beside the conversation and preserve the composer',async()=>{
 const app=await open('./App.tsx',{width:1600,height:1000,network});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.waitFor('label:消息');
 await app.type('label:消息','尚未发送的教学要求');
 await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.waitFor('text:8 页正文');
 await app.waitFor('label:消息',{timeout:2000});
 expect(app.value('label:消息')).toBe('尚未发送的教学要求');
 expect(app.requests().filter(r=>r.url.endsWith('/api/editor/close')).length).toBe(0);
 await app.screenshot('.tools/results/native-interaction-workspace.png');
 await app.press('label:最大化工作面板');expect(app.shows('label:消息')).toBe(false);expect(app.shows('id:project-navigation')).toBe(true);
 await app.press('label:还原工作面板');expect(app.value('label:消息')).toBe('尚未发送的教学要求');
 await app.drag('label:调整工作面板宽度',{x:-700,y:0});await app.waitFor('label:展开导航');
 await app.waitUntil(()=>app.requests().some(r=>r.url.endsWith('/api/work-panel/width')));
 await app.press('label:展开导航');await app.waitFor('id:project-navigation');expect(app.value('label:消息')).toBe('尚未发送的教学要求');
});

test('settings use their own navigation and search is a dismissible dialog',async()=>{
 const app=await open('./App.tsx',{width:1600,height:1000,network});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.waitFor('label:消息');
 await app.type('label:消息','返回后继续编辑');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.press('label:设置');await app.waitFor('id:settings-navigation');
 expect(app.shows('id:project-navigation')).toBe(false);expect(app.shows('id:work-panel')).toBe(false);
 await app.press('label:快捷键');await app.press('label:返回对话');await app.waitFor('label:消息');
 expect(app.value('label:消息')).toBe('返回后继续编辑');await app.waitFor('text:8 页正文');
 await app.press('label:搜索');await app.waitFor('label:搜索对话内容');await app.press('label:关闭搜索');
 expect(app.value('label:消息')).toBe('返回后继续编辑');expect(app.shows('id:work-panel')).toBe(true);
 await app.screenshot('.tools/results/native-interaction-settings-return.png');
});

test('switching conversations restores only that session draft and work-panel tabs',async()=>{
 const app=await open('./App.tsx',{width:1600,height:1000,network});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.waitFor('label:消息');
 await app.type('label:消息','第一份草稿');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.press('label:另一份课件');await app.waitFor('label:消息');
 expect(app.value('label:消息')).toBe('');expect(app.shows('id:work-panel')).toBe(false);
 await app.type('label:消息','第二份草稿');await app.press('label:正在编写的课件');await app.waitFor('text:8 页正文');
 expect(app.value('label:消息')).toBe('第一份草稿');expect(app.shows('id:work-panel')).toBe(true);
 await app.press('label:关闭工作面板');expect(app.value('label:消息')).toBe('第一份草稿');expect(app.shows('id:work-panel')).toBe(false);
 await app.press('label:展开工作面板');await app.waitFor('text:8 页正文');expect(app.value('label:消息')).toBe('第一份草稿');
});

test('select controls display the selected value and persist the chosen mode',async()=>{
 const app=await open('./App.tsx',{width:1440,height:1000,network});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:AI 偏好');
 expect(app.shows('text:Agent')).toBe(true);
 await app.press('label:默认对话模式');await app.press('text:只读对话');
 expect(app.requests().some(r=>r.body?.includes('"defaultMode":"chat"'))).toBe(true);
});

test('confirming a plan verifies approval before continuing in the same chat',async()=>{
 const plan:any={sha256:'current-plan',approvedSha256:null,title:'认识分数',visualBible:{artDirection:'清新插画',characters:'小狐狸',setting:'森林课堂'},pages:[{pageId:'body-1',title:'分数概念',visibleText:['什么是分数'],visualIntent:'苹果分成两半',narration:'请观察这两个部分。'},{pageId:'quiz',title:'练习',visibleText:['选出一半'],quiz:{},narration:'请回答问题。'},{pageId:'checkpoint',title:'讨论',visibleText:['一起讨论'],teaching:{question:'为什么？'}}]};
 const calls:string[]=[],prompts:string[]=[];
 const app=await open('./App.tsx',{width:1600,height:1000,network:{...network,
  [base+'/api/chat/state?id=one']:()=>({body:{session:sessions[0],entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{},workflowReview:plan.approvedSha256?{key:'assets:current-plan',label:'查看页面和图片'}:{key:'plan:current-plan',label:'审阅课件规划'}}}),
  [base+'/api/workflow?id=one']:()=>({body:{task:{taskType:'scene',educationContext:{bodyPageLimit:8}},plan}}),
  ['POST '+base+'/api/plan/approve']:request=>{calls.push('approve');const input=JSON.parse(request.body??'{}');expect(input.sessionId).toBe('one');expect(input.sha256).toBe('current-plan');plan.approvedSha256=plan.sha256;return {body:{plan}};},
  ['POST '+base+'/api/scene']:{body:[]},
  ['POST '+base+'/api/chat/input']:request=>{calls.push('continue');const input=JSON.parse(request.body??'{}');expect(input.sessionId).toBe('one');prompts.push(input.text);return {body:{accepted:true}};},
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.waitFor('label:消息');
 await app.type('label:消息','需要保留的补充说明');
 await app.waitFor('label:确认课件规划并继续');expect(app.shows('label:恢复当前阶段')).toBe(false);await app.waitFor('text:清新插画');await app.waitFor('text:学生可见文字：什么是分数');await app.waitFor('text:画面意图：苹果分成两半');await app.waitFor('text:讲解词：请观察这两个部分。');await app.waitFor('text:1 页正文 · 1 页 Quiz · 1 页互动');expect(app.shows('text:讲解词：请回答问题。')).toBe(false);await app.press('label:第 2 页 练习');await app.waitFor('text:讲解词：请回答问题。');await app.press('label:确认课件规划并继续');await app.waitUntil(()=>calls.length===2);
 expect(calls).toEqual(['approve','continue']);expect(prompts[0]).toContain('生成封面');expect(app.value('label:消息')).toBe('需要保留的补充说明');
 await app.waitUntil(()=>app.enabled('label:恢复当前阶段'));await app.press('label:恢复当前阶段');await app.waitUntil(()=>prompts.length===2);expect(prompts[1]).toContain('不要重复提交或替换已完成素材');expect(prompts[1]).toContain('保留规划确认和首图画风确认');
},60000);

test('running agent blocks plan approval',async()=>{
 const session=sessions[0],state:any={session,entries:[],busy:true,model:{mode:'managed',modelId:'test'},editor:{}};
 const plan={sha256:'plan',approvedSha256:null,title:'规划',pages:[]};let approvals=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  [base+'/api/chat/state?id=one']:()=>({body:state}),
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/plan/approve']:()=>{approvals++;return {body:{}};},
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.waitFor('label:确认课件规划并继续');await app.waitUntil(()=>!app.enabled('label:确认课件规划并继续'));expect(approvals).toBe(0);
 state.busy=false;await app.waitUntil(()=>app.enabled('label:确认课件规划并继续'),{timeout:15000});
},60000);

test('running agent blocks resuming image generation',async()=>{
 const session=sessions[0],state:any={session,entries:[],busy:true,model:{mode:'managed',modelId:'test'},editor:{}};
 const plan={sha256:'plan',approvedSha256:'plan',title:'规划',pages:[{pageId:'page',title:'封面',visibleText:[]}]};
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  [base+'/api/chat/state?id=one']:()=>({body:state}),
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/scene']:{body:[]},
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.waitFor('id:scene-preview-workspace');expect(app.shows('label:恢复当前阶段')).toBe(false);
 state.busy=false;await app.waitFor('label:恢复当前阶段',{timeout:15000});await app.waitUntil(()=>app.enabled('label:恢复当前阶段'));
},60000);

test('image list refreshes and ignores candidates from an older plan',async()=>{
 const session=sessions[0],plan={sha256:'current',approvedSha256:'current',title:'规划',pages:[{pageId:'cover',title:'封面',visibleText:[]}]};
 let rows:any[]=[];
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  [base+'/api/chat/state?id=one']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/scene']:()=>({body:rows}),
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.press('label:展开工作面板');await app.press('label:课件规划');await app.press('label:最大化工作面板');await app.waitFor('id:scene-preview-details');
 rows=[{intentId:'old',pageId:'cover',planSha256:'old',current:true,phase:'ready',model:'旧规划图片',asset:{sha256:'old'},selected:true,target:{kind:'visualMaster'}},{intentId:'new',pageId:'cover',planSha256:'current',current:true,phase:'ready',model:'新规划图片',asset:{sha256:'new'},target:{kind:'visualMaster'}}];
 await app.waitFor('id:scene-preview-details >> text:已生成，可预览',{timeout:15000});expect(app.shows('text:已采用')).toBe(false);
},60000);

test('submitted image status updates without submitting another task',async()=>{
 const session=sessions[0],plan={sha256:'current',approvedSha256:'current',title:'规划',pages:[{pageId:'cover',title:'封面',visibleText:[]}]};
 const row={intentId:'pending',pageId:'cover',planSha256:'current',current:true,phase:'submitted',model:'图片模型',target:{kind:'visualMaster'}};let queries=0,submissions=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  [base+'/api/chat/state?id=one']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/scene']:(request:any)=>{const input=JSON.parse(request.body??'{}');if(input.action==='status'){queries++;return {body:{...row,task:{state:'ready'}}};}if(input.action==='submitConfirmed')submissions++;return {body:[row]};},
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.press('label:展开工作面板');await app.press('label:课件规划');await app.press('label:最大化工作面板');
 await app.waitFor('id:scene-preview-details >> text:已生成，可预览',{timeout:15000});expect(queries).toBeGreaterThan(0);expect(submissions).toBe(0);
},60000);

test('scene preview preserves backend diagnostics and explains the read-only stage',async()=>{
 const session=sessions[0],plan={sha256:'current',approvedSha256:'current',title:'规划',pages:[{pageId:'cover',title:'封面',visibleText:[]}]};
 const row={intentId:'failed',pageId:'cover',planSha256:'current',current:true,phase:'submitted',model:'图片模型',target:{kind:'visualMaster'}};
 const app=await open('./App.tsx',{width:1440,height:1000,network:{...network,
  [base+'/api/chat/state?id=one']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/scene']:(request:any)=>{
   const input=JSON.parse(request.body??'{}');
   if(input.action==='status')return {body:{...row,phase:'failed',task:{state:'failed',errorCode:'IMAGE_UPSTREAM_FAILED',upstreamResponse:{status:503,requestId:'req-123',body:'upstream response detail'}}}};
   return {body:[row]};
  },
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.press('label:展开工作面板');await app.press('label:课件规划');await app.press('label:最大化工作面板');
 await app.waitFor('text:当前为图片预览，PPT 保存就绪后即可编辑。');
 await app.waitFor('label:HTTP 503 · req-123');expect(app.shows('text:upstream response detail')).toBe(false);
 await app.press('label:HTTP 503 · req-123');await app.waitFor('text:upstream response detail');
},60000);

test('image archive waits until the completed task is settled',async()=>{
 const session=sessions[0],plan={sha256:'current',approvedSha256:'current',title:'规划',pages:[{pageId:'cover',title:'封面',visibleText:[]}]};
 const row={intentId:'pending',pageId:'cover',planSha256:'current',current:true,phase:'submitted',model:'图片模型',target:{kind:'visualMaster'}};let settled=false,archives=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  [base+'/api/chat/state?id=one']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/scene']:(request:any)=>{const input=JSON.parse(request.body??'{}');if(input.action==='status')return {body:{...row,task:{state:'ready',feeState:settled?'settled':'pending'}}};if(input.action==='archive'){archives++;return {body:{}};}return {body:[row]};},
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.waitFor('id:scene-preview-workspace');await app.press('label:刷新图片状态');expect(archives).toBe(0);
 settled=true;
 await app.waitUntil(()=>archives===1,{timeout:10000});
},60000);

test('confirming cover style adopts image before continuing the original workflow',async()=>{
 const session=sessions[0],plan={sha256:'plan',approvedSha256:'plan',title:'规划',pages:[{pageId:'cover',title:'封面',visibleText:[]}]};
 const row:any={intentId:'image',pageId:'cover',planSha256:'plan',current:true,selected:false,target:{kind:'visualMaster'},asset:{sha256:'asset'}};const calls:string[]=[];
 let replacement:'absent'|'pending'|'ready'='absent',selected=false,reviewFinished=false,adoptionPolls=0;
 const newCover=()=>({...row,intentId:'replacement',selected,phase:'submitted',
  ...(replacement==='pending'?{asset:null,task:{state:'queued'}}:{asset:{sha256:'new-asset'}})});
 const app=await open('./App.tsx',{width:1440,height:960,network:{...network,
  [base+'/api/chat/state?id=one']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/scene']:(request:any)=>{const input=JSON.parse(request.body??'{}');if(input.action==='adoptStart'){calls.push('adopt:'+input.args.intentId);return {body:{requestId:input.args.requestId}};}if(input.action==='adoptStatus'){adoptionPolls++;if(!reviewFinished)return {body:{pending:true}};selected=true;return {body:{pending:false,result:[row,newCover()]}};}if(input.action==='status')return {body:newCover()};if(input.action==='preview')return {body:{image:input.args.intentId==='replacement'?newCover():row,dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPAAAACMCAIAAADN17N/AAABoklEQVR4nO3csQmAUBAFQauxLKu0KyMzQ4tQ+McyMAVcsOm77bofyNiWXwA/EjQpgiZF0KQImhRBkyJoUgRNiqBJETQpgiZF0KQImhRBkyJoUgRNiqBJETQpgiZF0KQImhRBkyJoUgRNiqBJ+Rr0fpzwL0GTImhSBE2KoEkRNCmCJkXQpAiaFEGTImhSBE2KoEkRNCkrg4ZRBE2KoEkRNCmCJkXQpAiaFEGTImhSBE2KoEkRNCmCJkXQpAiaFEGTImhSBE2KoEkRNCmCJkXQpAiaFEGTImhSBE2KV2CMI2hSBE2KoEkRNCmCJkXQpAiaFEGTsjJoGEXQpAiaFEGTImhSBE2KoEkRNCmCJkXQpAiaFEGTImhSBE2KoEkRNCmCJkXQpAiaFEGTImhSrL4ZR9CkCJoUQZMiaFIETYqgSRE0KYImZWXQMIqgSRE0KYImRdCkCJoUQZMiaFIETYqgSRE0KYImRdCkCJoUQZMiaFIETYqgSRE0KYImRdCkCJoUQZMiaFIETYqgSRE0KYImRdCkCJoUQZMiaFIETYqgSRE0KS9QzDvmR4IpdAAAAABJRU5ErkJggg=='}};return {body:replacement==='absent'?[row]:[row,newCover()]};},
  ['POST '+base+'/api/chat/input']:(request:any)=>{const input=JSON.parse(request.body??'{}');calls.push(input.text);if(calls.length===1)replacement='pending';return {body:{accepted:true}};},
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.press('label:最大化工作面板');await app.waitFor('id:scene-preview-stage');
 const approval='label:采用此风格，生成剩余页面';
 await app.waitFor(approval);
 await app.waitUntil(()=>app.enabled(approval),{timeout:15000});
 expect(app.shows('id:courseware-workflow-scroll')).toBe(false);
 await app.press('label:隐藏页面详情');await app.waitFor('id:scene-preview-details',{state:'gone'});
 await app.waitFor(approval);await app.press('label:显示页面详情');
 await app.type('label:描述需要调整的画风','使用水彩风格');await app.press('label:修改封面画风');await app.waitUntil(()=>calls.length===1);expect(calls[0]).toContain('使用水彩风格');expect(calls[0]).toContain('在我确认前不要采用新封面');
 await app.waitFor('text:正在等待图片服务，原任务已保留。',{timeout:10000});
 expect(app.shows(approval)).toBe(false);
 replacement='ready';
 await app.waitFor(approval,{timeout:15000});
 await app.waitUntil(()=>app.enabled(approval),{timeout:15000});
 await app.press('label:还原工作面板');await app.waitFor(approval);
 await app.press(approval);await app.waitFor('label:正在核对封面…');
 await app.waitFor('text:已收到画风选择，正在核对封面…');
 await app.waitUntil(()=>adoptionPolls>0);expect(calls.length).toBe(2);
 reviewFinished=true;await app.waitUntil(()=>calls.length===3);
 expect(calls[1]).toBe('adopt:replacement');expect(calls[2]).toContain('我已确认封面画风');expect(calls[2]).toContain('不要重复提交');expect(calls[2]).not.toContain('音乐');
},60000);

test('leaving an edited file asks before changing the work-panel tab',async()=>{
 let writes=0,content='原始材料';
 const app=await open('./App.tsx',{width:1600,height:1000,network:{...network,
  ['POST '+base+'/api/fs/list']:{body:{entries:[{name:'lesson.md',path:'lesson.md',kind:'file'}]}},
  ['POST '+base+'/api/fs/read']:()=>({body:{kind:'text',content,sha256:'hash-'+writes}}),
  ['POST '+base+'/api/fs/write']:request=>{writes++;content=JSON.parse(request.body??'{}').content;return {body:{saved:true}};},
  ['POST '+base+'/api/canvas']:{body:{projectId:'canvas:one',revision:null,document:null}},
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.press('label:展开工作面板');await app.press('label:添加工具');await app.press('label:文件');
 await app.waitFor('label:lesson.md');await app.press('label:lesson.md');await app.press('label:查看源码');await app.type('id:workspace-file-editor','修订');
 app.onDialog(()=> '继续编辑');await app.rightClick('label:切换到 课件工作区');await app.chooseMenuItem('关闭右侧标签');
 expect(app.shows('id:workspace-file-editor')).toBe(true);expect(writes).toBe(0);
 app.onDialog(()=> '保存并继续');await app.press('label:添加工具');await app.waitFor('label:媒体画布');await app.press('label:媒体画布');
 expect(writes).toBe(1);expect(app.shows('id:workspace-file-editor')).toBe(false);expect(app.shows('label:消息')).toBe(true);
});

test('session context actions target the clicked session without replacing the current conversation',async()=>{
 const changed:any[]=[];
 const app=await open('./App.tsx',{width:1440,height:1000,network:{...network,
  ['POST '+base+'/api/rpc']:request=>{const input=JSON.parse(request.body??'{}');changed.push(input);return {body:{}};},
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');await app.waitFor('label:消息');await app.type('label:消息','保留当前任务');
 await app.rightClick('label:另一份课件');await app.chooseMenuItem('重命名任务');await app.waitFor('label:任务名称');await app.screenshot('.tools/results/native-rename-dialog.png');
 await app.clear('label:任务名称');await app.type('label:任务名称','修改另一份标题');await app.press('label:保存');
 await app.waitUntil(()=>changed.some(input=>input.method==='session.rename'));
 expect(changed.find(input=>input.method==='session.rename').params).toEqual({id:'two',title:'修改另一份标题'});
 expect(app.value('label:消息')).toBe('保留当前任务');
 app.onDialog(()=> '删除');await app.rightClick('label:另一份课件');await app.chooseMenuItem('删除任务');
 await app.waitUntil(()=>changed.some(input=>input.method==='session.delete'));
 expect(changed.find(input=>input.method==='session.delete').params.id).toBe('two');expect(app.value('label:消息')).toBe('保留当前任务');
});

test('work-panel tab menu closes tabs and keeps the launcher open',async()=>{
 const app=await open('./App.tsx',{width:1600,height:1000,network:{...network,
  ['POST '+base+'/api/fs/list']:{body:{entries:[]}},
 }});
 await app.waitFor('label:正在编写的课件');await app.press('label:正在编写的课件');
 await app.press('label:展开工作面板');await app.waitFor('label:切换到 课件工作区');
 const add=async(label:string)=>{await app.press('label:添加工具');await app.press('label:'+label);await app.waitFor('label:切换到 '+label);};
 await add('文件');await add('变更审阅');
 await app.rightClick('label:切换到 文件');await app.chooseMenuItem('关闭右侧标签');
 await app.waitFor('label:切换到 变更审阅',{state:'gone'});
 expect(app.shows('label:切换到 课件工作区')).toBe(true);
 await app.rightClick('label:切换到 文件');await app.chooseMenuItem('关闭其他标签');
 await app.waitFor('label:切换到 课件工作区',{state:'gone'});
 await app.rightClick('label:切换到 文件');await app.chooseMenuItem('关闭全部标签');
 await app.waitFor('label:切换到 文件',{state:'gone'});
 await app.waitFor('id:work-panel >> label:课件工作区');
});

test('a file-manager tab is inherited once within a project without opening or selecting it',async()=>{
 const otherProject={name:'独立项目',path:'/isolated/other'};
 const other={...sessions[0],id:'three',title:'独立课件',projectPath:otherProject.path};
 const app=await open('./App.tsx',{width:1600,height:1000,network:{...network,
  [base+'/api/bootstrap']:{body:{...bootstrap,projects:[...bootstrap.projects,otherProject],sessions:[...sessions,other]}},
  [base+'/api/chat/state?id=three']:{body:{session:other,entries:[],busy:false,model:{mode:'managed',modelId:'test-model'},editor:{}}},
  ['POST '+base+'/api/fs/list']:{body:{entries:[]}},
 }});
 const select=async(title:string)=>{await app.press('id:project-navigation >> label:'+title);await app.waitFor('id:conversation-topbar >> text:'+title);await app.waitFor('label:消息');};
 await app.waitFor('label:正在编写的课件');await select('正在编写的课件');
 await app.press('label:展开工作面板');await app.press('label:添加工具');await app.press('label:文件');
 await app.waitFor('label:切换到 文件');
 await select('独立课件');await app.press('label:展开工作面板');await app.waitFor('label:切换到 课件工作区');
 expect(app.shows('label:切换到 文件')).toBe(false);
 await select('正在编写的课件');await app.waitFor('label:切换到 文件');
 await select('另一份课件');await app.waitFor('id:work-panel',{state:'gone'});
 await app.press('label:展开工作面板');await app.waitFor('label:切换到 课件工作区');await app.waitFor('label:切换到 文件');
 await app.press('label:关闭 文件');await app.waitFor('label:切换到 文件',{state:'gone'});
 await select('正在编写的课件');await app.waitFor('label:切换到 文件');
 await select('另一份课件');await app.waitFor('label:切换到 课件工作区');
 expect(app.shows('label:切换到 文件')).toBe(false);
});
