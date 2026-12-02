import {expect,open,test} from 'nsh/test';
test('real PPT panel survives rapid closure and repeated native WebView recreation',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:'live'});
 await app.waitFor('label:NSH原生业务验证',{timeout:20000});await app.press('label:NSH原生业务验证');
 await app.press('label:关闭工作面板');await app.waitFor('id:work-panel',{state:'gone',timeout:60000});
 for(let i=0;i<3;i++){
  await app.press('label:展开工作面板');await app.waitFor('text:编辑器就绪',{timeout:120000});
  await app.press('label:最大化工作面板');await app.press('label:还原工作面板');
  await app.press('label:故事方案');await app.waitFor('text:当前任务没有故事方案');
  await app.press('label:课件编辑');await app.waitFor('text:编辑器就绪',{timeout:120000});
  await app.press('label:关闭工作面板');await app.waitFor('id:work-panel',{state:'gone',timeout:60000});expect(app.shows('id:chat-surface')).toBe(true);
 }
},200000);
