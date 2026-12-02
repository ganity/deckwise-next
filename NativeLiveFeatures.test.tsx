import {expect,open,test} from 'nsh/test';
test('native chat uses real Host attachment imports, Office preview, history location and durable revisions',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:'live'});
 await app.waitFor('label:真实历史与附件');await app.press('label:真实历史与附件');await app.waitFor('text:模拟模型');
 await app.type('label:消息','@补全');await app.waitFor('label:引用 补全资料.md');await app.press('label:引用 补全资料.md');expect(app.value('label:消息')).toBe('@补全资料.md ');await app.clear('label:消息');
 await app.type('label:消息','不要丢失附件草稿');await app.dropFiles('id:composer',['file:///home/jhz/code/train/deckwise-next/fixtures/demo.pptx']);await app.waitFor('label:移除附件 demo.pptx');
 await app.press('label:预览附件 demo.pptx');await app.waitFor('label:文档第 1 页',{timeout:90000});await app.press('label:下一页');await app.waitFor('label:文档第 2 页',{timeout:30000});await app.waitFor('label:文档页面已显示');const displayed=Date.now();await app.waitUntil(()=>Date.now()-displayed>500);await app.screenshot('.tools/results/native-live-document.png');
 await app.press('label:关闭工作面板');expect(app.value('label:消息')).toBe('不要丢失附件草稿');
 await app.keyboard.press('mod+f');await app.type('label:查找当前对话','真实历史定位目标');await app.press('label:查找历史');await app.waitFor('text:真实历史定位目标');
 const edit=app.requests().filter(request=>request.url.includes('/api/chat/history')&&request.url.includes('before='));expect(edit.length>0).toBe(true);
 // Native history location brings the old user's revision action into the viewport.
 await app.press('label:修订消息 7:0');await app.clear('label:消息内容');await app.type('label:消息内容','真实修订后的要求');await app.press('label:重试修订');await app.waitFor('text:真实修订后的要求');await app.waitFor('label:上一版本 7:0');await app.screenshot('.tools/results/native-live-revision.png');
},150000);
