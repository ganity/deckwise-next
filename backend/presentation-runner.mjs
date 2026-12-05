import {execFile} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile} from 'node:fs/promises';
import {basename, dirname, join, posix} from 'node:path';
import {promisify} from 'node:util';
import {SaxesParser} from 'saxes';
import {within} from './core.mjs';
import {resolvePptMasterSkillRoot, sourceHash, presentationSourceFingerprint, pptxPackage} from './domain.mjs';
import {presentationProject} from './presentation.mjs';

const execute = promisify(execFile);
const receiptPath = (directory, id) => join(directory, 'scratch', id, 'presentation-host.json');
const generated = new Set(['backup','exports','live_preview','svg_final','validation']);
const normalize = text => text.replace(/\r\n?/gu, '\n');

export async function presentationRegistration(directory,id) {
  try { return JSON.parse(await readFile(receiptPath(directory,id),'utf8')); }
  catch (error) { if(error.code!=='ENOENT') throw error; }
}

async function save(path,data) {
  const temporary=path+'.'+randomUUID()+'.tmp';
  await mkdir(dirname(path), {recursive:true,mode:0o700});
  await writeFile(temporary,JSON.stringify(data),{flag:'wx',mode:0o600});
  await rename(temporary,path);
}

async function projectVersion(project) {
  const hash=createHash('sha256');
  let entries=0, size=0;
  async function scan(relative='', source=true) {
    for (const name of (await readdir(join(project,relative))).sort()) {
      const child=relative?relative+'/'+name:name;
      const info=await lstat(join(project,child));
      if (++entries>12000 || info.isSymbolicLink() || !info.isDirectory() && !info.isFile())
        throw Error('课件项目含链接、特殊文件或文件过多');
      const input=source && !(relative==='' && generated.has(name));
      if (info.isDirectory()) await scan(child,input);
      else if (input && (relative!=='notes'||name==='total.md')) {
        size+=info.size;
        if(size>256*1024*1024 || info.size>64*1024*1024) throw Error('课件项目源文件过大');
        hash.update(JSON.stringify([child,sourceHash(await readFile(join(project,child)))]));
      }
    }
  }
  await scan();
  return hash.digest('hex');
}

async function builtInScript(name,args,signal) {
  const root=resolvePptMasterSkillRoot();
  if(!root) throw Error('当前安装缺少内置 PPT Master');
  const scripts=await realpath(join(root,'scripts'));
  const path=await realpath(join(scripts,name));
  if(!within(await realpath(root),scripts)||dirname(path)!==scripts) throw Error('内置 PPT 工具路径无效');
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>/^(?:path|home|userprofile|systemroot|windir|temp|tmp|tmpdir|lang|lc_.*|xdg_data_dirs|fontconfig_(?:file|path)|localappdata|appdata)$/iu.test(key)));
  const python=process.platform==='win32'?'python':'python3';
  try {
    return await execute(python,['-E','-B',path,...args],{cwd:scripts,env,signal,timeout:180000,maxBuffer:4*1024*1024,windowsHide:true});
  } catch (error) {
    signal?.throwIfAborted();
    if(error.code==='ENOENT') throw Error('内置 PPT 制作需要本机 Python 3');
    throw Error((error.stderr||error.stdout||error.message).trim().slice(-5000),{cause:error});
  }
}

function plannedNotes(plan,scriptPages) {
  let body=0;
  const notes=plan.pages.map((page,index)=>{
    const file=plan.files?.find(row=>row.pageNumber===page.pageNumber)?.path??'svg_output/'+String(index+1).padStart(2,'0')+'.svg';
    if(!/^svg_output\/[\w.-]+\.svg$/u.test(file)) throw Error('课件规划中的 SVG 路径无效');
    const question=page.teaching?.question?.text??page.quiz?.questions?.[0]?.question;
    const text=page.quiz||page.teaching?.question ? question : scriptPages?.[body++]?.segments?.join('\n');
    return {stem:basename(file,'.svg'),text};
  });
  if(scriptPages && body!==scriptPages.length) throw Error('实际正文页数与绑定讲稿不一致');
  return notes;
}

export async function verifyPresentationNotes(bytes, pages, notes) {
  const pkg=pptxPackage, zip=await pkg.load(bytes);
  const {slideParts}=await pkg.presentationSlides(zip);
  if(slideParts.length!==pages) throw Error('PPTX 实际页数与规划不一致');
  if(!notes) return 0;
  for(const [i,slide] of slideParts.entries()) {
    const relationship=posix.join(posix.dirname(slide),'_rels',posix.basename(slide)+'.rels');
    const rel=(await zip.file(relationship)?.async('string'));
    const note=rel&&pkg.relationships(rel).find(row=>row.Type===pkg.R+'/notesSlide'&&!row.TargetMode);
    if(!note) throw Error('PPTX 缺少第 '+(i+1)+' 页的讲解词备注');
    const xml=await pkg.xml(zip,pkg.resolvePart(slide,note.Target));
    pkg.nodes(xml);
    const drawing='http://schemas.openxmlformats.org/drawingml/2006/main';
    const parser=new SaxesParser({xmlns:true});
    let body=false, text=false, paragraphs=[], found=false;
    parser.on('opentag', tag=>{
      if(tag.uri===pkg.P&&tag.local==='sp') { body=false; paragraphs=[]; }
      if(tag.uri===pkg.P&&tag.local==='ph'&&tag.attributes.type?.value==='body') body=found=true;
      if(body&&tag.uri===drawing&&tag.local==='p') paragraphs.push('');
      if(body&&tag.uri===drawing&&tag.local==='t') text=true;
    });
    parser.on('text', value=>{if(text) paragraphs[paragraphs.length-1]+=value;});
    parser.on('closetag', tag=>{
      if(tag.uri===drawing&&tag.local==='t') text=false;
      if(tag.uri===pkg.P&&tag.local==='sp'&&body) {
        if(normalize(paragraphs.join('\n'))!==normalize(notes[i])) throw Error('PPTX 第 '+(i+1)+' 页的备注与讲解词不一致');
      }
    });
    parser.write(xml).close();
    if(!found) throw Error('PPTX 缺少第 '+(i+1)+' 页的备注正文');
  }
  return notes.length;
}

export async function runPresentation({directory,id,workspace,task,args,review,check,signal,validateExport}) {
  const path=receiptPath(directory,id);
  let saved=await presentationRegistration(directory,id);
  if(!saved && args.operation!=='init') throw Error('请先使用内置工具初始化当前课件');
  if(saved && saved.workspace!==workspace) throw Error('课件工作区已改变');
  if(args.operation==='init') {
    if(!saved) {
      const title=(args.title??'课件').replace(/[^\p{L}\p{N}]+/gu,'_').replace(/^_+|_+$/gu,'').slice(0,55)||'课件';
      const name=title+'-'+sourceHash(id).slice(0,10)+'_'+new Date().toISOString().slice(0,10).replaceAll('-','');
      saved={workspace,projectPath:'.deckwise-ppt/projects/'+name,profile:args.profile??'default',format:args.format};
      await save(path,saved);
    }
    const root=await realpath(workspace);
    const projects=join(root,'.deckwise-ppt','projects');
    await mkdir(projects,{recursive:true});
    if(await realpath(projects)!==projects) throw Error('课件项目目录含链接');
    try { await presentationProject(workspace,saved.projectPath); }
    catch(error) {
      if(error.code!=='ENOENT') throw error;
      const staging=join(projects,'.initializing-'+randomUUID());
      await mkdir(staging);
      try {
        const name=basename(saved.projectPath);
        const flags=saved.profile==='quick'?['--quick-generate']:[];
        if(saved.format) flags.push('--format',saved.format);
        await builtInScript('project_manager.py',['init',name,'--dir',staging,...flags],signal);
        await check();
        await rename(join(staging,name),join(root,saved.projectPath));
      } finally { await rm(staging,{recursive:true,force:true}); }
    }
    return {projectPath:saved.projectPath,profile:saved.profile,initialized:true};
  }
  const project=await presentationProject(workspace,saved.projectPath);
  if(project!==join(await realpath(workspace),saved.projectPath)) throw Error('课件项目目录含链接');
  const version=await projectVersion(project);
  await check();
  if(args.operation==='calibrate') {
    const roles=(args.roles??[]).flatMap(role=>['--role',role.name+':'+role.family+':'+role.size+(role.bold?':bold':'')]);
    const {stdout}=await builtInScript('text_measure.py',['calibrate',project,'--json',...roles],signal);
    return {projectPath:saved.projectPath,calibration:JSON.parse(stdout)};
  }
  const plan=JSON.parse(await readFile(join(project,'presentation-plan.json'),'utf8'));
  const quick=saved.profile==='quick';
  if(plan.version!==1||!Array.isArray(plan.pages)||!plan.pages.length||quick!==(plan.profile==='quick')) throw Error('请先按已选流程保存课件规划');
  const rows=plannedNotes(plan,task.scriptPages);
  if(args.operation==='validate') {
    if(task.scriptPages) {
      const total=rows.map(row=>'# '+row.stem+'\n\n'+row.text).join('\n\n')+'\n';
      const folder=join(project,'notes');
      await mkdir(folder,{recursive:true});
      const file=join(folder,'total.md');
      if(await readFile(file,'utf8').catch(error=>{if(error.code!=='ENOENT')throw error;})!==total)
        await writeFile(file,total,{mode:0o600});
    }
    const input=await projectVersion(project);
    if(!quick) await builtInScript('project_manager.py',['validate',project],signal);
    await builtInScript('svg_quality_checker.py',[project,...(quick?['--quick-generate']:[]),'--canonical-authoring','--stage','final','--json'],signal);
    await check();
    if(input!==await projectVersion(project)) throw Error('课件在检查过程中发生变化，请重新检查');
    saved.validated=input;
    saved.validationId=randomUUID();
    await save(path,saved);
    return {projectPath:saved.projectPath,validated:true,pages:plan.pages.length,next:'调用 courseware_presentation_preview 完成视觉审核。'};
  }
  if(args.operation!=='export') throw Error('未知课件制作操作');
  if(saved.validated!==version) throw Error('课件源文件已改动，请重新运行内置最终校验');
  if(review?.path!==saved.projectPath || review.fingerprint!==await presentationSourceFingerprint(workspace,review.path,review.pages)) {
    throw Error('请先完成本项目的最终视觉审核，修改页面后需重新审核');
  }
  const withNotes=args.notes??(Boolean(task.scriptPages)||!quick);
  const options={withNotes,nativeCharts:args.nativeCharts===true,imageSizing:args.imageSizing??'cap',animations:args.animations!==false};
  const key=sourceHash(JSON.stringify([version,saved.validationId,options]));
  const output='exports/'+basename(saved.projectPath)+'_'+key.slice(0,12)+'.pptx';
  let notes;
  if(withNotes) {
    await builtInScript('total_md_split.py',[project],signal);
    notes=await Promise.all(rows.map(async row=>row.text&&task.scriptPages?row.text:(await readFile(join(project,'notes',row.stem+'.md'),'utf8')).trim()));
  }
  if(!quick) await builtInScript('finalize_svg.py',[project],signal);
  await check();
  const flags=[...(quick?['--quick-generate']:[]),...(withNotes?quick?['--with-notes']:[]:['--no-notes'])];
  if(options.nativeCharts) flags.push('--native-charts-and-tables');
  if(options.imageSizing==='display') flags.push('--image-sizing','display');
  if(!options.animations) flags.push('--no-animations');
  const file=join(project,output),temporary=join(project,'validation','export-'+randomUUID()+'.pptx');
  const existing=await readFile(file).catch(error=>{if(error.code!=='ENOENT')throw error;});
  try {
    if(!existing) await builtInScript('svg_to_pptx.py',[project,...flags,'-o',temporary],signal);
    const bytes=existing??await readFile(temporary);
    if(bytes.length>50*1024*1024) throw Error('导出的 PPTX 超过 50 MiB');
    const notesPages=await verifyPresentationNotes(bytes,plan.pages.length,notes);
    await check();
    if(version!==await projectVersion(project)) throw Error('课件在导出过程中发生变化，请重新检查后导出');
    if(!existing) {
      await mkdir(dirname(file),{recursive:true});
      await rename(temporary,file);
    }
    const sha=sourceHash(bytes);
    await validateExport(file,sha,plan.pages.length);
    const result={path:saved.projectPath+'/'+output,sourceSha256:sha,pages:plan.pages.length,notesPages,
      next:'调用 courseware_presentation_adopt，传入 path 和 sourceSha256。'};
    saved.exported=result;
    await save(path,saved);
    return result;
  } finally {
    await rm(temporary,{force:true});
  }
}
