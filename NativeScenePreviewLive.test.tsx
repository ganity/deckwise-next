import {open,test} from 'nsh/test';

test('native window opens quiz and interaction previews',async()=>{
 const app=await open('./App.tsx',{width:1440,height:1000,network:'live'});
 await app.waitFor('label:预览原生验收',{timeout:30000});await app.press('label:预览原生验收');await app.press('label:展开工作面板');await app.press('label:课件规划');
 await app.press('label:最大化工作面板');await app.waitFor('id:scene-preview-stage');await app.waitFor('label:1. 课堂测验');await new Promise(resolve=>setTimeout(resolve,7000));await app.screenshot('.tools/results/scene-native-quiz.png');
 await new Promise(resolve=>setTimeout(resolve,5000));await app.screenshot('.tools/results/scene-native-quiz-answer.png');
 await new Promise(resolve=>setTimeout(resolve,5000));await app.screenshot('.tools/results/scene-native-quiz-after-update.png');
 await app.press('label:2. 互动讨论');await new Promise(resolve=>setTimeout(resolve,7000));await app.screenshot('.tools/results/scene-native-checkpoint.png');
},60000);
