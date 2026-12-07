import {basename,extname,join,resolve} from 'node:path';
import {readFile,stat,mkdir,mkdtemp,writeFile,rm} from 'node:fs/promises';
import * as domain from './domain.mjs';
import {fileURLToPath} from 'node:url';
import {previewDocument} from './document-preview.mjs';
import {realpath} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {within} from './core.mjs';
import {pickLocalPaths,pickerJobs} from './file-picker.mjs';
export async function copyForkAttachments(directory,sourceId,targetId,attachments){
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(sourceId)||!/^[A-Za-z0-9_-]{1,128}$/.test(targetId)||sourceId===targetId)throw Error('无效分支会话');
 const scratchPath=resolve(directory,'scratch',sourceId);
 const scratch=await realpath(scratchPath).catch(error=>{if(error.code==='ENOENT')return undefined;throw error;});
 const mapping={};
 for(const file of attachments){
  if(typeof file?.ref!=='string'||Object.hasOwn(mapping,file.ref))continue;
  if(!scratch){if(within(scratchPath,resolve(file.ref)))throw Error('分支附件不存在或已改变');continue;}
  const target=await domain.resolveRealOpenablePath(file.ref,undefined,[scratch]);
  if(!target){if(within(scratchPath,resolve(file.ref))||within(scratch,resolve(file.ref)))throw Error('分支附件不存在或已改变');continue;}
  const imported=await domain.importComposerFiles(directory,targetId,[target]);
  mapping[file.ref]=imported[0].path;
 }
 return mapping;
}
export async function classifyComposerDrop(uris){
 if(!Array.isArray(uris)||!uris.length||uris.length>20||uris.some(uri=>typeof uri!=='string'||!uri.startsWith('file:')))throw Error('请拖入最多 20 个本地文件或文件夹');
 return Promise.all(uris.map(async uri=>{const path=fileURLToPath(new URL(uri)),info=await stat(path);if(!info.isFile()&&!info.isDirectory())throw Error('仅支持文件或文件夹');return {uri,path,isDirectory:info.isDirectory()};}));
}

export async function pickComposerFiles(){
 return pickLocalPaths();
}
export function composerPicker(directory,pickFiles=pickComposerFiles){
 const owner=Math.floor(Math.random()*2147483646)+1;
 return {
  ...pickerJobs(async()=>{
   const paths=await pickFiles();
   return paths.length?{canceled:false,token:domain.rememberComposerPickerSelection(paths,owner)}:{canceled:true};
  },'附件选择器'),
  async drop(sessionId,uris){
   if(!Array.isArray(uris)||!uris.length||uris.length>20||uris.some(uri=>typeof uri!=='string'||!uri.startsWith('file:')))throw Error('请拖入最多 20 个本地文件');
   const paths=uris.map(uri=>fileURLToPath(new URL(uri)));
   return {files:await domain.importComposerFiles(directory,sessionId,paths)};
  },
  async import(sessionId,token){return {files:await domain.importComposerFiles(directory,sessionId,domain.consumeComposerPickerSelection(token,owner))};},
  async readImage(token){
   const paths=domain.consumeComposerPickerSelection(token,owner);
   const [path]=paths;
   const mimeType=paths.length===1?{'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}[extname(path).toLowerCase()]:undefined;
   const maxBytes=5*1024*1024;
   if(!mimeType)throw Error('请选择一张 PNG、JPEG 或 WebP 图片');
   const info=await stat(path);
   if(!info.isFile()||info.size>maxBytes)throw Error('请选择不超过 5 MiB 的图片');
   const chunks=[];
   for await(const chunk of createReadStream(path,{end:maxBytes}))chunks.push(chunk);
   const bytes=Buffer.concat(chunks);
   if(bytes.length>maxBytes)throw Error('请选择不超过 5 MiB 的图片');
   return `data:${mimeType};base64,${bytes.toString('base64')}`;
  },
 };
}
export async function pasteComposerFiles(directory,sessionId,files){
 if(!Array.isArray(files)||!files.length||files.length>20)throw Error('请粘贴最多 20 个文件');
 let total=0;
 const prepared=files.map((file,index)=>{
  if(!file||typeof file.name!=='string'||typeof file.data!=='string'||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.data))throw Error('粘贴文件无效');
  const bytes=Buffer.from(file.data,'base64');total+=bytes.length;
  if(bytes.length>64*1024*1024||total>128*1024*1024)throw Error('粘贴文件过大');
  const name=basename(file.name.replaceAll('\\','/')).replace(/[\x00-\x1f]/g,'').slice(0,200)||`pasted-${index+1}`;
  return {name,bytes};
 });
 await mkdir(join(directory,'scratch'),{recursive:true});
 const temp=await mkdtemp(join(directory,'scratch','.paste-'));
 try{
  const paths=[];
  for(const [index,file] of prepared.entries()){const folder=join(temp,String(index));await mkdir(folder);const path=join(folder,file.name);await writeFile(path,file.bytes,{flag:'wx'});paths.push(path);}
  return {files:await domain.importComposerFiles(directory,sessionId,paths)};
 }finally{await rm(temp,{recursive:true,force:true});}
}
export async function attachmentInput(directory,session,input,supportsVision,auth,recordMaterial){
 const attachments=input.attachments??[];
 if(!Array.isArray(attachments)||attachments.length>20)throw Error('一次最多 20 个附件');
 const normalized=attachments.map(file=>typeof file==='string'?{path:file,name:basename(file),kind:'file'}:file);
 if(normalized.some(file=>!file||typeof file.path!=='string'||typeof file.name!=='string'))throw Error('附件参数无效');
 const prepared=await domain.preparePromptAttachments(directory,session.id,session.projectPath,normalized,supportsVision);
 let text=input.text??'';const images=[],cleanup=[],textMaterials=[];
 const material=async(name,content,parser)=>{
  if(content?.trim()&&!content.includes('\0')&&Buffer.byteLength(content)<=2*1024*1024)
    textMaterials.push({name,ref:domain.ensureAttachmentBlob(directory,Buffer.from(content)),preview:content.slice(0,1500)});
  if(!recordMaterial)return '';
  const result=await recordMaterial(basename(name.replaceAll('\\','/')),content,parser);
  return result? '\n资料编号 '+result.sourceId : '';
 };
 try{
  for(const [index,file] of prepared.entries()){
   const token=normalized[index].token;
   if(typeof token==='string'&&/^【附件 [^【】\r\n]{1,160}】$/u.test(token)&&text.includes(token)){
    file.message.token=token;
    text+='\n'+token+' 对应文件 '+JSON.stringify(file.message.name)+(file.inlineData?'（下方图片 '+(images.length+1)+'）':'');
   }
   if(domain.isStructuredDocumentAttachment(file)){
    const parsed=await auth.parseDocument(file.absolutePath);cleanup.push(...parsed.cleanupUrls??[]);
    const content=parsed.text||parsed.semanticText||'';
    text+='\n### 资料：'+file.message.name+await material(file.message.name,content,'document-service/1')+'\n'+content.slice(0,120000);
   }else if(file.inlineData){images.push({type:'image',data:file.inlineData,mimeType:file.message.mimeType});}
   else if(file.message.kind==='file'&&/\.(?:txt|md|markdown)$/i.test(file.message.name)){
    const info=await stat(file.absolutePath);
    if(info.size>2*1024*1024)throw Error(`讲稿或教案超过 2 MiB：${file.message.name}`);
    const bytes=await readFile(file.absolutePath);
    let content;
    try{content=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
    catch(cause){throw Error(`请将教学附件保存为 UTF-8：${file.message.name}`,{cause});}
    text+='\n<user_attachment name='+JSON.stringify(file.message.name)+'>'+await material(file.message.name,content,'utf8/1')+'\n'+content.slice(0,120000)+'\n</user_attachment>';
   }
   else {
    const info=await stat(file.absolutePath);
    const bytes=info.size<=262144?await readFile(file.absolutePath):undefined;
    if(file.message.kind==='file'&&bytes&&!bytes.includes(0)){
      const content=bytes.toString('utf8');
      text+='\n<user_attachment name='+JSON.stringify(file.message.name)+'>\n'+content+'\n</user_attachment>';
    }
    else text+='\n附件 '+JSON.stringify(file.message.name)+'：'+file.absolutePath+'（文件引用，当前模型未内联该文件）';
   }
  }
  return {content:images.length?[{type:'text',text},...images]:text,attachments:prepared.map(file=>file.message),textMaterials};
 }finally{if(cleanup.length)await auth.cleanupDocuments(cleanup).catch(()=>{});}
}

export async function resolveAttachment(directory,session,path){
 if(typeof path!=='string'||!path.trim()||path.length>8192)throw Error('无效附件路径');
 const target=await domain.resolveRealOpenablePath(path,session.projectPath,[...(session.projectRoots??[]).map(root=>root.path),join(directory,'scratch',session.id),join(directory,'attachments')]);
 if(!target)throw Error('附件不存在或不在当前会话目录内');
 const info=await stat(target);if(!info.isFile())throw Error('请选择文件');
 return target;
}

export async function resolveChatReference(directory,session,ref){
 if(typeof ref!=='string'||!ref.trim()||ref.length>512)throw Error('无效文件引用');
 const internal=ref.trim().replace(/^@/u,'').replace(/^"|"$/gu,'');
 if(/^(skill-runs|image-candidates)\//u.test(internal)){
  if(internal.split('/').some(part=>!part||part==='.'||part==='..'||/[\\:\u0000-\u001f]/u.test(part)))throw Error('无效会话产物路径');
  const scratch=join(directory,'scratch',session.id),path=await domain.resolveRealOpenablePath(join(scratch,internal),scratch);
  if(!path||!(await stat(path)).isFile())throw Error('会话产物不存在');
  return {path,name:basename(path)};
 }
 const project=session.projectRoots??(session.projectPath?[{path:session.projectPath,name:'',primary:true}]:[]);
 const match=await domain.resolveChatFileRef(ref,{project,scratch:join(directory,'scratch',session.id),attachments:join(directory,'attachments')});
 if(!match)throw Error('未找到引用的文件：'+ref);
 const path=await resolveAttachment(directory,session,match.absolutePath);
 return {path,name:path.split(/[\\/]/).pop()};
}

export async function previewAttachment(directory,session,input,openViewer){
 if(typeof input.path!=='string'||!input.path.trim()||input.path.length>8192||!['image','file'].includes(input.action))throw Error('无效附件预览请求');
 if(input.mimeType!==undefined&&typeof input.mimeType!=='string')throw Error('无效附件类型');
 const roots=[...(session.projectRoots??[]).map(root=>root.path),join(directory,'scratch',session.id),join(directory,'attachments')];
 if(input.action==='image')return domain.readOpenableImage(input.path,session.projectPath,roots,input.mimeType);
 const target=await resolveAttachment(directory,session,input.path);
 const named=extname(typeof input.name==='string'?input.name:input.path).toLowerCase();
 const extension=/^\.(pdf|docx?|pptx?|xlsx?|odt|odp|ods)$/.test(named)?named:input.mimeType==='application/pdf'?'.pdf':undefined;
 if(extension&&openViewer)return openViewer(target,extension);
 if(extension)return previewDocument(directory,target,input.page??1,extension);
 return domain.previewFile(target,input.path,input.mimeType);
}
