import {expect,open,test} from 'nsh/test';
test('new teaching refresh survives an older response arriving later',async()=>{
 const app=await open('./App.tsx',{width:1440,height:960,network:'live'});
 await app.waitFor('label:并发教学');await app.press('label:并发教学');await app.press('label:设置');await app.press('label:AI 偏好');await app.press('label:打开教学面板');
 await app.waitFor('label:刷新教学');await app.press('label:刷新教学');await app.waitFor('text:最新讲解',{timeout:15000});
 await new Promise(resolve=>setTimeout(resolve,2500));expect(app.shows('text:最新讲解')).toBe(true);expect(app.shows('text:旧讲解')).toBe(false);
},60000);
