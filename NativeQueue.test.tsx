import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795',project={path:'/isolated/project',name:'教学项目'},session={id:'queue-chat',projectPath:project.path,title:'队列会话',mode:'agent'};
function fixture(){
 const bootstrap={settings:{theme:'dark'},projects:[project],sessions:[session],providers:[],groups:[],auth:authenticated};
 const state:any={session,busy:true,runId:31,queued:[],entries:[{id:'user',role:'user',text:'原来的要求'}],model:{mode:'managed',modelId:'test'},editor:{}};
 const network:any={[base+'/api/bootstrap']:{body:bootstrap},[base+'/api/fonts']:{body:[]},[base+'/api/chat/state?id='+session.id]:()=>({body:state}),['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/chat/stop']:()=>{state.busy=false;state.queued=[];return {body:{aborted:true}};}};
 return {state,network};
}
async function enter(network:any,width=1200){const app=await open('./App.tsx',{width,height:800,network});await app.waitFor('id:project-navigation >> label:队列会话');await app.press('id:project-navigation >> label:队列会话');await app.waitFor('id:chat-attach');return app;}

test('busy draft switches stop to send and displays the accepted durable queue',async()=>{
 const {state,network}=fixture();let sent:any;
 network['POST '+base+'/api/chat/input']=(request:any)=>{sent=JSON.parse(request.body);state.queued.push({id:101,...sent,mode:sent.mode,attachments:sent.attachments});return {body:{submissionId:101}};};
 const app=await enter(network);expect(app.shows('label:停止任务')).toBe(true);expect(app.shows('label:发送')).toBe(false);
 await app.type('label:消息','接下来补充这一页');expect(app.shows('label:发送')).toBe(true);expect(app.shows('label:停止任务')).toBe(false);
 await app.press('label:发送');await app.waitFor('id:queued-101');expect(sent.mode).toBe('followUp');expect(app.value('label:消息')).toBe('');expect(app.shows('label:停止任务')).toBe(true);
 await app.screenshot('.tools/results/native-queue-busy.png');await app.press('label:停止任务');await app.waitFor('id:queued-101',{state:'gone'});
});

test('stop shortcut interrupts a running task without losing the draft',async()=>{
 const {state,network}=fixture();let stops=0;
 network['POST '+base+'/api/chat/stop']=()=>{stops++;state.busy=false;return {body:{aborted:true}};};
 const app=await enter(network);await app.type('label:消息','保留草稿');await app.keyboard.press('mod+.');await app.waitUntil(()=>stops===1);
 expect(app.value('label:消息')).toBe('保留草稿');await app.waitUntil(()=>app.enabled('label:联网搜索'));await app.keyboard.press('mod+.');expect(stops).toBe(1);
});

test('stop shortcut targets the active session from settings',async()=>{
 const {state,network}=fixture();let stoppedId='';
 network['POST '+base+'/api/chat/stop']=(request:any)=>{stoppedId=JSON.parse(request.body).sessionId;state.busy=false;return {body:{aborted:true}};};
 const app=await enter(network);await app.press('label:设置');await app.waitFor('label:返回对话');await app.keyboard.press('mod+.');await app.waitUntil(()=>!!stoppedId);
 expect(stoppedId).toBe(session.id);
});

test('repeated stop shortcuts share an in-flight request and allow retry on failure',async()=>{
 const {network}=fixture();let stops=0;
 network['POST '+base+'/api/chat/stop']=()=>{stops++;return stops===1?{delay:1500,status:500,body:{error:'停止失败'}}:{body:{aborted:true}};};
 const app=await enter(network);await app.keyboard.press('mod+.');await app.keyboard.press('mod+.');await app.waitFor('text:停止失败');expect(stops).toBe(1);
 await app.keyboard.press('mod+.');await app.waitUntil(()=>stops===2);
});

test('stop shortcut targets the active session from another workspace page',async()=>{
 const {state,network}=fixture();let stoppedId='';
 network['POST '+base+'/api/chat/stop']=(request:any)=>{stoppedId=JSON.parse(request.body).sessionId;state.busy=false;return {body:{aborted:true}};};
 network['POST '+base+'/api/pulls']={body:{pulls:[]}};
 const app=await enter(network);await app.press('label:Pull Requests');await app.waitFor('text:Pull Requests');await app.keyboard.press('mod+.');await app.waitUntil(()=>!!stoppedId);
 expect(stoppedId).toBe(session.id);
});

test('Alt Enter steers the observed run and a failed steer preserves the same draft and request id',async()=>{
 const {state,network}=fixture();const requests:any[]=[];
 network['POST '+base+'/api/chat/input']=(request:any)=>{requests.push(JSON.parse(request.body));state.busy=false;state.runId=null;return {status:400,body:{error:'原回复已经结束，草稿已保留'}};};
 const app=await enter(network);await app.type('label:消息','改为使用另一张图片');await app.keyboard.press('alt+enter');await app.waitUntil(()=>requests.length===1);
 expect(requests[0].mode).toBe('steer');expect(requests[0].expectedRunId).toBe(31);expect(app.value('label:消息')).toBe('改为使用另一张图片');
 await app.waitUntil(()=>app.enabled('label:联网搜索'));await app.keyboard.press('alt+enter');await app.waitUntil(()=>requests.length===2);expect(requests[1].requestId).toBe(requests[0].requestId);expect(requests[1].expectedRunId).toBe(31);
 await app.press('label:发送');await app.waitUntil(()=>requests.length===3);expect(requests[2].mode).toBe('followUp');expect(requests[2].requestId===requests[0].requestId).toBe(false);
});

test('Alt Enter sends an edited draft normally after a failed run has ended',async()=>{
 const {state,network}=fixture();const requests:any[]=[];
 network['POST '+base+'/api/chat/input']=(request:any)=>{requests.push(JSON.parse(request.body));state.busy=false;state.runId=null;return requests.length===1?{status:400,body:{error:'原回复已经结束'}}:{body:{submissionId:'receipt'}};};
 const app=await enter(network);await app.type('label:消息','原转向');await app.keyboard.press('alt+enter');await app.waitUntil(()=>app.enabled('label:联网搜索'));
 await app.type('label:消息',' 修改');await app.keyboard.press('alt+enter');await app.waitUntil(()=>requests.length===2);expect(requests[1].mode).toBe('followUp');expect(requests[1].text).toBe('原转向 修改');
});

test('queue move edit and remove use host actions; editing never overwrites a nonempty draft',async()=>{
 const {state,network}=fixture();state.queued=[{id:101,text:'第一条待发',attachments:[],mode:'followUp'},{id:102,text:'附件待发',attachments:[{name:'资料.pdf',path:'/scratch/资料.pdf',kind:'file'}],webSearchEnabled:true,mode:'followUp'}];
 const actions:any[]=[];
 network['POST '+base+'/api/chat/queue']=(request:any)=>{const input=JSON.parse(request.body);actions.push(input);const index=state.queued.findIndex((item:any)=>item.id===input.submissionId),item=state.queued[index];if(input.action==='up'){[state.queued[index-1],state.queued[index]]=[state.queued[index],state.queued[index-1]];return {body:{moved:true}};}state.queued.splice(index,1);return {body:{removed:true,...(input.action==='edit'?{draft:item}:{})}};};
 const app=await enter(network);await app.waitFor('id:queued-102');await app.press('label:上移 102');await app.waitUntil(()=>!app.enabled('label:上移 102'));
 await app.type('label:消息','正在写的草稿');await app.press('label:编辑 102');expect(actions.length).toBe(1);expect(app.value('label:消息')).toBe('正在写的草稿');await app.clear('label:消息');
 await app.press('label:编辑 102');await app.waitFor('label:移除附件 资料.pdf');expect(app.value('label:消息')).toBe('附件待发');expect(actions[1].action).toBe('edit');
 await app.press('label:移除待发送消息 101');await app.waitFor('id:queued-101',{state:'gone'});expect(actions[2].action).toBe('remove');
});

test('reasoning-only partial and tool progress are visible without leaking hidden thinking',async()=>{
 const {state,network}=fixture();state.entries.push({id:'live-answer',role:'assistant',text:'',thinking:'先核对课件的页数与要求。',calls:[{id:'call-1',name:'Read',arguments:{path:'lesson.md'},status:'running',output:'正在读取文件'}],usage:{input:20,output:3},durationMs:2500});
 const app=await enter(network);await app.waitFor('label:思考过程 live-answer');expect(app.shows('text:正在思考…')).toBe(true);await app.press('label:思考过程 live-answer');await app.waitFor('text:先核对课件的页数与要求。');
 await app.press('label:工具调用 call-1');expect(app.shows('text:执行中')).toBe(true);expect(app.shows('text:处理中 · 2s')).toBe(true);await app.screenshot('.tools/results/native-chat-process.png');
});

test('steering is identified separately from a promoted follow-up and cannot be edited',async()=>{
 const {state,network}=fixture();state.queued=[{id:103,text:'转向要求',attachments:[],mode:'steer'}];
 const app=await enter(network);await app.waitFor('text:转向中');expect(app.shows('text:即将发送')).toBe(false);expect(app.enabled('label:编辑 103')).toBe(false);expect(app.enabled('label:移除待发送消息 103')).toBe(false);
});

test('send now promotes a queued message and locks its controls',async()=>{
 const {state,network}=fixture();state.queued=[{id:101,text:'待发送',attachments:[],mode:'followUp'}];let action:any;
 network['POST '+base+'/api/chat/queue']=(request:any)=>{action=JSON.parse(request.body);state.queued[0].priority=true;return {body:{promoted:true}};};
 const app=await enter(network);await app.waitFor('label:立即发送 101');await app.press('label:立即发送 101');await app.waitFor('text:即将发送');
 expect(action.action).toBe('now');expect(app.enabled('label:编辑 · 即将发送 101')).toBe(false);expect(app.enabled('label:立即发送 101')).toBe(false);
 await app.screenshot('.tools/results/native-queue-priority.png');
});

test('promoted queue remains visible in light theme',async()=>{
 const {state,network}=fixture();network[base+'/api/bootstrap'].body.settings.theme='light';state.queued=[{id:101,text:'待发送',attachments:[],mode:'followUp',priority:true}];
 const app=await enter(network);await app.waitFor('text:即将发送');await app.screenshot('.tools/results/native-queue-priority-light.png');
});

test('hovering a queued attachment shows its complete name',async()=>{
 const {state,network}=fixture(),name='需要保留完整文件名的教学资料.pdf';state.queued=[{id:101,text:'',attachments:[{name,path:'/scratch/lesson.pdf'}],mode:'followUp'}];
 const app=await enter(network);await app.waitFor('text:'+name);await app.hover('text:'+name);await new Promise(resolve=>setTimeout(resolve,1000));await app.screenshot('.tools/results/native-queue-tooltip.png');
});

test('attachment-only queue shows names in original order',async()=>{
 const {state,network}=fixture();state.queued=[{id:101,text:'',attachments:[{name:'教案.pdf',path:'/scratch/a.pdf'},{name:'图片.png',path:'/scratch/b.png'}],mode:'followUp'}];
 const app=await enter(network);await app.waitFor('text:教案.pdf, 图片.png');
});

test('attachment-only queue displays a Windows path as a filename',async()=>{
 const {state,network}=fixture();state.queued=[{id:101,text:'',attachments:['C:\\课程\\教案.pdf'],mode:'followUp'}];
 const app=await enter(network);await app.waitFor('text:教案.pdf');
});

test('captures a long queued prompt tooltip',async()=>{
 const {state,network}=fixture(),text='这是需要完整显示的教学要求，'.repeat(20);state.queued=[{id:101,text,attachments:[],mode:'followUp'}];
 const app=await enter(network);await app.waitFor('text:'+text);await app.hover('text:'+text);await new Promise(resolve=>setTimeout(resolve,1000));await app.screenshot('.tools/results/native-queue-long-tooltip.png');
});

test('captures a long queued prompt tooltip in a narrow window',async()=>{
 const {state,network}=fixture(),text='这是需要完整显示的教学要求，'.repeat(20);state.queued=[{id:101,text,attachments:[],mode:'followUp'}];
 const app=await enter(network,520);await app.waitFor('text:'+text);await app.hover('text:'+text);await new Promise(resolve=>setTimeout(resolve,1000));await app.screenshot('.tools/results/native-queue-tooltip-narrow.png');
});

test('queue actions remain usable as the available width changes',async()=>{
 const {state,network}=fixture();state.queued=[{id:101,text:'窄窗口待发',attachments:[],mode:'followUp'}];let removed=false;
 network['POST '+base+'/api/chat/queue']=(request:any)=>{const action=JSON.parse(request.body);removed=action.action==='remove'&&action.submissionId===101;state.queued=[];return {body:{removed:true}};};
 const app=await enter(network,520);await app.waitFor('text:窄窗口待发');await app.keyboard.press('mod+b');await app.waitFor('text:窄窗口待发');await app.keyboard.press('mod+b');await app.press('label:移除待发送消息 101');await app.waitUntil(()=>removed);await app.waitFor('id:queued-101',{state:'gone'});
});

test('narrow queue supports ordering, editing and send now',async()=>{
 const {state,network}=fixture();state.queued=[{id:101,text:'第一条',attachments:[],mode:'followUp'},{id:102,text:'第二条',attachments:[],mode:'followUp'}];const actions:string[]=[];
 network['POST '+base+'/api/chat/queue']=(request:any)=>{const input=JSON.parse(request.body);actions.push(input.action);const index=state.queued.findIndex((item:any)=>item.id===input.submissionId);if(input.action==='up')[state.queued[index-1],state.queued[index]]=[state.queued[index],state.queued[index-1]];if(input.action==='edit'){const [item]=state.queued.splice(index,1);return {body:{removed:true,draft:item}};}if(input.action==='now')state.queued[index].priority=true;return {body:{moved:true,promoted:true}};};
 const app=await enter(network,520);await app.waitFor('text:第二条');await app.press('label:上移 102');await app.waitUntil(()=>actions.includes('up'));await app.waitUntil(()=>!app.enabled('label:上移 102'));await app.press('label:编辑 102');await app.waitFor('label:消息');expect(app.value('label:消息')).toBe('第二条');await app.clear('label:消息');await app.press('label:立即发送 101');await app.waitFor('text:即将发送');expect(actions.join(',')).toBe('up,edit,now');
});
