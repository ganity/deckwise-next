import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795';
test('the single work panel toggle stays usable at narrow width and when maximized',async()=>{
 const session={id:'narrow-panel',title:'窄窗口面板',projectPath:'/isolated/project',mode:'agent'};
 const app=await open('./App.tsx',{width:800,height:700,network:{[base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{path:session.projectPath,name:'测试'}],sessions:[session],groups:[],providers:[],auth:authenticated}},['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},[base+'/api/chat/state?id=narrow-panel']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},[base+'/api/workflow?id=narrow-panel']:{body:{task:{}}}}});
 await app.waitFor('label:窄窗口面板');await app.press('label:窄窗口面板');await app.press('label:展开工作面板');await app.waitFor('label:关闭工作面板');expect(app.shows('label:展开工作面板')).toBe(false);
 await app.press('label:最大化工作面板');await app.waitFor('label:还原工作面板');await app.press('label:关闭工作面板');await app.waitFor('label:展开工作面板');expect(app.shows('label:消息')).toBe(true);
 await app.press('label:展开工作面板');await app.waitFor('label:最大化工作面板');expect(app.shows('label:消息')).toBe(true);expect(app.shows('label:还原工作面板')).toBe(false);
 expect(app.shows('label:关闭 课件工作区')).toBe(false);expect(app.shows('id:work-panel')).toBe(true);expect(app.shows('label:关闭工作面板')).toBe(true);
});
test('right panel survives repeated switching closing and maximizing at desktop width',async()=>{
 const session={id:'stability',title:'侧栏连续操作',projectPath:'/isolated/project',mode:'agent'};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
 [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{id:1,path:session.projectPath,name:'测试'}],sessions:[session],groups:[],providers:[],auth:authenticated}},
 ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
 [base+'/api/chat/state?id=stability']:{body:{session,entries:Array.from({length:80},(_,i)=>({id:`${i+1}:0`,role:i%2?'assistant':'user',text:'连续布局测试 '+i+'\n'+('这是包含历史消息的真实布局场景。'.repeat(10))})),busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 [base+'/api/workflow?id=stability']:{body:{task:{educationContext:{bodyPageLimit:8}}}},
 ['POST '+base+'/api/fs/list']:{body:{entries:[]}},['POST '+base+'/api/review']:{body:{diff:''}},
 }});
 await app.waitFor('id:home-hero');await app.press('label:侧栏连续操作');
 for(let i=0;i<2;i++){
 await app.press('label:展开工作面板');await app.waitFor('id:work-panel');
 if(i===0)await app.screenshot('.tools/results/native-panel-alignment.png');
 await app.press('label:课件规划');await app.waitFor('id:courseware-workflow-scroll');expect(app.shows('label:教学故事')).toBe(false);
 await app.press('label:添加工具');await app.press('label:文件');await app.waitFor('text:选择文件查看或编辑');
 await app.press('label:最大化工作面板');await app.press('label:还原工作面板');
 await app.press('label:添加工具');await app.press('label:变更审阅');
 await app.press('label:关闭 变更审阅');await app.press('label:关闭 文件');
 await app.press('label:关闭工作面板');await app.waitFor('id:work-panel',{state:'gone'});
 expect(app.shows('id:chat-surface')).toBe(true);
 }
});

test('a failing right panel is contained and can be closed while chat and draft remain usable',async()=>{
 const session={id:'panel-failure',title:'故障恢复',projectPath:'/isolated/project',mode:'agent'};
 const app=await open('./App.tsx',{width:1200,height:800,network:{
 ['http://127.0.0.1:8795/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{path:session.projectPath,name:'测试'}],sessions:[session],groups:[],providers:[],auth:authenticated}},
 ['POST http://127.0.0.1:8795/api/rpc']:{body:{}},
 ['http://127.0.0.1:8795/api/chat/state?id=panel-failure']:{body:{session,entries:[],busy:false,model:{mode:'managed',modelId:'test'},editor:{}}},
 ['http://127.0.0.1:8795/api/workflow?id=panel-failure']:{body:{task:{},plan:{sha256:'bad',approvedSha256:'bad',pages:[null]}}},
 ['POST http://127.0.0.1:8795/api/scene']:{body:[]},
 }});
 await app.waitFor('label:故障恢复');await app.press('label:故障恢复');await app.waitFor('label:消息');await app.type('label:消息','故障时保留的草稿');
 await app.press('label:展开工作面板');await app.waitFor('id:work-panel-error');expect(app.shows('id:chat-surface')).toBe(true);
 expect(app.shows('label:展开工作面板')).toBe(false);await app.press('label:关闭故障面板');await app.waitFor('id:work-panel-error',{state:'gone'});await app.waitFor('label:展开工作面板');expect(app.value('label:消息')).toBe('故障时保留的草稿');
});
