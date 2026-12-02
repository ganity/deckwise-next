import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createOffice} from '../office.mjs';

test('classroom requests permitted by original teaching handler reach the host',async()=>{
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd(),nativeTeaching:async()=>({})});
 const call=async(path,value)=>{
   const request=Readable.from([Buffer.from(JSON.stringify(value))]);request.url=path;request.method='POST';request.headers={};
   let status,body;await office.handle(request,{},(_response,code,result)=>{status=code;body=result;return true;});return {status,body};
 };
 const connected=await call('/api/editor/connect',{});
 const result=await call(`/api/editor/event?token=${connected.body.token}`,{message:{type:'document:teaching-request',id:'large',payload:{operation:'classroom:write',context:{},args:{data:'a'.repeat(12_000_000)}}}});
 assert.equal(result.status,200);
});
