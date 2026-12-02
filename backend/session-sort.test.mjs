import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {startServer} from './server.mjs';
import {root} from './core.mjs';

test('bootstrap reports the active workspace after changing projects and restarting',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/workspace-restore-'));let app=await startServer({port:0,directory});
 const post=async(path,value)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(value)});assert.equal(response.status,200);return response.json();};
 const bootstrap=async()=>await(await fetch(app.url+'/api/bootstrap')).json();
 try{
  const first=(await post('/api/project/create',{name:'第一个'})).project;
  const second=(await post('/api/project/create',{name:'第二个'})).project;
  assert.equal((await bootstrap()).workspace.path,second.path);
  await post('/api/rpc',{method:'workspace.set',params:{path:first.path}});
  assert.equal((await bootstrap()).workspace.path,first.path);
  const created=await post('/api/session/create',{projectPath:second.path,conversationOnly:true,activateWorkspace:false});
  assert.equal(created.session.projectPath,second.path);assert.equal((await bootstrap()).workspace.path,first.path);
  await app.close();app=await startServer({port:0,directory});
  assert.equal((await bootstrap()).workspace.path,first.path);
  await post('/api/rpc',{method:'workspace.clear',params:{}});assert.equal((await bootstrap()).workspace,null);
 }finally{await app.close();}
},120000);

test('task sort survives host restart and rejects invalid preferences',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/sort-preference-'));let app=await startServer({port:0,directory});
 try{
  const bootstrap=async()=>await(await fetch(app.url+'/api/bootstrap')).json();
  const save=sort=>fetch(app.url+'/api/session/sort',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sort})});
  assert.equal((await bootstrap()).sessionSort,'recent');assert.equal((await save('name')).status,200);assert.equal((await save('invalid')).status,400);
  const width=value=>fetch(app.url+'/api/work-panel/width',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({width:value})});
  assert.equal((await width(731)).status,200);assert.equal((await width(-1)).status,400);
  await app.close();app=await startServer({port:0,directory});const restored=await bootstrap();assert.equal(restored.sessionSort,'name');assert.equal(restored.workPanelWidth,731);
 }finally{await app.close();}
},120000);

test('session pin and archive preferences survive restart and concurrent updates',async()=>{
 const directory=await mkdtemp(join(root,'.tools/results/sidebar-preference-'));let app=await startServer({port:0,directory});
 const post=async(path,value)=>fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(value)});
 try{
  const project=(await (await post('/api/project/create',{name:'侧栏'})).json()).project;
  const session=(await (await post('/api/session/create',{projectPath:project.path,title:'任务'})).json()).session;
  const updates=await Promise.all([post('/api/session/sidebar',{id:session.id,key:'pinned',value:true}),post('/api/session/sidebar',{id:session.id,key:'archived',value:true}),post('/api/session/sidebar',{key:'showArchived',value:true}),post('/api/session/sidebar',{projectPath:project.path,key:'collapsed',value:true}),post('/api/session/sidebar',{projectPath:project.path,key:'pinned',value:true}),post('/api/session/sidebar',{projectPath:project.path,key:'name',value:'  课程项目  '}),post('/api/session/sidebar',{projectPath:project.path,key:'archived',value:true})]);
  assert.deepEqual(updates.map(response=>response.status),[200,200,200,200,200,200,200]);
  assert.equal((await post('/api/session/sidebar',{projectPath:project.path,key:'name',value:' '.repeat(2)})).status,400);
  assert.equal((await post('/api/session/sidebar',{projectPath:project.path,key:'name',value:'名'.repeat(81)})).status,400);
  assert.equal((await post('/api/session/sidebar',{projectPath:'/missing',key:'collapsed',value:true})).status,400);
  assert.equal((await post('/api/session/sidebar',{id:'missing',key:'pinned',value:true})).status,400);
  assert.equal((await post('/api/session/sidebar',{id:session.id,key:'pinned',value:'yes'})).status,400);
  await app.close();app=await startServer({port:0,directory});
  const {sessionSidebar,projects}=await (await fetch(app.url+'/api/bootstrap')).json();assert.equal(projects.find(item=>item.path===project.path).name,'课程项目');
  assert.deepEqual(sessionSidebar.sessions[session.id],{pinned:true,archived:true});assert.equal(sessionSidebar.showArchived,true);assert.equal(sessionSidebar.projects[project.path].collapsed,true);assert.equal(sessionSidebar.projects[project.path].pinned,true);assert.equal(sessionSidebar.projects[project.path].archived,true);
  assert.equal((await post('/api/session/sidebar',{id:session.id,key:'archived',value:false})).status,200);
  assert.equal((await (await fetch(app.url+'/api/bootstrap')).json()).sessionSidebar.sessions[session.id].archived,false);
 }finally{await app.close();}
},120000);
