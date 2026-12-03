import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test,type StubRequest} from 'nsh/test';
const base='http://127.0.0.1:8795';
test('locking and binding speech each stay completed if the following refresh fails',async()=>{
 const session={id:'write-branches',title:'教学操作刷新',projectPath:'/isolated/write-branches',mode:'agent'};
 const project={source:{revision:'source-1'},teachingRevision:'teaching-1',pages:[{pageId:'page-1',title:'第一页',locked:false,actions:[{id:'speech-1',type:'speech',text:'讲解内容'}]}]};let locks=0,adopts=0,archives=0,fail=false;
 const job={intentId:'intent-1',actionId:'speech-1',model:'测试语音',phase:'submitted',task:{state:'ready'}};
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=write-branches']:{body:{entries:[],busy:false,session,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=write-branches']:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/teaching']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='context')return fail?{status:500,body:{error:'读取暂时失败'}}:{body:{project}};if(input.action==='narration-context')return {body:{audioReady:false}};if(input.action==='lock'){locks++;fail=true;}return {body:{}};},
  ['POST '+base+'/api/teaching/tts']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='models')return {body:[{model:'测试语音'}]};if(input.action==='list')return {body:[job]};if(input.action==='archive')archives++;if(input.action==='adopt'){adopts++;fail=true;}return {body:{}};},
 }});
 await app.waitFor('label:教学操作刷新');await app.press('label:教学操作刷新');await app.press('label:设置');await app.press('label:AI 偏好');await app.press('label:打开教学面板');await app.waitFor('label:锁定本页');
 await app.waitFor('id:fixed-courseware >> label:构建预览');
 expect(app.enabled('id:fixed-courseware >> label:构建预览')).toBe(false);
 await app.press('label:锁定本页');await app.waitFor('text:操作已完成，教学内容刷新未完成。请点击“刷新教学”后继续编辑。');expect(locks).toBe(1);
 fail=false;await app.press('label:刷新教学');await app.waitFor('label:语音与订单');await app.press('label:语音与订单');await app.waitFor('label:归档并绑定');await app.press('label:归档并绑定');
 await app.waitFor('text:操作已完成，教学内容刷新未完成。请点击“刷新教学”后继续编辑。');expect(archives).toBe(1);expect(adopts).toBe(1);await app.waitFor('label:归档并绑定',{state:'gone'});
},60000);
test('generated narration is not generated twice when refresh fails',async()=>{
 const session={id:'generate-refresh',title:'生成后刷新',projectPath:'/isolated/generate-refresh',mode:'agent'};
 const project={source:{revision:'source-1',sha256:'hash'},teachingRevision:'teaching-1',pages:[{pageId:'page-1',title:'第一页',locked:false,actions:[]}]};let generated=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=generate-refresh']:{body:{entries:[],busy:false,session,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=generate-refresh']:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/teaching']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='narration'){generated++;return {body:{saved:true}};}if(input.action==='context')return generated?{status:500,body:{error:'读取暂时失败'}}:{body:{project}};return {body:{}};},
 }});
 await app.waitFor('label:生成后刷新');await app.press('label:生成后刷新');await app.press('label:设置');await app.press('label:AI 偏好');await app.press('label:打开教学面板');await app.waitFor('label:生成讲解词');await app.press('label:生成讲解词');await app.press('label:保存');
 await app.waitFor('text:操作已完成，教学内容刷新未完成。请点击“刷新教学”后继续编辑。');await app.waitFor('label:讲解要求',{state:'gone'});expect(generated).toBe(1);
},60000);
test('a saved narration is not resubmitted when its refresh fails',async()=>{
 const session={id:'save-refresh',title:'保存后刷新',projectPath:'/isolated/save-refresh',mode:'agent'};
 const project={source:{revision:'source-1'},teachingRevision:'teaching-1',pages:[{pageId:'page-1',title:'第一页',locked:false,actions:[{id:'speech-1',type:'speech',text:'原讲解'}]}]};let writes=0,fail=false;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=save-refresh']:{body:{entries:[],busy:false,session,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=save-refresh']:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/teaching']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='write-narration'){writes++;fail=true;return {body:{ok:true}};}if(input.action==='context')return fail?{status:500,body:{error:'读取暂时失败'}}:{body:{project}};return {body:{}};},
 }});
 await app.waitFor('label:保存后刷新');await app.press('label:保存后刷新');await app.press('label:设置');await app.press('label:AI 偏好');await app.press('label:打开教学面板');await app.waitFor('label:编辑讲解词');
 await app.press('label:编辑讲解词');await app.press('label:保存');await app.waitFor('text:操作已完成，教学内容刷新未完成。请点击“刷新教学”后继续编辑。');await app.waitFor('label:第 1 段讲解',{state:'gone'});expect(writes).toBe(1);
 fail=false;await app.press('label:刷新教学');await app.waitFor('text:操作已完成，教学内容刷新未完成。请点击“刷新教学”后继续编辑。',{state:'gone'});expect(writes).toBe(1);
},60000);
test('saved narration refresh waits until the editing dialog is closed',async()=>{
 const session={id:'refresh-narration',title:'刷新讲解',projectPath:'/isolated/refresh',mode:'agent'};
 const makeProject=(text:string,revision:string)=>({source:{revision:'source-1'},teachingRevision:revision,pages:[{pageId:'page-1',title:'第一页',locked:false,actions:[{id:'speech-1',type:'speech',text}]}]});
 let project=makeProject('原来的讲解','teaching-1'),entries:any[]=[],reads=0,polls=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=refresh-narration']:()=>{polls++;return {body:{entries,busy:false,session,model:{mode:'managed',modelId:'test'},editor:{}}};},
  [base+'/api/workflow?id=refresh-narration']:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/teaching']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='context'){reads++;return {body:{project}};}return {body:{}};},
 }});
 await app.waitFor('id:home-hero');await app.press('label:刷新讲解');await app.press('label:设置');await app.press('label:AI 偏好');await app.press('label:打开教学面板');
 await app.waitFor('text:原来的讲解');await app.press('label:编辑讲解词');await app.waitFor('label:第 1 段讲解');
 const oldReads=reads,oldPolls=polls;project=makeProject('Chat 保存的新讲解','teaching-2');entries=[{id:'1:1',role:'toolResult',toolName:'ppt_propose_page_narration',text:JSON.stringify({kind:'page-narration',applied:true,saved:true,pageNumber:1,baseline:{pageId:'page-1'},teachingRevision:'teaching-2'})}];
 await app.waitUntil(()=>polls>=oldPolls+3);expect(reads).toBe(oldReads);await app.press('label:取消');await app.waitFor('text:Chat 保存的新讲解');expect(reads).toBe(oldReads+1);
},60000);
test('native teaching page edits narration without exposing action JSON',async()=>{
 const session={id:'narration-session',title:'讲解课件',projectPath:'/isolated/narration',mode:'agent'};
 const project={source:{revision:'source-1'},teachingRevision:'teaching-1',pages:[{pageId:'page-1',title:'第一页',locked:false,actions:[{id:'speech-1',type:'speech',text:'原来的讲解'},{id:'wait-1',type:'wait',durationMs:1000}]}]};let written:any;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'讲解项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=narration-session']:{body:{entries:[],busy:false,session,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=narration-session']:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/teaching']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='context')return {body:{project}};if(input.action==='narration-context')return {body:{}};if(input.action==='write-narration'){written=input;return {body:{ok:true}};}return {body:{}};},
 }});
 await app.waitFor('id:home-hero');await app.press('label:讲解课件');await app.press('label:设置');await app.press('label:AI 偏好');await app.press('label:打开教学面板');
 await app.waitFor('label:编辑讲解词');await app.press('label:编辑讲解词');await app.waitFor('label:第 1 段讲解');
 await app.clear('label:第 1 段讲解');await app.type('label:第 1 段讲解','更新后的讲解');await app.press('label:保存');await app.waitUntil(()=>!!written);
 expect(written.args.edits['speech-1']).toBe('更新后的讲解');expect(written.args.expectedTeachingRevision).toBe('teaching-1');expect(written.args.actions).toBe(undefined);
},60000);

test('history restore requires confirmation and identifies a history record',async()=>{
 const session={id:'history-teaching',title:'历史课件',projectPath:'/isolated/history',mode:'agent'},project={source:{revision:'source-1'},teachingRevision:'teaching-1',pages:[{pageId:'target',title:'第一页',locked:false,actions:[]}]};let restored:any,restoreCount=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'历史项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=history-teaching']:{body:{entries:[],busy:false,session,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=history-teaching']:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/teaching']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='context')return restored?{status:500,body:{error:'读取暂时失败'}}:{body:{project}};if(input.action==='history')return {body:{skippedEntryCount:2,entries:[{pageId:'deleted',pageNumber:2,teachingRevision:'old',sourceRevision:'source-old',omittedAudioCount:1,omittedCueCount:3,actions:[{id:'s',type:'speech',text:'旧讲解'}]}]}};if(input.action==='restore-history'){restored=input;restoreCount++;}return {body:{}};},
 }});
 await app.waitFor('id:home-hero');await app.press('label:历史课件');await app.press('label:设置');await app.press('label:AI 偏好');await app.press('label:打开教学面板');await app.press('label:教学历史');await app.waitFor('text:有 2 条历史记录无法恢复，已跳过。');await app.waitFor('text:恢复不包含 1 项音频和 3 项视觉标注。');await app.press('label:恢复到页面');await app.press('label:保存');
 await app.waitFor('text:请先确认恢复');expect(restored).toBe(undefined);await app.press('label:确认恢复');await app.press('text:确认恢复');await app.press('label:保存');await app.waitUntil(()=>!!restored);expect(restored.args.pageId).toBe('target');expect(restored.args.expectedSourceRevision).toBe('source-1');expect(restored.args.expectedTeachingRevision).toBe('teaching-1');expect(restored.args.historyPageId).toBe('deleted');expect(restored.args.historyRevision).toBe('old');expect(restored.args.actions).toBe(undefined);
 await app.waitFor('text:操作已完成，教学内容刷新未完成。请点击“刷新教学”后继续编辑。');await app.waitFor('label:目标页码',{state:'gone'});expect(restoreCount).toBe(1);
},60000);

test('saved media adopts the original order and clears it from the teaching library', async () => {
 const session = { id: 'media-adoption', title: '课件媒体订单', projectPath: '/isolated/media', mode: 'agent' };
 const project = { source: { revision: 'source-1' }, teachingRevision: 'teaching-1', pages: [] };
 const order = { kind: 'video', pageNumber: 2, sourceSha256: 'source-hash', intentId: 'original-video' };
 let adopted;
 const app = await open('./App.tsx', { width: 1440, height: 960, network: {
  [base+'/api/bootstrap']: { body: { settings: { theme: 'light' }, projects: [{ name: '项目', path: session.projectPath }],
    sessions: [session], groups: [], providers: [], auth: authenticated } },
  [base+'/api/chat/state?id=media-adoption']: { body: { entries: [], busy: false, session, model: { mode: 'managed', modelId: 'test' }, editor: {} } },
  [base+'/api/workflow?id=media-adoption']: { body: { task: { taskType: 'import', sourcePath: 'lesson.pptx' } } },
  ['POST '+base+'/api/rpc']: { body: {} },
  ['POST '+base+'/api/teaching']: (request: StubRequest) => {
   const input = JSON.parse(request.body ?? "");
   if (input.action === 'context') return { body: { project } };
   if (input.action === 'media-context') return { body: { jobs: [order, { ...order, kind: 'tts' }] } };
   if (input.action === 'media-refresh') { adopted = input.args; return { body: { saved: true } }; }
   return { body: {} };
  },
 } });
 await app.waitFor('label:课件媒体订单'); await app.press('label:课件媒体订单');
 await app.press('label:设置');await app.press('label:AI 偏好');await app.press('label:打开教学面板');
 await app.press('label:查看待采用音乐与视频'); await app.waitFor('text:第 2 页 · 视频');
 await app.press('label:查询原订单并采用'); await app.waitFor('text:暂无待采用的音乐或视频。');
 expect(adopted).toEqual(order);
}, 60000);
