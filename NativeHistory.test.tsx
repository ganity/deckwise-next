import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795';
function fixture(){
 const session={id:'history',title:'历史与修订',projectPath:'/isolated/project',mode:'agent'};
 const entries=Array.from({length:50},(_,i)=>({id:`${i+51}:0`,role:i%2?'assistant':'user',text:'最近消息 '+(i+51)}));
 const state:any={session,entries,busy:false,before:51,revisions:{active:1,families:{}},model:{mode:'managed',modelId:'test'},editor:{}};
 const network:any={[base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{path:session.projectPath,name:'历史项目'}],sessions:[session],providers:[],groups:[],auth:authenticated}},['POST '+base+'/api/rpc']:{body:{}},[base+'/api/chat/state?id=history']:()=>({body:state}),[base+'/api/chat/history?id=history&query='+encodeURIComponent('早期定位目标')]:{body:{hits:[{id:'1:0',text:'早期定位目标'}]}},[base+'/api/chat/history?id=history&before=51']:{body:{entries:[{id:'1:0',role:'user',text:'早期定位目标'}],before:null}}};
 return {network,state};
}
test('scrolling to the top loads older messages once and keeps the reading position',async()=>{
 const {state,network}=fixture();
 state.entries=state.entries.map((entry:any)=>({...entry,role:'user'}));
 const older=Array.from({length:50},(_,i)=>({id:`${i+1}:0`,role:i%2?'assistant':'user',text:'早期消息 '+(i+1)+(i%4===2?'\n\n'+('历史正文段落\n\n'.repeat(24)):'')}));
 let loads=0;
 network[base+'/api/chat/history?id=history&before=51']=()=>{loads++;return {delay:800,body:{entries:older,before:null}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('label:历史与修订');await app.press('label:历史与修订');
 const anchor='text:最近消息 52';
 await app.waitFor(anchor);await app.scroll('id:transcript-list',200);
 expect(loads).toBe(0);
 await app.scroll('id:transcript-list',-200);await app.waitFor('text:加载历史中…');
 const before=app.layout(anchor)!;
 await app.waitFor('text:加载历史中…',{state:'gone'});
 await app.waitFor(anchor);
 expect(loads).toBe(1);
 expect(Math.abs(app.layout(anchor)!.y-before.y)<8).toBe(true);
 await app.scroll('id:transcript-list',-200);
 expect(loads).toBe(1);
});
test('loading history keeps the streaming reply visible before the next state poll',async()=>{
 const {state,network}=fixture();state.busy=true;
 state.entries=[...state.entries.slice(0,8).map((entry:any)=>({...entry,role:'user'})),{id:'live-answer',role:'assistant',text:'正在生成的回复'}];
 let pausePolls=false;
 network[base+'/api/chat/state?id=history']=()=>({body:state,delay:pausePolls?4000:0});
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('label:历史与修订');await app.press('label:历史与修订');
 await app.waitFor('text:正在生成的回复');pausePolls=true;
 await app.scroll('id:transcript-list',200);await app.scroll('id:transcript-list',-2000);
 await app.waitUntil(()=>app.requests().some(request=>request.url.endsWith('/api/chat/history?id=history&before=51')));
 await app.waitFor('text:加载历史中…',{state:'gone'});
 await app.press('label:回到最新消息');await app.waitFor('text:正在生成的回复');
});
test('incremental polls update the live reply and keep loaded history when it settles',async()=>{
 const {state,network}=fixture();
 const liveEntry={id:'live-answer',role:'assistant',text:'正在生成的回复',generationId:7};
 const final={...liveEntry,id:'59:0',text:'最终回复'};
 const recent=state.entries.slice(0,8).map((entry:any)=>({...entry,role:'user'}));
 state.entries=[...recent,liveEntry];state.busy=true;state.entriesVersion='a';
 let finish=false;
 network[base+'/api/chat/state?id=history&entriesVersion=a']=()=>({body:finish?
  {...state,busy:false,entriesVersion:'b',entries:[...recent,final]}:
  {...state,entries:undefined,liveEntry:{...liveEntry,text:'更新后的回复'}}});
 network[base+'/api/chat/state?id=history&entriesVersion=b']={body:{...state,busy:false,entriesVersion:'b',entries:undefined}};
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('label:历史与修订');await app.press('label:历史与修订');
 await app.waitFor('text:更新后的回复');
 await app.scroll('id:transcript-list',200);await app.scroll('id:transcript-list',-2000);
 await app.waitUntil(()=>app.requests().some(request=>request.url.endsWith('/api/chat/history?id=history&before=51')));
 await app.waitFor('text:加载历史中…',{state:'gone'});
 if(!app.shows('text:早期定位目标'))await app.scroll('id:transcript-list',-2000);
 await app.waitFor('text:早期定位目标');
 finish=true;await app.waitUntil(()=>app.requests().some(request=>request.url.endsWith('entriesVersion=b')));
 await app.press('label:回到最新消息');await app.waitFor('text:最终回复');
 expect(app.shows('text:更新后的回复')).toBe(false);
 if(!app.shows('text:早期定位目标'))await app.scroll('id:transcript-list',-2000);
 await app.waitFor('text:早期定位目标');
});
test('a small upward scroll pauses live follow until jumping back to latest',async()=>{
 const {state,network}=fixture();
 state.before=null;
 state.busy=true;
 const history=state.entries.map((entry:any)=>({...entry,role:'user'}));
 let polls=0;
 const stream=(text:string)=>{state.entries=[...history,{id:'live-answer',role:'assistant',text}];};
 const prefix='正在生成回复。';
 stream(prefix);
 network[base+'/api/chat/state?id=history']=()=>{polls++;return {body:state};};
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('label:历史与修订');
 await app.press('label:历史与修订');
 await app.waitFor('text:最近消息 55');
 await app.scroll('text:最近消息 55',6000);
 await app.waitFor('text:'+prefix);
 await app.scroll('text:最近消息 99',-35);
 expect(app.shows('label:回到最新消息')).toBe(true);

 const started=polls;
 const longReply=prefix+'\n\n'+Array.from({length:50},(_,i)=>'新段落 '+i).join('\n\n');
 stream(longReply+'\n\n第一段结束');
 await app.waitUntil(()=>polls>=started+2);
 expect(app.shows('label:回到最新消息')).toBe(true);
 expect(app.shows('text:最近消息 99')).toBe(true);

 await app.press('label:回到最新消息');
 await app.waitFor('label:回到最新消息',{state:'gone'});
 stream(longReply+'\n\n'+Array.from({length:25},(_,i)=>'后续段落 '+i).join('\n\n')+'\n\n回复末尾');
 await app.waitFor('text:回复末尾');
 expect(app.shows('label:回到最新消息')).toBe(false);
});
test('search loads older durable history and scrolls to the actual message without hiding the rest',async()=>{
 const {network}=fixture();const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.waitFor('id:transcript-list');expect(app.shows('label:查找当前对话')).toBe(false);
 await app.keyboard.press('mod+f');await app.type('label:查找当前对话','早期定位目标');await app.press('label:查找历史');await app.waitFor('text:早期定位目标');
 expect(app.shows('text:1 / 1')).toBe(true);await app.waitFor('label:回到最新消息');
 await app.press('label:关闭当前对话搜索');expect(app.shows('label:查找当前对话')).toBe(false);await app.press('label:回到最新消息');await app.waitFor('text:最近消息 100');await app.screenshot('.tools/results/native-history.png');
});
test('a delayed search response cannot replace a newer query',async()=>{
 const {network}=fixture();network[base+'/api/chat/history?id=history&query='+encodeURIComponent('旧词')]={delay:1500,body:{hits:[{id:'1:0',text:'早期定位目标'}]}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.keyboard.press('mod+f');await app.type('label:查找当前对话','旧词');await app.press('label:查找历史');await app.clear('label:查找当前对话');await app.type('label:查找当前对话','新词');const start=Date.now();await app.waitUntil(()=>Date.now()-start>1800);
 expect(app.shows('text:1 / 1')).toBe(false);expect(app.shows('text:早期定位目标')).toBe(false);expect(app.value('label:查找当前对话')).toBe('新词');
});
test('returning to the latest message cancels a pending search navigation',async()=>{
 const {network}=fixture();network[base+'/api/chat/history?id=history&query='+encodeURIComponent('旧词')]={delay:1500,body:{hits:[{id:'1:0',text:'早期定位目标'}]}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.keyboard.press('mod+f');await app.type('label:查找当前对话','旧词');await app.press('label:查找历史');await app.press('label:回到最新');const start=Date.now();await app.waitUntil(()=>Date.now()-start>1800);
 expect(app.shows('text:1 / 1')).toBe(false);expect(app.shows('text:早期定位目标')).toBe(false);
});
test('search indicates when older matches were omitted and clears the notice on edit',async()=>{
 const {state,network}=fixture();state.before=null;state.entries=[{id:'1:0',role:'user',text:'匹配消息'}];network[base+'/api/chat/history?id=history&query='+encodeURIComponent('匹配')]={body:{hits:[{id:'1:0',text:'匹配消息'}],truncated:true}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.keyboard.press('mod+f');await app.type('label:查找当前对话','匹配');await app.press('label:查找历史');await app.waitFor('text:1 / 1（仅显示最近匹配）');await app.type('label:查找当前对话','新');expect(app.shows('text:1 / 1（仅显示最近匹配）')).toBe(false);
});
test('older search matches can be loaded without losing the selected result',async()=>{
 const {state,network}=fixture();state.before=null;state.entries=[{id:'1:0',role:'user',text:'较早匹配'},{id:'2:0',role:'user',text:'最近匹配'}];
 network[base+'/api/chat/history?id=history&query='+encodeURIComponent('匹配')]={body:{hits:[{id:'2:0',text:'最近匹配'}],truncated:true,searchBefore:'2:0'}};
 network[base+'/api/chat/history?id=history&query='+encodeURIComponent('匹配')+'&searchBefore=2%3A0']={body:{hits:[{id:'1:0',text:'较早匹配'}],truncated:false}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.keyboard.press('mod+f');await app.type('label:查找当前对话','匹配');await app.press('label:查找历史');await app.waitFor('label:加载更早匹配');await app.press('label:加载更早匹配');await app.waitFor('text:2 / 2');await app.press('label:上个匹配');await app.waitFor('text:1 / 2');expect(app.shows('label:加载更早匹配')).toBe(false);
});
test('search reveals a matching tool result inside a collapsed process',async()=>{
 const {state,network}=fixture();state.before=null;state.entries=[{id:'1:0',role:'user',text:'处理资料'},{id:'2:0',role:'assistant',text:'',calls:[{id:'call-1',name:'读取资料'}]},{id:'3:0',role:'toolResult',callId:'call-1',text:'隐藏的定位内容'},{id:'4:0',role:'assistant',text:'处理完成'}];
 network[base+'/api/chat/history?id=history&query='+encodeURIComponent('定位内容')]={body:{hits:[{id:'3:0',text:'隐藏的定位内容'}]}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.waitFor('text:处理完成');expect(app.shows('text:隐藏的定位内容')).toBe(false);
 await app.keyboard.press('mod+f');await app.type('label:查找当前对话','定位内容');await app.press('label:查找历史');await app.waitFor('text:隐藏的定位内容');
 await app.press('label:处理过程 turn:1:0');expect(app.shows('text:隐藏的定位内容')).toBe(false);
 await app.press('label:下个匹配');await app.waitFor('text:隐藏的定位内容');
});
test('a delayed search response is discarded after switching message versions',async()=>{
 const {state,network}=fixture();state.before=null;state.entries=[{id:'1:0',role:'user',text:'当前版本'},{id:'2:0',role:'assistant',text:'当前回答'}];state.revisions={active:2,families:{'1:0':[{conversationId:1,text:'原始版本'},{conversationId:2,text:'当前版本'}]}};
 network[base+'/api/chat/history?id=history&query='+encodeURIComponent('当前') ]={delay:1800,body:{hits:[{id:'2:0',text:'当前回答'}]}};
 network['POST '+base+'/api/chat/revise']=()=>{state.entries=[{id:'1:0',role:'user',text:'原始版本'},{id:'3:0',role:'assistant',text:'原始回答'}];state.revisions.active=1;return {body:{activated:true}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.waitFor('label:上一版本 1:0');await app.keyboard.press('mod+f');await app.type('label:查找当前对话','当前');await app.press('label:查找历史');await app.press('label:上一版本 1:0');await app.waitFor('text:原始回答');const start=Date.now();await app.waitUntil(()=>Date.now()-start>2000);
 expect(app.shows('text:1 / 1')).toBe(false);expect(app.shows('text:消息未找到，可能属于另一修订版本')).toBe(false);
});
test('a delayed history page from another version is not merged after a remote switch',async()=>{
 const {state,network}=fixture();state.before=51;state.revisions={active:1,families:{}};
 network[base+'/api/chat/history?id=history&before=51']={delay:2500,body:{entries:[{id:'1:0',role:'user',text:'旧版本更早消息'}],before:null}};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.waitFor('id:transcript-list');
 await app.scroll('id:transcript-list',200);await app.scroll('id:transcript-list',-200);await app.waitFor('text:加载历史中…');
 state.entries=[{id:'52:0',role:'user',text:'新版本当前消息'}];state.before=null;state.revisions.active=2;
 await app.waitFor('text:新版本当前消息');await app.waitFor('text:加载历史中…',{state:'gone'});
 expect(app.shows('text:旧版本更早消息')).toBe(false);
});
test('editing a sent user message calls durable revision and original version can be selected',async()=>{
 const {state,network}=fixture();state.entries=[{id:'1:0',role:'user',text:'原始教学要求'},{id:'2:0',role:'assistant',text:'原始回答'}];state.before=null;let edited:any;
 network['POST '+base+'/api/chat/revise']=(request:any)=>{const input=JSON.parse(request.body);edited=input;if(input.action==='activate'){state.entries=input.index===0?[{id:'1:0',role:'user',text:'原始教学要求'},{id:'2:0',role:'assistant',text:'原始回答'}]:[{id:'1:0',role:'user',text:'保留八页正文，互动额外增加'},{id:'3:0',role:'assistant',text:'修订后的回答'}];state.revisions.active=input.index+1;}else{state.entries=[{id:'1:0',role:'user',text:input.text},{id:'3:0',role:'assistant',text:'修订后的回答'}];state.revisions={active:2,families:{'1:0':[{conversationId:1,text:'原始教学要求'},{conversationId:2,text:input.text}]}};}return {body:{submissionId:10}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.waitFor('label:修订消息 1:0');await app.press('label:修订消息 1:0');
 await app.clear('label:消息内容');await app.type('label:消息内容','  保留八页正文，互动额外增加  ');await app.press('label:重试修订');
 await app.waitFor('text:修订后的回答');expect(edited.entryId).toBe('1:0');expect(edited.text).toBe('保留八页正文，互动额外增加');
 await app.waitFor('text:2 / 2');expect(app.enabled('label:下一版本 1:0')).toBe(false);await app.press('label:上一版本 1:0');await app.waitFor('text:原始回答');await app.waitFor('text:1 / 2');expect(edited.action).toBe('activate');expect(app.enabled('label:上一版本 1:0')).toBe(false);await app.press('label:下一版本 1:0');await app.waitFor('text:修订后的回答');
});
test('long message revisions keep the entire edited text',async()=>{
 const {state,network}=fixture();state.entries=[{id:'1:0',role:'user',text:'原始教学要求'}];state.before=null;let edited:any;
 network['POST '+base+'/api/chat/revise']=(request:any)=>{edited=JSON.parse(request.body);return {body:{submissionId:10}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.waitFor('label:修订消息 1:0');await app.press('label:修订消息 1:0');
 const text='课程资料'.repeat(10000);await app.clear('label:消息内容');await app.paste('label:消息内容',{text});expect(app.value('label:消息内容')).toBe(text);await app.press('label:重试修订');await app.waitUntil(()=>!!edited);expect(edited.text).toBe(text);
});

test('a message with an attachment can be revised to an empty text',async()=>{
 const {state,network}=fixture();state.entries=[{id:'1:0',role:'user',text:'阅读附件',attachments:[{name:'资料.txt',kind:'file',ref:'资料.txt'}]}];state.before=null;let edited:any;
 network['POST '+base+'/api/chat/revise']=(request:any)=>{edited=JSON.parse(request.body);return {body:{submissionId:10}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.waitFor('label:修订消息 1:0');await app.press('label:修订消息 1:0');await app.clear('label:消息内容');await app.keyboard.press('escape');await app.waitFor('label:修订消息 1:0');await app.press('label:修订消息 1:0');expect(app.value('label:消息内容')).toBe('阅读附件');await app.clear('label:消息内容');await app.keyboard.press('mod+enter');await app.waitUntil(()=>!!edited);
 expect(edited.text).toBe('');expect(edited.entryId).toBe('1:0');
});
test('revision shortcuts do not act when the composer has focus',async()=>{
 const {state,network}=fixture();state.entries=[{id:'1:0',role:'user',text:'原始要求'}];state.before=null;let calls=0;
 network['POST '+base+'/api/chat/revise']=()=>{calls++;return {body:{submissionId:10}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.waitFor('label:修订消息 1:0');await app.press('label:修订消息 1:0');await app.type('label:消息','新草稿');await app.keyboard.press('mod+enter');await app.keyboard.press('escape');
 expect(calls).toBe(0);expect(app.value('label:消息内容')).toBe('原始要求');expect(app.value('label:消息')).toBe('新草稿');
});

test('lost revision responses reuse the same request and polling adopts the accepted branch',async()=>{
 const {state,network}=fixture();state.entries=[{id:'1:0',role:'user',text:'旧要求'},{id:'2:0',role:'assistant',text:'旧分支回答'}];state.before=null;const requests:any[]=[];
 network['POST '+base+'/api/chat/revise']=(request:any)=>{const input=JSON.parse(request.body);requests.push(input);state.entries=[{id:'1:0',role:'user',text:input.text},{id:'3:0',role:'assistant',text:'新分支回答'}];state.revisions={active:2,families:{'1:0':[{conversationId:1},{conversationId:2}]}};return requests.length===1?{status:503,body:{error:'响应丢失，请重试'}}:{body:{submissionId:99}};};
 const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.waitFor('label:修订消息 1:0');await app.press('label:修订消息 1:0');await app.clear('label:消息内容');await app.type('label:消息内容','新要求');await app.press('label:重试修订');await app.waitFor('text:响应丢失，请重试');await app.press('label:重试修订');await app.waitFor('text:新分支回答');expect(requests.length).toBe(2);expect(requests[0].requestId).toBe(requests[1].requestId);expect(app.shows('text:旧分支回答')).toBe(false);
});

test('folds visually wrapped user text and expands the full prompt for history search and revision',async()=>{
 const {network,state}=fixture();
 const prompt='请设计跨学科教学活动。'.repeat(32)+'全文结尾';
 state.entries=[
  {id:'50:0',role:'user',text:'一二三四五六'.split('').join('\n')},
  {id:'51:0',role:'user',text:'简短需求'},
  {id:'52:0',role:'user',text:prompt},
 ];
 state.before=null;
 network[base+'/api/chat/history?id=history&query='+encodeURIComponent('全文结尾')]={body:{hits:[{id:'52:0',text:prompt}]}};
 const app=await open('./App.tsx',{width:900,height:880,network});
 await app.waitFor('label:历史与修订');await app.press('label:历史与修订');
 await app.waitFor('label:展开消息 52:0');
 expect(app.shows('label:展开消息 50:0')).toBe(false);
 expect(app.shows('label:展开消息 51:0')).toBe(false);
 await app.press('label:修订消息 52:0');await app.waitFor('label:消息内容');expect(app.value('label:消息内容')).toBe(prompt);
 await app.press('label:取消修订');await app.waitFor('label:展开消息 52:0');
 await app.press('label:展开消息 52:0');await app.waitFor('label:收起消息 52:0');
 await app.press('label:收起消息 52:0');await app.waitFor('label:展开消息 52:0');
 await app.keyboard.press('mod+f');await app.type('label:查找当前对话','全文结尾');await app.press('label:查找历史');
 await app.waitFor('text:1 / 1');await app.waitFor('label:展开消息 52:0',{state:'gone'});
 await app.press('label:关闭当前对话搜索');await app.waitFor('label:展开消息 52:0');
});

test('restores a paginated reading position after switching conversations',async()=>{
 const {network,state}=fixture();
 const boot=network[base+'/api/bootstrap'].body, other={...state.session,id:'other-history',title:'另一段历史'};
 boot.sessions.push(other);
 network[base+'/api/chat/state?id='+other.id]={body:{...state,session:other,entries:[{id:'1:0',role:'user',text:'另一段历史内容'}],before:null}};
 let loads=0,delay=0;
 const older=Array.from({length:50},(_,i)=>({id:(i+1)+':0',role:'user',text:'早期消息 '+(i+1)}));
 network[base+'/api/chat/history?id=history&before=51']=()=>{loads++;return {delay,body:{before:null,entries:older}};};
 network[base+'/api/chat/history?id=history&query='+encodeURIComponent('早期定位目标')]={body:{hits:[{id:'20:0',text:'早期消息 20'}]}};
 const app=await open('./App.tsx',{width:1200,height:800,network});
 await app.waitFor('label:历史与修订');await app.press('label:历史与修订');await app.waitFor('id:transcript-list');
 await app.keyboard.press('mod+f');await app.type('label:查找当前对话','早期定位目标');await app.press('label:查找历史');
 await app.waitFor('text:早期消息 20');await app.press('label:关闭当前对话搜索');
 await app.waitFor('label:回到最新消息');
 await app.press('label:另一段历史');await app.waitFor('text:另一段历史内容');
 await app.press('label:历史与修订');await app.waitFor('text:早期消息 20');
 expect(loads).toBe(2);expect(app.shows('label:回到最新消息')).toBe(true);
 delay=2000;
 await app.press('label:另一段历史');await app.waitFor('text:另一段历史内容');
 await app.press('label:历史与修订');await app.waitFor('text:最近消息 55');
 await app.waitUntil(()=>loads===3);
 await app.scroll('id:transcript-list',330);await app.wait(2200);
 expect(app.shows('text:早期消息 20')).toBe(false);
 expect(loads).toBe(3);
 await app.press('label:回到最新消息');await app.waitFor('text:最近消息 100');
 await app.press('label:另一段历史');await app.waitFor('text:另一段历史内容');
 await app.press('label:历史与修订');await app.waitFor('text:最近消息 100');
 expect(app.shows('label:回到最新消息')).toBe(false);
});
