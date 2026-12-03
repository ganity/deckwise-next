import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795';
test('native PPT image review previews and confirms the selected canvas image',async()=>{
 const session={id:'image-session',title:'图片课件',projectPath:'/isolated/image',mode:'agent'};
 let prepared:any,approved:any,clears=0;
 const app=await open('./App.tsx',{width:1440,height:960,network:{
  [base+'/api/bootstrap']:{body:{settings:{theme:'light'},projects:[{name:'图片项目',path:session.projectPath}],sessions:[session],groups:[],providers:[],auth:authenticated}},
  ['POST '+base+'/api/rpc']:{body:{}},[base+'/api/workflow?id=image-session']:{body:{task:{taskType:'import',sourcePath:'lesson.pptx'}}},
  [base+'/api/chat/state?id=image-session']:{body:{entries:[{id:'narration',role:'toolResult',toolName:'courseware_narration_propose',text:JSON.stringify({savedPages:[{saved:true,pageNumber:5,pageId:'page-5',teachingRevision:'r1'}]})}],busy:false,session,model:{mode:'managed',modelId:'test'},editor:{ready:true,connected:true,canSave:true,teachingProgress:{audio:1,ready:2,total:5}}}},
  ['POST '+base+'/api/editor/open']:{body:{url:'http://127.0.0.1:8795/module.html',nativeWebview:{available:false}}},
  ['POST '+base+'/api/editor/theme']:{body:{ok:true}},['POST '+base+'/api/editor/close']:{body:{closed:true}},
  ['POST '+base+'/api/canvas/media']:{body:[{intentId:'image-1',draft:{title:'测试图片'},asset:{}}]},
  ['POST '+base+'/api/editor/image']:(request:any)=>{const input=JSON.parse(request.body);if(input.action==='clear'){clears++;return {body:{ok:true}};}if(input.action==='prepare'){prepared=input;return {body:{reviewId:'review-1',asset:{assetId:'asset-1',width:2,height:2,byteLength:100},preview:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAALSURBVAiZY2BABwAAEgABb/pjtwAAAABJRU5ErkJggg==',target:{page:1,operation:'insert'}}};}approved=input;return {body:{assetId:'asset-1'}};},
 }});
 await app.waitFor('id:home-hero');await app.press('label:图片课件');await app.press('label:展开工作面板');await app.press('label:课件编辑');
 await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:保存'));
 expect(app.shows('label:图片素材')).toBe(false);
 expect(app.shows('label:PPTX 候选')).toBe(false);
 await app.press('label:更多编辑操作');await app.chooseMenuItem('检查');await app.waitFor('text:第 5 页讲解');
 await app.press('label:图片素材');await app.press('label:图片来源');await app.press('text:画布图片');await app.press('label:刷新画布图片');await app.press('label:选择画布图片');await app.press('text:测试图片');await app.press('label:图片操作');await app.keyboard.press('up');await app.keyboard.press('enter');
 await app.press('label:预览画布图片');await app.waitFor('text:第 1 页 · 插入');expect(prepared.intentId).toBe('image-1');expect(prepared.operation).toBe('insert');
 expect(app.enabled('label:确认使用图片')).toBe(false);await app.press('label:确认图片');await app.press('label:确认使用图片');await app.waitUntil(()=>!!approved);expect(approved.reviewId).toBe('review-1');await app.waitUntil(()=>!app.enabled('label:确认图片'));
 const previousClears=clears;await app.press('label:PPTX 候选');await app.waitUntil(()=>clears>previousClears);await app.waitFor('id:image-review',{state:'gone'});expect(app.shows('id:pptx-candidate-review')).toBe(true);
 await app.press('label:图片素材');await app.waitFor('id:pptx-candidate-review',{state:'gone'});expect(app.shows('id:image-review')).toBe(true);
 const beforeClose=clears;await app.press('label:关闭图片素材');await app.waitUntil(()=>clears>beforeClose);
},60000);
