import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeTeachingBridge} from './native-teaching-bridge.mjs';

test('teaching replies belong to the initiating editor and duplicate requests cannot execute twice', async () => {
  let owner = {}, release, calls = 0; const replies = [];
  const bridge = nativeTeachingBridge(async payload => { calls++; await new Promise(resolve => { release = resolve; }); return payload; }, (id, response) => replies.push({id,response}), () => owner);
  bridge.ready(); const original = owner;
  const first = bridge.receive('a', {page:1}, original);
  await bridge.receive('a', {page:2}, original);
  assert.equal(calls, 1);
  owner = {}; release(); await first;
  assert.deepEqual(replies, []);
  const second = bridge.receive('b', {page:3}, owner); release(); await second;
  assert.deepEqual(replies, [{id:'b', response:{result:{page:3}}}]);
  bridge.close(); await bridge.receive('c', {}, owner); assert.equal(calls,2);
});

test('teaching errors are returned to the current editor', async () => {
  const owner = {}, replies = [];
  const bridge = nativeTeachingBridge(async () => { throw new Error('页面已改变'); }, (id, response) => replies.push({id,response}), () => owner);
  bridge.ready(); await bridge.receive('a', {}, owner);
  assert.deepEqual(replies, [{id:'a',response:{error:'页面已改变'}}]);
});
