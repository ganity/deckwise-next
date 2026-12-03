import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795',project={path:'/isolated/turn-project',name:'教学项目'},session={id:'turn-chat',projectPath:project.path,title:'回复分组',mode:'agent'};
const first={id:'a',role:'assistant',text:'先检查资料。',thinking:'必须保持八页正文。',calls:[{id:'read',name:'Read',arguments:{path:'lesson.md'},status:'done'}],usage:{input:10,output:2},durationMs:1000};
const result={id:'r',role:'toolResult',text:'正文页数：8',toolName:'Read',callId:'read',durationMs:4000};
const answer={id:'b',role:'assistant',modelId:'example-model',text:'已经保留 **八页正文**。',usage:{input:20,output:4},durationMs:2000};
function fixture(mode='detailed'){
 const bootstrap={settings:{theme:'dark',thinkingDisplayMode:mode},projects:[project],sessions:[session],providers:[],groups:[],auth:authenticated};
 const state:any={session,busy:false,entries:[{id:'u',role:'user',text:'请保留八页正文'},first,result,answer],model:{mode:'managed',modelId:'test'},editor:{}};
 const network:any={[base+'/api/bootstrap']:{body:bootstrap},[base+'/api/fonts']:{body:[]},[base+'/api/chat/state?id='+session.id]:()=>({body:state}),['POST '+base+'/api/rpc']:{body:{}}};
 return {state,network};
}
async function enter(network:any,width=1200){const app=await open('./App.tsx',{width,height:800,network});await app.waitFor('id:project-navigation >> label:回复分组');await app.press('id:project-navigation >> label:回复分组');await app.waitFor('label:处理过程 turn:u');return app;}

test('a narrow work panel keeps its controls usable beside the window title area',async()=>{
 const {network}=fixture();
 network[base+'/api/bootstrap'].body.workPanelWidth=275;
 network[base+'/api/workflow?id='+session.id]={body:{task:{taskType:'scene'}}};
 const app=await enter(network);
 await app.press('label:展开工作面板');
 await app.waitFor('label:添加工具');
 await app.press('label:最大化工作面板');
 await app.waitFor('label:还原工作面板');
 await app.press('label:还原工作面板');
 await app.press('label:关闭工作面板');
 await app.waitFor('label:展开工作面板');
 expect(app.shows('id:conversation-topbar')).toBe(true);
});

test('the work panel remains usable in a narrow desktop window',async()=>{
 const {network}=fixture();
 network[base+'/api/workflow?id='+session.id]={body:{task:{taskType:'scene'}}};
 network[base+'/api/chat/sidebar-status']={body:{}};
 const app=await enter(network,620);
 await app.type('label:消息','缩窄窗口后保留的草稿');
 await app.press('label:展开工作面板');
 await app.waitFor('id:work-panel');
 expect(app.shows('label:消息')).toBe(false);
 expect(app.shows('id:project-navigation')).toBe(false);
 await app.press('label:打开对话');
 await app.waitFor('label:消息');
 expect(app.value('label:消息')).toBe('缩窄窗口后保留的草稿');
 await app.press('label:展开工作面板');
 await app.press('label:关闭工作面板');
 await app.waitFor('label:消息');
 expect(app.value('label:消息')).toBe('缩窄窗口后保留的草稿');
},60000);

test('one completed turn keeps all assistant text visible and folds tool details',async()=>{
 const {network}=fixture();const app=await enter(network);
 expect(app.shows('text:先检查资料。')).toBe(true);expect(app.shows('label:工具调用 read')).toBe(false);expect(app.shows('text:2 个步骤')).toBe(true);expect(app.shows('text:example-model')).toBe(true);expect(app.shows('text:30 入 / 6 出')).toBe(false);
 await app.press('label:处理过程 turn:u');await app.waitFor('text:先检查资料。');await app.waitFor('text:已返回 · 4s');await app.press('label:思考过程 a');await app.waitFor('text:必须保持八页正文。');await app.press('label:工具调用 read');await app.waitFor('text:正文页数：8');
 await app.press('label:复制消息 b');expect(app.clipboard()).toBe('先检查资料。\n\n已经保留 **八页正文**。');await app.screenshot('.tools/results/native-turn-expanded.png');
 await app.press('label:处理过程 turn:u');await app.waitFor('label:工具调用 read',{state:'gone'});expect(app.shows('text:先检查资料。')).toBe(true);expect(app.shows('label:复制消息 b')).toBe(true);await app.screenshot('.tools/results/native-turn-collapsed.png');
});

// Run with --target linux to exercise native selection and the system clipboard.
test('a mouse drag copies across assistant replies while a turn is running',async()=>{
 const {state,network}=fixture();
 const firstLine='开始选择这段已经完成的聊天正文，拖动鼠标进入下一条回复。接下来继续选择文本。';
 const secondLine='然后把下一条回复也一起复制到剪贴板。这一段也应该出现在剪贴板里面。';
 state.busy=true;
 const live={id:'live-answer',role:'assistant',text:'',thinking:'正在检查最终结果'};
 const completed=[state.entries[0],{...first,text:firstLine},result,{...answer,text:secondLine}];
 state.entries=[...completed,live];
 const app=await enter(network);
 await app.waitFor('text:'+secondLine);
 expect(app.shows('label:回到最新消息')).toBe(false);
 const a=app.layout('text:'+firstLine)!,b=app.layout('text:'+secondLine)!;
 await app.drag('text:'+firstLine,{x:80,y:b.y+b.height/2-a.y-a.height/2});
 await app.waitFor('label:回到最新消息');

 state.entries=[...completed,{...live,text:'下一段生成进度已经到达。'}];
 await app.waitFor('text:下一段生成进度已经到达。');
 expect(app.shows('label:回到最新消息')).toBe(true);
 await app.keyboard.press('mod+c');
 await app.type('label:消息','');
 await app.keyboard.press('mod+v');
 expect(app.value('label:消息')).toContain('接下来继续选择文本。');
 expect(app.value('label:消息')).toContain('然后把下一条回复');
},60000);

test('a completed tool-only turn explains why no assistant text is shown',async()=>{
 const {state,network}=fixture();
 state.entries=[state.entries[0],{id:'tools-only',role:'assistant',text:'',calls:[{id:'read',name:'Read',arguments:{path:'lesson.md'},status:'done'}]},result];
 const app=await enter(network);
 await app.waitFor('text:本轮仅包含工具调用，模型没有输出文字说明。');
});

test('forking a response opens the returned branch',async()=>{
 const {state,network}=fixture();const child={...session,id:'branch-chat',title:'回复分组（分支）'};let submitted:any;
 network['POST '+base+'/api/chat/fork']=(request:any)=>{submitted=JSON.parse(request.body);network[base+'/api/bootstrap']={body:{settings:{theme:'dark'},projects:[project],sessions:[session,child],providers:[],groups:[],auth:authenticated}};return {body:{session:child}};};
 network[base+'/api/chat/state?id='+child.id]={body:{...state,session:child,entries:[{id:'branch-answer',role:'assistant',text:'分支历史'}]}};
 const app=await enter(network);await app.press('label:从此回复创建分支 b');await app.waitFor('text:分支历史');expect(submitted.sessionId).toBe(session.id);expect(submitted.entryId).toBe('b');
});

test('manual collapse survives live polling and completion without folding the final answer',async()=>{
 const {state,network}=fixture();state.busy=true;state.entries=[state.entries[0],first,{...result,text:'进行中的输出'}, {id:'live-answer',role:'assistant',text:'',thinking:'正在核对最终输出。'}];
 const app=await enter(network);await app.waitFor('label:工具调用 read');await app.press('label:处理过程 turn:u');await app.waitFor('label:工具调用 read',{state:'gone'});
 state.entries=[state.entries[0],first,result,{...answer,text:'最终答复已到达'}];state.busy=false;
 await app.waitFor('label:复制消息 b');expect(app.shows('label:工具调用 read')).toBe(false);await app.waitFor('text:最终答复已到达');await app.press('label:处理过程 turn:u');await app.waitFor('label:工具调用 read');
});

test('a running tool does not display the preceding model response duration as its own',async()=>{
 const {state,network}=fixture();state.busy=true;state.entries=[state.entries[0],{...first,calls:[{...first.calls[0],status:'running'}]}];
 const app=await enter(network);await app.waitFor('label:工具调用 read');await app.waitFor('text:执行中');expect(app.shows('text:执行中 · 1s')).toBe(false);
});

test('composer shows the current courseware stage and hides it when the stage is unknown',async()=>{
 const {state,network}=fixture();state.busy=true;state.taskType='plain';
 const review={id:'review',role:'assistant',text:'',calls:[{id:'review-1',name:'courseware_media_context',status:'running',arguments:{reviewContent:true}}]};
 const narration={id:'narration',role:'assistant',text:'',calls:[{id:'narration-1',name:'courseware_narration_propose',status:'pending'}]};
 state.entries=[state.entries[0],review,narration];
 const app=await enter(network);await app.waitFor('text:正在审核课件内容…');expect(app.shows('text:正在生成讲解…')).toBe(false);
 state.entries=[state.entries[0],{...review,calls:[{...review.calls[0],status:'done'}]},{...narration,calls:[{...narration.calls[0],status:'running'}]}];
 await app.waitFor('text:正在生成讲解…');expect(app.shows('text:正在审核课件内容…')).toBe(false);
 state.stages=[{pageNumber:2,label:'核对讲解和页面效果',elapsedSeconds:17}];
 await app.waitFor('text:第 2 页 核对讲解和页面效果 · 17 秒');
 state.stages=[];
 state.entries=[{id:'u',role:'user',text:'请保留八页正文'}];
 await app.waitFor('text:正在生成讲解…',{state:'gone'});
 expect(app.shows('text:DeckWise 正在处理…')).toBe(false);expect(app.shows('label:停止任务')).toBe(true);
});

test('compact history hides reasoning while preserving failed tool details and assistant errors outside process',async()=>{
 const {state,network}=fixture('compact');state.entries=[state.entries[0],first,{...result,isError:true,text:'读取失败，请检查路径'}, {...answer,text:'请更换文件后重试。',error:'本轮未成功完成'}];
 const app=await enter(network);expect(app.shows('text:工具失败')).toBe(true);expect(app.shows('text:本轮未成功完成')).toBe(true);expect(app.shows('text:1 个步骤')).toBe(true);
 await app.press('label:处理过程 turn:u');await app.waitFor('label:工具调用 read');expect(app.shows('label:思考过程 a')).toBe(false);expect(app.shows('text:必须保持八页正文。')).toBe(false);
 await app.press('label:工具调用 read');await app.waitFor('text:读取失败，请检查路径');expect(app.shows('label:复制消息 b')).toBe(false);await app.screenshot('.tools/results/native-turn-failed.png');
});

test('an error in an earlier assistant message prevents actions for the whole turn',async()=>{
 const {state,network}=fixture();state.entries=[state.entries[0],{...first,error:'生成中断'},result,answer];
 const app=await enter(network);expect(app.shows('label:复制消息 b')).toBe(false);expect(app.shows('label:重试回复 b')).toBe(false);
});

test('opening live reasoning survives its durable commit and claims the process disclosure',async()=>{
 const {state,network}=fixture();state.busy=true;state.entries=[state.entries[0],{id:'live-answer',generationId:9,role:'assistant',text:'',thinking:'持续显示的思考文本'}];
 const app=await enter(network);await app.waitFor('label:思考过程 live-answer');await app.press('label:思考过程 live-answer');await app.waitFor('text:持续显示的思考文本');
 state.busy=false;state.entries=[state.entries[0],{id:'committed',generationId:9,role:'assistant',text:'已完成核对',thinking:'持续显示的思考文本'}];
 await app.waitFor('label:复制消息 committed');await app.waitFor('label:思考过程 committed');expect(app.shows('text:持续显示的思考文本')).toBe(true);await app.waitFor('text:已完成核对');
});

test('retry regenerates from the originating user message and reuses its request after a lost response',async()=>{
 const {state,network}=fixture();const attempts:any[]=[];
 network['POST '+base+'/api/chat/revise']=(request:any)=>{const input=JSON.parse(request.body);attempts.push(input);if(attempts.length===1)return {status:503,body:{error:'响应丢失'}};state.entries=[{id:'u',role:'user',text:'请保留八页正文'},{id:'new',role:'assistant',text:'重新生成的答复'}];return {body:{submissionId:1}};};
 const app=await enter(network);await app.press('label:重试回复 b');await app.waitFor('text:响应丢失');
 await app.press('label:重试回复 b');await app.waitFor('text:重新生成的答复');
 expect(attempts.length).toBe(2);expect(attempts[0].entryId).toBe('u');expect(attempts[0].text).toBe('请保留八页正文');expect(attempts[0].requestId).toBe(attempts[1].requestId);
});

test('retry loads the preceding user message when it is on an older history page',async()=>{
 const {state,network}=fixture();state.entries=[{id:'51:0',role:'assistant',text:'原回复'}];state.before=51;
 network[base+'/api/chat/history?id='+session.id+'&before=51']={body:{entries:[{id:'1:0',role:'user',text:'旧问题'}],before:null}};
 let submitted:any;network['POST '+base+'/api/chat/revise']=(request:any)=>{submitted=JSON.parse(request.body);state.entries=[{id:'1:0',role:'user',text:'旧问题'},{id:'52:0',role:'assistant',text:'已重新生成'}];state.before=null;return {body:{submissionId:1}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:回复分组');await app.press('id:project-navigation >> label:回复分组');await app.waitFor('label:重试回复 51:0');await app.press('label:重试回复 51:0');
 await app.waitFor('text:已重新生成');expect(submitted.entryId).toBe('1:0');expect(submitted.text).toBe('旧问题');
});

test('assistant plain file references open the resolved file preview',async()=>{
 const {state,network}=fixture();state.entries=[state.entries[0],first,result,{...answer,text:'请查看 docs/计划.md'}];
 let resolved:any;
 network['POST '+base+'/api/chat/resolve-file']=(request:any)=>{resolved=JSON.parse(request.body);return {body:{path:'/isolated/turn-project/docs/计划.md',name:'计划.md'}};};
 network['POST '+base+'/api/attachments/preview']={body:{kind:'text',content:'计划内容',size:12}};
 const app=await enter(network);await app.press('text:docs/计划.md');await app.waitFor('text:计划内容');
 expect(resolved.path).toBe('docs/计划.md');expect(resolved.sessionId).toBe(session.id);
});

test('assistant web links reuse the session browser panel',async()=>{
 const {state,network}=fixture();state.entries=[state.entries[0],first,result,{...answer,text:'参考 https://example.com/one 和 https://example.org/two'}];
 const app=await enter(network);await app.press('text:https://example.com/one');await app.waitFor('id:browser-panel');
 expect(app.value('label:浏览器地址')).toBe('https://example.com/one');
 await app.press('text:https://example.org/two');await app.waitUntil(()=>app.value('label:浏览器地址')==='https://example.org/two');
 expect(app.count('label:关闭 浏览器')).toBe(1);await app.press('label:关闭 浏览器');await app.waitFor('id:browser-panel',{state:'gone'});
});

test('assistant quoted file references preserve hash and question mark',async()=>{
 const {state,network}=fixture();state.entries=[state.entries[0],first,result,{...answer,text:'请查看 @"课程#1/讲义?.md"'}];let resolved:any;
 network['POST '+base+'/api/chat/resolve-file']=(request:any)=>{resolved=JSON.parse(request.body);return {body:{path:'/isolated/turn-project/课程#1/讲义?.md',name:'讲义?.md'}};};
 network['POST '+base+'/api/attachments/preview']={body:{kind:'text',content:'引用文件内容',size:12}};
 const app=await enter(network);await app.press('text:@"课程#1/讲义?.md"');await app.waitFor('text:引用文件内容');expect(resolved.path).toBe('课程#1/讲义?.md');
});

test('assistant markdown file links decode reserved filename characters',async()=>{
 const {state,network}=fixture();state.entries=[state.entries[0],first,result,{...answer,text:'[打开资料](docs/a%23b.md#intro)'}];let resolved:any;
 network['POST '+base+'/api/chat/resolve-file']=(request:any)=>{resolved=JSON.parse(request.body);return {body:{path:'/isolated/turn-project/docs/a#b.md',name:'a#b.md'}};};
 network['POST '+base+'/api/attachments/preview']={body:{kind:'text',content:'资料内容',size:12}};
 const app=await enter(network);await app.press('text:打开资料');await app.waitFor('text:资料内容');expect(resolved.path).toBe('docs/a#b.md');
});

test('assistant HTML reference opens the browser panel',async()=>{
 const {state,network}=fixture();state.entries=[state.entries[0],first,result,{...answer,text:'预览 demo.html'}];
 network['POST '+base+'/api/chat/resolve-file']={body:{path:'/isolated/turn-project/demo.html',name:'demo.html',previewUrl:'http://127.0.0.1:18955/project/demo.html'}};
 const app=await enter(network);await app.press('text:demo.html');await app.waitFor('id:browser-panel');expect(app.value('label:浏览器地址')).toBe('http://127.0.0.1:18955/project/demo.html');
});

test('browser address opens a workspace HTML file',async()=>{
 const {state,network}=fixture();state.entries=[state.entries[0],first,result,{...answer,text:'预览 demo.html'}];let path='';
 network['POST '+base+'/api/chat/resolve-file']=(request:any)=>{path=JSON.parse(request.body).path;return {body:{path:'/isolated/turn-project/'+path,previewUrl:'http://127.0.0.1:18955/project/'+path.replace('./','')}};};
 const app=await enter(network);await app.press('text:demo.html');await app.waitFor('id:browser-panel');await app.clear('label:浏览器地址');await app.type('label:浏览器地址','./other.html');await app.press('label:打开网址');await app.waitUntil(()=>app.value('label:浏览器地址')==='http://127.0.0.1:18955/project/other.html');expect(path).toBe('./other.html');
});

test('opening a completed tool during a live turn keeps the details in view',async()=>{
 const {state,network}=fixture();
 const history=Array.from({length:15},(_,i)=>({id:`${i+1}:0`,role:'user',text:`Earlier prompt ${i+1}`}));
 const output=Array.from({length:160},(_,i)=>`output line ${i}`).join('\n');
 const bash={id:'16:0',role:'assistant',generationId:101,text:'',thinking:'准备检查文件',calls:[{id:'bash',name:'Bash',status:'done'}]};
 const completed={id:'17:0',role:'toolResult',text:output,callId:'bash',toolName:'Bash'};
 const live={id:'live-answer',role:'assistant',generationId:102,thinking:'正在处理下一步',text:''};
 state.entries=[...history,bash,completed,live];state.busy=true;
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('id:project-navigation >> label:回复分组');await app.press('id:project-navigation >> label:回复分组');
 await app.waitFor('id:transcript-list');await app.scroll('id:transcript-list',5000);
 await app.waitFor('label:工具调用 bash');
 expect(app.shows('label:回到最新消息')).toBe(false);
 await app.press('label:工具调用 bash');
 await app.waitFor('label:回到最新消息');
 expect(app.shows('label:工具调用 bash')).toBe(true);
 const next={...live,id:'18:0',calls:[{id:'browser',name:'plugin_pi_browser_Browser',status:'done'}]};
 const screenshot={id:'19:0',role:'toolResult',text:'浏览器已生成预览',callId:'browser',toolName:'plugin_pi_browser_Browser'};
 const polls=()=>app.requests().filter(item=>item.url.endsWith('/api/chat/state?id='+session.id)).length;
 const started=polls();
 state.entries=[...history,bash,completed,next,screenshot,{...live,generationId:103,thinking:'正在检查预览'}];
 await app.waitUntil(()=>polls()>=started+3);
 expect(app.shows('label:工具调用 bash')).toBe(true);
 expect(app.shows('label:回到最新消息')).toBe(true);
 await app.press('label:回到最新消息');await app.waitFor('label:工具调用 browser');
});
