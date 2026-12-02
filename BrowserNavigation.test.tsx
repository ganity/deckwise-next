import {expect,open,test} from 'nsh/test';

test('real local pages retain back and forward history across panel switches',async()=>{
 const app=await open('./BrowserNavigationFixture.tsx',{width:800,height:600});
 await app.waitFor('label:刷新');
 await app.clear('label:浏览器地址');await app.type('label:浏览器地址','127.0.0.1:18955/two.html');await app.press('label:打开网址');
 await app.waitUntil(()=>app.value('label:浏览器地址')==='http://127.0.0.1:18955/two.html');
 await app.waitUntil(()=>app.enabled('label:后退'));await app.waitFor('label:刷新');
 await app.press('label:打开网址');
 await app.press('label:切换测试面板');await app.waitFor('text:其他面板');await app.press('label:切换测试面板');
 expect(app.enabled('label:后退')).toBe(true);await app.press('label:后退');await app.waitUntil(()=>app.value('label:浏览器地址')==='http://127.0.0.1:18955/one.html');
 await app.waitUntil(()=>app.enabled('label:前进'));await app.press('label:前进');await app.waitUntil(()=>app.value('label:浏览器地址')==='http://127.0.0.1:18955/two.html');
 await app.screenshot('.tools/results/browser-navigation.png');
});
