import {open,test} from 'nsh/test';

test('home imports a real courseware into the native editor',async()=>{
 const app=await open('./App.tsx',{width:1440,height:1000,network:'live'});
 await app.waitFor('label:＋ 新建任务',{timeout:20000});
 await app.press('label:＋ 新建任务');
 await app.press('label:已有 PPT 导入');
 await app.waitFor('label:创建任务');await app.press('label:创建任务');
 const picker='id:import-courseware-picker >> label:导入 PPTX';
 await app.waitFor(picker,{timeout:30000});await app.press(picker);
 await app.waitFor('text:已导入并解析 12 页课件',{timeout:120000});
 await app.waitFor('id:import-courseware-start',{timeout:30000});
 await app.waitUntil(()=>app.enabled('id:office-toolbar >> label:保存'),{timeout:120000});
},200000);
