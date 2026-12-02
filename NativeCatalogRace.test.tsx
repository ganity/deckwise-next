import {expect,open,test} from 'nsh/test';

test('only the latest catalog request applies after A B A configuration changes',async()=>{
 let calls=0;
 const network:any={'POST http://127.0.0.1:8795/api/rpc':()=>{calls++;return calls===1?{delay:3500,status:500,body:{error:'过期错误'}}:calls===2?{delay:2500,body:{models:[{modelId:'chosen',capabilities:[],contextWindow:200000}]}}:{delay:400,body:{models:[{modelId:'chosen',capabilities:[],contextWindow:300000}]}};}};
 const app=await open('./CatalogRaceFixture.tsx',{width:1200,height:800,network});
 for(let i=0;i<3;i++){
  await app.press('label:模型与思考级别');await app.waitUntil(()=>calls===i+1);
  await app.press('label:模型与思考级别');
  if(i<2)await app.press('label:切换服务商配置');
 }
 await app.press('label:模型与思考级别');await app.press('label:选择模型');await app.waitFor('text:300K');
 await new Promise(resolve=>setTimeout(resolve,4000));
 expect(app.shows('text:300K')).toBe(true);expect(app.shows('text:200K')).toBe(false);expect(app.shows('text:过期错误')).toBe(false);expect(calls).toBe(3);
});
