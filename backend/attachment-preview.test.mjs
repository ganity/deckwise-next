import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,truncate,symlink,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {root} from './core.mjs';
import {previewAttachment,resolveAttachment,attachmentInput,composerPicker} from './composer.mjs';
import {startServer,openSystemFile} from './server.mjs';

test('system file opening passes Windows paths as arguments without a shell',async()=>{
 let invocation;const path='C:\\教学资料\\含 & 符号.pdf';
 await openSystemFile(path,'win32',async(...args)=>{invocation=args;});
 assert.deepEqual(invocation,['rundll32.exe',['url.dll,FileProtocolHandler',path],{timeout:10000}]);
});

test('preview uses the original image/text caps and resolves imported drafts and stored image refs',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/attachment-preview-')),projectPath=join(directory,'project');await mkdir(projectPath);
 const session={id:'one',projectPath},image=join(projectPath,'插图.png'),text=join(projectPath,'资料.md');await writeFile(image,await readFile(join(root,'assets/deckwise-mark-light.png')));await writeFile(text,'# 八页正文\n互动额外增加');
 const picker=composerPicker(directory,async()=>[image,text]),imported=await picker.import(session.id,(await picker.pick()).token);
 assert.equal((await previewAttachment(directory,session,{path:imported.files[0].path,action:'image'})).kind,'image');
 const prepared=await attachmentInput(directory,session,{text:'',attachments:imported.files},true,{});assert.match(prepared.attachments[0].ref,/^attachments\//);
 const original=await previewAttachment(directory,session,{path:prepared.attachments[0].ref,mimeType:prepared.attachments[0].mimeType,action:'file'});assert.equal(original.kind,'image');assert.deepEqual(Buffer.from(original.dataUrl.split(',')[1],'base64'),await readFile(image));
 assert.equal((await previewAttachment(directory,session,{path:imported.files[1].path,action:'file'})).content,'# 八页正文\n互动额外增加');
 assert.equal((await previewAttachment(directory,session,{path:'资料.md',action:'image'})).kind,'notImage');
 const large=join(projectPath,'large.png');await writeFile(large,'');await truncate(large,5*1024*1024+1);assert.equal((await previewAttachment(directory,session,{path:large,action:'image'})).kind,'tooLarge');
 const document=join(projectPath,'lesson.pdf');await writeFile(document,'');await truncate(document,20*1024*1024);await assert.rejects(previewAttachment(directory,session,{path:document,action:'file'}),/无法转换文档/);
 const privateFile=imported.files[1].path;await assert.rejects(previewAttachment(directory,{id:'other',projectPath},{path:privateFile,action:'file'}),/不在当前会话/);
 await assert.rejects(previewAttachment(directory,session,{path:'../missing',action:'file'}),/不存在/);
 assert.equal(await resolveAttachment(directory,session,'资料.md'),text);
 await assert.rejects(resolveAttachment(directory,{id:'other',projectPath},privateFile),/不在当前会话/);
 await assert.rejects(resolveAttachment(directory,session,'../missing'),/不存在/);
});

test('Host preview endpoint opens the current session attachment and reports missing files',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'attachment-preview-host-')),source=join(directory,'课堂说明.txt');await writeFile(source,'这是上传后保留的原始内容。');
 let opened;const app=await startServer({port:0,directory,pickFiles:async()=>[source],openFile:async path=>{opened=path;}});t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
 const post=async(path,input,status=200)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const result=await response.json();assert.equal(response.status,status,JSON.stringify(result));return result;};
 const project=(await post('/api/project/create',{name:'预览'})).project,session=(await post('/api/session/create',{projectPath:project.path,conversationOnly:true})).session;
 await mkdir(join(project.path,'materials'),{recursive:true});await writeFile(join(project.path,'materials','教学说明.md'),'资料');
 assert.equal((await post('/api/chat/resolve-file',{sessionId:session.id,path:'教学说明.md'})).path,join(project.path,'materials','教学说明.md'));
 await post('/api/chat/resolve-file',{sessionId:session.id,path:'missing.md'},400);

 await writeFile(join(project.path,'materials','demo.html'),'<link rel="stylesheet" href="style.css"><h1>页面预览</h1>');
 await writeFile(join(project.path,'materials','style.css'),'h1{color:red}');
 const html=await post('/api/chat/resolve-file',{sessionId:session.id,path:'materials/demo.html'});
 assert.match(await (await fetch(html.previewUrl)).text(),/页面预览/);
 assert.equal(await (await fetch(new URL('style.css',html.previewUrl))).text(),'h1{color:red}');


 const sibling=join(directory,'sibling');await mkdir(sibling);await writeFile(join(sibling,'其他资料.md'),'组内资料');
 const groups=await post('/api/rpc',{method:'project.groups.list',params:{}});
 const group=groups.groups.find(group=>group.primaryPath===project.path);
 await post('/api/rpc',{method:'project.group.update',params:{groupId:group.id,name:group.name,folders:[project.path,sibling]}});
 await writeFile(join(sibling,'group.html'),'<h1>分组预览</h1>');
 const groupHtml=await post('/api/chat/resolve-file',{sessionId:session.id,path:'group.html'});assert.match(await (await fetch(groupHtml.previewUrl)).text(),/分组预览/);
 const groupFile=(await post('/api/chat/resolve-file',{sessionId:session.id,path:'其他资料.md'})).path;
 assert.equal(groupFile,join(sibling,'其他资料.md'));
 assert.equal((await post('/api/attachments/preview',{sessionId:session.id,path:groupFile,action:'file'})).content,'组内资料');
 const groupImage=join(sibling,'插图.png');await writeFile(groupImage,await readFile(join(root,'assets/deckwise-mark-light.png')));
 assert.equal((await post('/api/attachments/preview',{sessionId:session.id,path:groupImage,action:'image'})).kind,'image');
 await post('/api/attachments/open',{sessionId:session.id,path:groupFile});assert.equal(opened,groupFile);
 await symlink(source,join(sibling,'escape.txt'));
 await post('/api/attachments/preview',{sessionId:session.id,path:join(sibling,'escape.txt'),action:'file'},400);
 const updatedGroups=await post('/api/rpc',{method:'project.groups.list',params:{}});
 const updatedGroup=updatedGroups.groups.find(item=>item.roots.some(root=>root.path===project.path));
 await post('/api/rpc',{method:'project.group.update',params:{groupId:updatedGroup.id,name:updatedGroup.name,folders:[project.path]}});
 await post('/api/attachments/preview',{sessionId:session.id,path:groupFile,action:'file'},400);

 const picked=await post('/api/composer/pick',{}),imported=await post('/api/composer/import',{sessionId:session.id,token:picked.token});
 const preview=await post('/api/attachments/preview',{sessionId:session.id,path:imported.files[0].path,action:'file'});assert.equal(preview.kind,'text');assert.equal(preview.content,'这是上传后保留的原始内容。');
 await post('/api/attachments/open',{sessionId:session.id,path:imported.files[0].path});assert.equal(opened,imported.files[0].path);
 await post('/api/attachments/open',{sessionId:session.id,path:source},400);assert.equal(opened,imported.files[0].path);
 await post('/api/attachments/preview',{sessionId:session.id,path:'missing.txt',action:'file'},400);
 await post('/api/attachments/preview',{sessionId:'no-session',path:imported.files[0].path,action:'file'},400);
 await post('/api/rpc',{method:'session.delete',params:{id:session.id}});
 await assert.rejects(fetch(groupHtml.previewUrl));
});

test('chat file references resolve shorthand within the session roots',async t=>{
 const {resolveChatReference}=await import('./composer.mjs');
 const directory=await mkdtemp(join(tmpdir(),'chat-ref-')),projectPath=join(directory,'project');
 t.after(()=>rm(directory,{recursive:true,force:true}));
 await mkdir(join(projectPath,'lessons'),{recursive:true});
 await mkdir(join(directory,'scratch','one','notes'),{recursive:true});
 await writeFile(join(projectPath,'lessons','计划.md'),'project');
 await writeFile(join(directory,'scratch','one','notes','计划.md'),'scratch');
 await writeFile(join(directory,'scratch','one','notes','草稿.txt'),'draft');
 const session={id:'one',projectPath};
 assert.equal((await resolveChatReference(directory,session,'计划.md')).path,join(projectPath,'lessons','计划.md'));
 assert.equal((await resolveChatReference(directory,session,'草稿.txt')).path,join(directory,'scratch','one','notes','草稿.txt'));
 await assert.rejects(resolveChatReference(directory,{id:'other',projectPath},'草稿.txt'),/未找到/);
 await assert.rejects(resolveChatReference(directory,session,'../outside.txt'),/未找到/);
});
