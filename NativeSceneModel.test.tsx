import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';

test('page image defaults to an eligible model',async()=>{
 const base='http://127.0.0.1:8795',session={id:'one',title:'课件任务',projectPath:'/isolated/project',mode:'agent'};
 const plan={sha256:'plan',approvedSha256:'plan',title:'规划',pages:[{pageId:'cover',title:'封面',visibleText:[]}]};let prepared:any;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=one']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/scene']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='models')return {body:[{model:'layers',layerDecomposition:true},{model:'image',layerDecomposition:false}]};if(input.action==='prepare')prepared=input.args;return {body:[]};},
 }});
 await app.waitFor('label:课件任务');await app.press('label:课件任务');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.press('label:准备 封面');await app.waitFor('text:生成页面图片');await app.press('label:保存');await app.waitUntil(()=>!!prepared);
 expect(prepared.model).toBe('image');expect(prepared.pageId).toBe('cover');
},60000);

test('settled cover is archived and previewed without another submission',async()=>{
 const base='http://127.0.0.1:8795',session={id:'one',title:'课件任务',projectPath:'/isolated/project',mode:'agent'};
 const plan={sha256:'plan',approvedSha256:'plan',title:'规划',pages:[{pageId:'cover',title:'封面',visibleText:[]}]};
 const row={intentId:'cover-1',pageId:'cover',planSha256:'plan',current:true,phase:'submitted',model:'图片模型',target:{kind:'visualMaster'}};
 const image={...row,asset:{sha256:'asset-1'}};let settled=false,archives=0,submissions=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=one']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/scene']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='list')return {body:[archives?image:row]};if(input.action==='status')return {body:{...row,task:{state:'ready',feeState:settled?'settled':'pending'}}};if(input.action==='archive'){archives++;return {body:{image,dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a2QAAAAASUVORK5CYII='}};}if(input.action==='submitConfirmed')submissions++;return {body:{image,dataUrl:''}};},
 }});
 await app.waitFor('label:课件任务');await app.press('label:课件任务');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.waitFor('text:图片模型 · ready');expect(archives).toBe(0);settled=true;await app.press('label:刷新图片状态');
 await app.waitFor('label:关闭图片预览');expect(archives).toBe(1);expect(submissions).toBe(0);
},60000);

test('image list and task errors are visible and refresh retries without submitting',async()=>{
 const base='http://127.0.0.1:8795',session={id:'one',title:'课件任务',projectPath:'/isolated/project',mode:'agent'};
 const plan={sha256:'plan',approvedSha256:'plan',title:'规划',pages:[{pageId:'cover',title:'封面',visibleText:[]}]};
 const row={intentId:'image-1',pageId:'cover',planSha256:'plan',current:true,phase:'submitted',model:'图片模型'};
 let listFails=true,statusFails=true,submissions=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=one']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/scene']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='list')return listFails?{status:500,body:{error:'列表暂不可用'}}:{body:[row]};if(input.action==='status')return statusFails?{status:500,body:{error:'状态暂不可用'}}:{body:{...row,task:{state:'running'}}};if(input.action==='submitConfirmed')submissions++;return {body:[]};},
 }});
 await app.waitFor('label:课件任务');await app.press('label:课件任务');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.waitFor('text:图片列表查询失败：列表暂不可用');listFails=false;await app.press('label:刷新图片状态');
 await app.waitFor('text:图片状态查询失败：状态暂不可用');statusFails=false;await app.press('label:刷新图片状态');
 await app.waitFor('text:图片模型 · running');expect(app.shows('text:图片状态查询失败：状态暂不可用')).toBe(false);expect(submissions).toBe(0);
},60000);

test('switching pages previews the selected page image',async()=>{
 const base='http://127.0.0.1:8795',session={id:'one',title:'课件任务',projectPath:'/isolated/project',mode:'agent'};
 const plan={sha256:'plan',approvedSha256:'plan',title:'规划',pages:[{pageId:'cover',title:'封面',visibleText:[]},{pageId:'second',title:'第二页',visibleText:[]},{pageId:'quiz',title:'练习',quiz:{},visibleText:[]}]};
 const rows=[{intentId:'first',pageId:'cover',planSha256:'plan',current:true,phase:'ready',model:'封面模型',target:{kind:'visualMaster'},asset:{sha256:'first-hash'}},{intentId:'second',pageId:'second',planSha256:'plan',current:true,phase:'ready',model:'第二页模型',target:{kind:'visualMaster'},asset:{sha256:'second-hash'}}];let previews:string[]=[];
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=one']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=one']:{body:{task:{taskType:'scene'},plan}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/scene']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='list')return {body:rows};if(input.action==='preview'){previews.push(input.args.intentId);return {body:{image:rows.find(row=>row.intentId===input.args.intentId),dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a2QAAAAASUVORK5CYII='}};}return {body:[]};},
 }});
 await app.waitFor('label:课件任务');await app.press('label:课件任务');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.waitFor('label:关闭图片预览');expect(previews[0]).toBe('first');await app.press('label:2. 第二页');
 await app.waitFor('text:第二页模型 · ready');await app.waitUntil(()=>previews.includes('second'));await app.waitFor('label:关闭图片预览');
 expect(app.shows('text:封面模型 · ready')).toBe(false);await app.press('label:3. 练习');await app.waitFor('text:Quiz 页面');expect(app.shows('label:准备 练习')).toBe(false);
},60000);

test('a changed plan replaces the displayed page',async()=>{
 const base='http://127.0.0.1:8795',session={id:'one',title:'课件任务',projectPath:'/isolated/project',mode:'agent'};
 let plan={sha256:'first',approvedSha256:'first',title:'规划',pages:[{pageId:'cover',title:'旧封面',visibleText:[]}]};
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=one']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
  [base+'/api/workflow?id=one']:()=>({body:{task:{taskType:'scene'},plan}}),
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},['POST '+base+'/api/scene']:{body:[]},
 }});
 await app.waitFor('label:课件任务');await app.press('label:课件任务');await app.press('label:展开工作面板');await app.press('label:课件规划');await app.waitFor('label:1. 旧封面');
 plan={sha256:'second',approvedSha256:'second',title:'新规划',pages:[{pageId:'new',title:'新封面',visibleText:[]}]};
 await app.waitFor('label:1. 新封面',{timeout:15000});expect(app.shows('label:1. 旧封面')).toBe(false);
},60000);
