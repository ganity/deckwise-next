import {expect,open,test}from'nsh/test';
test('native GTK chat opens real WiseOffice, edits and commits to the business Host',async()=>{
 const app=await open('./App.tsx',{width:1440,height:1000,network:'live'});
 console.log('STEP opened');await app.screenshot('.tools/results/native-business-before.png');
 await app.waitFor('label:NSH原生业务验证',{timeout:20000});await app.press('label:NSH原生业务验证');
 console.log('STEP selected');await app.waitFor('text:模拟模型',{timeout:20000});
 console.log('STEP automatic workspace');await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:保存'),{timeout:120000});
 await app.press('label:课件编辑');
 expect(app.shows('label:课件概览')).toBe(false);
 expect(app.requests().filter(request=>request.url.endsWith('/api/editor/close')).length).toBe(0);
 expect(app.requests().filter(request=>request.url.endsWith('/api/editor/open')).length).toBe(1);
 await app.type('label:消息','添加文字：NSHNativeBusinessReceipt');await app.press('label:发送');
 await app.waitUntil(()=>app.texts().some(text=>text.includes('WiseOffice 执行结果：')&&text.includes('verified')),{timeout:60000});
 await app.screenshot('.tools/results/native-business-office.png');
 expect(app.texts().some(text=>text.includes('操作未完成'))).toBe(false);
 await app.waitFor('label:停止任务',{state:'gone'});await app.press('label:关闭工作面板');await app.press('label:展开工作面板');await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:保存'),{timeout:120000});
},200000);
