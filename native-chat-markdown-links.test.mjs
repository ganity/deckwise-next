import {test} from 'node:test';
import {deepStrictEqual} from 'node:assert';
import {linkifyChatDocument} from './native/chat-markdown-links.mjs';
import {chatLinkTarget} from './native/chat-link-target.mjs';

test('linkifies plain markdown text while preserving code and existing links',()=>{
 const original={blocks:[{type:'paragraph',content:[{type:'text',text:'查看 docs/计划.md 和 @"/scratch/设计 图.png"'},{type:'code',code:'ignore.ts'},{type:'link',url:'https://example.com',content:[{type:'text',text:'not-a-file.ts'}]}]},{type:'codeBlock',code:'file.ts'}]};
 const result=linkifyChatDocument(original,'/work');
 const content=result.blocks[0].content;
 deepStrictEqual(content.slice(0,4),[{type:'text',text:'查看 '},{type:'link',url:'@"docs/计划.md"',content:[{type:'text',text:'docs/计划.md'}]},{type:'text',text:' 和 '},{type:'link',url:'@"/scratch/设计 图.png"',content:[{type:'text',text:'@"/scratch/设计 图.png"'}]}]);
 deepStrictEqual(content.slice(4),original.blocks[0].content.slice(1));
 deepStrictEqual(result.blocks[1],original.blocks[1]);
 deepStrictEqual(chatLinkTarget(content[3].url,'/work'),{kind:'file',path:'/scratch/设计 图.png',name:'设计 图.png'});
});

test('quoted file references retain characters that are URL delimiters',()=>{
 const document={blocks:[{type:'paragraph',content:[{type:'text',text:'@"课程#1/讲义?.md"'}]}]};
 const link=linkifyChatDocument(document,'/work').blocks[0].content[0];
 deepStrictEqual(chatLinkTarget(link.url,'/work'),{kind:'file',path:'课程#1/讲义?.md',name:'讲义?.md'});
});
