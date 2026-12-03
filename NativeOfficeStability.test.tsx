import {expect,open,test} from 'nsh/test';
test('real PPT editor resumes after task tabs and settings and can be closed repeatedly',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:'live'});
 await app.waitFor('label:NSH原生业务验证',{timeout:20000});await app.press('label:NSH原生业务验证');
 await app.press('label:关闭工作面板');await app.waitFor('id:work-panel',{state:'gone',timeout:60000});
 for(let i=0;i<3;i++){
  await app.press('label:展开工作面板');await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:保存'),{timeout:120000});
  await app.press('label:最大化工作面板');await app.press('label:还原工作面板');
  await app.press('label:课件规划');await app.waitFor('id:courseware-workflow-scroll');expect(app.shows('label:教学故事')).toBe(false);
  await app.press('label:课件编辑');await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:保存'),{timeout:120000});
  await app.press('label:设置');await app.waitFor('id:settings-content');
  await app.press('label:账户');
  await app.press('label:返回对话');await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:保存'));
  await app.press('label:关闭工作面板');await app.waitFor('id:work-panel',{state:'gone',timeout:60000});expect(app.shows('id:chat-surface')).toBe(true);
 }
},200000);
