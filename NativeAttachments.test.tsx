import {authenticated} from './fixtures/desktop-auth.mjs';
import {expect,open,test} from 'nsh/test';
const base='http://127.0.0.1:8795',project={path:'/isolated/project',name:'附件项目'},session={id:'attachments-one',projectPath:project.path,title:'附件会话',mode:'agent'};
const image={kind:'image',name:'插图.png',ref:'attachments/'+'a'.repeat(64),mimeType:'image/png'},text={kind:'file',name:'教学说明.md',ref:'/scratch/one/教学说明.md'};
const dataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAPAAAACMCAIAAADN17N/AAABoklEQVR4nO3csQmAUBAFQauxLKu0KyMzQ4tQ+McyMAVcsOm77bofyNiWXwA/EjQpgiZF0KQImhRBkyJoUgRNiqBJETQpgiZF0KQImhRBkyJoUgRNiqBJETQpgiZF0KQImhRBkyJoUgRNiqBJ+Rr0fpzwL0GTImhSBE2KoEkRNCmCJkXQpAiaFEGTImhSBE2KoEkRNCkrg4ZRBE2KoEkRNCmCJkXQpAiaFEGTImhSBE2KoEkRNCmCJkXQpAiaFEGTImhSBE2KoEkRNCmCJkXQpAiaFEGTImhSBE2KV2CMI2hSBE2KoEkRNCmCJkXQpAiaFEGTsjJoGEXQpAiaFEGTImhSBE2KoEkRNCmCJkXQpAiaFEGTImhSBE2KoEkRNCmCJkXQpAiaFEGTImhSrL4ZR9CkCJoUQZMiaFIETYqgSRE0KYImZWXQMIqgSRE0KYImRdCkCJoUQZMiaFIETYqgSRE0KYImRdCkCJoUQZMiaFIETYqgSRE0KYImRdCkCJoUQZMiaFIETYqgSRE0KYImRdCkCJoUQZMiaFIETYqgSRE0KS9QzDvmR4IpdAAAAABJRU5ErkJggg==';
function fixture(){
 const bootstrap={settings:{theme:'dark'},projects:[project],sessions:[session],providers:[],groups:[],auth:authenticated};
 const state:any={session,busy:false,entries:[{id:'u',role:'user',text:'请参考这些资料。',attachments:[image,text]}],model:{mode:'managed',modelId:'test'},editor:{}};
 const network:any={['POST '+base+'/api/composer/classify']:(request:any)=>({body:{items:JSON.parse(request.body).uris.map((uri:string)=>({uri,path:uri.replace('file://',''),isDirectory:false}))}}),[base+'/api/bootstrap']:{body:bootstrap},[base+'/api/fonts']:{body:[]},[base+'/api/chat/state?id='+session.id]:()=>({body:state}),['POST '+base+'/api/rpc']:{body:{}},['POST '+base+'/api/attachments/preview']:(request:any)=>{const input=JSON.parse(request.body);return {body:input.path===image.ref?{kind:'image',dataUrl,size:475}:{kind:'text',content:'八页正文，互动额外增加。',size:42}};}};
 return {bootstrap,state,network};
}
async function enter(network:any){const app=await open('./App.tsx',{width:1440,height:960,network});await app.waitFor('id:project-navigation >> label:附件会话');await app.press('id:project-navigation >> label:附件会话');await app.waitFor('id:chat-attach');return app;}

test('long file preview tab retains its close action',async()=>{
 const {state,network}=fixture(),name='这是一份用于检查工作面板标签截断的特别特别长的教学材料文件名称.md';
 state.entries=[{id:'u',role:'user',text:'材料',attachments:[{...text,name}]}];
 const app=await enter(network);await app.press('label:预览附件 '+name);await app.waitFor('id:attachment-text-preview');
 await app.screenshot('.tools/results/long-panel-tab.png');await app.press('label:关闭 '+name);await app.waitFor('id:attachment-text-preview',{state:'gone'});
});

test('unsupported attachments can be opened with the system application',async()=>{
 const {state,network}=fixture();state.entries=[{id:'u',role:'user',text:'材料',attachments:[{kind:'file',name:'材料.bin',ref:'/scratch/one/材料.bin'}]}];let opened:any;
 network['POST '+base+'/api/attachments/preview']={body:{kind:'binary',size:42}};network['POST '+base+'/api/attachments/open']=(request:any)=>{opened=JSON.parse(request.body);return {body:{ok:true}};};
 const app=await enter(network);await app.press('label:预览附件 材料.bin');await app.waitFor('label:打开文件');await app.press('label:打开文件');await app.waitUntil(()=>!!opened);
 expect(opened.path).toBe('/scratch/one/材料.bin');expect(opened.sessionId).toBe(session.id);
});

test('system open failures can be retried without reloading the preview',async()=>{
 const {state,network}=fixture();state.entries=[{id:'u',role:'user',text:'材料',attachments:[{kind:'file',name:'材料.bin',ref:'/scratch/one/材料.bin'}]}];let calls=0;
 network['POST '+base+'/api/attachments/preview']={body:{kind:'binary',size:42}};network['POST '+base+'/api/attachments/open']=()=>++calls===1?{status:400,body:{error:'没有可用的应用'}}:{body:{ok:true}};
 const app=await enter(network);await app.press('label:预览附件 材料.bin');await app.waitFor('label:打开文件');await app.press('label:打开文件');await app.waitFor('text:没有可用的应用');
 expect(app.shows('text:无法预览附件')).toBe(false);await app.press('label:打开文件');await app.waitUntil(()=>calls===2);await app.waitFor('text:没有可用的应用',{state:'gone'});
 expect(app.requests().filter(request=>request.url.endsWith('/api/attachments/preview')).length).toBe(1);
});

test('markdown attachments render formatted content instead of source syntax',async()=>{
 const {network}=fixture();network['POST '+base+'/api/attachments/preview']={body:{kind:'text',content:'# 教学目标\n\n- 认识圆形',size:38}};
 const app=await enter(network);await app.press('label:预览附件 教学说明.md');await app.waitFor('id:attachment-text-preview');
 await app.waitFor('text:教学目标');expect(app.shows('text:# 教学目标')).toBe(false);await app.screenshot('.tools/results/native-markdown-preview.png');
});

test('a relative markdown link opens its target as a separate preview',async()=>{
 const {network}=fixture();network['POST '+base+'/api/attachments/preview']=(request:any)=>{const input=JSON.parse(request.body);return {body:{kind:'text',content:input.path===text.ref?'[打开材料](../two/第二份.txt)':'目标文件内容',size:38}};};
 const app=await enter(network);await app.press('label:预览附件 教学说明.md');await app.waitFor('text:打开材料');await app.press('text:打开材料');
 await app.waitFor('label:切换到 第二份.txt');await app.waitFor('text:目标文件内容');expect(app.shows('label:切换到 教学说明.md')).toBe(true);
});

test('relative markdown links resolve from directories containing URL characters',async()=>{
 const {state,network}=fixture(),path='/scratch/课程#1/教学.md';state.entries=[{id:'u',role:'user',text:'材料',attachments:[{kind:'file',name:'教学.md',ref:path}]}];
 network['POST '+base+'/api/attachments/preview']=(request:any)=>{const input=JSON.parse(request.body);return {body:{kind:'text',content:input.path===path?'[打开材料](下一节.txt)':'目标文件内容',size:38}};};
 const app=await enter(network);await app.press('label:预览附件 教学.md');await app.waitFor('text:打开材料');await app.press('text:打开材料');await app.waitFor('label:切换到 下一节.txt');
 expect(app.requests().some(request=>request.url.endsWith('/api/attachments/preview')&&request.body?.includes('/scratch/课程#1/下一节.txt'))).toBe(true);
});

test('a relative markdown image loads through the session preview and opens on press',async()=>{
 const {network}=fixture();network['POST '+base+'/api/attachments/preview']=(request:any)=>{const input=JSON.parse(request.body);return input.action==='image'?{body:{kind:'image',dataUrl,size:475}}:{body:{kind:'text',content:'![示意图](../two/diagram.png)',size:38}};};
 const app=await enter(network);await app.press('label:预览附件 教学说明.md');await app.waitFor('label:附件缩略图 示意图');
 await app.screenshot('.tools/results/native-markdown-image.png');
 expect(app.requests().some(request=>request.url.endsWith('/api/attachments/preview')&&request.body?.includes('/scratch/two/diagram.png'))).toBe(true);
 await app.press('label:预览附件 示意图');await app.waitFor('label:切换到 diagram.png');
});

test('a markdown image inside a link opens the link target',async()=>{
 const {network}=fixture();network['POST '+base+'/api/attachments/preview']=(request:any)=>{const input=JSON.parse(request.body);return input.action==='image'?{body:{kind:'image',dataUrl,size:475}}:{body:{kind:'text',content:input.path===text.ref?'[![示意图](diagram.png)](../two/目标.txt)':'目标文件内容',size:38}};};
 const app=await enter(network);await app.press('label:预览附件 教学说明.md');await app.waitFor('label:附件缩略图 示意图');await app.press('label:预览附件 示意图');
 await app.waitFor('label:切换到 目标.txt');await app.waitFor('text:目标文件内容');
});


test('an unavailable markdown image remains an actionable file reference',async()=>{
 const {network}=fixture();network['POST '+base+'/api/attachments/preview']=(request:any)=>JSON.parse(request.body).action==='image'?{body:{kind:'missing'}}:{body:{kind:'text',content:'![缺失图片](missing.png)',size:25}};
 const app=await enter(network);await app.press('label:预览附件 教学说明.md');await app.waitFor('label:预览附件 缺失图片');
 expect(app.shows('label:附件缩略图 缺失图片')).toBe(false);await app.press('label:预览附件 缺失图片');await app.waitFor('label:切换到 missing.png');
});

test('history images become bounded thumbnails and attachments open beside chat as read-only previews',async()=>{
 const {network}=fixture(),app=await enter(network);await app.waitFor('label:附件缩略图 插图.png');await app.press('label:预览附件 插图.png');await app.waitFor('label:附件预览 插图.png');expect(app.shows('id:main-pane')).toBe(true);expect(app.shows('label:消息')).toBe(true);
 await app.screenshot('.tools/results/native-attachment-image.png');await app.press('label:预览附件 教学说明.md');await app.waitFor('id:attachment-text-preview');await app.waitFor('text:八页正文，互动额外增加。');expect(app.shows('label:保存文件')).toBe(false);await app.screenshot('.tools/results/native-attachment-text.png');
 await app.press('label:关闭工作面板');await app.waitFor('id:attachment-preview',{state:'gone'});expect(app.shows('label:消息')).toBe(true);
});

test('different attachment previews retain independent tabs and reopening reuses a tab',async()=>{
 const {network}=fixture(),app=await enter(network);
 await app.press('label:预览附件 插图.png');await app.waitFor('label:附件预览 插图.png');
 await app.press('label:预览附件 教学说明.md');await app.waitFor('id:attachment-text-preview');
 expect(app.shows('label:切换到 插图.png')).toBe(true);expect(app.shows('label:切换到 教学说明.md')).toBe(true);
 await app.press('label:切换到 插图.png');await app.waitFor('label:附件预览 插图.png');
 await app.press('label:预览附件 教学说明.md');await app.waitFor('id:attachment-text-preview');expect(app.count('label:关闭 教学说明.md')).toBe(1);
 await app.press('label:关闭 教学说明.md');await app.waitFor('label:附件预览 插图.png');
});

test('equivalent attachment paths reuse the same preview tab',async()=>{
 const {state,network}=fixture();state.entries=[{id:'u',role:'user',text:'材料',attachments:[
  {kind:'file',name:'原始路径.md',ref:'/scratch/one/教学说明.md'},
  {kind:'file',name:'等价路径.md',ref:'/scratch/one/../one/./教学说明.md'},
 ]}];
 const app=await enter(network);await app.press('label:预览附件 原始路径.md');await app.waitFor('id:attachment-text-preview');
 await app.press('label:预览附件 等价路径.md');await app.waitFor('label:切换到 等价路径.md');
 expect(app.shows('label:切换到 原始路径.md')).toBe(false);expect(app.count('label:关闭 等价路径.md')).toBe(1);
});

test('missing thumbnails fall back to an actionable chip and preview failures can be retried',async()=>{
 const {network}=fixture();let available=false;
 network['POST '+base+'/api/attachments/preview']=(request:any)=>{const input=JSON.parse(request.body);return available?{body:{kind:'image',dataUrl,size:475}}:input.action==='image'?{body:{kind:'missing'}}:{status:400,body:{error:'原始图片已移动'}};};
 const app=await enter(network);await app.waitFor('label:预览附件 插图.png');expect(app.shows('label:附件缩略图 插图.png')).toBe(false);await app.press('label:预览附件 插图.png');await app.waitFor('text:原始图片已移动');available=true;await app.press('label:重试预览');await app.waitFor('label:附件预览 插图.png');
});

test('an old preview response cannot replace another session file',async()=>{
 const {bootstrap,state,network}=fixture(),other={...session,id:'attachments-two',title:'另一个会话'};bootstrap.sessions.push(other);
 network[base+'/api/chat/state?id='+other.id]={body:{...state,session:other,entries:[{id:'u2',role:'user',text:'另一份材料',attachments:[{...text,name:'第二份.txt',ref:'/scratch/two/第二份.txt'}]}]}};
 network['POST '+base+'/api/attachments/preview']=(request:any)=>{const input=JSON.parse(request.body);return input.action==='image'?{body:{kind:'image',dataUrl,size:475}}:input.sessionId===session.id?{delay:1800,body:{kind:'text',content:'旧会话延迟内容',size:24}}:{body:{kind:'text',content:'第二份材料正文',size:24}};};
 const app=await enter(network);await app.press('label:预览附件 教学说明.md');await app.waitFor('text:正在读取附件…');await app.press('id:project-navigation >> label:另一个会话');await app.waitFor('label:预览附件 第二份.txt');await app.press('label:预览附件 第二份.txt');await app.waitFor('id:attachment-text-preview');expect(app.shows('text:第二份材料正文')).toBe(true);
 const started=Date.now();await app.waitUntil(()=>Date.now()-started>2000);expect(app.shows('text:第二份材料正文')).toBe(true);
});

test('file tabs and their open state stay isolated across sessions',async()=>{
 const {bootstrap,state,network}=fixture(),other={...session,id:'attachments-two',title:'另一个会话'};bootstrap.sessions.push(other);
 network[base+'/api/chat/state?id='+other.id]={body:{...state,session:other,entries:[{id:'u2',role:'user',text:'另一份材料',attachments:[{...text,name:'第二份.txt',ref:'/scratch/two/第二份.txt'}]}]}};
 network['POST '+base+'/api/attachments/preview']=(request:any)=>({body:{kind:'text',content:JSON.parse(request.body).name,size:24}});
 const app=await enter(network);await app.press('label:预览附件 教学说明.md');await app.waitFor('id:attachment-text-preview');
 await app.press('id:project-navigation >> label:另一个会话');await app.waitFor('label:预览附件 第二份.txt');expect(app.shows('label:切换到 教学说明.md')).toBe(false);
 await app.press('label:预览附件 第二份.txt');await app.waitFor('label:切换到 第二份.txt');await app.press('label:关闭工作面板');
 await app.press('id:project-navigation >> label:附件会话');await app.waitFor('label:切换到 教学说明.md');expect(app.shows('label:切换到 第二份.txt')).toBe(false);
 await app.press('id:project-navigation >> label:另一个会话');await app.waitFor('label:展开工作面板');expect(app.shows('label:切换到 第二份.txt')).toBe(false);
 await app.press('label:展开工作面板');await app.waitFor('label:切换到 第二份.txt');await app.waitFor('id:attachment-text-preview');
});

test('a delayed file response cannot replace a newer tab in the same session',async()=>{
 const {state,network}=fixture();state.entries=[{id:'u',role:'user',text:'材料',attachments:[text,{...text,name:'第二份.txt',ref:'/scratch/two/第二份.txt'}]}];
 network['POST '+base+'/api/attachments/preview']=(request:any)=>JSON.parse(request.body).name===text.name?{delay:1500,body:{kind:'text',content:'旧文件内容',size:24}}:{body:{kind:'text',content:'新文件内容',size:24}};
 const app=await enter(network);await app.press('label:预览附件 教学说明.md');await app.waitFor('text:正在读取附件…');
 await app.press('label:预览附件 第二份.txt');await app.waitFor('id:attachment-text-preview');expect(app.shows('text:新文件内容')).toBe(true);
 const started=Date.now();await app.waitUntil(()=>Date.now()-started>1700);expect(app.shows('text:新文件内容')).toBe(true);expect(app.shows('text:旧文件内容')).toBe(false);
});

test('draft attachment previews preserve text and removing one chip keeps the remaining callback bound correctly',async()=>{
 const {state,network}=fixture();state.entries=[{id:'u',role:'user',text:'原有需求'}];
 network['POST '+base+'/api/composer/pick']={body:{token:'selected'}};network['POST '+base+'/api/composer/import']={body:{files:[{...image,path:image.ref},{...text,path:text.ref}]}};
 const app=await enter(network);await app.type('label:消息','正在编辑的草稿');await app.press('id:chat-attach');await app.waitFor('label:移除附件 插图.png');await app.waitFor('label:附件缩略图 插图.png');
 const reads=()=>app.requests().filter(request=>request.url.endsWith('/api/attachments/preview')&&request.body?.includes('"action":"image"')).length,before=reads();
 await app.clear('label:消息');await app.type('label:消息','正在编辑的草稿');const changed=Date.now();await app.waitUntil(()=>Date.now()-changed>650);expect(reads()).toBe(before);
 await app.press('label:移除附件 插图.png');await app.waitFor('label:移除附件 插图.png',{state:'gone'});await app.press('label:预览附件 教学说明.md');await app.waitFor('id:attachment-text-preview');expect(app.value('label:消息')).toBe('正在编辑的草稿');await app.press('label:移除附件 教学说明.md');await app.waitFor('label:预览附件 教学说明.md',{state:'gone'});expect(app.value('label:消息')).toBe('正在编辑的草稿');
});

test('native file drop imports attachments while retaining the composer draft',async()=>{
 const {state,network}=fixture();state.entries=[{id:'1:0',role:'user',text:'原有需求'}];let dropped:any;
 network['POST '+base+'/api/composer/drop']=(request:any)=>{dropped=JSON.parse(request.body);return {body:{files:[{path:'/scratch/one/教案.pdf',name:'教案.pdf',kind:'file'}]}};};
 const app=await enter(network);await app.type('label:消息','保留这个输入');await app.dropFiles('id:composer',['file:///tmp/lesson.pdf']);
 await app.waitFor('label:移除附件 教案.pdf');expect(app.value('label:消息')).toBe('保留这个输入');expect(dropped.uris[0]).toBe('file:///tmp/lesson.pdf');expect(dropped.sessionId).toBe(session.id);
});

test('document preview renders actual page images and navigates without replacing chat',async()=>{
 const {state,network}=fixture();state.entries=[{id:'1:0',role:'user',text:'文档材料',attachments:[{kind:'file',name:'教案.pdf',ref:'/scratch/one/教案.pdf',mimeType:'application/pdf'}]}];let page=1;
 network['POST '+base+'/api/attachments/preview']=(request:any)=>{page=JSON.parse(request.body).page??1;return {body:{kind:'document',size:1000,pages:2,page,dataUrl}};};
 const app=await enter(network);await app.press('label:预览附件 教案.pdf');await app.waitFor('text:1 / 2 页');await app.screenshot('.tools/results/native-document-before.png');await app.waitFor('label:文档第 1 页');
 await app.press('label:下一页');await app.waitFor('label:文档第 2 页');expect(page).toBe(2);await app.press('label:放大文档');
 await app.press('label:上一页');await app.waitFor('label:文档第 1 页');expect(page).toBe(1);expect(app.shows('id:chat-surface')).toBe(true);await app.screenshot('.tools/results/native-document.png');
 await app.type('label:跳转到页码','2');await app.keyboard.press('enter');await app.waitFor('label:文档第 2 页');expect(page).toBe(2);
});

test('pasting a screenshot attaches its bytes without losing the draft',async()=>{
 const {state,network}=fixture();state.entries=[];let pasted:any;
 network['POST '+base+'/api/composer/paste']=(request:any)=>{pasted=JSON.parse(request.body);return {body:{files:[{path:'/scratch/one/screenshot.png',name:'screenshot.png',kind:'image',mimeType:'image/png'}]}};};
 const app=await enter(network);await app.type('label:消息','保留草稿');await app.paste('label:消息',{files:['assets/deckwise-mark-dark.png']});
 await app.waitFor('label:移除附件 screenshot.png');expect(app.value('label:消息')).toBe('保留草稿');expect(pasted.sessionId).toBe(session.id);expect(pasted.files[0].data.startsWith('iVBOR')).toBe(true);
});

test('clipboard text with a generated image remains editable and does not add an attachment',async()=>{
 const {state,network}=fixture();state.entries=[];const app=await enter(network);
 await app.paste('label:消息',{text:'从文档复制的正文',files:['assets/deckwise-mark-dark.png']});
 expect(app.value('label:消息')).toBe('从文档复制的正文');expect(app.requests().some(request=>request.url.endsWith('/api/composer/paste'))).toBe(false);
});

test('pasting a copied local file uses the existing session import',async()=>{
 const {state,network}=fixture();state.entries=[];let dropped:any;
 network['POST '+base+'/api/composer/drop']=(request:any)=>{dropped=JSON.parse(request.body);return {body:{files:[{path:'/scratch/one/教案.pdf',name:'教案.pdf',kind:'file'}]}};};
 const app=await enter(network);await app.type('label:消息','草稿');await app.paste('label:消息',{uris:['file:///tmp/lesson.pdf']});
 await app.waitFor('label:移除附件 教案.pdf');expect(app.value('label:消息')).toBe('草稿');expect(dropped.uris[0]).toBe('file:///tmp/lesson.pdf');expect(dropped.sessionId).toBe(session.id);
});

test('large text paste follows threshold and preserves selected draft until the attachment is saved',async()=>{
 const {bootstrap,state,network}=fixture();state.entries=[];(bootstrap.settings as any).largePasteThreshold=3;let payload:any;
 network['POST '+base+'/api/composer/paste']=(request:any)=>{payload=JSON.parse(request.body);return {body:{files:[{path:'/scratch/one/pasted.txt',name:'粘贴文本.txt',kind:'file'}]}};};
 const app=await enter(network);await app.type('label:消息','旧草稿');await app.keyboard.press('mod+a');await app.paste('label:消息',{text:'中文😀文'});
 await app.waitFor('label:移除附件 粘贴文本.txt');expect(app.value('label:消息')).toBe('');expect(payload.files[0].name.startsWith('pasted-text-')).toBe(true);expect(payload.files[0].data).toBe('5Lit5paH8J+YgOaWhw==');
});

test('short text paste replaces the current selection and normalizes line endings',async()=>{
 const {state,network}=fixture();state.entries=[];const app=await enter(network);await app.type('label:消息','旧草稿');await app.keyboard.press('mod+a');await app.paste('label:消息',{text:'新\r\n内容'});expect(app.value('label:消息')).toBe('新\n内容');await app.type('label:消息','尾');expect(app.value('label:消息')).toBe('新\n内容尾');
});

test('a failed large paste leaves selected draft text intact',async()=>{
 const {bootstrap,state,network}=fixture();state.entries=[];(bootstrap.settings as any).largePasteThreshold=3;
 network['POST '+base+'/api/composer/paste']={status:400,body:{error:'粘贴保存失败'}};
 const app=await enter(network);await app.type('label:消息','原来的文字');await app.keyboard.press('mod+a');await app.paste('label:消息',{text:'超过阈值'});await app.waitFor('text:粘贴保存失败');expect(app.value('label:消息')).toBe('原来的文字');
});

test('pasted attachment applies selection to its original session after navigation',async()=>{
 const {bootstrap,state,network}=fixture(),other={...session,id:'attachments-two',title:'另一个会话'};state.entries=[];bootstrap.sessions.push(other);
 network[base+'/api/chat/state?id='+other.id]={body:{...state,session:other}};
 network['POST '+base+'/api/composer/paste']={delay:1500,body:{files:[{path:'/scratch/one/screenshot.png',name:'截图.png',kind:'image'}]}};
 const app=await enter(network);await app.type('label:消息','应替换');await app.keyboard.press('mod+a');await app.paste('label:消息',{files:['assets/deckwise-mark-dark.png']});
 await app.press('id:project-navigation >> label:另一个会话');await app.waitFor('label:消息');await app.type('label:消息','另一会话草稿');
 const started=Date.now();await app.waitUntil(()=>Date.now()-started>1800);await app.press('id:project-navigation >> label:附件会话');await app.waitFor('label:移除附件 截图.png');expect(app.value('label:消息')).toBe('');
 await app.press('id:project-navigation >> label:另一个会话');await app.waitFor('label:消息');expect(app.value('label:消息')).toBe('另一会话草稿');
});

test('dropping a folder offers the original choices and inserts a quoted folder reference',async()=>{
 const {state,network}=fixture();state.entries=[];
 network['POST '+base+'/api/composer/classify']={body:{items:[{uri:'file:///tmp/teaching%20material',path:'/tmp/teaching material',isDirectory:true}]}};
 const app=await enter(network);await app.type('label:消息','前缀');await app.dropFiles('id:composer',['file:///tmp/teaching%20material']);await app.waitFor('label:仅引用路径');
 expect(app.shows('label:作为项目打开')).toBe(true);await app.press('label:仅引用路径');expect(app.value('label:消息')).toBe('前缀@"/tmp/teaching material/"');expect(app.shows('label:仅引用路径')).toBe(false);
});

test('a mixed folder and file drop keeps the folder choice after importing the file',async()=>{
 const {state,network}=fixture();state.entries=[];
 network['POST '+base+'/api/composer/classify']={body:{items:[{uri:'file:///tmp/folder',path:'/tmp/folder',isDirectory:true},{uri:'file:///tmp/lesson.pdf',path:'/tmp/lesson.pdf',isDirectory:false}]}};
 network['POST '+base+'/api/composer/drop']={body:{files:[{path:'/scratch/one/教案.pdf',name:'教案.pdf',kind:'file'}]}};
 const app=await enter(network);await app.dropFiles('id:composer',['file:///tmp/folder','file:///tmp/lesson.pdf']);await app.waitFor('label:移除附件 教案.pdf');expect(app.shows('label:仅引用路径')).toBe(true);await app.press('label:关闭文件夹选择');expect(app.shows('label:移除附件 教案.pdf')).toBe(true);
});

test('pasting a copied folder offers the folder choices instead of importing a directory',async()=>{
 const {state,network}=fixture();state.entries=[];network['POST '+base+'/api/composer/classify']={body:{items:[{uri:'file:///tmp/lesson',path:'/tmp/lesson',isDirectory:true}]}};
 const app=await enter(network);await app.type('label:消息','讲解');await app.paste('label:消息',{uris:['file:///tmp/lesson']});await app.waitFor('label:仅引用路径');expect(app.requests().some(request=>request.url.endsWith('/api/composer/drop'))).toBe(false);await app.press('label:仅引用路径');expect(app.value('label:消息')).toBe('讲解@/tmp/lesson/');
});

test('pasting a file with a folder attaches the file and retains the folder choice',async()=>{
 const {state,network}=fixture();state.entries=[];let dropped:any;
 network['POST '+base+'/api/composer/classify']={body:{items:[{uri:'file:///tmp/folder',path:'/tmp/folder',isDirectory:true},{uri:'file:///tmp/lesson.pdf',path:'/tmp/lesson.pdf',isDirectory:false}]}};
 network['POST '+base+'/api/composer/drop']=(request:any)=>{dropped=JSON.parse(request.body);return {body:{files:[{path:'/scratch/one/教案.pdf',name:'教案.pdf',kind:'file'}]}};};
 const app=await enter(network);await app.type('label:消息','旧文字');await app.keyboard.press('mod+a');await app.paste('label:消息',{uris:['file:///tmp/folder','file:///tmp/lesson.pdf']});await app.waitFor('label:移除附件 教案.pdf');expect(app.value('label:消息')).toBe('');expect(app.shows('label:仅引用路径')).toBe(true);expect(dropped.uris.length).toBe(1);
});

test('folder choices stay with the session that received the drop',async()=>{
 const {bootstrap,state,network}=fixture(),other={...session,id:'attachments-two',title:'另一个会话'};state.entries=[];bootstrap.sessions.push(other);
 network[base+'/api/chat/state?id='+other.id]={body:{...state,session:other}};
 network['POST '+base+'/api/composer/classify']={body:{items:[{uri:'file:///tmp/folder',path:'/tmp/folder',isDirectory:true}]}};
 const app=await enter(network);await app.dropFiles('id:composer',['file:///tmp/folder']);await app.waitFor('label:仅引用路径');await app.press('id:project-navigation >> label:另一个会话');await app.waitFor('label:消息');expect(app.shows('label:仅引用路径')).toBe(false);
 await app.press('id:project-navigation >> label:附件会话');await app.waitFor('label:仅引用路径');await app.press('label:仅引用路径');expect(app.value('label:消息')).toBe('@/tmp/folder/');
});

test('file completion uses workspace results and inserts the selected original reference',async()=>{
 const {state,network}=fixture();state.entries=[];let requested:any;
 network['POST '+base+'/api/composer/files']=(request:any)=>{requested=JSON.parse(request.body);return {body:{entries:[{path:'资料/教学 计划.md',kind:'file'},{path:'图片',kind:'dir'}],truncated:false}};};
 const app=await enter(network);await app.type('label:消息','参考 @教学');await app.waitFor('label:引用 资料/教学 计划.md');await app.waitFor('text:教学 计划.md');await app.press('label:引用 资料/教学 计划.md');expect(app.value('label:消息')).toBe('参考 @"资料/教学 计划.md" ');expect(requested.projectPath).toBe(project.path);expect(requested.sessionId).toBe(session.id);
});

test('enter accepts a file completion without sending the draft',async()=>{
 const {state,network}=fixture();state.entries=[];network['POST '+base+'/api/composer/files']={body:{entries:[{path:'lesson.md',kind:'file'}]}};
 const app=await enter(network);await app.type('label:消息','@les');await app.waitFor('label:引用 lesson.md');await app.keyboard.press('enter');expect(app.value('label:消息')).toBe('@lesson.md ');expect(app.requests().some(request=>request.url.endsWith('/api/chat/input'))).toBe(false);
});

test('autocomplete arrow keys wrap from the first result to the last',async()=>{
 const {state,network}=fixture();state.entries=[];network['POST '+base+'/api/composer/files']={body:{entries:[{path:'a.md',kind:'file'},{path:'b.md',kind:'file'}]}};
 const app=await enter(network);await app.type('label:消息','@');await app.waitFor('label:引用 b.md');await app.keyboard.press('up');await app.keyboard.press('enter');expect(app.value('label:消息')).toBe('@b.md ');
});

test('autocomplete scrolls to the highlighted last result',async()=>{
 const {state,network}=fixture();state.entries=[];network['POST '+base+'/api/composer/files']={body:{entries:Array.from({length:20},(_,i)=>({path:`file-${String(i).padStart(2,'0')}.md`,kind:'file'}))}};
 const app=await enter(network);await app.type('label:消息','@');await app.waitFor('label:引用 file-19.md');await app.keyboard.press('up');await app.wait(500);await app.screenshot('.tools/results/autocomplete-last.png');await app.keyboard.press('enter');expect(app.value('label:消息')).toBe('@file-19.md ');
});

test('directory completion remains open for its children and escape dismisses the menu',async()=>{
 const {state,network}=fixture();state.entries=[];network['POST '+base+'/api/composer/files']={body:{entries:[{path:'资料',kind:'dir'},{path:'资料/教学.md',kind:'file'}]}};
 const app=await enter(network);await app.type('label:消息','@资');await app.waitFor('label:引用 资料');await app.press('label:引用 资料');await app.waitFor('label:引用 资料/教学.md');expect(app.value('label:消息')).toBe('@资料/');await app.keyboard.press('escape');await app.waitFor('id:composer-file-menu',{state:'gone'});expect(app.value('label:消息')).toBe('@资料/');
});

test('file completion can select the next result with the keyboard',async()=>{
 const {state,network}=fixture();state.entries=[];network['POST '+base+'/api/composer/files']={body:{entries:[{path:'a.md',kind:'file'},{path:'b.md',kind:'file'}]}};
 const app=await enter(network);await app.type('label:消息','@.md');await app.waitFor('label:引用 a.md');await app.keyboard.press('down');await app.keyboard.press('enter');expect(app.value('label:消息')).toBe('@b.md ');
});

test('slash completion finds active Skills and enter inserts a reference without sending',async()=>{
 const {state,network}=fixture();state.entries=[];let requested:any;
 network['POST '+base+'/api/composer/skills']=(request:any)=>{requested=JSON.parse(request.body);return {body:{skills:[{id:'page-quota',name:'正文额度',description:'保留页数'}]}};};
 const app=await enter(network);await app.type('label:消息','/额度');await app.waitFor('label:Skill page-quota');await app.keyboard.press('enter');expect(app.value('label:消息')).toBe('/page-quota ');expect(requested.projectPath).toBe(project.path);expect(requested.sessionId).toBe(session.id);expect(app.requests().some(request=>request.url.endsWith('/api/chat/input'))).toBe(false);
});

test('slash completion scrolls to the last highlighted Skill',async()=>{
 const {state,network}=fixture();state.entries=[];network['POST '+base+'/api/composer/skills']={body:{skills:Array.from({length:20},(_,i)=>({id:`skill-${String(i).padStart(2,'0')}`,name:`技能 ${i}`}))}};
 const app=await enter(network);await app.type('label:消息','/skill-');await app.waitFor('label:Skill skill-19');await app.keyboard.press('up');await app.wait(500);await app.screenshot('.tools/results/skill-autocomplete-last.png');await app.keyboard.press('enter');await app.waitUntil(()=>app.value('label:消息')==='/skill-19 ');
});

test('slash Skill completion works in the middle of a draft',async()=>{
 const {state,network}=fixture();state.entries=[];network['POST '+base+'/api/composer/skills']={body:{skills:[{id:'page-quota',name:'正文额度'}]}};
 const app=await enter(network);await app.type('label:消息','请使用 /pag');await app.waitFor('label:Skill page-quota');await app.press('label:Skill page-quota');expect(app.value('label:消息')).toBe('请使用 /page-quota ');
});

test('slash menu closes on escape so an unknown command remains sendable',async()=>{
 const {state,network}=fixture();state.entries=[];network['POST '+base+'/api/composer/skills']={body:{skills:[]}};
 const app=await enter(network);await app.type('label:消息','/unknown');await app.waitFor('text:没有匹配的 Skill');await app.keyboard.press('escape');await app.waitFor('id:composer-skill-menu',{state:'gone'});expect(app.value('label:消息')).toBe('/unknown');
});

test('compact command invokes the session operation without submitting a prompt',async()=>{
 const {state,network}=fixture();state.entries=[];let compact:any;
 network['POST '+base+'/api/composer/skills']={body:{skills:[]}};
 network['POST '+base+'/api/chat/compact']=(request:any)=>{compact=JSON.parse(request.body);return {body:{taskId:42}};};
 const app=await enter(network);await app.type('label:消息','/comp');await app.waitFor('label:命令 compact');await app.keyboard.press('enter');expect(app.value('label:消息')).toBe('/compact ');await app.press('label:发送');await app.waitUntil(()=>!!compact);expect(compact.sessionId).toBe(session.id);expect(app.value('label:消息')).toBe('');expect(app.requests().some(request=>request.url.endsWith('/api/chat/input'))).toBe(false);
});

test('compact failure leaves the draft intact',async()=>{
 const {state,network}=fixture();state.entries=[];network['POST '+base+'/api/composer/skills']={body:{skills:[]}};network['POST '+base+'/api/chat/compact']={status:400,body:{error:'压缩失败'}};
 const app=await enter(network);await app.type('label:消息','/compact');await app.waitFor('label:命令 compact');await app.keyboard.press('escape');await app.press('label:发送');await app.waitFor('text:压缩失败');expect(app.value('label:消息')).toBe('/compact');
});

test('compact is rejected while the session is busy without losing the draft',async()=>{
 const {state,network}=fixture();state.entries=[];state.busy=true;network['POST '+base+'/api/composer/skills']={body:{skills:[]}};
 const app=await enter(network);await app.type('label:消息','/compact');await app.waitFor('label:命令 compact');await app.keyboard.press('escape');await app.press('label:发送');await app.waitFor('text:请先等待当前回复完成，再压缩上下文');expect(app.value('label:消息')).toBe('/compact');expect(app.requests().some(request=>request.url.endsWith('/api/chat/compact')||request.url.endsWith('/api/chat/input'))).toBe(false);
});

test('enter sends text when autocomplete has no matches',async()=>{
 const {state,network}=fixture();state.entries=[];let submitted:any;network['POST '+base+'/api/composer/files']={body:{entries:[]}};network['POST '+base+'/api/chat/input']=(request:any)=>{submitted=JSON.parse(request.body);return {body:{submissionId:'receipt'}};};
 const app=await enter(network);await app.type('label:消息','请看 @不存在');await app.waitFor('text:没有匹配的文件');await app.keyboard.press('enter');await app.waitUntil(()=>!!submitted);expect(submitted.text).toBe('请看 @不存在');
});

test('a web link in a markdown preview opens the browser panel',async()=>{
 const {network}=fixture();network['POST '+base+'/api/attachments/preview']={body:{kind:'text',content:'[教学网站](https://example.com/lesson)',size:38}};
 const app=await enter(network);await app.press('label:预览附件 教学说明.md');await app.waitFor('text:教学网站');await app.press('text:教学网站');
 await app.waitFor('id:browser-panel');expect(app.value('label:浏览器地址')).toBe('https://example.com/lesson');expect(app.shows('label:切换到 教学说明.md')).toBe(true);
 await app.screenshot('.tools/results/browser-toolbar.png');await app.clear('label:浏览器地址');await app.type('label:浏览器地址','https://example.org/next');await app.press('label:打开网址');
 await app.press('label:切换到 教学说明.md');await app.waitFor('id:attachment-text-preview');await app.screenshot('.tools/results/browser-hidden.png');await app.press('label:切换到 浏览器');
 await app.waitFor('id:browser-panel');expect(app.value('label:浏览器地址')).toBe('https://example.org/next');
});

