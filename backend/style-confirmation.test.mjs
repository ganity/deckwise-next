import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('cover confirmation keeps the original scope without asserting an unrequested paid service',async()=>{
 const catalog=await readFile(new URL('../native/origin/labels.ts',import.meta.url),'utf8');
 const message=JSON.parse(catalog.match(/"stylePrompt": ("[^\n]*"),/)[1]);
 assert.match(message,/最初已明确的交付要求/);
 assert.match(message,/不要重复提交/);
 assert.doesNotMatch(message,/原任务已要求的讲解、语音和音乐/);
});
