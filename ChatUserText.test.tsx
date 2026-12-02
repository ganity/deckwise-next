import {expect,open,test} from 'nsh/test';

test('user message opens referenced files and links',async()=>{
 const app=await open('./ChatUserTextFixture.tsx',{width:900,height:600});
 await app.screenshot('.tools/results/chat-user-text.png');
 await app.waitFor('label:教学 设计.md — 资料/教学 设计.md');
 await app.press('label:教学 设计.md — 资料/教学 设计.md');
 await app.waitFor('text:file:资料/教学 设计.md');
 await app.press('text:https://example.com/lesson');
 await app.waitFor('text:url:https://example.com/lesson');
});
