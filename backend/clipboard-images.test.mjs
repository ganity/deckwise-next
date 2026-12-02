import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ClipboardHistory} from './vendor/main/clipboard-history.ts';
import {recordPastedImages} from './clipboard-images.mjs';

test('pasted images are available to plugins as PNG history without breaking invalid attachments', async()=>{
 const history=new ClipboardHistory();
 const bytes=await readFile(new URL('../assets/deckwise-mark-dark.png',import.meta.url));
 await recordPastedImages(history,[{name:'screenshot',mimeType:'image/png',data:bytes.toString('base64')},{name:'bad.png',mimeType:5,data:Buffer.from('invalid').toString('base64')}]);
 const entries=history.getHistory();
 assert.equal(entries.length,1);assert.equal(entries[0].type,'image');assert.equal(entries[0].format,'png');
 assert.ok(entries[0].width>0&&entries[0].height>0);assert.deepEqual(Array.from(entries[0].data.slice(0,8)),[137,80,78,71,13,10,26,10]);
 const oversized=Buffer.alloc(24);oversized.set([137,80,78,71]);oversized.writeUInt32BE(100000,16);oversized.writeUInt32BE(100000,20);
 await recordPastedImages(history,[{name:'oversized.png',data:oversized.toString('base64')}]);assert.equal(history.getHistory().length,1);
});
