import {authenticated} from '../fixtures/desktop-auth.mjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
const session={id:'stability',title:'侧栏连续操作',projectPath:'/isolated/project',mode:'agent'};
const api=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');
 res.setHeader('access-control-allow-origin','*');res.setHeader('access-control-allow-headers','content-type');
 if(req.method==='OPTIONS'){res.end();return;}
 let data={};
 if(url.pathname==='/api/bootstrap')data={settings:{theme:'light'},projects:[{id:1,path:session.projectPath,name:'测试'}],sessions:[session],groups:[],providers:[],auth:authenticated};
 if(url.pathname==='/api/chat/state')data={session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}};
 if(url.pathname==='/api/workflow')data={task:{educationContext:{bodyPageLimit:8}}};
 if(url.pathname==='/api/fs/list')data={entries:[]};
 if(url.pathname==='/api/review')data={diff:''};
 res.setHeader('content-type','application/json');res.end(JSON.stringify(data));
});
await new Promise(resolve=>api.listen(8795,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const page=await browser.newPage({viewport:{width:1200,height:800}});const errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
 await page.goto('http://127.0.0.1:8792');
 const click=async label=>{await page.getByRole('button',{name:label,exact:true}).click({timeout:5000});await page.waitForTimeout(80);assert.deepEqual(errors.filter(e=>!e.includes('404')),[],label);};
 await click('侧栏连续操作');
 for(let i=0;i<4;i++){
 for(const label of ['课件','课件规划','添加工具','文件','最大化工作面板','还原工作面板','添加工具','变更审阅','关闭 变更审阅','关闭 文件','关闭工作面板'])await click(label);
 }
 assert.equal(await page.getByLabel('消息',{exact:true}).count(),1);console.log('PASS: repeated panel navigation, no runtime exceptions');
}catch(error){console.error(error);process.exitCode=1;}finally{await browser.close();await new Promise(resolve=>api.close(resolve));}
