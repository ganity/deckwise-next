import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795';
function fixture(){
 const project={name:'教学项目',path:'/isolated/project'},session={id:'lesson',title:'教学任务',projectPath:project.path,mode:'agent'};
 const provider={id:'local',name:'本地模型服务',type:'openai_compatible',protocol:'openai_compatible',authKind:'api_key_and_base_url',enabled:true,hasSecret:true,baseUrl:'https://example.com/v1',apiStyle:'responses',defaultModelId:'first',models:[{id:'first',alias:'主模型',contextWindow:128000,maxTokens:8192,thinkingLevels:['off','high'],defaultThinkingLevel:'high',supportsImages:false},{id:'second',contextWindow:200000,maxTokens:16000,thinkingLevels:['medium'],defaultThinkingLevel:'medium'}]};
 const boot:any={settings:{theme:'dark',defaultProviderId:'local',defaultModelId:'first'},projects:[project],sessions:[session],groups:[],providers:[provider],auth:authenticated};
 const state:any={session,entries:[],busy:false,model:{mode:'custom',modelId:'first'},editor:{}};
 const calls:any[]=[];
 const network:any={
  [base+'/api/bootstrap']:()=>({body:boot}),[base+'/api/fonts']:{body:[]},[base+'/api/chat/state?id=lesson']:()=>({body:state}),
  ['POST '+base+'/api/work-panel/width']:{body:{}},['POST '+base+'/api/rpc']:(request:any)=>{const {method,params}=JSON.parse(request.body??'{}');calls.push({method,params});if(method==='providers.listModels')return {body:{models:[{modelId:'first',displayName:'目录友好名称',capabilities:['pdf']},{modelId:'third',displayName:'第三模型',contextWindow:256000,maxTokens:16000,supportedThinkingLevels:['off','medium']}]}};if(method==='providers.update'){Object.assign(provider,params);return {body:{provider}};}if(method==='settings.set')Object.assign(boot.settings,params);return {body:{}};},
 };
 return {boot,state,provider,calls,network};
}
test('model setup has two panes, preserves overrides, discovers and saves multiple models',async()=>{
 const f=fixture();const app=await open('./App.tsx',{width:1440,height:960,network:f.network});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:模型与服务商');await app.waitFor('label:编辑服务商 本地模型服务');await app.press('label:编辑服务商 本地模型服务');
 await app.waitFor('label:选择模型 third');expect(app.shows('id:provider-available')).toBe(true);expect(app.shows('id:provider-chosen')).toBe(true);
 await app.clear('label:模型别名 first');await app.type('label:模型别名 first','别名保持输入焦点');expect(app.value('label:模型别名 first')).toBe('别名保持输入焦点');
 await app.type('label:搜索已选模型','目录友好名称');await app.waitFor('label:配置模型 first');expect(app.shows('label:配置模型 second')).toBe(false);
 await app.waitFor('text:跟随模型能力（支持 PDF）');await app.press('label:PDF 输入 first');await app.press('text:不支持 PDF');
 await app.press('label:选择模型 third');await app.waitFor('label:配置模型 third');expect(app.value('label:搜索已选模型')).toBe('');await app.press('label:设为首选 second');
 await app.screenshot('.tools/results/deep-parity-provider-dark.png');await app.press('label:保存服务商');await app.waitUntil(()=>f.calls.some(item=>item.method==='providers.update'));
 const saved=f.calls.find(item=>item.method==='providers.update').params;expect(saved.models.map((item:any)=>item.id)).toEqual(['second','first','third']);expect(saved.models.find((item:any)=>item.id==='first').defaultThinkingLevel).toBe('high');expect(saved.models.find((item:any)=>item.id==='first').supportsImages).toBe(false);expect(saved.models.find((item:any)=>item.id==='first').supportsDocuments).toBe(false);expect(saved.models.find((item:any)=>item.id==='first').alias).toBe('别名保持输入焦点');expect(saved.type).toBe(undefined);expect(saved.secretValue).toBe(undefined);await app.waitUntil(()=>f.boot.settings.defaultModelId==='second');
 await app.press('label:启用服务商 本地模型服务');await app.waitUntil(()=>f.provider.enabled===false);expect(app.enabled('label:设为默认 本地模型服务')).toBe(false);
},60000);

test('new provider validates input and saves custom models; copy keeps credentials empty',async()=>{
 const f=fixture();f.boot.settings.theme='light';const app=await open('./App.tsx',{width:1200,height:800,network:f.network});
 await app.waitFor('label:设置');await app.press('label:设置');await app.press('label:模型与服务商');await app.press('label:复制服务商 本地模型服务');
 await app.waitFor('label:API Key');expect(app.value('label:API Key')).toBe('');await app.clear('label:API Base URL');await app.type('label:API Base URL','https://user:pass@example.com/v1');await app.press('label:保存服务商');await app.waitFor('text:请输入有效的 HTTP(S) API 地址，不含凭据、查询参数或片段');expect(f.calls.some(item=>item.method==='providers.create')).toBe(false);
 await app.clear('label:API Base URL');await app.type('label:API Base URL','https://example.com/v1/models');await app.type('label:手动模型 ID','manual');await app.press('label:添加模型');await app.waitFor('label:配置模型 manual');await app.screenshot('.tools/results/deep-parity-provider-light.png');await app.press('label:保存服务商');await app.waitUntil(()=>f.calls.some(item=>item.method==='providers.create'));const created=f.calls.find(item=>item.method==='providers.create').params;expect(created.baseUrl).toBe('https://example.com/v1');expect(created.models.length).toBe(3);expect(created.secretValue).toBe(undefined);
},60000);

test('permission queue shows one request, risk and timeout and rejects duplicate clicks',async()=>{
 const f=fixture();f.state.busy=true;f.state.permissions=[{requestId:'first',toolName:'Write',args:{path:'lesson.md',content:'课程内容'},risk:'high',expiresAt:Date.now()+120000},{requestId:'second',toolName:'Bash',args:{command:'pwd'},risk:'medium',expiresAt:Date.now()+120000}];let resolutions:any[]=[];
 const app=await open('./App.tsx',{width:1440,height:960,network:{...f.network,['POST '+base+'/api/permissions/resolve']:(request:any)=>{resolutions.push(JSON.parse(request.body??'{}'));setTimeout(()=>f.state.permissions.shift(),2000);return {delay:1500,body:{resolved:true}};}}});
 await app.waitFor('label:教学任务');await app.press('label:教学任务');await app.waitFor('text:请求执行 Write');await app.waitFor('text:高风险');await app.waitFor('text:另有 1 项待处理');expect(app.shows('text:请求执行 Bash')).toBe(false);await app.screenshot('.tools/results/deep-parity-permission.png');await app.press('label:仅允许本次');expect(app.enabled('label:此会话允许')).toBe(false);await app.waitFor('text:请求执行 Bash',{timeout:15000});expect(resolutions.length).toBe(1);expect(resolutions[0].requestId).toBe('first');
},60000);

test('file tree expands in place and a late read never replaces the current file',async()=>{
 const f=fixture();let started=false;
 const app=await open('./App.tsx',{width:1600,height:1000,network:{...f.network,
  ['POST '+base+'/api/fs/list']:(request:any)=>({body:{entries:JSON.parse(request.body??'{}').path?[{name:'nested.txt',path:'notes/nested.txt',kind:'file'}]:[{name:'notes',path:'notes',kind:'dir'},{name:'slow.txt',path:'slow.txt',kind:'file'},{name:'fast.txt',path:'fast.txt',kind:'file'}]}}),
  ['POST '+base+'/api/fs/read']:(request:any)=>{const path=JSON.parse(request.body??'{}').path;if(path==='slow.txt')started=true;return {delay:path==='slow.txt'?3500:0,body:{kind:'text',content:path==='slow.txt'?'迟到内容':'当前内容 '+path,sha256:'hash'}};},
 }});
 await app.waitFor('label:教学任务');await app.press('label:教学任务');await app.press('label:展开工作面板');await app.press('label:添加工具');await app.press('label:文件');await app.waitFor('label:文件夹 notes');await app.press('label:文件夹 notes');await app.waitFor('label:nested.txt');expect(app.shows('label:fast.txt')).toBe(true);
 await app.press('label:slow.txt');await app.waitUntil(()=>started);await app.press('label:fast.txt');await app.waitFor('id:workspace-file-editor');expect(app.shows('text:当前内容 fast.txt')).toBe(true);await new Promise(resolve=>setTimeout(resolve,3800));await app.waitUntil(()=>app.requests().filter(request=>request.url.endsWith('/api/fs/read')).length===2);expect(app.shows('text:当前内容 fast.txt')).toBe(true);await app.screenshot('.tools/results/deep-parity-file-tree.png');
},60000);
