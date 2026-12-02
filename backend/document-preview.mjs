import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {copyFile,mkdir,mkdtemp,readFile,stat,rm} from 'node:fs/promises';
import {extname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const execute=promisify(execFile),opening=new Map();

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
 if(!opening.has(key)){
  const pending=(async()=>{
   const parent=join(directory,'document-previews');await mkdir(parent,{recursive:true});
   const work=await mkdtemp(join(parent,key.slice(0,12)+'-'));
   try{
    let pdf=target;
    if(extension!=='.pdf'){
     const input=join(work,'document'+extension);await copyFile(target,input);
     await convertOffice(['-env:UserInstallation='+pathToFileURL(join(work,'profile')).href,'--headless','--convert-to','pdf','--outdir',work,input]);
     pdf=join(work,'document.pdf');await stat(pdf);
    }
    const {stdout}=await runPoppler('pdfinfo',[pdf],15000);
    const pages=Number(/^Pages:\s+(\d+)/m.exec(stdout)?.[1]);if(!pages)throw Error('无法读取文档页数');
    return {pdf,pages,work,size:info.size,rendering:new Map()};
   }catch(error){await rm(work,{recursive:true,force:true}).catch(()=>{});throw error;}
  })().catch(error=>{opening.delete(key);throw error;});
  opening.set(key,pending);
 }
 let document;
 try{document=await opening.get(key);}catch(error){throw Error('无法转换文档：'+error.message);}
 if(page>document.pages)throw Error('页码超出文档范围');
 const output=join(document.work,'page-'+page);
 if(!document.rendering.has(page)){const rendering=(async()=>{try{await stat(output+'.png');}catch{await runPoppler('pdftoppm',['-f',String(page),'-l',String(page),'-scale-to','1600','-singlefile','-png',document.pdf,output],30000);}})().catch(error=>{document.rendering.delete(page);throw error;});document.rendering.set(page,rendering);}
 await document.rendering.get(page);
 return {kind:'document',size:document.size,pages:document.pages,page,dataUrl:'data:image/png;base64,'+(await readFile(output+'.png')).toString('base64')};
}
