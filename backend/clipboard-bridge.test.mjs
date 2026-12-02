import test from 'node:test';
import assert from 'node:assert/strict';
import {ClipboardBridge} from './clipboard-bridge.mjs';

test('clipboard requests are claimed once and resolve or reject from the native window',async()=>{
 const bridge=new ClipboardBridge(1000);
 const read=bridge.request('read');const first=bridge.take();assert.equal(first.operation,'read');assert.equal(bridge.take(),null);
 assert.equal(bridge.complete(first.id,'中文内容'),true);assert.equal(await read,'中文内容');assert.equal(bridge.complete(first.id,'again'),false);
 const write=bridge.request('write','hello');const second=bridge.take();assert.equal(second.text,'hello');bridge.complete(second.id);await write;
 const failed=bridge.request('read');const third=bridge.take();bridge.complete(third.id,null,'denied');await assert.rejects(failed,/denied/);
 bridge.close();
});
test('clipboard requests time out and close rejects pending work',async()=>{
 const bridge=new ClipboardBridge(10);await assert.rejects(bridge.request('read'),/未响应/);assert.equal(bridge.take(),null);
 const pending=bridge.request('read');bridge.close();await assert.rejects(pending,/已关闭/);
});
