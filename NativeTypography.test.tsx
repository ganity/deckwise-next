import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
import {textStyle,typography} from './native/Typography';

test('font scaling keeps explicit line heights proportional',()=>{
  try{
    typography.set({fontScale:1});
    expect(textStyle('text-sm').lineHeight).toBe(18);
    expect(textStyle('text-[12px] leading-[18px]').lineHeight).toBe(18);
    typography.set({fontScale:1.5});
    expect(textStyle('text-[12px] leading-[18px]').lineHeight).toBe(27);
  }finally{typography.set({});}
});

test('task-dialog content stays available at maximum font scale',async()=>{
  const project={name:'Typography fixture',path:'/isolated/project'};
  const bootstrap={settings:{theme:'light',fontScale:1.5},projects:[project],groups:[],sessions:[],providers:[],auth:authenticated,workspace:{path:project.path}};
  const app=await open('./App.tsx',{width:1440,height:960,network:{
    ['http://127.0.0.1:8795/api/bootstrap']:()=>({body:bootstrap}),
    ['http://127.0.0.1:8795/api/fonts']:{body:[]},
    ['POST http://127.0.0.1:8795/api/rpc']:{body:{}},
  }});
  await app.waitFor('id:home-hero');
  await app.press('label:＋ 新建任务');
  await app.press('label:场景式课件生成');
  await app.press('label:先设计教学故事');
  expect(app.shows('text:只需提供主题，助手先设计教学故事，确认后再制作课件。')).toBe(true);
});
