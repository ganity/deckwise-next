import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';

test('Windows search opens above the main window as a separate dialog',async()=>{
 const app=await open('./App.tsx',{platform:'windows',width:1280,height:800,network:{
  'http://127.0.0.1:8795/api/bootstrap':{body:{settings:{},projects:[],sessions:[],groups:[],providers:[],auth:authenticated}},
 }});
 await app.press('label:搜索');
 await app.waitUntil(()=>app.window('search').state()?.visible===true);
 expect(app.window('main').state()?.visible).toBe(true);
 await app.window('search').pressClose();
 expect(app.window('search').state()).toBe(null);
});
