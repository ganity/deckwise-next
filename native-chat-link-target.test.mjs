import {test} from 'node:test';
import {deepStrictEqual,strictEqual} from 'node:assert';
import {chatLinkTarget} from './native/chat-link-target.mjs';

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
