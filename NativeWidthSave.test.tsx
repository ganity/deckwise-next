import {open,test} from 'nsh/test';
test('resize the work panel',async()=>{
 const app=await open('./App.tsx',{width:1400,height:900,network:'live'});
 await app.waitFor('label:宽度任务');await app.press('label:宽度任务');await app.press('label:展开工作面板');await app.waitFor('label:调整工作面板宽度');
 await app.drag('label:调整工作面板宽度',{x:-200,y:0});await app.waitUntil(()=>app.requests().some(r=>r.url.endsWith('/api/work-panel/width')));
 await new Promise(resolve=>setTimeout(resolve,500));await app.screenshot('.tools/results/width-before-restart.png');
},60000);
