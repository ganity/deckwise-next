import {expect,open,test} from 'nsh/test';
test('pending teaching story is approved through the live host',async()=>{
 const app=await open('./App.tsx',{width:1440,height:1000,network:'live'});
 await app.waitFor('label:真实故事审批',{timeout:20000});await app.press('label:真实故事审批');
 await app.waitFor('text:森林故事',{timeout:30000});await app.waitFor('label:确认故事并继续');
 expect(app.shows('label:改为直接生成')).toBe(true);
 await app.press('label:确认故事并继续');await app.waitFor('text:课件规划',{timeout:30000});await app.press('label:教学故事');await app.waitFor('label:恢复当前阶段',{timeout:30000});
 expect(app.shows('label:确认故事并继续')).toBe(false);expect(app.shows('label:改为直接生成')).toBe(true);
 await app.waitFor('label:停止任务',{state:'gone',timeout:30000});
 await app.press('label:改为直接生成');await app.waitFor('label:教学故事',{state:'gone',timeout:30000});
},90000);
