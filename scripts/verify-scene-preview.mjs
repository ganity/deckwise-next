import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {chromium} from '../node_modules/playwright-core/index.mjs';
const files={js:await readFile('.tools/business/scene-preview/preview.js'),css:await readFile('.tools/business/scene-preview/preview.css')};
const plan={sha256:'fixture',pages:[{pageId:'quiz',title:'练习',quiz:{type:'quiz',interactionMode:'classroom_instant_feedback',questions:[{id:'q',type:'single',question:'一加一等于几？',options:[{value:'A',label:'二'},{value:'B',label:'三'}],answer:['A']}]}},{pageId:'checkpoint',title:'一起讨论',teaching:{question:{text:'为什么要合作？'}}}]};
const server=createServer((req,res)=>{const url=new URL(req.url,'http://127.0.0.1');if(url.pathname==='/api/workflow'){res.setHeader('content-type','application/json');res.end(JSON.stringify({plan}));}else if(url.pathname==='/preview.js'||url.pathname==='/preview.css'){res.setHeader('content-type',url.pathname.endsWith('.js')?'text/javascript':'text/css');res.end(files[url.pathname.endsWith('.js')?'js':'css']);}else{res.setHeader('content-type','text/html');res.end('<link rel="stylesheet" href="/preview.css"><div id="root"></div><script type="module" src="/preview.js"></script>');}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
try{
 browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:900,height:650}}),origin=`http://127.0.0.1:${server.address().port}`;
 await page.goto(`${origin}/?session=fixture&plan=fixture&page=quiz`);await page.getByText('一加一等于几？').waitFor();await page.getByRole('button',{name:/二/}).click();await page.getByText('回答正确！非常棒！').waitFor();
 await page.goto(`${origin}/?session=fixture&plan=fixture&page=checkpoint`);await page.getByText('为什么要合作？').waitFor();await page.getByText('课堂互动问答').waitFor();
 await page.goto(`${origin}/?session=fixture&plan=old&page=quiz`);assert.match(await page.getByRole('alert').innerText(),/规划已变化/);
 console.log('PASS: original Quiz interaction, checkpoint rendering and stale plan rejection');
}finally{await browser?.close();server.close();}
