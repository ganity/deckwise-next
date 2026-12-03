import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795';
test('a delayed preview failure from the old session cannot replace the new session workspace',async()=>{
 const sessions=[{id:'old',title:'旧课件',mode:'agent',projectPath:'/isolated/project'},{id:'new',title:'新课件',mode:'agent',projectPath:'/isolated/project'}];let opens=0;
 const network:any={
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'教学',path:'/isolated/project'}],sessions,groups:[],providers:[],auth:authenticated}},
  ...Object.fromEntries(sessions.flatMap(session=>[[base+'/api/chat/state?id='+session.id,{body:{session,entries:[{id:'u',role:'user',text:session.title}],busy:false,model:{modelId:'test'},editor:{}}}],[base+'/api/workflow?id='+session.id,{body:{task:{taskType:'plain'}}}]])),
  ['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/work-panel/width']:{body:{}},
  ['POST '+base+'/api/presentation']:(req:any)=>{const input=JSON.parse(req.body??'{}');if(input.action==='open'){opens++;return {delay:2500,status:400,body:{error:'旧课件预览已失效'}};}return {body:input.sessionId==='old'?{path:'.deckwise-ppt/projects/old',project:{hasSvg:true,pptxPath:null}}:{path:null,project:null}};},
 };
 const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('label:旧课件');await app.press('label:旧课件');await app.press('label:展开工作面板');await app.waitUntil(()=>opens===1);await app.press('label:新课件');await app.press('label:展开工作面板');await app.waitFor('text:描述你的课件要求');await new Promise(resolve=>setTimeout(resolve,2800));expect(app.shows('text:旧课件预览已失效')).toBe(false);expect(app.shows('text:描述你的课件要求')).toBe(true);
},60000);
