import {expect,open,test} from 'nsh/test';

test('original PPT tools read context, add text and save in the native editor',async()=>{
 const app=await open('./App.tsx',{width:1440,height:1000,network:'live'});
 await app.waitFor('label:NSH原生业务验证',{timeout:20000});await app.press('label:NSH原生业务验证');
 await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:保存'),{timeout:120000});
 await app.type('label:消息','原版添加文字：OriginalPptToolReceipt');await app.press('label:发送');
 await app.waitUntil(()=>app.texts().some(text=>text.includes('WiseOffice 执行结果：')&&text.includes('verified')),{timeout:90000});
 expect(app.texts().some(text=>text.includes('操作未完成'))).toBe(false);
 await app.waitFor('label:停止任务',{state:'gone',timeout:90000});
 await app.waitFor('label:保存',{timeout:60000});await app.waitUntil(()=>app.enabled('label:保存'),{timeout:60000});await app.press('label:保存');
 await app.waitUntil(()=>app.texts().some(text=>text.includes('课件已保存')),{timeout:60000});
},180000);
