import {authenticated} from '../fixtures/desktop-auth.mjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const session={id:'race',title:'并发教学',projectPath:'/fixture',mode:'agent'};
const project=text=>({source:{revision:'source'},teachingRevision:text,pages:[{pageId:'page',title:'第一页',locked:false,actions:[{id:'speech',type:'speech',text}]}]});
let first,reads=0;const completed=[];
const server=createServer(async(req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','content-type');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');
 if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
 const send=value=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(value));};
 const chunks=[];for await(const chunk of req)chunks.push(chunk);const input=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):{};
 if(req.url==='/api/bootstrap')return send({settings:{theme:'light'},projects:[{name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated});
 if(req.url.startsWith('/api/chat/state'))return send({entries:[],busy:false,session,model:{mode:'faux',modelId:'test'},editor:{}});
 if(req.url.startsWith('/api/workflow'))return send({task:{taskType:'import',sourcePath:'lesson.pptx'}});
 if(req.url==='/api/teaching'&&input.action==='context'){
  reads++;if(reads===1){first=()=>{completed.push('old');send({project:project('旧讲解')});};return;}
  completed.push('new');send({project:project('最新讲解')});setTimeout(()=>first?.(),1000);return;
 }
 return send({});
});
await new Promise((resolve,reject)=>server.once('error',reject).listen(8795,'127.0.0.1',resolve));
let child;try{
 child=spawn('xvfb-run',['-a',process.execPath,'scripts/nsh.mjs','test','NativeTeachingRace.test.tsx','--target','linux'],{stdio:'inherit'});
 const [code]=await once(child,'exit');assert.equal(code,0,'native teaching race test failed');assert.deepEqual(completed.slice(0,2),['new','old']);console.log('PASS: concurrent HTTP responses completed new before old');
}finally{if(child?.exitCode===null)child.kill('SIGTERM');server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
