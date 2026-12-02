import {open,test} from 'nsh/test';
test('restore the work panel after restart',async()=>{
 const app=await open('./App.tsx',{width:1400,height:900,network:'live'});
 await app.waitFor('label:宽度任务');await app.press('label:宽度任务');await app.press('label:展开工作面板');await app.waitFor('label:调整工作面板宽度');
 await new Promise(resolve=>setTimeout(resolve,500));await app.screenshot('.tools/results/width-after-restart.png');
},60000);
