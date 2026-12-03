import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setImmediate as flush, setTimeout as delay} from 'node:timers/promises';
import {runInNewContext} from 'node:vm';
import {createOffice} from '../office.mjs';

test('opening a Host-backed presentation enables the sidebar without initializing embedded teaching', async t => {
 const office = createOffice({rootDir:process.cwd(), dataDir:process.cwd(), imported:true,
  commitExport:async()=>assert.fail('opening must not export'), nativeTeaching:async ({operation}) => {
   await office.getContext();
   if (operation === 'media:list') return (await office.nativeTeachingRoute('media:list', {}, 1, () => true)).value;
   return operation === 'open' ? {} : [];
  }});
 t.after(()=>office.close());
 const call = async (path, method, value) => {
  const request = Readable.from(value === undefined ? [] : [Buffer.from(JSON.stringify(value))]);
  Object.assign(request, {url:path, method, headers:{}});
  let body;
  await office.handle(request, {}, (_response, _status, result) => {body=result; return true;});
  return body;
 };
 const {token} = await call('/api/editor/connect', 'POST', {});
 const suffix = '?token='+token;
 const event = async message => {
  await call('/api/editor/event'+suffix, 'POST', {message});
  await flush();
 };
 const poll = () => call('/api/editor/next'+suffix+'&catalog=1', 'GET');
 await event({type:'document:ready'});
 const next = async () => {
  for (let i=0; i<200; i++) {
   const {command} = await call('/api/editor/next?token='+token, 'GET');
   if (command) return command;
   await delay(5);
  }
  assert.fail('missing editor command');
 };
 for (const [type, response, payload] of [
  ['document:configure-ui','document:ui-configured',{}],
  ['document:open-buffer','document:opened',{}],
  ['document:get-context','document:context',office.binding()],
 ]) {
  const command = await next();
  assert.equal(command.type, type);
  await event({id:command.id, type:response, payload});
 }
 const command = await next();
 assert.equal(command.type, 'document:teaching-enable');
 assert.equal(command.payload.nativeTeaching, false);
 // The sidebar requests its current page before emitting its ready event.
 await event({type:'document:teaching-request',id:'first-page',payload:{operation:'open'}});
 const first = await next();
 assert.equal(first.type, 'document:get-context');
 await event({id:first.id, type:'document:context', payload:office.binding()});
 assert.deepEqual(await next(), {type:'document:teaching-response',id:'first-page',payload:{result:{}}});

 for (const operation of ['tts:models', 'tts:list', 'media:list', 'open'])
  await event({type:'document:teaching-request', id:operation, payload:{operation}});
 const {command:page, catalogCommand:models} = await poll();
 assert.equal(page.type, 'document:get-context');
 assert.equal(models.type, 'document:get-context');
 await event({id:page.id, type:'document:context', payload:office.binding()});
 const {command:pageReply, catalogCommand:tasks} = await poll();
 assert.equal(pageReply.id, 'open');
 assert.deepEqual(pageReply.payload, {result:{}});
 assert.equal(tasks.type, 'document:get-context');

 // The three catalog reads can finish independently, including nested editor calls.
 const {catalogCommand:media} = await poll();
 assert.equal(media.type, 'document:get-context');
 await event({id:media.id, type:'document:context', payload:office.binding()});
 const {command:idle, catalogCommand:mediaContext} = await poll();
 assert.equal(idle, null);
 assert.equal(mediaContext.type, 'document:get-context');
 await event({id:mediaContext.id, type:'document:context', payload:office.binding()});
 const {catalogCommand:mediaRoute} = await poll();
 assert.equal(mediaRoute.type, 'document:native-teaching');
 assert.equal(mediaRoute.payload.routeOperation, 'media:list');
 await event({id:mediaRoute.id, type:'document:native-teaching-result', payload:{routed:{value:[]}}});
 assert.equal((await poll()).catalogCommand?.id, 'media:list');

 await event({id:models.id, type:'document:context', payload:office.binding()});
 await event({id:tasks.id, type:'document:context', payload:office.binding()});
 assert.equal((await poll()).catalogCommand?.id, 'tts:models');
 assert.equal((await next()).id, 'tts:list'); // Older adapters still receive a single command.
});

test('cancelled PPT edit is not dispatched after asynchronous context read',async()=>{
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd()});
 const call=async(path,method,value)=>{const request=Readable.from(value===undefined?[]:[Buffer.from(JSON.stringify(value))]);request.url=path;request.method=method;request.headers={};let body;await office.handle(request,{},(_response,_code,result)=>{body=result;return true;});return body;};
 const {token}=await call('/api/editor/connect','POST',{});const suffix=`?token=${token}`;
 const binding=office.binding();const input={...binding,editGeneration:1,tool:'add_slide_text',requestId:'request-1',input:{text:'test'}};
 let active=true;const pending=office.dispatch(input,()=>active);
 let command;for(let i=0;i<100&&!command;i++){command=(await call('/api/editor/next'+suffix,'GET')).command;if(!command)await delay(1);}
 assert.equal(command.type,'document:get-context');active=false;
 await call('/api/editor/event'+suffix,'POST',{message:{id:command.id,type:'document:context',payload:{...binding,editGeneration:1,readOnly:false,capabilities:[{name:'add_slide_text'}]}}});
 await assert.rejects(pending,/取消或编辑器已切换/);
 assert.equal((await call('/api/editor/next'+suffix,'GET')).command,null);office.close();
});

test('generic PPT dispatch cannot bypass retained fade inspection',async()=>{
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd()});
 await assert.rejects(office.dispatch({tool:'set_slide_fade'}),/渐隐需要先检查/);
 office.close();
});

for(const savedNotes of [false,true])test(`first clean save respects the selected teaching source: ${savedNotes?'Host over legacy notes':'native package'}`,async t=>{
 const {packNativeTeachingPptx}=await import('../.tools/business/pptx-worker/authoring.mjs');
 const {mkdtemp,readFile,writeFile,rm}=await import('node:fs/promises');
 const {createHash}=await import('node:crypto');
 const dir=await mkdtemp(process.cwd()+'/.tools/results/clean-native-save-');t.after(()=>rm(dir,{recursive:true,force:true}));
 let bytes=await packNativeTeachingPptx({source:await readFile('fixtures/demo.pptx'),title:'Saved lesson',pages:[1,2,3].map(n=>({pageId:'p'+n,narration:'Speech',actions:[]}))});
 if(savedNotes){
  const {default:JSZip}=await import('jszip'),zip=await JSZip.loadAsync(bytes),part='customXml/deckwise-native.xml';
  const xml=await zip.file(part).async('string'),carrier=JSON.parse(xml.slice(xml.indexOf('>')+1,xml.lastIndexOf('<')));
  delete carrier.generation;delete carrier.enrichment;delete carrier.assessments;
  for(const page of carrier.pages)for(const action of page.actions)action.source='notes';
  zip.file(part,`<teaching xmlns="urn:deckwise:native-teaching:1">${JSON.stringify(carrier)}</teaching>`);bytes=await zip.generateAsync({type:'nodebuffer'});
 }
 const path=dir+'/lesson.pptx';await writeFile(path,bytes);
 const office=createOffice({rootDir:process.cwd(),dataDir:dir,sourcePath:path,imported:savedNotes,
  savedTeaching:async()=>({source:{sha256:createHash('sha256').update(bytes).digest('hex')},pages:[{actions:[{type:'speech',text:'New saved teaching'}]}]}),
  commitExport:async()=>assert.fail('clean save must not export')});t.after(()=>office.close());
 const call=async(path,method,value)=>{const request=Readable.from(value===undefined?[]:[Buffer.from(JSON.stringify(value))]);Object.assign(request,{url:path,method,headers:{}});let body;await office.handle(request,{},(_r,_s,result)=>{body=result;return true;});return body;};
 const {token}=await call('/api/editor/connect','POST',{}),suffix='?token='+token;
 const event=message=>call('/api/editor/event'+suffix,'POST',{message});
 const next=async()=>{for(let i=0;i<200;i++){const {command}=await call('/api/editor/next'+suffix,'GET');if(command)return command;await delay(5);}assert.fail('missing command');};
 await event({type:'document:ready'});
 for(const type of ['document:ui-configured','document:opened','document:context']){const command=await next();await event({id:command.id,type,payload:type==='document:context'?office.binding():{}});}
 assert.equal(office.status().dirty,false);
 const saving=office.save();const outcome=saving.then(value=>({value}),error=>({error}));
 await delay(30);
 const queued=(await call('/api/editor/next'+suffix,'GET')).command;
 if(savedNotes){assert.equal(office.usesEmbeddedTeaching(),false);office.close();await outcome;assert.equal(queued?.type,'document:save','Host teaching still needs its first export');return;}
 if(queued){office.close();await outcome;assert.fail('clean save queued '+queued.type);}
 const receipt=(await outcome).value;
 assert.equal(receipt.sha256,createHash('sha256').update(bytes).digest('hex'));assert.equal(receipt.file,path);assert.equal(receipt.bytes,bytes.length);
 assert.deepEqual(await readFile(path),Buffer.from(bytes));
 await writeFile(path,Buffer.concat([Buffer.from(bytes),Buffer.from('external')]));
 await assert.rejects(office.save(),/源文件已改变/);
});

test('reviewed image is dispatched with bytes only while its editor review is current',async()=>{
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd()});
 const call=async(path,method,value)=>{const request=Readable.from(value===undefined?[]:[Buffer.from(JSON.stringify(value))]);request.url=path;request.method=method;request.headers={};let body;await office.handle(request,{},(_response,_code,result)=>{body=result;return true;});return body;};
 const {token}=await call('/api/editor/connect','POST',{}),suffix=`?token=${token}`,binding=office.binding();
 const asset={assetId:'asset',sha256:'a'.repeat(64),mime:'image/png',byteLength:3,width:1,height:1};
 let valid=true;office.setImageService({metadata:async()=>asset,load:async()=>({asset,bytes:Buffer.from([1,2,3]),assertCurrent:()=>{if(!valid)throw Error('expired');}}),clear:()=>{}});
 const next=async()=>{for(let i=0;i<100;i++){const result=(await call('/api/editor/next'+suffix,'GET')).command;if(result)return result;await delay(1);}throw Error('missing command');};
 const respond=(command,type,payload)=>call('/api/editor/event'+suffix,'POST',{message:{id:command.id,type,payload}});
 const ctx={...binding,page:1,editGeneration:1,readOnly:false,capabilities:[{name:'insert_slide_image_from_asset'}]};
 const pendingContext=office.getContext();let command=await next();assert.equal(command.type,'document:review-image');await respond(command,'document:context',ctx);command=await next();assert.equal(command.type,'document:get-context');await respond(command,'document:context',ctx);await pendingContext;
 const input={...binding,editGeneration:1,tool:'insert_slide_image_from_asset',requestId:'image-1',input:{assetId:'asset'}};
 const pending=office.dispatch(input);command=await next();assert.equal(command.type,'document:get-context');await respond(command,'document:context',ctx);command=await next();assert.equal(command.type,'document:execute-image');assert.equal(command.payload.bytesBase64,'AQID');assert.deepEqual(command.payload.command,input);await respond(command,'document:command-result',{...binding,requestId:input.requestId,editGeneration:input.editGeneration,tool:input.tool});await pending;
 await assert.rejects(office.dispatch(input),/请求已使用/);
 valid=false;const expired=office.dispatch({...input,requestId:'image-2'});command=await next();await respond(command,'document:context',ctx);await assert.rejects(expired,/expired/);assert.equal((await call('/api/editor/next'+suffix,'GET')).command,null);office.close();
});

test('editor response must match its command and request ids cannot run concurrently',async()=>{
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd()});
 const call=async(path,method,value)=>{const request=Readable.from(value===undefined?[]:[Buffer.from(JSON.stringify(value))]);request.url=path;request.method=method;request.headers={};let body;await office.handle(request,{},(_response,_code,result)=>{body=result;return true;});return body;};
 const {token}=await call('/api/editor/connect','POST',{}),suffix=`?token=${token}`,binding=office.binding();
 const input={...binding,editGeneration:1,tool:'add_slide_text',requestId:'same',input:{text:'test'}};
 const pending=office.dispatch(input);await assert.rejects(office.dispatch(input),/请求已使用/);
 let command=(await call('/api/editor/next'+suffix,'GET')).command;
 await call('/api/editor/event'+suffix,'POST',{message:{id:command.id,type:'document:context',payload:{...binding,editGeneration:1,readOnly:false,capabilities:[{name:input.tool}]}}});
 for(let i=0;i<100;i++){command=(await call('/api/editor/next'+suffix,'GET')).command;if(command)break;await delay(1);}
 await call('/api/editor/event'+suffix,'POST',{message:{id:command.id,type:'document:command-result',payload:{...input,tool:'replace_selection'}}});
 await assert.rejects(pending,/返回结果与请求不匹配/);office.close();
});

test('a context response from a disconnected editor cannot dispatch into its replacement',async()=>{
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd()});
 const call=async(path,method,value)=>{const request=Readable.from(value===undefined?[]:[Buffer.from(JSON.stringify(value))]);request.url=path;request.method=method;request.headers={};let body;await office.handle(request,{},(_response,_code,result)=>{body=result;return true;});return body;};
 const {token}=await call('/api/editor/connect','POST',{}),suffix=`?token=${token}`,binding=office.binding();
 const input={...binding,editGeneration:1,tool:'add_slide_text',requestId:'switch',input:{text:'test'}};
 const pending=office.dispatch(input);const command=(await call('/api/editor/next'+suffix,'GET')).command;
 const response=call('/api/editor/event'+suffix,'POST',{message:{id:command.id,type:'document:context',payload:{...binding,editGeneration:1,readOnly:false,capabilities:[{name:input.tool}]}}});
 office.close();await response;await assert.rejects(pending,/disconnected|session changed|会话已改变/i);
 const next=await call('/api/editor/connect','POST',{});assert.equal((await call('/api/editor/next?token='+next.token,'GET')).command,null);office.close();
});

test('fade requests share replay protection and dirty changes invalidate inspection',async()=>{
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd()});
 const call=async(path,method,value)=>{const request=Readable.from(value===undefined?[]:[Buffer.from(JSON.stringify(value))]);request.url=path;request.method=method;request.headers={};let body;await office.handle(request,{},(_response,_code,result)=>{body=result;return true;});return body;};
 const {token}=await call('/api/editor/connect','POST',{}),binding=office.binding();let invalidations=0;office.setFadeInvalidator(()=>invalidations++);
 await call('/api/editor/event?token='+token,'POST',{message:{type:'document:dirty-changed',payload:{dirty:true}}});assert.equal(invalidations,1);
 let release;const waiting=new Promise(resolve=>{release=resolve;});
 const input={...binding,tool:'set_slide_fade',editGeneration:1,requestId:'fade-1'},authorization={editGeneration:1,sourceHash:'sha256:test'};
 const pending=office.executeFade(input,authorization,null,()=>waiting,()=>true);
 await assert.rejects(office.executeFade(input,authorization,null,async()=>{},()=>true),/请求已使用/);
 release();await assert.rejects(pending,/渐隐目标已改变/);office.close();assert.equal(invalidations,2);
});

test('native slideshow Quiz uses the narrow container layout as well as the sidebar', async t => {
 const {readFile}=await import('node:fs/promises');
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd(),nativeTeaching:async()=>({})});
 t.after(()=>office.close());
 const html=await readFile('resources/wiseoffice/module.html','utf8');
 const asset=html.match(/src="(\.\/assets\/module-[^"]+\.js)"/)[1].slice(1);
 let body='';
 const handled=await office.handle({method:'GET',url:asset},{writeHead(){},end(value){body=String(value);}},()=>{});
 assert.equal(handled,true);
 assert.ok(body.includes('[data-teaching-quiz] [data-classroom-instant-layout] .grid { grid-template-columns:minmax(0,1fr)!important; }'));
 assert.ok(!body.includes('.deckwise-teaching-sidebar [data-teaching-quiz] [data-classroom-instant-layout] .grid'));
});

test('native teaching refresh keeps the current read during same-page layout events', async t => {
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd(),nativeTeaching:async()=>({})});
 t.after(()=>office.close());
 const html=await readFile('resources/wiseoffice/module.html','utf8');
 const url=html.match(/src="(\.\/assets\/module-[^"]+\.js)"/)[1].slice(1);
 let body='';
 assert.equal(await office.handle({method:'GET',url},{writeHead(){},end(value){body=String(value);}},()=>{}),true);
 const refreshSource=body.match(/i=lc\(\{isActive:\(\)=>!a&&\(o\|\|s\),(refresh:[\s\S]+?)\}\);let ht=/)[1];
 let target={page:1,editGeneration:1},revision='rev-1',mounts=0;
 const reads=[];
 const scope={innerWidth:0,innerHeight:600,a:false,o:true,s:false,mt:()=>mounts++,pt:null,_e:null,d:false,
  qo:()=>false,Ls:()=>true,Rs:()=>({revision}),xo:{getContext:()=>target},e:null,c:true,p:target,
  l:false,I:false,ve:null,le:null,ue:'idle',m:null,He:page=>reads.push(page.page),ec:()=>[]};
 const {refresh}=runInNewContext(`({${refreshSource}})`,scope);
 refresh();
 assert.equal(mounts,0);
 scope.innerWidth=800;
 refresh();
 assert.deepEqual(reads,[]);
 scope.c=false;
 scope.m={pageNumber:1,project:{teachingRevision:revision}};
 refresh();
 assert.deepEqual(reads,[]);
 revision='rev-2';
 refresh();
 target={...target,page:2};
 refresh();
 assert.deepEqual(reads,[1,2]);
 assert.ok(!body.includes('await He(xo.getContext(e),n,!1)'));
});


test('embedded narration appears during loading and ignores a superseded slide',async t=>{
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd(),nativeTeaching:async()=>({})});
 t.after(()=>office.close());
 const html=await readFile('resources/wiseoffice/module.html','utf8');
 const url=html.match(/src="(\.\/assets\/module-[^"]+\.js)"/)[1].slice(1);
 let body='';
 assert.equal(await office.handle({method:'GET',url},{writeHead(){},end(value){body=String(value);}},()=>{}),true);
 const start=body.indexOf('await v;\n              if(!n&&!o');
 const end=body.indexOf('try{let g=w.then(',start);
 assert.ok(start>=0&&end>start);
 const preview=body.slice(start,end);
 const local={pageNumber:2,pageId:'native-page-2',project:{pages:[
  {pageId:'native-page-2',actions:[{type:'speech',text:'Page two'},{type:'interaction_checkpoint'}]},
 ]}};
 const result=Promise.withResolvers();
 const painted=[];
 let page=2;
 const scope={v:Promise.resolve(),n:null,o:false,a:false,u:1,x:1,t:{page:2},e:null,c:true,
  Ls:()=>true,ac:()=>result.promise,xo:{getContext:()=>({page})},structuredClone,
  m:null,h:[],g:'[]',E:null,_:null,b:'',y:'',lt:()=>painted.push({busy:scope.c,view:scope.m,actions:scope.h})};
 const load=()=>runInNewContext(`(async()=>{${preview}})()`,scope);
 const stale=load();
 await Promise.resolve();
 page=3;
 result.resolve({value:local});
 await stale;
 assert.deepEqual(painted,[]);
 page=2;
 await load();
 assert.equal(painted[0]?.view,local);
 assert.equal(painted[0]?.busy,true);
 assert.deepEqual(painted[0]?.actions,[{type:'speech',text:'Page two'}]);
 scope.ac=async()=>({value:{...local,assessment:{}}});
 await load();
 assert.equal(painted[1]?.view,null);
});

test('embedded teaching requests preserve native progress when canonical body actions are empty',async t=>{
 const {packNativeTeachingPptx}=await import('../.tools/business/pptx-worker/authoring.mjs');
 const {mkdtemp,readFile,writeFile,rm}=await import('node:fs/promises');
 const {createHash}=await import('node:crypto');
 const dir=await mkdtemp(process.cwd()+'/.tools/results/native-progress-');t.after(()=>rm(dir,{recursive:true,force:true}));
 let bytes=await packNativeTeachingPptx({source:await readFile('fixtures/demo.pptx'),title:'Progress',pages:[1,2,3].map(n=>({pageId:'p'+n,narration:'Speech',actions:[]}))});
 const {default:JSZip}=await import('jszip');const zip=await JSZip.loadAsync(bytes),part='customXml/deckwise-native.xml';
 const xml=await zip.file(part).async('string'),carrier=JSON.parse(xml.slice(xml.indexOf('>')+1,xml.lastIndexOf('<')));
 const audio=Buffer.from('audio fixture'),sha256=createHash('sha256').update(audio).digest('hex'),assetId='tts-'+sha256;
 for(const page of carrier.pages)Object.assign(page.actions[0],{audioAssetId:assetId,durationMs:1000});
 carrier.media=[{id:assetId,sha256,mimeType:'audio/wav',byteLength:audio.length,durationMs:1000,data:audio.toString('base64')}];
 zip.file(part,`<teaching xmlns="urn:deckwise:native-teaching:1">${JSON.stringify(carrier)}</teaching>`);bytes=await zip.generateAsync({type:'nodebuffer'});
 const path=dir+'/lesson.pptx';await writeFile(path,bytes);
 const project={schemaVersion:'deckwise-courseware/1',projectId:'canonical',taskType:'import',title:'Progress',source:{revision:'saved',sha256:createHash('sha256').update(bytes).digest('hex')},teachingRevision:'current',pages:[1,2,3].map(n=>({pageId:'c'+n,actions:[],locked:false,reviewState:'ready'}))};
 const classroom={projectId:'canonical',sourceRevision:'saved',classroom:{scenes:[1,2,3].map(n=>({id:'c'+n,metadata:{nativePageId:'c'+n,nativeTeachingRevision:'current'},content:{type:'slide'},actions:[]}))}};
 const office=createOffice({rootDir:process.cwd(),dataDir:dir,sourcePath:path,imported:true,nativeTeaching:async()=>({project,savedClassroom:classroom})});t.after(()=>office.close());
 const call=async(path,method,value)=>{const request=Readable.from(value===undefined?[]:[Buffer.from(JSON.stringify(value))]);Object.assign(request,{url:path,method,headers:{}});let body;await office.handle(request,{},(_r,_s,result)=>{body=result;return true;});return body;};
 const {token}=await call('/api/editor/connect','POST',{});const suffix='?token='+token;
 const event=message=>call('/api/editor/event'+suffix,'POST',{message});
 const next=async()=>{for(let i=0;i<200;i++){const {command}=await call('/api/editor/next'+suffix,'GET');if(command)return command;await delay(5);}assert.fail('missing command');};
 await event({type:'document:ready'});
 for(const type of ['document:ui-configured','document:opened','document:context']){const command=await next();await event({id:command.id,type,payload:type==='document:context'?office.binding():{}});}
 await next();await event({type:'document:teaching-ready'});const before=office.status().teachingProgress;
 assert.equal(before.audio,3);
 await event({type:'document:teaching-request',id:'open',payload:{operation:'open'}});
 const response=await next();assert.equal(response.type,'document:teaching-response');assert.equal(response.payload.error,undefined);
 assert.deepEqual(office.status().teachingProgress,before);
 classroom.classroom.scenes[2].content={type:'quiz',optionImagePolicy:{required:false},questions:[{id:'question',type:'single',question:'Which?',options:[{value:'A',label:'One'},{value:'B',label:'Two'}]}]};
 await event({type:'document:teaching-request',id:'missing-question-audio',payload:{operation:'open'}});
 const missing=await next();assert.equal(missing.payload.error,undefined);
 assert.deepEqual(office.status().teachingProgress,{total:3,audio:2,ready:2},'An activity with missing question audio cannot be ready');
});

test('native teaching verifies a quiet connection before rejecting its heartbeat age',async t=>{
 const office=createOffice({rootDir:process.cwd(),dataDir:process.cwd(),nativeTeaching:async()=>({})});
 t.after(()=>office.close());
 const call=async(path,method,value)=>{const request=Readable.from(value===undefined?[]:[Buffer.from(JSON.stringify(value))]);Object.assign(request,{url:path,method,headers:{}});let body;await office.handle(request,{},(_r,_s,result)=>{body=result;return true;});return body;};
 const {token}=await call('/api/editor/connect','POST',{}),suffix='?token='+token;
 const event=message=>call('/api/editor/event'+suffix,'POST',{message});
 const next=async()=>{for(let i=0;i<200;i++){const {command}=await call('/api/editor/next'+suffix,'GET');if(command)return command;await delay(5);}assert.fail('missing command');};
 await event({type:'document:ready'});
 for(const type of ['document:ui-configured','document:opened','document:context']){const command=await next();await event({id:command.id,type,payload:type==='document:context'?office.binding():{}});}
 await next();await event({type:'document:teaching-ready'});
 const now=Date.now;t.mock.method(Date,'now',()=>now()+3000);
 assert.equal(office.status().connected,false);
 const pending=office.nativeTeachingRoute('narration-context',{},1,()=>true);
 const outcome=pending.then(value=>({value}),error=>({error}));
 await Promise.resolve();
 const command=(await call('/api/editor/next'+suffix,'GET')).command;
 assert.equal(command?.type,'document:get-context');
 await event({id:command.id,type:'document:context',payload:office.binding()});
 const route=await next();assert.equal(route.type,'document:native-teaching');
 await event({id:route.id,type:'document:native-teaching-result',payload:{routed:{value:{view:{pageId:'p'}}}}});
 assert.equal((await outcome).value.value.view.pageId,'p');
});

for(const cancelled of [false,true])test(`native narration waits for an overlapping autosave (cancelled=${cancelled})`,async t=>{
 const dir=await mkdtemp(join(tmpdir(),'office-save-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const office=createOffice({rootDir:process.cwd(),dataDir:dir,nativeTeaching:async()=>({})});
 t.after(()=>office.close());
 const call=async(path,method,value)=>{const request=Readable.from(value===undefined?[]:[Buffer.from(JSON.stringify(value))]);Object.assign(request,{url:path,method,headers:{}});let body;await office.handle(request,{},(_r,_s,result)=>{body=result;return true;});return body;};
 const {token}=await call('/api/editor/connect','POST',{}),suffix='?token='+token;
 const event=message=>call('/api/editor/event'+suffix,'POST',{message});
 const next=async()=>{for(let i=0;i<200;i++){const {command}=await call('/api/editor/next'+suffix,'GET');if(command)return command;await delay(5);}assert.fail('missing command');};
 await event({type:'document:ready'});
 for(const type of ['document:ui-configured','document:opened','document:context']){const command=await next();await event({id:command.id,type,payload:type==='document:context'?office.binding():{}});}
 await next();await event({type:'document:teaching-ready'});
 const saving=office.save(),save=await next();assert.equal(save.type,'document:save');
 let active=true,settled=false;
 const pending=office.nativeTeachingRoute('narration-context',{},1,()=>active).then(value=>({value}),error=>({error})).finally(()=>settled=true);
 await delay(10);assert.equal(settled,false,'a transient save must not discard already generated narration');
 assert.equal((await call('/api/editor/next'+suffix,'GET')).command,null);
 active=!cancelled;
 const bytes=await readFile('fixtures/demo.pptx');
 const upload=Object.assign(Readable.from([bytes]),{url:'/api/editor/export'+suffix+'&id='+save.id,method:'POST',headers:{}});
 await office.handle(upload,{},()=>true);
 const commit=await next();assert.equal(commit.type,'document:commit-save');
 await event({id:commit.id,type:'document:save-committed',payload:{success:true,dirty:false}});await saving;
 if(cancelled){assert.match(String((await pending).error),/不可用|改变|取消/);assert.equal((await call('/api/editor/next'+suffix,'GET')).command,null);return;}
 const context=await next();assert.equal(context.type,'document:get-context');
 await event({id:context.id,type:'document:context',payload:office.binding()});
 const route=await next();assert.equal(route.type,'document:native-teaching');
 await event({id:route.id,type:'document:native-teaching-result',payload:{routed:{value:{view:{pageId:'p'}}}}});
 assert.equal((await pending).value.value.view.pageId,'p');
});

test('a lost editor acknowledgement reconciles the committed PPTX without exporting twice',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'office-confirm-'));
 const office=createOffice({rootDir:process.cwd(),dataDir:directory});
 t.after(async()=>{office.close();await rm(directory,{recursive:true,force:true});});
 const call=async(url,method,value)=>{
   const request=Object.assign(Readable.from(value===undefined?[]:[Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value))]),{url,method,headers:{}});
   let result;await office.handle(request,{},(_res,_status,body)=>{result=body;return true;});return result;
 };
 const {token}=await call('/api/editor/connect','POST',{}),suffix='?token='+token;
 const next=async()=>(await call('/api/editor/next'+suffix,'GET')).command;
 const event=message=>call('/api/editor/event'+suffix,'POST',{message});
 await event({type:'document:dirty-changed',payload:{dirty:true}});
 const bytes=await readFile('fixtures/demo.pptx');
 t.mock.timers.enable({apis:['setTimeout']});
 const saving=office.save(),intent=await next();
 assert.equal(intent.type,'document:save');
 await assert.rejects(event({id:intent.id,type:'saved',payload:{sha256:'x'}}),/Host/);
 await call('/api/editor/export'+suffix+'&id='+intent.id,'POST',bytes);
 const ack=await next();assert.equal(ack.type,'document:commit-save');assert.equal(ack.payload.success,true);
 t.mock.timers.tick(60001);
 const receipt=await saving;
 assert.equal(receipt.editorSyncPending,true);
 assert.equal(receipt.sha256,office.sourceHash());
 assert.deepEqual(await readFile(join(directory,'edited.pptx')),bytes);
 await assert.rejects(office.save(),/课件文件已保存/);
 assert.equal(await next(),null);
 await event({id:ack.id,type:'document:save-committed',payload:{success:true,dirty:true}});
 assert.equal(office.status().dirty,true);
});

test('an undelivered save can retry and a delivered timeout accepts only its original late upload',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'office-late-'));
 const office=createOffice({rootDir:process.cwd(),dataDir:directory});
 t.after(async()=>{office.close();await rm(directory,{recursive:true,force:true});});
 const call=async(url,method,value)=>{
   const request=Object.assign(Readable.from(value===undefined?[]:[Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value))]),{url,method,headers:{}});
   let result;await office.handle(request,{},(_res,status,body)=>{result={status,...body};return true;});return result;
 };
 const {token}=await call('/api/editor/connect','POST',{}),suffix='?token='+token;
 const next=async()=>(await call('/api/editor/next'+suffix,'GET')).command;
 const event=message=>call('/api/editor/event'+suffix,'POST',{message});
 const bytes=await readFile('fixtures/demo.pptx');
 t.mock.timers.enable({apis:['setTimeout']});
 const undelivered=assert.rejects(office.save(),/未送达/);
 t.mock.timers.tick(60001);await undelivered;
 assert.equal(await next(),null);
 const pending=assert.rejects(office.save(),/待确认/),intent=await next();
 t.mock.timers.tick(60001);await pending;
 assert.equal(office.status().pendingSaveId,intent.id);
 await assert.rejects(office.savedResult(intent.id),/待确认/);
 await assert.rejects(office.save(),/待确认/);
 assert.equal(await next(),null);
 assert.equal((await call('/api/editor/export'+suffix+'&id=wrong','POST',bytes)).status,409);
 await assert.rejects(event({id:intent.id,type:'saved',payload:{sha256:'x'}}),/Host/);
 await call('/api/editor/event'+suffix,'POST',{type:'export-metadata',id:intent.id,pageLineage:[]});
 assert.equal((await call('/api/editor/export'+suffix+'&id='+intent.id,'POST',bytes)).status,200);
 assert.equal((await call('/api/editor/export'+suffix+'&id='+intent.id,'POST',bytes)).status,409);
 const ack=await next();assert.equal(ack.id,intent.id);assert.equal(ack.payload.success,true);
 await event({id:ack.id,type:'document:save-committed',payload:{success:true,dirty:false}});
 assert.equal(office.status().pendingSaveId,undefined);
 assert.equal(office.status().lastSaved.saveRequestId,intent.id);
 assert.equal((await office.savedResult(intent.id)).sha256,office.sourceHash());
 assert.equal(await next(),null);
 assert.deepEqual(await readFile(join(directory,'edited.pptx')),bytes);
});
