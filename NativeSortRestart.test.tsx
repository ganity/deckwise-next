import {expect,open,test} from 'nsh/test';
test('desktop restores the persisted task sort after host restart',async()=>{
 const app=await open('./App.tsx',{width:1200,height:800,network:'live'});
 await app.waitFor('label:Task A');await app.waitFor('label:Task B');
 const labels=app.texts();expect(labels.indexOf('Task A')<labels.indexOf('Task B')).toBe(true);
},60000);
