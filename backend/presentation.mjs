import {realpath,stat} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {createPptProjectInspector} from './origin/ppt-master-project.mjs';
import {within} from './core.mjs';

export async function presentationProject(workspace,path){
 if(typeof path!=='string'||!/^\.deckwise-ppt\/projects\/[^/\\]+$/.test(path)||['.','..'].includes(path.split('/').at(-1)))throw Error('课件项目路径无效');
 const base=await realpath(workspace),projects=await realpath(join(base,'.deckwise-ppt/projects')),target=await realpath(resolve(base,path));
 if(!within(base,projects)||target===projects||!within(projects,target)||!(await stat(target)).isDirectory())throw Error('课件项目超出工作区');
 return target;
}

export async function previewProjectPath(workspace,input){
 if(typeof input!=='string')throw Error('课件项目路径无效');
 const path=(isAbsolute(input)?relative(workspace,input):input).replaceAll('\\','/');
 const exported=/^(\.deckwise-ppt\/projects\/[^/\\]+)\/exports\/[^/\\]+\.pptx$/i.exec(path);
 const projectPath=exported?.[1]??path;
 const project=await presentationProject(workspace,projectPath);
 if(exported){
  const file=await realpath(join(workspace,path));
  if(!within(project,file)||!(await stat(file)).isFile())throw Error('导出文件超出课件项目');
 }
 return projectPath;
}

export async function presentationSlide(workspace,path,slide){
 if(typeof slide!=='string'||!/^[^/\\]+\.svg$/i.test(slide))throw Error('无效的课件页');
 const project=await presentationProject(workspace,path);
 const slides=await realpath(join(project,'svg_output')),file=await realpath(join(slides,slide));
 if(!within(project,slides)||!within(slides,file)||!(await stat(file)).isFile())throw Error('课件页超出项目');
}

export async function inspectPresentation(domain,session,task,entries,projectPath){
 const inspector=createPptProjectInspector({fsList:async path=>({entries:await domain.listDir(session.projectPath,path)}),fsRead:path=>domain.readWorkspaceFile(session.projectPath,path)});
 const messages=entries.map(entry=>({content:entry.text,toolArgs:entry.calls?.map(call=>call.arguments),toolResult:entry.role==='toolResult'?entry.text:undefined}));
 const path=projectPath??inspector.referencedProject(messages,task?.sourcePath);
 if(!path)return {path:null,project:null};
 try{await presentationProject(session.projectPath,path);}catch(error){if(error.code==='ENOENT')return {path,project:null};throw error;}
 const project=await inspector.inspectProject(path);
 return {path,project,repairPrompt:project.qualityIssue?inspector.pptMasterRepairPrompt(project):null};
}

/** Keep staged changes visible to the native navigation guard, including when
 * an HTTP response fails after the preview server accepted the mutation. */
export class PresentationRequests{
 states=new Map();
 constructor(controller){this.controller=controller;}
 state(workspace,path){const key=resolve(workspace,path);if(!this.states.has(key))this.states.set(key,{dirty:false,pending:Promise.resolve()});return this.states.get(key);}
 async request(session,path,input){
  await presentationProject(session.projectPath,path);
  const method=input.method??'GET';
  if(method!=='GET'&&session.mode!=='agent')throw Error('只读会话不能修改课件页面');
  const state=this.state(session.projectPath,path);
  const operation=state.pending.catch(()=>{}).then(async()=>{
   const mutation=method!=='GET'&&!['/api/save-all','/api/shutdown'].includes(input.route);
   if(mutation)state.dirty=true;
   const result=await this.controller.request(session.projectPath,path,input);
   if(result?.error)throw Error(result.error);
   if(['/api/save-all','/api/shutdown'].includes(input.route))state.dirty=false;
   return result;
  });
  state.pending=operation;return operation;
 }
 async status(workspace,path){const state=this.state(workspace,path);await state.pending.catch(()=>{});return {dirty:state.dirty};}
}
