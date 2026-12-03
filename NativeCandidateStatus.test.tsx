import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';

test('restored candidates retry a failed status request and check every batch',async()=>{
 const base='http://127.0.0.1:8795',session={id:'candidate-session',title:'候选历史',projectPath:'/isolated/project',mode:'agent'};
 const entries=Array.from({length:101},(_,i)=>({id:`${i+1}:0`,role:'toolResult',toolName:'ppt_propose_page_fade',text:JSON.stringify({kind:'page-fade',reviewState:'needs-review',applied:false,saved:false,baseline:{sessionId:'editor',coursewareProjectId:'project-1'},candidateId:`candidate-${i}`,outputSha256:'a'.repeat(64)})}));
 const calls:any[]=[];
 const app=await open('./App.tsx',{width:1200,height:800,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{id:1,name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  ['POST '+base+'/api/rpc']:{body:{}},
  [base+'/api/chat/state?id='+session.id]:{body:{entries,busy:false,session,model:{mode:'managed',modelId:'real'},editor:{}}},
  ['POST '+base+'/api/chat/candidate-status']:(request:any)=>{const candidates=JSON.parse(request.body).candidates;calls.push(candidates);return calls.length===1?{status:503,body:{error:'busy'}}:{body:{candidates:candidates.map((item:any)=>({candidateId:item.candidateId,status:'rejected'}))}};},
 }});
 await app.waitFor('label:候选历史');await app.press('label:候选历史');
 await app.waitUntil(()=>calls.length>=3,{timeout:20000});
 expect(calls[0].length).toBe(100);expect(calls[1].length).toBe(100);expect(calls[2].length).toBe(1);
 expect(calls[2][0].candidateId).toBe('candidate-100');
 await app.waitFor('label:审阅页面渐隐候选',{state:'gone'});
});
