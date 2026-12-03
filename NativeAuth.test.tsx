import {expect,open,test} from 'nsh/test';
import {authenticated} from './fixtures/desktop-auth.mjs';

const base='http://127.0.0.1:8795';
const bootstrap={settings:{theme:'light'},projects:[],groups:[],sessions:[],providers:[],managedModelReady:true};
const signedOut={status:'signedOut'};
const waiting=(ticket:string,ttl=300000)=>({status:'waitingForScan',ticket,qrCodeText:'https://example.test/login',expiresAt:Date.now()+ttl});

test('login blocks the workbench until a new QR code is confirmed',async()=>{
  let auth:any=signedOut,starts=0;
  const tickets:string[]=[];
  const app=await open('./App.tsx',{width:1200,height:800,network:{
    [base+'/api/bootstrap']:()=>({body:{...bootstrap,auth}}),
    ['POST '+base+'/api/auth/start']:()=>({body:auth=waiting('qr-'+ ++starts)}),
    ['POST '+base+'/api/auth/poll']:request=>{
      const {ticket}=JSON.parse(request.body??'{}');
      tickets.push(ticket);
      if(tickets.length===1)return {body:auth};
      auth=ticket==='qr-1'?{...signedOut,message:'二维码已过期，请刷新'}:authenticated;
      return {body:auth};
    },
  }});
  await app.waitFor('text:登录后开始生成课件');
  await app.waitUntil(()=>tickets.length===1);
  await app.keyboard.press('mod+,');
  expect(app.shows('id:home-hero')).toBe(false);
  expect(app.shows('id:settings-navigation')).toBe(false);
  expect(app.requests().some(request=>request.url.endsWith('/api/plugin-events'))).toBe(false);
  await app.waitFor('text:二维码已过期，请刷新');
  await app.press('label:刷新二维码');
  await app.waitFor('id:home-hero');
  expect(tickets).toEqual(['qr-1','qr-1','qr-2']);
  expect(app.shows('id:auth-gate')).toBe(false);
});

test('an existing login restores the workbench and expiry sends it back to login',async()=>{
  let auth:any={status:'restoring'},starts=0;
  const app=await open('./App.tsx',{width:1200,height:800,network:{
    [base+'/api/bootstrap']:()=>({body:{...bootstrap,auth}}),
    ['POST '+base+'/api/auth/start']:()=>{starts++;return {body:auth=waiting('replacement')};},
  }});
  await app.waitFor('id:auth-gate');
  expect(starts).toBe(0);
  auth=authenticated;
  await app.waitFor('id:home-hero');
  expect(starts).toBe(0);

  auth=signedOut;
  await app.waitFor('id:auth-gate',{timeout:12000});
  await app.waitUntil(()=>starts===1);
  expect(app.shows('id:home-hero')).toBe(false);
  expect(app.shows('label:设置')).toBe(false);
});

test('QR countdown stops polling a pending ticket at expiry until refresh',async()=>{
  let starts=0;
  let auth=waiting('initial',5000);
  const tickets:string[]=[];
  const app=await open('./App.tsx',{width:1200,height:800,network:{
    [base+'/api/bootstrap']:()=>({body:{...bootstrap,auth:starts?auth:signedOut}}),
    ['POST '+base+'/api/auth/start']:()=>({
      body:auth=++starts===1?waiting('initial',5000):waiting('refreshed'),
    }),
    ['POST '+base+'/api/auth/poll']:request=>{
      tickets.push(JSON.parse(request.body??'{}').ticket);
      return {body:auth};
    },
  }});
  await app.waitFor('text:剩余 0:04');
  await app.waitFor('text:剩余 0:02');
  await app.waitFor('text:二维码已过期，请刷新');
  expect(app.texts().some(text=>text.startsWith('剩余 '))).toBe(false);
  expect(app.shows('label:DeckWise 微信登录二维码')).toBe(false);
  const pollsAtExpiry=tickets.length;
  expect(pollsAtExpiry>0).toBe(true);
  await app.wait(4200);
  expect(tickets.length).toBe(pollsAtExpiry);
  expect(starts).toBe(1);

  await app.press('label:刷新二维码');
  await app.waitFor('text:剩余 5:00');
  await app.waitUntil(()=>tickets.includes('refreshed'));
  expect(starts).toBe(2);
});
