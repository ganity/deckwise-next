import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795';
const project={name:'课件项目',path:'/isolated/project'};
const bootstrap={settings:{theme:'dark'},projects:[project],groups:[],sessions:[],providers:[],auth:authenticated,workspace:{path:project.path}};
test('a superseded market search cannot replace newer results',async()=>{
 const calls:string[]=[];
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},[base+'/api/fonts']:{body:[]},['POST '+base+'/api/rpc']:{body:{skills:[]}},
  ['POST '+base+'/api/market']:request=>{const {query}=JSON.parse(request.body??'{}');calls.push(query);return {delay:query==='first'?2600:0,body:{entries:query?[{id:query,name:query==='first'?'旧结果':'新结果'}]:[]}};},
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:Skills');await app.press('label:浏览市场');
 await app.waitFor('label:搜索市场');await app.type('label:搜索市场','first');await app.press('label:搜索');await app.waitUntil(()=>calls.includes('first'));
 await app.clear('label:搜索市场');await app.type('label:搜索市场','second');await app.press('label:搜索');
 await app.waitFor('text:新结果');await app.wait(2700);
 expect(app.value('label:搜索市场')).toBe('second');expect(app.shows('text:新结果')).toBe(true);expect(app.shows('text:旧结果')).toBe(false);
});
test('a market failure ends loading and offers retry',async()=>{
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},[base+'/api/fonts']:{body:[]},['POST '+base+'/api/rpc']:{body:{skills:[]}},
  ['POST '+base+'/api/market']:request=>{const {query}=JSON.parse(request.body??'{}');return query?{status:503,body:{error:'目录暂时不可用'}}:{body:{entries:[{id:'local',name:'本地目录'}]}};},
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:Skills');await app.press('label:浏览市场');await app.waitFor('text:本地目录');
 await app.type('label:搜索市场','demo');await app.press('label:搜索');
 await app.waitFor('text:搜索失败：目录暂时不可用');expect(app.shows('text:搜索中…')).toBe(false);expect(app.shows('label:重试')).toBe(true);
});
test('switching to English updates desktop navigation',async()=>{
 let language='zh-CN';
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:()=>({body:{...bootstrap,settings:{theme:'dark',language}}}),[base+'/api/fonts']:{body:[]},
  ['POST '+base+'/api/rpc']:request=>{const {method,params}=JSON.parse(request.body??'{}');if(method==='settings.set')language=params.language;return {body:{}};},
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.waitFor('label:语言');await app.press('label:语言');
 await app.type('label:搜索语言…','english');await app.press('label:English');await app.waitUntil(()=>language==='en');
 await app.waitFor('label:Language');await app.press('label:Back to app');await app.waitFor('label:Settings');
});
test('skills settings use the active project before the first listed project',async()=>{
 const active={name:'当前项目',path:'/isolated/active'};
 const requested:string[]=[];
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{...bootstrap,projects:[project,active],workspace:{path:active.path}}},[base+'/api/fonts']:{body:[]},
  ['POST '+base+'/api/rpc']:request=>{const {method,params}=JSON.parse(request.body??'{}');if(method==='skills.list'&&params.level==='project')requested.push(params.projectPath);return {body:{skills:[]}};},
 }});
 await app.waitFor('id:home-hero >> text:当前项目');await app.press('label:设置');await app.press('label:Skills');
 await app.waitUntil(()=>requested.length>0);expect(requested[0]).toBe(active.path);
});

test('model settings route an OAuth prompt and refresh the connected provider',async()=>{
 let connected=false,responded=false,loadedConnected=false;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:()=>{loadedConnected=connected;return {body:{...bootstrap,providers:connected?[{id:'connected',name:'OAuth 测试模型',authKind:'oauth',hasOauth:true,enabled:true,models:[{id:'test'}]}]:[]}};},
  [base+'/api/fonts']:{body:[]},['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/providers/oauth']:request=>{
   const input=JSON.parse(request.body??'{}');
   switch(input.action){
    case 'list':return {body:{vendors:[{vendorId:'test',name:'测试账户',accounts:[]}]}};
    case 'start':return {body:{loginId:'login'}};
    case 'events':return {body:connected?{cursor:2,events:[{kind:'done',providerId:'connected'}]}:input.cursor?{cursor:1,events:[]}:{cursor:1,events:[{kind:'prompt',request:{promptId:'prompt',type:'manual_code',message:'输入授权码'}}]}};
    case 'respond':responded=input.loginId==='login'&&input.promptId==='prompt'&&input.value==='test-code';connected=responded;return {body:{accepted:responded}};
    default:return {body:{}};
   }
  },
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('text:模型');
 await app.press('label:连接模型账户');await app.press('label:连接 测试账户');
 await app.waitFor('label:授权回复');await app.type('label:授权回复','test-code');await app.press('label:提交授权回复');
 await app.waitFor('text:OAuth 测试模型');expect(responded).toBe(true);expect(loadedConnected).toBe(true);
});
test('model settings import only the selected local profiles',async()=>{
 let selected:string[]=[];
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:bootstrap},[base+'/api/fonts']:{body:[]},['POST '+base+'/api/rpc']:{body:{}},
  ['POST '+base+'/api/providers/import']:request=>{
   const input=JSON.parse(request.body??'{}');
   if(input.action==='scan')return {body:{id:'scan',providers:[{source:'pi',externalId:'one',name:'配置甲',hasSecret:true,modelIds:['a']},{source:'codex',externalId:'two',name:'配置乙',hasSecret:false,modelIds:['b']}]}};
   if(input.id==='scan')selected=input.selected;
   return {body:{imported:selected.length,skipped:0,failed:0}};
  },
 }});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('text:模型');
 await app.press('label:导入模型配置');await app.press('label:扫描本机配置');
 await app.waitFor('label:选择导入 配置乙');await app.press('label:选择导入 配置乙');
 await app.press('label:导入所选服务商');await app.waitFor('text:已导入 1 个，跳过 0 个，失败 0 个');
 expect(selected.join(',')).toBe('pi:one');
});
