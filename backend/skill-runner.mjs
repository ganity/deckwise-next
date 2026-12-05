import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {chmod,copyFile,lstat,mkdir,readFile,readdir,realpath,rename,rm,writeFile} from 'node:fs/promises';
import {basename,dirname,join,relative} from 'node:path';
import sharp from 'sharp';
import JSZip from 'jszip';
import {nativeImage,validateOfficeBytes} from './domain.mjs';
import {assertPptxZipWithinLimits} from '../renderer/vendor/packages/courseware-runtime/src/conversion/lib/import/pptx/pptx-zip-package.ts';

const exec = promisify(execFile);
const images = {python:'python:3.12-slim',javascript:'oven/bun:1.3'};
const digest = value => createHash('sha256').update(value).digest('hex');
const mount = (source,target,readOnly=true) => {
  if (/[,="\r\n]/u.test(source)) throw Error('Skill 目录路径不能包含逗号、等号或引号');
  return ['--mount','type=bind,src='+source+',dst='+target+(readOnly?',readonly':'')];
};
const packageFile = /^(?:[\p{L}\p{N}_. -]+\/)*[\p{L}\p{N}_. -]+\.(py|mjs|cjs|js)$/iu;
const maxArtifactBytes=50_000_000;

async function filesIn(directory, limit, byteLimit) {
  const files=[];
  let bytes=0;
  let visited=0;
  const visit=async (path,depth=0)=>{
    if(depth>16)throw Error('文件夹层级过深');
    for (const name of await readdir(path)) {
      if(++visited>limit*3)throw Error('文件夹内容过多');
      if (name==='.git'||name==='node_modules'||name==='__pycache__'||name==='.venv') continue;
      const file=join(path,name),info=await lstat(file);
      if (info.isDirectory()) await visit(file,depth+1);
      else {
        if (!info.isFile()||info.nlink>1) throw Error('Skill 文件夹只支持普通文件，不支持链接');
        bytes+=info.size;
        if(files.length===limit||bytes>byteLimit)throw Error('Skill 文件数量或大小超限');
        files.push({file,path:relative(directory,file).split(process.platform==='win32'?'\\':'/').join('/'),size:info.size});
      }
    }
  };
  await visit(directory);
  return files.sort((a,b)=>a.path.localeCompare(b.path));
}

export async function inspectSkillPackage(skill,{manifest=true}={}) {
  if (basename(skill.path)!=='SKILL.md') return {entries:[],dependencies:{},revision:digest(await readFile(skill.path))};
  const directory=dirname(await realpath(skill.path));
  const files=await filesIn(directory,256,64*1024*1024);
  const entries=files.filter(file=>packageFile.test(file.path)).map(({path})=>({path,runtime:/\.py$/iu.test(path)?'python':'javascript'}));
  const dependencies={};
  if(!manifest)return {directory,files,entries,dependencies};
  const requirements=files.find(file=>file.path==='requirements.txt');
  if(requirements){
    dependencies.python=(await readFile(requirements.file,'utf8')).split(/\r?\n/u).map(line=>line.trim()).filter(line=>line&&!line.startsWith('#'));
    if(dependencies.python.some(line=>!/^[a-z0-9][a-z0-9_.-]*(?:\[[a-z0-9_,.-]+\])?(?:(?:[<>=!~]{1,2})[a-z0-9.*+_-]+(?:,(?:[<>=!~]{1,2})[a-z0-9.*+_-]+)*)?$/iu.test(line)))throw Error('requirements.txt 需使用包名和版本，不支持 URL 或安装参数');
  }
  const packageJson=files.find(file=>file.path==='package.json');
  if(packageJson){
    const {dependencies:packages={}}=JSON.parse(await readFile(packageJson.file,'utf8'));
    if(!packages||typeof packages!=='object'||Array.isArray(packages)||Object.entries(packages).some(([name,version])=>
      !/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/u.test(name)||typeof version!=='string'||!/^[0-9A-Za-z*^~<>=. |+-]+$/u.test(version)))throw Error('package.json 需使用公开包名和版本');
    dependencies.javascript=packages;
  }
  const document=await readFile(skill.path);
  const hash=createHash('sha256').update(document);
  for(const file of files)hash.update(JSON.stringify([file.path,digest(await readFile(file.file))]));
  return {directory,files,entries,dependencies,revision:hash.digest('hex')};
}

export async function decodeSkillImage(bytes) {
  const {format,width,height}=await sharp(bytes,{limitInputPixels:16_777_216}).metadata();
  if(!['png','jpeg','webp'].includes(format)||!width||!height||width*height>16_777_216)
    throw Error('Skill 图片需为 1600 万像素以内的 PNG、JPEG 或 WebP');
  return nativeImage.createFromBuffer(bytes);
}

async function docker(args, options) {
  // A remote Docker endpoint could send local materials to a different machine.
  const env={...process.env};
  for(const key of ['DOCKER_CONTEXT','DOCKER_HOST','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH'])delete env[key];
  const {stdout}=await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{env,timeout:5000,windowsHide:true}).catch(error=>{
    if(error.code==='ENOENT')throw Error('需要安装并启动本机 Docker Desktop 或 Docker Engine');
    throw error;
  });
  const endpoint=stdout.trim();
  if(!/^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/u.test(endpoint))throw Error('需要本机 Docker Desktop 或 Docker Engine');
  return exec('docker',['--host',endpoint,...args],{env,timeout:120000,maxBuffer:1024*1024,windowsHide:true,...options});
}

async function container(args,{network=false,signal,archive=false}={}) {
  signal?.throwIfAborted();
  const name='deckwise-skill-'+randomUUID();
  const user=process.platform==='linux'&&process.getuid?.()>0?process.getuid()+':'+process.getgid():'65534:65534';
  const proxyOverrides=network?[]:['http_proxy','https_proxy','ftp_proxy','all_proxy','no_proxy']
    .flatMap(key=>['--env',key+'=','--env',key.toUpperCase()+'=']);
  try {
    return await docker(['run','--rm','--pull=never','--name',name,'--network',network?'bridge':'none',
      '--read-only','--tmpfs','/tmp:rw,nosuid,nodev,size=192m','--cap-drop','ALL','--security-opt','no-new-privileges',
      '--user',user,'--pids-limit','64','--memory','768m','--cpus','1','--ulimit','fsize=52428800:52428800','--log-driver','none',
      ...proxyOverrides,'--env','HOME=/tmp','--env','PYTHONDONTWRITEBYTECODE=1',...args],{
        signal,...(archive?{encoding:'buffer',maxBuffer:104*1024*1024}:{})
      });
  } finally {
    await docker(['rm','-f',name],{timeout:10000}).catch(()=>{});
  }
}

export class SkillRunner {
  constructor(dataDir) {this.dataDir=dataDir;}
  environment(pkg,runtime) {return join(this.dataDir,'skill-environments',pkg.revision,runtime);}
  async status(skill) {
    const pkg=await inspectSkillPackage(skill);
    const runtimes=await Promise.all([...new Set(pkg.entries.map(entry=>entry.runtime))].map(async runtime=>{
      const image=images[runtime];
      const ready=await readFile(join(this.environment(pkg,runtime),'image'),'utf8').then(()=>true,()=>false);
      return {runtime,image,ready,dependencies:pkg.dependencies[runtime]??[]};
    }));
    return {name:skill.name,entries:pkg.entries,revision:pkg.revision,runtimes};
  }
  async install(skill,runtime,revision) {
    const pkg=await inspectSkillPackage(skill);
    if(revision!==pkg.revision||!pkg.entries.some(entry=>entry.runtime===runtime))throw Error('Skill 已改变，请重新核对运行环境');
    const target=this.environment(pkg,runtime);
    await mkdir(dirname(target),{recursive:true});
    const stage=target+'-'+randomUUID();
    await mkdir(stage,{mode:0o777});
    await chmod(stage,0o777);
    try {
      const inspect=['image','inspect','--format','{{.Id}}',images[runtime]];
      const image=(await docker(inspect).catch(async()=>{
        await docker(['pull',images[runtime]]);
        return docker(inspect);
      })).stdout.trim();
      if(!/^sha256:[0-9a-f]{64}$/u.test(image))throw Error('无法验证脚本运行环境');
      const deps=pkg.dependencies[runtime];
      const modules=join(stage,'modules');
      await mkdir(modules,{mode:0o777});await chmod(modules,0o777);
      if(runtime==='python'&&deps?.length){
        await container([...mount(modules,'/modules',false),'--entrypoint','timeout',image,'--kill-after=5s','105s','python','-m','pip','--disable-pip-version-check','install','--index-url','https://pypi.org/simple','--only-binary=:all:','--progress-bar','off','--retries','1','--timeout','20','--target','/modules',...deps],{network:true});
      }
      if(runtime==='javascript'&&Object.keys(deps??{}).length){
        await writeFile(join(modules,'package.json'),JSON.stringify({dependencies:deps}));
        await container([...mount(modules,'/modules',false),'--workdir','/modules','--entrypoint','timeout',image,'--kill-after=5s','105s','bun','install','--ignore-scripts','--registry','https://registry.npmjs.org'],{network:true});
      }
      await writeFile(join(stage,'image'),image);
      await rename(stage,target).catch(async error=>{
        if(await readFile(join(target,'image'),'utf8').then(()=>false,()=>true))throw error;
      });
      return this.status(skill);
    } finally {await rm(stage,{recursive:true,force:true});}
  }
  async images(sessionId) {
    const directory=join(this.dataDir,'scratch',sessionId,'skill-runs');
    const runs=await readdir(directory).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
    const receipts=await Promise.all(runs.filter(id=>/^[a-f0-9]{24}$/u.test(id)).map(async id=>{
      const path=join(directory,id,'receipt.json');
      return lstat(path).then(info=>({path,mtime:info.mtimeMs}),()=>undefined);
    }));
    const newest=receipts.filter(Boolean).sort((a,b)=>b.mtime-a.mtime).slice(0,40);
    const artifacts=await Promise.all(newest.map(({path})=>readFile(path,'utf8').then(JSON.parse).then(receipt=>
      receipt.completed?receipt.artifacts:[],()=>[])));
    return artifacts.flat().filter(file=>/^[a-f0-9]{64}$/u.test(file.imageId??'')).map(file=>
      ({ref:'attachments/'+file.imageId,kind:'image',name:basename(file.name)}));
  }
  async run({skill,revision,sessionId,callId,taskId,entry,args=[],inputs=[],signal}) {
    const pkg=await inspectSkillPackage(skill);
    if(revision!==undefined&&pkg.revision!==revision)throw Error('Skill 版本已改变，请老师重新选择');
    const script=pkg.entries.find(item=>item.path===entry);
    if(!script)throw Error('请选择已安装 Skill 文件夹内的 Python 或 JavaScript 脚本');
    const runtime=script.runtime,env=this.environment(pkg,runtime);
    const image=await readFile(join(env,'image'),'utf8').catch(()=>{throw Error('请先到设置 → Skills 准备此 Skill 的脚本环境');});
    if(!/^sha256:[0-9a-f]{64}$/u.test(image))throw Error('脚本环境无效，请重新准备');
    const runId=digest(JSON.stringify([taskId??null,callId])).slice(0,24);
    const requestHash=digest(JSON.stringify([skill.id,pkg.revision,entry,args,inputs]));
    const legacyId=digest(callId+'\n'+skill.id+'\n'+pkg.revision).slice(0,24);
    const legacy=join(this.dataDir,'scratch',sessionId,'skill-runs',legacyId);
    if(await lstat(legacy).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;}))
      return JSON.parse(await readFile(join(legacy,'receipt.json'),'utf8').catch(()=>{throw Error('上次脚本结果未确认，请先检查已有产物');}));
    const scratch=join(this.dataDir,'scratch',sessionId,'skill-runs',runId);
    await mkdir(dirname(scratch),{recursive:true,mode:0o700});
    try{await mkdir(scratch,{mode:0o700});}
    catch(error){
      if(error.code!=='EEXIST')throw error;
      const receipt=JSON.parse(await readFile(join(scratch,'receipt.json'),'utf8').catch(()=>{throw Error('上次脚本结果未确认，请检查已有产物后再发起新请求');}));
      if(receipt.requestHash!==requestHash)throw Error('同一次脚本请求的 Skill、入口或材料已改变，请发起新请求');
      return receipt;
    }
    const stage=join(scratch,'working');
    const source=join(stage,'skill'),input=join(stage,'input');
    const saveReceipt=async receipt=>{
      const path=join(scratch,'receipt.json'),temp=join(stage,'receipt.json');
      receipt.requestHash=requestHash;
      await writeFile(temp,JSON.stringify(receipt),{mode:0o600});
      await rename(temp,path);
      return receipt;
    };
    try{
      for(const dir of [source,input])await mkdir(dir,{recursive:true,mode:0o755});
      for(const file of pkg.files){
        const dest=join(source,file.path);
        await mkdir(dirname(dest),{recursive:true});
        await copyFile(file.file,dest);
      }
      const snapshot=await inspectSkillPackage({path:join(source,'SKILL.md')});
      if(snapshot.revision!==pkg.revision)throw Error('Skill 文件运行前发生变化');
      const names=new Set();
      for(const inputFile of inputs){
        const {path,name}=typeof inputFile==='string'?{path:inputFile,name:basename(inputFile)}:inputFile;
        if(!name||name==='.'||name==='..'||/[\/\\\0]/u.test(name))throw Error('输入文件名无效');
        if(names.has(name))throw Error('输入文件重名');
        names.add(name);
        if((await lstat(path)).size>50*1024*1024)throw Error('Skill 输入文件超过 50 MB');
        await copyFile(path,join(input,name));
      }
      const command=['--workdir','/skill','--env','DECKWISE_INPUT=/input','--env','DECKWISE_OUTPUT=/output',
        ...mount(source,'/skill'),...mount(input,'/input'),'--tmpfs','/output:rw,nosuid,nodev,noexec,size=100m,mode=1777'];
      if(runtime==='python')command.push(...mount(join(env,'modules'),'/modules'),'--env','PYTHONPATH=/modules');
      if(runtime==='javascript'&&Object.keys(pkg.dependencies.javascript??{}).length){
        await mkdir(join(source,'node_modules'));
        command.push(...mount(join(env,'modules','node_modules'),'/skill/node_modules'));
      }
      // The untrusted process only writes to bounded tmpfs. The host never extracts its archive as-is.
      const capture='umask 077; timeout --kill-after=5s 100s "$@" > /output/.deckwise-stdout; rc=$?; if [ "$rc" -ne 0 ]; then exit "$rc"; fi; tar -C /output --format=ustar -cf - .';
      const {stdout}=await container([...command,'--entrypoint','/bin/sh',image,'-c',capture,'deckwise',
        runtime==='python'?'python':'bun','/skill/'+entry,...args],{signal,archive:true});
      const rows=await new Bun.Archive(stdout).files();
      const scriptOutput=rows.get('./.deckwise-stdout')??rows.get('.deckwise-stdout');
      const artifacts=[];
      let size=0,textBudget=64000;
      for(const [key,file] of rows){
        const path=key.replace(/^\.\//u,'');
        if(!/\.(pptx|png|jpe?g|webp|md|markdown|txt|json)$/iu.test(path))continue;
        if(path.length>240||path.split('/').some(part=>!part||part==='.'||part==='..'||/[\\:\u0000-\u001f]/u.test(part)))
          throw Error('Skill 产物路径无效');
        size+=file.size;
        if(artifacts.length===40||file.size>maxArtifactBytes||size>100*1024*1024)throw Error('Skill 产物数量或大小超限');
        const bytes=Buffer.from(await file.arrayBuffer());
        if(/\.pptx$/iu.test(path)){
          const zip=await JSZip.loadAsync(validateOfficeBytes(bytes,'pptx'));
          assertPptxZipWithinLimits(zip,128*1024*1024);
          if(!zip.file('[Content_Types].xml')||!zip.file('ppt/presentation.xml')||zip.file('ppt/vbaProject.bin'))
            throw Error('Skill 产物不是有效的无宏 PPTX');
        }
        const dest=join(scratch,'files',path);
        await mkdir(dirname(dest),{recursive:true,mode:0o700});
        await writeFile(dest,bytes,{flag:'wx',mode:0o600});
        const artifact={name:path,sha256:digest(bytes),ref:'skill-runs/'+runId+'/files/'+path};
        if(/\.(png|jpe?g|webp)$/iu.test(path)&&bytes.length<=16*1024*1024){
          const decoded=await decodeSkillImage(bytes);
          const {width,height}=decoded.getSize();
          if(width&&height&&width*height<=16_777_216){
            const image=decoded.toPNG();
            if(image.length<=30*1024*1024){
              artifact.imageId=digest(image);
              const folder=join(this.dataDir,'attachments');
              await mkdir(folder,{recursive:true,mode:0o700});
              await writeFile(join(folder,artifact.imageId),image,{flag:'wx',mode:0o600})
                .catch(error=>{if(error.code!=='EEXIST')throw error;});
            }
          }
        }
        if(/\.(md|txt|json)$/iu.test(path)&&bytes.length<=textBudget){
          artifact.text=new TextDecoder().decode(bytes);
          textBudget-=bytes.length;
        }
        artifacts.push(artifact);
      }
      const receipt={completed:true,runId,stdout:await scriptOutput?.slice(0,100000).text()??'',...(scriptOutput?.size>100000?{stdoutTruncated:true}:{}),artifacts};
      return await saveReceipt(receipt);
    } catch(error) {
      await mkdir(stage,{recursive:true,mode:0o700});
      const receipt=await saveReceipt({completed:false,runId,...(signal?.aborted?{canceled:true}:{}),
        error:signal?.aborted?'脚本已取消':String(error.stderr?.toString().trim()||error.message).slice(0,4000),artifacts:[]});
      if(signal?.aborted)throw error;
      return receipt;
    } finally {await rm(stage,{recursive:true,force:true});}
  }
}
