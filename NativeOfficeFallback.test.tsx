import {expect,open,test} from 'nsh/test';
test('real desktop handles blocked WebKit sandbox without exiting and preserves browser editing URL',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:'live'});
 await app.waitFor('label:NSH原生业务验证');await app.press('label:NSH原生业务验证');
 for(let i=0;i<3;i++){
  await app.waitFor('text:当前系统无法内嵌编辑器');await app.press('label:在浏览器中打开编辑器');expect(app.openedUrls().at(-1)).toBe('http://127.0.0.1:8795/module.html?deckwise=1');
  await app.press('label:关闭工作面板');expect(app.shows('id:chat-surface')).toBe(true);await app.press('label:展开工作面板');
 }
 await app.waitFor('text:当前系统无法内嵌编辑器');await app.waitFor('text:WiseOffice 已接入 · 等待浏览器连接');await app.type('label:消息','沙箱不可用也保留草稿');expect(app.value('label:消息')).toBe('沙箱不可用也保留草稿');await app.screenshot('.tools/results/native-office-fallback.png');
},60000);
