import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795',path='.deckwise-ppt/projects/lesson';
function fixture(){
 const session={id:'presentation',title:'普通 PPT 任务',mode:'agent',projectPath:'/isolated/project'};
 let project:any={projectPath:path,hasSvg:true,pptxPath:null,needsPptxRegeneration:false,qualityIssue:null},opens=0,dirty=false,saves=0,preview:any;const prompts:string[]=[];
 const network:any={
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'教学',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=presentation']:()=>({body:{session,presentationPreview:preview,entries:[{id:'user',role:'user',text:'做一份分数课件'}],busy:false,model:{modelId:'test'},editor:{}}}),
  [base+'/api/workflow?id=presentation']:{body:{task:{taskType:'plain'}}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/open']:{body:{url:base+'/module.html'}},['POST '+base+'/api/work-panel/width']:{body:{}},
  ['POST '+base+'/api/presentation']:(request:any)=>{const input=JSON.parse(request.body??'{}');if(input.action==='inspect')return {body:{path,project,repairPrompt:'修复报告中的错误'}};if(input.action==='open'){opens++;return {body:{url:'http://127.0.0.1:8795/test-preview',nativeWebview:{testOnlySandboxBypass:true}}};}if(input.action==='status')return {body:{dirty}};if(input.action==='request'){saves++;dirty=false;return {body:{}};}return {body:{}};},
  ['POST '+base+'/api/chat/input']:(request:any)=>{prompts.push(JSON.parse(request.body??'{}').text);return {body:{}};},
 };
 return {network,requestPreview:()=>{preview={path,requestId:'preview-once'};},opens:()=>opens,prompts,saves:()=>saves,dirty:()=>{dirty=true;},setProject:(value:any)=>{project={...project,...value};}};
}
async function enter(network:any){const app=await open('./App.tsx',{width:1600,height:1000,network});await app.waitFor('label:普通 PPT 任务');await app.press('label:普通 PPT 任务');await app.press('label:展开工作面板');await app.waitFor('id:presentation-workspace');return app;}
test('a saved PPTX opens in the workspace despite an older unapproved story',async()=>{
 const f=fixture();
 f.network[base+'/api/workflow?id=presentation']={body:{
  task:{taskType:'scene',generated:true,sourcePath:'saved.pptx'},story:{sha256:'old-draft',approvedSha256:null},
 }};
 const app=await open('./App.tsx',{width:1600,height:1000,network:f.network});
 await app.waitFor('label:普通 PPT 任务');
 await app.press('label:普通 PPT 任务');
 await app.press('label:展开工作面板');
 await app.waitFor('id:office-surface');
 expect(app.shows('label:确认故事并继续')).toBe(false);
},60000);
test('plain courseware auto-opens SVG once and preserves Chat while PPT export and quality state change',async()=>{
 const f=fixture(),app=await enter(f.network);await app.waitUntil(()=>f.opens()===1);await app.waitFor('id:presentation-svg-editor');await app.type('label:消息','尚未发送的教学要求');await app.press('label:刷新课件进度');await app.press('label:刷新课件进度');expect(f.opens()).toBe(1);await app.press('label:生成可编辑 PPT');await app.waitUntil(()=>f.prompts.length===1);expect(f.prompts[0]).toContain('生成可编辑');
 f.setProject({pptxPath:path+'/exports/lesson.pptx',needsPptxRegeneration:true,qualityIssue:'修改后需要重新完成质量检查'});await app.press('label:刷新课件进度');await app.waitFor('label:在 Chat 中修复当前页面');expect(app.enabled('label:生成可编辑 PPT')).toBe(false);await app.press('label:在 Chat 中修复当前页面');await app.waitUntil(()=>f.prompts.length===2);expect(f.prompts[1]).toBe('修复报告中的错误');
 expect(app.shows('id:office-surface')).toBe(false);
 f.setProject({needsPptxRegeneration:false,qualityIssue:null});await app.press('label:刷新课件进度');
 await app.waitFor('id:office-surface');
 expect(app.value('label:消息')).toBe('尚未发送的教学要求');
},60000);
test('leaving SVG edits cancels navigation or saves before switching panels',async()=>{
 const f=fixture(),app=await enter(f.network);await app.waitUntil(()=>f.opens()===1);f.dirty();app.onDialog(()=> '继续编辑');await app.press('label:课件规划');await app.waitFor('text:已保留当前页面编辑');await app.waitFor('id:presentation-workspace');expect(f.saves()).toBe(0);app.onDialog(()=> '保存并继续');await app.press('label:课件规划');await app.waitUntil(()=>f.saves()===1);await app.waitFor('id:courseware-workflow-scroll');expect(app.shows('id:presentation-workspace')).toBe(false);
 await app.press('label:课件编辑');
 await app.waitFor('id:presentation-workspace');
 expect(app.requests().some(request=>request.url.endsWith('/api/editor/open'))).toBe(false);
},60000);
test('Agent preview requests open the workspace once and preserve the unsent Chat draft',async()=>{
 const f=fixture(),app=await open('./App.tsx',{width:1600,height:1000,network:f.network});await app.waitFor('label:普通 PPT 任务');await app.press('label:普通 PPT 任务');await app.type('label:消息','继续生成前保留这些要求');f.requestPreview();await app.waitFor('id:presentation-workspace');await app.waitUntil(()=>f.opens()===1);expect(app.value('label:消息')).toBe('继续生成前保留这些要求');await app.press('label:关闭工作面板');await app.waitFor('label:展开工作面板');await app.wait(1500);expect(app.shows('id:presentation-workspace')).toBe(false);expect(f.opens()).toBe(1);
},60000);
test('chat confirms export only for the current saved SVG preview',async()=>{
 const f=fixture(),session={id:'presentation',title:'普通 PPT 任务',mode:'agent',projectPath:'/isolated/project'};
 const entries=[{id:'1:0',role:'user',text:'做一份分数课件'},{id:'2:0',role:'toolResult',toolName:'courseware_presentation_prepare',text:'{}'}];
 f.network[base+'/api/chat/state?id=presentation']={body:{session,entries,busy:false,model:{modelId:'test'},editor:{}}};
 const app=await open('./App.tsx',{width:1600,height:1000,network:f.network});
 await app.waitFor('label:普通 PPT 任务');await app.press('label:普通 PPT 任务');await app.waitFor('label:确认并导出 PPTX');
 f.dirty();await app.press('label:确认并导出 PPTX');await app.waitFor('text:请先保存页面修改，再确认导出。');expect(f.prompts.length).toBe(0);
 f.setProject({pptxPath:path+'/exports/lesson.pptx'});await app.press('label:确认并导出 PPTX');await app.waitFor('id:courseware-chat-continue',{state:'gone'});
 expect(f.prompts.length).toBe(0);
},60000);
test('chat folds teaching details above the composer and checks the saved revision before continuing',async()=>{
 const f=fixture(),session={id:'presentation',title:'普通 PPT 任务',mode:'agent',projectPath:'/isolated/project'};let revision=9;
 const first='第 1 页 · 本页缺少动画。',last='第 3 页 · 第 10 段讲解尚未保存配音。';
 const issues=[{code:'AUDIO_MISSING',pageNumber:2,segmentNumber:3,message:'第 2 页第 3 段讲解尚未保存配音。'},
  ...Array.from({length:10},(_,index)=>({code:'AUDIO_MISSING',pageNumber:3,segmentNumber:index+1,message:`第 ${index+1} 段讲解尚未保存配音。`})),
  {code:'EFFECT_MISSING',pageNumber:1,message:'本页缺少动画。'}];
 const receipt={projectId:'saved-deck',sourceSha256:'source-sha',completion:{ready:false,teachingRevision:8,issues}};
 const entries=[{id:'1:0',role:'user',text:'检查教学'},{id:'2:0',role:'toolResult',toolName:'courseware_media_context',text:JSON.stringify(receipt)}];
 f.network[base+'/api/bootstrap'].body.settings.theme='dark';
 f.network[base+'/api/chat/state?id=presentation']={body:{session,entries,busy:false,model:{modelId:'test'},editor:{}}};
 f.network['POST '+base+'/api/teaching']=()=>({body:{project:{projectId:'saved-deck',teachingRevision:revision,source:{sha256:'source-sha'}}}});
 const app=await open('./App.tsx',{width:760,height:600,network:f.network});
 const summary='label:教学检查 · 12 项待处理',details='id:courseware-check-details',continueButton='label:继续处理';
 await app.waitFor('label:普通 PPT 任务');await app.press('label:普通 PPT 任务');await app.waitFor(summary);
 expect(app.shows(details)).toBe(false);
 expect(app.layout(continueButton)!.y).toBe(app.layout(summary)!.y);
 const composerY=app.layout('label:消息')!.y;
 await app.press(summary);await app.waitFor('text:'+first);
 const popup=app.layout(details)!;
 expect(popup.y+popup.height<app.layout(summary)!.y).toBe(true);
 expect(app.layout('label:消息')!.y).toBe(composerY);
 expect(app.spanStyle('text:'+first).color).toBe('#ffffffff');
 expect(app.layout('text:'+first)!.y<app.layout('text:第 2 页第 3 段讲解尚未保存配音。')!.y).toBe(true);
 await app.scroll(details,700);await app.waitFor('text:'+last);
 await app.keyboard.press('escape');await app.waitFor(details,{state:'gone'});
 expect(f.prompts.length).toBe(0);
 await app.press(continueButton);await app.waitFor('text:课件或教学版本已变化，请在对话中重新检查教学缺项。');expect(f.prompts.length).toBe(0);
 revision=8;await app.press(continueButton);await app.waitUntil(()=>f.prompts.length===1);
 expect(f.prompts[0]).toContain('第 2 页 · 第 3 段 · 补齐配音');expect(f.prompts[0]).toContain('先查询原任务');
},60000);
test('chat clears the pending review prompt after a successful content review',async()=>{
 const f=fixture(),session={id:'presentation',title:'普通 PPT 任务',mode:'agent',projectPath:'/isolated/project'};
 const receipt={projectId:'saved-deck',sourceSha256:'source-sha',completion:{ready:false,teachingRevision:8,issues:[{code:'CONTENT_REVIEW_PENDING',message:'当前保存版本仍需内容审核。'}]}};
 const entries=[{id:'1:0',role:'user',text:'检查教学'},{id:'2:0',role:'toolResult',toolName:'courseware_media_context',text:JSON.stringify(receipt)}];
 f.network[base+'/api/chat/state?id=presentation']=()=>({body:{session,entries,busy:false,model:{modelId:'test'},editor:{}}});
 const app=await open('./App.tsx',{width:1600,height:1000,network:f.network});
 const summary='label:教学检查 · 1 项待处理';
 await app.waitFor('label:普通 PPT 任务');await app.press('label:普通 PPT 任务');await app.waitFor(summary);
 entries.push({id:'3:0',role:'toolResult',toolName:'courseware_content_review',text:JSON.stringify({phase:'submitted',complete:false})});
 await app.waitFor(summary);
 entries.push({id:'4:0',role:'toolResult',toolName:'courseware_content_review',text:JSON.stringify({...receipt,completion:{...receipt.completion,ready:true,issues:[]}})});
 await app.waitFor(summary,{state:'gone'});
},60000);
test('chat offers continuation when only assessment speech is missing',async()=>{
 const f=fixture(),session={id:'presentation',title:'普通 PPT 任务',mode:'agent',projectPath:'/isolated/project'};
 const entries=[{id:'1:0',role:'user',text:'生成有口头互动的课件'},
  {id:'2:0',role:'toolResult',toolName:'courseware_media_context',text:JSON.stringify({projectId:'saved-deck',
   completion:{ready:false,teachingRevision:8,sourceSha256:'source-sha',issues:[]},assessmentMedia:{ready:false,targets:[{kind:'tts'}]}})}];
 f.network[base+'/api/chat/state?id=presentation']={body:{session,entries,busy:false,model:{modelId:'test'},editor:{}}};
 f.network['POST '+base+'/api/teaching']={body:{project:{projectId:'saved-deck',teachingRevision:8,source:{sha256:'source-sha'}}}};
 const app=await open('./App.tsx',{width:1600,height:1000,network:f.network});
 await app.waitFor('label:普通 PPT 任务');await app.press('label:普通 PPT 任务');await app.waitFor('label:补齐测验或口头互动配音');
 await app.press('label:补齐测验或口头互动配音');await app.waitUntil(()=>f.prompts.length===1);
 expect(f.prompts[0]).toContain('courseware_media_assessments');
},60000);
test('courseware resumes the current tool without copying rejected arguments or provider errors',async()=>{
 const f=fixture(),session={id:'presentation',title:'普通 PPT 任务',mode:'agent',projectPath:'/isolated/project'};
 const entries:any[]=[{id:'1:0',role:'user',text:'补齐语音'},
  {id:'2:0',role:'toolResult',toolName:'courseware_media_prepare',text:'rejected-value-example',isError:true,invalidArgumentFields:['pageId']}];
 let failure:{reason:string;taskId:number;first?:number}|null=null;
 f.network[base+'/api/chat/state?id=presentation']=()=>({body:{session,taskType:'plain',entries,busy:false,failure,model:{modelId:'test'},editor:{}}});
 const app=await open('./App.tsx',{width:1600,height:1000,network:f.network});
 await app.waitFor('label:普通 PPT 任务');await app.press('label:普通 PPT 任务');await app.waitFor('label:继续当前课件任务');
 await app.type('label:消息','保留的草稿');await app.press('label:继续当前课件任务');await app.waitUntil(()=>f.prompts.length===1);
 expect(f.prompts[0]).toContain('pageId');expect(f.prompts[0]).toContain('courseware_media_context');expect(f.prompts[0]).not.toContain('rejected-value-example');
 entries.push({id:'3:0',role:'user',text:'继续'},{id:'4:0',role:'toolResult',toolName:'courseware_media_refresh',text:'{}'},
  {id:'5:0',role:'assistant',text:'',error:'provider-error-example'});
 failure={reason:'model_error',taskId:9};
 await app.waitFor('text:本次任务已中断，请查看最后的工具结果后再继续。');await app.press('label:继续当前课件任务');await app.waitUntil(()=>f.prompts.length===2);
 expect(f.prompts[1]).toContain('courseware_media_refresh');expect(f.prompts[1]).not.toContain('provider-error-example');
 expect(app.value('label:消息')).toBe('保留的草稿');
 entries.push({id:'6:0',role:'user',text:'新的要求'});await app.waitFor('label:继续当前课件任务',{state:'gone'});
 entries.push({id:'7:0',role:'toolResult',toolName:'Bash',text:'{}'},{id:'8:0',role:'assistant',text:'',error:'503-example'});
 failure={reason:'model_error',taskId:12,first:6};
 await app.waitFor('label:继续当前课件任务');await app.press('label:继续当前课件任务');await app.waitUntil(()=>f.prompts.length===3);
 expect(f.prompts[2]).toContain('只完成当前阶段剩余步骤');expect(f.prompts[2]).not.toContain('503-example');
 entries.push({id:'9:0',role:'user',text:'调整课件要求'});await app.waitFor('label:继续当前课件任务',{state:'gone'});
},60000);
