import {test} from 'node:test';
import {strictEqual} from 'node:assert';
import {normalizeBrowserUrl} from './native/browser-url.mjs';
test('browser address normalization matches the original HTTP navigation rules',()=>{
 for(const [input,expected] of [['example.com','http://example.com/'],[' https://example.com/a ','https://example.com/a'],['127.0.0.1:3000/a','http://127.0.0.1:3000/a'],['javascript:alert(1)',null],['file:///etc/passwd',null],['not a url',null],['',null]])strictEqual(normalizeBrowserUrl(input),expected);
});
