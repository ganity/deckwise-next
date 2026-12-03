import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795',project={path:'/isolated/compact',name:'项目'},session={id:'compact-session',projectPath:project.path,title:'压缩会话',mode:'agent'};
function fixture(){
 const bootstrap={settings:{theme:'dark'},projects:[project],sessions:[session],providers:[],groups:[],auth:authenticated};
 const state={session,busy:false,entries:[],model:{mode:'managed',modelId:'test'},editor:{}};
 const network:any={[base+'/api/bootstrap']:{body:bootstrap},[base+'/api/fonts']:{body:[]},[base+'/api/chat/state?id='+session.id]:{body:state},['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/chat/compact']:{body:{taskId:41}}};
 return {network};
}
async function enter(network:any){const app=await open('./App.tsx',{width:1200,height:800,network});await app.waitFor('id:project-navigation >> label:压缩会话');await app.press('id:project-navigation >> label:压缩会话');await app.waitFor('label:消息');return app;}
async function submit(app:any){await app.type('label:消息','/compact');await app.waitFor('label:命令 compact');await app.keyboard.press('escape');await app.press('label:发送');}

test('shows compaction as a divider in the conversation',async()=>{
 const {network}=fixture();network[base+'/api/chat/state?id='+session.id]={body:{session,busy:false,entries:[{id:'3:0',role:'system',text:'上下文已压缩',compaction:true,compactionGeneration:2,summaryTokens:1500,compactionSummary:'已记录八页课件约束'}],model:{mode:'managed',modelId:'test'},editor:{}}};
 const app=await enter(network);await app.waitFor('text:上下文已压缩 · 第 2 次');expect(app.shows('text:摘要 ≈1.5K tokens')).toBe(true);expect(app.shows('label:修订消息 3:0')).toBe(false);
 expect(app.shows('text:已记录八页课件约束')).toBe(false);
 await app.press('label:展开压缩摘要');await app.waitFor('text:已记录八页课件约束');
 await app.press('label:收起压缩摘要');await app.waitFor('text:已记录八页课件约束',{state:'gone'});
});

test('tracks an accepted compaction until completion and sends no chat message',async()=>{
 const {network}=fixture();let polls=0;
 network['POST '+base+'/api/chat/compact/status']=(request:any)=>{const input=JSON.parse(request.body);expect(input.sessionId).toBe(session.id);expect(input.taskId).toBe(41);return {body:++polls<2?{status:'running'}:{status:'completed',compacted:true}};};
 const app=await enter(network);await submit(app);await app.waitFor('text:上下文压缩完成');expect(polls>=2).toBe(true);expect(app.value('label:消息')).toBe('');expect(app.requests().some((item:any)=>item.url.endsWith('/api/chat/input'))).toBe(false);
});

test('reports a failed compaction instead of presenting it as successful',async()=>{
 const {network}=fixture();network['POST '+base+'/api/chat/compact/status']={body:{status:'failed',error:'模型不可用'}};
 const app=await enter(network);await submit(app);await app.waitFor('text:上下文压缩未完成：模型不可用');expect(app.shows('text:上下文压缩完成')).toBe(false);
});

test('a delayed receipt is observed after leaving and returning to the session',async()=>{
 const {network}=fixture();const other={...session,id:'other-session',title:'另一会话'};
 network[base+'/api/bootstrap']={body:{settings:{theme:'dark'},projects:[project],sessions:[session,other],providers:[],groups:[],auth:authenticated}};
 network[base+'/api/chat/state?id='+other.id]={body:{session:other,busy:false,entries:[],model:{mode:'managed',modelId:'test'},editor:{}}};
 network['POST '+base+'/api/chat/compact']={delay:3000,body:{taskId:41}};
 let polls=0;network['POST '+base+'/api/chat/compact/status']=()=>{polls++;return {body:{status:'completed',compacted:true}};};
 const app=await enter(network);await submit(app);await app.press('id:project-navigation >> label:另一会话');await app.waitFor('label:消息');await app.press('id:project-navigation >> label:压缩会话');
 await app.waitFor('text:上下文压缩完成');expect(polls).toBe(1);
});
