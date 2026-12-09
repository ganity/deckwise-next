import {test} from 'node:test';
import {deepStrictEqual,strictEqual} from 'node:assert';
import {attachmentLinkTarget,chatLinkTarget} from './native/chat-link-target.mjs';

test('chat links resolve web URLs and workspace files without escaping the workspace',()=>{
  deepStrictEqual(chatLinkTarget('https://example.com/a?q=1','/work'),{kind:'url',url:'https://example.com/a?q=1'});
  deepStrictEqual(chatLinkTarget('/work/课件%20一.md#part','/work'),{kind:'file',path:'课件 一.md',name:'课件 一.md'});
  deepStrictEqual(chatLinkTarget('docs/intro.md','/work'),{kind:'file',path:'docs/intro.md',name:'intro.md'});
  deepStrictEqual(chatLinkTarget('@"课程#1/讲义?.md"','/work'),{kind:'file',path:'课程#1/讲义?.md',name:'讲义?.md'});
  strictEqual(chatLinkTarget('@"../outside#1.md"','/work'),null);
  deepStrictEqual(chatLinkTarget('docs/a%23b.md#section','/work'),{kind:'file',path:'docs/a#b.md',name:'a#b.md'});
  deepStrictEqual(chatLinkTarget('docs/a%3Fb.md','/work'),{kind:'file',path:'docs/a?b.md',name:'a?b.md'});
  strictEqual(chatLinkTarget('%2e%2e%2fprivate.md','/work'),null);
  strictEqual(chatLinkTarget('invalid%XX.md','/work'),null);
  for(const url of ['../outside.md','/elsewhere/file.md','//example.com/file','javascript:alert(1)','#anchor']) strictEqual(chatLinkTarget(url,'/work'),null);
});

test('Windows drive links resolve inside the project and quoted attachments keep their drive',()=>{
 const root='C:\\课件\\项目';
 const file={kind:'file',path:'讲义 一.md',name:'讲义 一.md'};
 deepStrictEqual(chatLinkTarget('c:/课件/项目/讲义%20一.md',root),file);
 deepStrictEqual(chatLinkTarget('C:\\课件\\项目\\讲义%20一.md',root),file);
 strictEqual(chatLinkTarget('D:/别的项目/讲义.md',root),null);
 strictEqual(chatLinkTarget('C:/课件/项目/../别的项目/讲义.md',root),null);
 strictEqual(chatLinkTarget('C:/课件/项目二/讲义.md',root),null);
 deepStrictEqual(chatLinkTarget('@"D:\\资料\\附件 一.md"',root),
   {kind:'file',path:'D:/资料/附件 一.md',name:'附件 一.md'});
});

test('Windows network paths in chat accept either separator inside the same workspace',()=>{
 const root='\\\\server\\share\\课件';
 const file={kind:'file',path:'第 1 课.pptx',name:'第 1 课.pptx'};
 deepStrictEqual(chatLinkTarget('//server/share/课件/第%201%20课.pptx',root),file);
 deepStrictEqual(chatLinkTarget('\\\\server\\share\\课件\\第%201%20课.pptx',root),file);
 strictEqual(chatLinkTarget('//server/share/课件/../第%201%20课.pptx',root),null);
 strictEqual(chatLinkTarget('//server/other/课件/第%201%20课.pptx',root),null);
});

test('document preview resolves local Markdown images and links on drive and network paths',()=>{
 const file=(path,name)=>({path,name});
 deepStrictEqual(attachmentLinkTarget('C:/课程/讲义.md','C:/图片/课堂%201.png'),file('C:/图片/课堂 1.png','课堂 1.png'));
 deepStrictEqual(attachmentLinkTarget('C:/课程/讲义.md','/素材/a.png'),file('C:/素材/a.png','a.png'));
 deepStrictEqual(attachmentLinkTarget('//server/share/课件/讲义.md','../图片/a.png'),file('//server/share/图片/a.png','a.png'));
 deepStrictEqual(attachmentLinkTarget('docs/讲义.md','a%23b.png#p'),file('docs/a#b.png','a#b.png'));
 strictEqual(attachmentLinkTarget('C:/课程/讲义.md','//other/share/a.png'),undefined);
 strictEqual(attachmentLinkTarget('//server/share/讲义.md','../outside.png'),undefined);
});
