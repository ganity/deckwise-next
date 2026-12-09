import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,utimes,symlink,rm} from 'node:fs/promises';
import {join,parse,relative,win32} from 'node:path';
import {root} from './core.mjs';
import * as domain from './domain.mjs';
import {inspectPresentation,presentationProject,previewProjectPath,PresentationRequests} from './presentation.mjs';
process.env.DECKWISE_PPT_MASTER_SKILL_ROOT=join(root,'.tools/ppt-master');

async function fixture(t,name='lesson'){
 const workspace=await mkdtemp(join(root,'.tools/presentation-test-')),path='.deckwise-ppt/projects/'+name,project=join(workspace,path);
 for(const dir of ['svg_output','svg_final','exports','notes','validation'])await mkdir(join(project,dir),{recursive:true});
 t.after(()=>rm(workspace,{recursive:true,force:true}));return {workspace,path,project,session:{id:'presentation',projectPath:workspace,mode:'agent'}};
}
test('original inspector recovers project from tool calls, gates quality, and invalidates an older PPT export',async t=>{
 const f=await fixture(t),{project,path,session}=f;
 const write=async(file,content,time)=>{await writeFile(join(project,file),content);await utimes(join(project,file),time,time);};
 await write('svg_output/slide_01.svg','<svg xmlns="http://www.w3.org/2000/svg"/>',100);
 let result=await inspectPresentation(domain,session,{},[{calls:[{arguments:{path:path+'/svg_output/slide_01.svg'}}]}]);assert.equal(result.path,path);assert.equal(result.project.hasSvg,true);assert.match(result.project.qualityIssue,/讲解/);
 await write('notes/total.md','narration',100);await write('design_spec.md','spec',100);await write('spec_lock.md','lock',100);
 await write('validation/svg_quality_report.json',JSON.stringify({stage:'final',summary:{errors:1},categories:{blocking:{issues:[{message:'missing title'}]}}}),200);
 result=await inspectPresentation(domain,session,{sourcePath:path+'/exports/deck.pptx'},[]);assert.match(result.project.qualityIssue,/1 项错误/);assert.match(result.repairPrompt,/missing title/);
 await write('validation/svg_quality_report.json',JSON.stringify({stage:'final',summary:{errors:0}}),200);await write('exports/deck.pptx','fixture',300);
 result=await inspectPresentation(domain,session,{sourcePath:path+'/exports/deck.pptx'},[]);assert.equal(result.project.qualityIssue,null);assert.equal(result.project.needsPptxRegeneration,false);
 await write('presentation-plan.json','{}',400);result=await inspectPresentation(domain,session,{sourcePath:path+'/exports/deck.pptx'},[]);assert.equal(result.project.needsPptxRegeneration,true);assert.match(result.project.qualityIssue,/重新完成质量检查/);
 await assert.rejects(presentationProject(f.workspace,'.deckwise-ppt/projects/..'));
 await symlink(root,join(f.workspace,'.deckwise-ppt/projects/escape'));await assert.rejects(presentationProject(f.workspace,'.deckwise-ppt/projects/escape'));
});

test('real preview starts, stages element edits, saves them, and rejects read-only writes and unsafe routes',async t=>{
 const f=await fixture(t);await writeFile(join(f.project,'svg_output/slide_01.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><text id="title" x="10" y="40">Original lesson</text></svg>');
 const controller=new domain.PptPreviewController(),requests=new PresentationRequests(controller);
 const opened=await controller.open(f.workspace,f.path);assert.match(opened.url,/127\.0\.0\.1/);
 t.after(async()=>{await controller.request(f.workspace,f.path,{route:'/api/shutdown',method:'POST',body:{}}).catch(()=>{});});
 const slides=await controller.request(f.workspace,f.path,{route:'/api/slides'});assert.equal(slides.slides[0].name,'slide_01.svg');
 const route='/api/slide/slide_01.svg/edit';
 await assert.rejects(requests.request({...f.session,mode:'chat'},f.path,{route,method:'POST',body:{element_id:'title',text:'Changed lesson'}}),/只读/);
 await assert.rejects(requests.request({...f.session,mode:'chat'},f.path,{route:'/api/shutdown',method:'POST'}),/只读/);
 await assert.rejects(controller.request(f.workspace,f.path,{route:'/api/../shutdown',method:'POST'}),/not allowed/);
 await requests.request(f.session,f.path,{route,method:'POST',body:{element_id:'title',text:'Changed lesson'}});
 assert.equal((await requests.status(f.workspace,f.path)).dirty,true);assert.match(await readFile(join(f.project,'svg_output/slide_01.svg'),'utf8'),/Original lesson/);
 await requests.request(f.session,f.path,{route:'/api/save-all',method:'POST',body:{}});
 assert.equal((await requests.status(f.workspace,f.path)).dirty,false);assert.match(await readFile(join(f.project,'svg_output/slide_01.svg'),'utf8'),/Changed lesson/);
});

test('failed save retains dirty state and pending writes settle before navigation status',async t=>{
 const f=await fixture(t);let complete,fail=false;
 const requests=new PresentationRequests({request:async(_workspace,_path,input)=>{if(input.route.endsWith('/edit'))await new Promise(resolve=>{complete=resolve;});if(fail)throw Error('write failed');return {};}});
 const edit=requests.request(f.session,f.path,{route:'/api/slide/one.svg/edit',method:'POST'});while(!complete)await new Promise(resolve=>setImmediate(resolve));let settled=false;
 const status=requests.status(f.workspace,f.path).then(value=>{settled=true;return value;});await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);complete();await edit;assert.equal((await status).dirty,true);
 fail=true;await assert.rejects(requests.request({...f.session,id:'second-session'},f.path,{route:'/api/save-all',method:'POST'}),/write failed/);assert.equal((await requests.status(f.workspace,f.path)).dirty,true);assert.equal(requests.states.size,1);
});

test('SVG preview accepts the owning project of an exported PPTX and rejects escaped or missing files',async t=>{
 const {workspace,project,path,session}=await fixture(t,'自然 课件');
 const pptx=join(project,'exports','lesson.pptx');
 await writeFile(pptx,'fixture');
 assert.equal(await previewProjectPath(workspace,path),path);
 assert.equal(await previewProjectPath(workspace,path+'/exports/lesson.pptx'),path);
 assert.equal(await previewProjectPath(workspace,pptx),path);
 assert.equal(await previewProjectPath(workspace,path.replaceAll('/','\\')),path);
 assert.equal(await previewProjectPath(workspace,(path+'/exports/lesson.pptx').replaceAll('/','\\')),path);
 assert.equal((await inspectPresentation(domain,session,{},[],path)).project.projectPath,path);
 await assert.rejects(previewProjectPath(workspace,path+'/exports/missing.pptx'));
 await symlink(import.meta.filename,join(project,'exports','escape.pptx'));
 await assert.rejects(previewProjectPath(workspace,path+'/exports/escape.pptx'),/超出/);
 await assert.rejects(previewProjectPath(workspace,path+'/exports/../lesson.pptx'));
});

test('saved courseware recovery preserves spaces and Windows paths in tool history',async t=>{
 const {project,path,session}=await fixture(t,'自然 课件');
 await writeFile(join(project,'svg_output','01.svg'),'<svg/>');
 const windowsPath=win32.join('D:/课堂 资料',path);
 const sourcePath=win32.join(windowsPath,'exports','课件 1.pptx');
 const cases=[
  [{sourcePath},[]],
  [{},[{role:'toolResult',text:JSON.stringify({prepared:true,planPath:win32.join(windowsPath,'presentation-plan.json')})}]],
  [{},[{calls:[{arguments:{path:win32.join(windowsPath,'svg_output','01.svg')}}]}]],
 ];
 for(const [task,entries] of cases){
  const found=await inspectPresentation(domain,session,task,entries);
  assert.equal(found.path,path);
  assert.equal(found.project.hasSvg,true);
 }
});

test('workspace file creation resolves paths under the volume root',async t=>{
 const {workspace}=await fixture(t);
 const volume=parse(workspace).root,target=join(workspace,'课件 材料.md');
 assert.equal(await domain.resolveRealPathForCreateWithinRoot(volume,relative(volume,target)),target);
 assert.equal(await domain.resolveRealPathForCreateWithinRoot(workspace,'../课件 材料.md'),null);
});

test('only an explicitly registered Quick project can pass the lockless final preview gate',async t=>{
 const {project,path,session}=await fixture(t);
 await writeFile(join(project,'svg_output','01.svg'),'<svg/>');
 await writeFile(join(project,'notes','total.md'),'one');
 const inspect=async()=> (await inspectPresentation(domain,session,{},[{text:path}])).project.qualityIssue;
 for (const profile of [undefined,'quick']){
   await writeFile(join(project,'presentation-plan.json'),JSON.stringify({version:1,profile,pages:[{pageNumber:1}]}));
   await writeFile(join(project,'validation','svg_quality_report.json'),JSON.stringify({stage:'final',summary:{errors:0}}));
   if(profile)assert.equal(await inspect(),null);
   else assert.match(await inspect(),/设计规范/);
 }
 await writeFile(join(project,'validation','svg_quality_report.json'),JSON.stringify({stage:'final',summary:{errors:1}}));
 assert.match(await inspect(),/1 项错误/);
});
