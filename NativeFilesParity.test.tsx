import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795';
function fixture(mode='agent'){
 const session={id:'files',title:'文件任务',projectPath:'/isolated/project',mode};let content='# 课程标题\n\n教学内容',writes=0,writeDelay=0;
 const network:any={
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'教材',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  [base+'/api/chat/state?id=files']:{body:{session,entries:[{id:'u',role:'user',text:'查看材料'}],busy:false,model:{mode:'faux',modelId:'test'},editor:{}}},
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/work-panel/width']:{body:{}},
  ['POST '+base+'/api/fs/list']:{body:{entries:[{name:'lesson.md',path:'lesson.md',kind:'file'},{name:'next.txt',path:'next.txt',kind:'file'}]}},
  ['POST '+base+'/api/fs/read']:(request:any)=>({body:{kind:'text',content:JSON.parse(request.body??'{}').path==='next.txt'?'下一份文件':content,sha256:'hash-'+writes}}),
  ['POST '+base+'/api/fs/write']:(request:any)=>{writes++;content=JSON.parse(request.body??'{}').content;return {delay:writeDelay,body:{saved:true}};},
  ['POST '+base+'/api/attachments/preview']:()=>({body:{kind:'text',content,size:40}}),
 };
 return {network,writes:()=>writes,setDelay:(value:number)=>{writeDelay=value;}};
}
async function enter(network:any){const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('label:文件任务');await app.press('label:文件任务');await app.press('label:展开工作面板');await app.press('label:添加工具');await app.press('label:文件');await app.waitFor('label:lesson.md');await app.press('label:lesson.md');return app;}

test('markdown opens rendered, source edits require save before preview, and read-only tasks cannot write',async()=>{
 const f=fixture('chat'),app=await enter(f.network);await app.waitFor('text:课程标题');expect(app.shows('label:新建文本文件')).toBe(false);expect(app.shows('label:保存文件')).toBe(false);await app.press('label:查看源码');await app.waitFor('id:workspace-file-editor');expect(app.shows('label:保存文件')).toBe(false);expect(f.writes()).toBe(0);await app.screenshot('.tools/results/deep-parity-files-readonly.png');
},60000);

test('saving an edited file blocks navigation until save settles and preserves the destination',async()=>{
 const f=fixture(),app=await enter(f.network);await app.waitFor('text:课程标题');await app.press('label:查看源码');await app.type('id:workspace-file-editor','更新');await app.waitUntil(()=>app.enabled('label:保存文件'));f.setDelay(2500);await app.press('label:保存文件');await app.press('label:next.txt');await app.waitFor('text:下一份文件');expect(f.writes()).toBe(1);expect(app.shows('text:next.txt')).toBe(true);expect(app.enabled('label:保存文件')).toBe(false);
},60000);

test('a concurrent writer after save cannot silently mark local edits as saved',async()=>{
 const f=fixture();let replaced=false;
 f.network['POST '+base+'/api/fs/write']=()=>{replaced=true;return {body:{saved:true}};};
 f.network['POST '+base+'/api/fs/read']=()=>({body:{kind:'text',content:replaced?'其他程序写入':'原始内容',sha256:replaced?'external':'before'}});
 const app=await enter(f.network);await app.waitFor('label:查看源码');await app.press('label:查看源码');await app.type('id:workspace-file-editor','本地修改');await app.press('label:保存文件');await app.waitFor('text:保存后文件已被其他操作修改；保留本地编辑，请核对文件后再继续');expect(app.enabled('label:保存文件')).toBe(true);expect(app.shows('text:其他程序写入')).toBe(false);expect(app.shows('text:lesson.md · 未保存')).toBe(true);
},60000);
