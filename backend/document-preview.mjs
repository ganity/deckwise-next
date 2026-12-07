import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {copyFile,mkdir,mkdtemp,readFile,readdir,rename,stat,rm,utimes} from 'node:fs/promises';
import {extname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const execute=promisify(execFile),opening=new Map(),renders=new Map(),lastPrune=new Map();
const day=24*60*60*1000;
export async function pruneDocumentPreviews(directory){
 const parent=join(directory,'document-previews');
 const now=Date.now();
 if(now-(lastPrune.get(parent)??0)<day)return;
 lastPrune.set(parent,now);
 let entries;
 try{entries=await readdir(parent,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')return;throw error;}
 for(const entry of entries){
  if(!entry.isDirectory()||!/^([0-9a-f]{64}|[0-9a-f]{12}-[a-zA-Z0-9]+)$/.test(entry.name))continue;
  const path=join(parent,entry.name);
  try{if((await stat(path)).mtimeMs<now-7*day)await rm(path,{recursive:true,force:true});}
  catch(error){if(error.code!=='ENOENT')throw error;}
 }
}
function dedupe(map,key,operation){
 if(!map.has(key))map.set(key,operation().finally(()=>map.delete(key)));
 return map.get(key);
}
async function cached(path){
 try{return (await stat(path)).size>0;}catch(error){if(error.code!=='ENOENT')throw error;return false;}
}

async function convertOffice(args){
 const commands=process.platform==='darwin'
  ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice','soffice','libreoffice']
  : process.platform==='win32'
   ? ['soffice.com',...[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean).map(path=>join(path,'LibreOffice','program','soffice.com'))]
   : ['libreoffice','soffice'];
 for(const command of commands){
  try{await execute(command,args,{timeout:90000,maxBuffer:1048576,windowsHide:true});return;}
  catch(error){if(error.code!=='ENOENT')throw error;}
 }
 throw Error('预览 Office 文档需要安装 LibreOffice。');
}

async function runPoppler(command,args,timeout){
 try{return await execute(command,args,{timeout,maxBuffer:1048576,windowsHide:true});}
 catch(error){if(error.code==='ENOENT')throw Error(`文档预览需要 Poppler（${command}），请将其加入 PATH。`);throw error;}
}

export async function previewDocument(directory,target,page=1,extension=extname(target).toLowerCase()){
 if(!Number.isSafeInteger(page)||page<1)throw Error('页码无效');
 const info=await stat(target);if(info.size>256*1024*1024)throw Error('文档超过 256 MiB 预览上限');
 const key=createHash('sha256').update(JSON.stringify([directory,target,extension,info.size,info.mtimeMs,info.ctimeMs])).digest('hex');
 const parent=join(directory,'document-previews'),work=join(parent,key);
 await mkdir(work,{recursive:true,mode:0o700});
 const now=new Date();await utimes(work,now,now);await pruneDocumentPreviews(directory);
 let pdf=target;
 if(extension!=='.pdf'){
  pdf=join(work,'document.pdf');
  try{await dedupe(opening,work,async()=>{
   if(await cached(pdf))return;
   const stage=await mkdtemp(join(work,'convert-'));
   try{
    const input=join(stage,'document'+extension);await copyFile(target,input);
    await convertOffice(['-env:UserInstallation='+pathToFileURL(join(stage,'profile')).href,'--headless','--convert-to','pdf','--outdir',stage,input]);
    await rename(join(stage,'document.pdf'),pdf);
   }finally{await rm(stage,{recursive:true,force:true});}
  });}catch(error){throw Error('无法转换文档：'+error.message);}
 }
 const {stdout}=await runPoppler('pdfinfo',[pdf],15000).catch(error=>{throw Error('无法转换文档：'+error.message);});
 const pages=Number(/^Pages:\s+(\d+)/m.exec(stdout)?.[1]);if(!pages)throw Error('无法读取文档页数');
 if(page>pages)throw Error('页码超出文档范围');
 const output=join(work,'page-'+page+'.png');
 await dedupe(renders,output,async()=>{
  if(await cached(output))return;
  const stage=await mkdtemp(join(work,'render-'));
  try{
   const prefix=join(stage,'page');
   await runPoppler('pdftoppm',['-f',String(page),'-l',String(page),'-scale-to','1600','-singlefile','-png',pdf,prefix],30000);
   await rename(prefix+'.png',output);
  }finally{await rm(stage,{recursive:true,force:true});}
 });
 return {kind:'document',size:info.size,pages,page,dataUrl:'data:image/png;base64,'+(await readFile(output)).toString('base64')};
}
