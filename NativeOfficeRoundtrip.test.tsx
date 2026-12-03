import {expect,open,test} from 'nsh/test';

test('real twelve-page courseware reads, saves and reopens in sandboxed WiseOffice',async()=>{
 const app=await open('./App.tsx',{width:1440,height:1000,network:'live'});
 await app.waitFor('label:NSH原生业务验证',{timeout:20000});await app.press('label:NSH原生业务验证');
 await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:保存'),{timeout:120000});
 await app.press('label:更多编辑操作');await app.chooseMenuItem('检查');await app.press('label:PPTX 候选');await app.waitFor('label:输入候选编号');
 await app.press('label:关闭候选审阅');await app.waitFor('label:输入候选编号',{state:'gone'});
 await app.waitFor('label:检查已保存课件');
 await app.waitUntil(()=>app.enabled('label:检查已保存课件'),{timeout:30000});
 await app.press('label:检查已保存课件');
 await app.waitUntil(()=>app.texts().some(text=>text.includes('12 页，')&&text.includes('个错误')),{timeout:120000});
 await app.waitFor('label:查看报告');await app.press('label:查看报告');await app.waitUntil(()=>app.texts().some(text=>text.includes('SHA-256:')));
 await app.screenshot('.tools/results/native-office-inspection.png');await app.press('label:最大化工作面板');await app.waitFor('label:还原工作面板');
 await new Promise(resolve=>setTimeout(resolve,2000));
 await app.screenshot('.tools/results/native-office-inspection-focused.png');await app.press('label:还原工作面板');await app.press('label:关闭检查');
 await app.waitFor('label:检查已保存课件',{state:'gone'});
 await app.type('label:消息','读取 PPT');await app.press('label:发送');
 await app.waitUntil(()=>app.texts().some(text=>text.includes('WiseOffice 执行结果：')&&text.includes('totalSlides')),{timeout:60000});
 await app.waitFor('label:停止任务',{state:'gone'});
 await app.press('label:保存');await app.waitUntil(()=>app.texts().some(text=>text.includes('课件已保存')),{timeout:60000});
 await app.press('label:关闭工作面板');await app.waitFor('id:work-panel',{state:'gone',timeout:60000});
 await app.press('label:展开工作面板');await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:保存'),{timeout:120000});
 expect(app.shows('text:当前系统无法内嵌编辑器')).toBe(false);
 await app.screenshot('.tools/results/apparmor-real-office-roundtrip.png');
},200000);
