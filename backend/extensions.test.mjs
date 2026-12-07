import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';import {dirname,join} from 'node:path';import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';import {startServer} from './server.mjs';import {root} from './core.mjs';
import {Plugins} from './plugins.mjs';
import {ClipboardBridge} from './clipboard-bridge.mjs';
test('local Skill import can wait for either native picker without holding the HTTP request',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'deckwise-skill-picker-'));
 let finish;
 const pick=()=>new Promise(resolve=>{finish=resolve;});
 const app=await startServer({port:0,directory,pickFiles:pick,pickFolders:pick});
 t.after(async()=>{try{await app.close();}finally{await rm(directory,{recursive:true,force:true});}});
 const post=async (suffix,body)=>{
  const response=await fetch(app.url+'/api/skills/local'+suffix,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal(response.status,200);
  return response.json();
 };
 for(const action of ['import','import-folder']){
  const job=await post('/import/start',{action,level:'global'});
  assert.deepEqual(await post('/import/status',job),{pending:true});
  finish([]);
  assert.deepEqual(await post('/import/status',job),{canceled:true});
 }
});

test('local Skill import and reveal use the selected registered project',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/native-skill-import-'));
 const downloads=await mkdtemp(join(tmpdir(),'deckwise-skill-'));t.after(()=>rm(downloads,{recursive:true,force:true}));
 const skillPath=join(downloads,'lesson.md');
 await writeFile(skillPath,'---\nname: Lesson Steps\ndescription: Import test\n---\n\nTeacher instructions.\n');
 let picked=[skillPath],revealed;
 const app=await startServer({port:0,directory,pickFiles:async options=>{assert.equal(options.multiple,false);return picked;},openFile:async path=>{revealed=path;}});
 t.after(()=>app.close());
 const {project}=await app.core.call('projects.create',{path:directory});
 const post=async (action,details={},suffix='')=>{
  const response=await fetch(app.url+'/api/skills/local'+suffix,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,level:'project',projectPath:project.path,...details})});
  return {status:response.status,body:await response.json()};
 };
 const job=await post('import',{},'/import/start');assert.equal(job.status,200,JSON.stringify(job.body));
 let imported;
 for(let attempt=0;attempt<100;attempt++){
  imported=await post('import',job.body,'/import/status');
  if(!imported.body.pending)break;
  await delay(20);
 }
 assert.equal(imported.status,200,JSON.stringify(imported.body));
 const {skill}=imported.body;assert.equal(skill.id,'lesson-steps');assert.equal(skill.level,'project');
 assert.equal((await post('reveal',{id:skill.id})).status,200);assert.equal(revealed,dirname(skill.path));
 assert.equal((await post('reveal',{id:'missing'})).status,400);
 assert.equal((await post('import',{projectPath:join(directory,'unregistered')})).status,400);
 picked=[];assert.deepEqual((await post('import')).body,{canceled:true});
});
test('plugin tools and commands respect project activation scope',async()=>{
 const plugins=new Plugins({},root);plugins.scopes.set('scoped',{mode:'projects',projects:['/projects/one']});plugins.scopes.set('global',{mode:'global',projects:[]});plugins.scopes.set('pi.browser',{mode:'projects',projects:['/projects/two']});
 plugins.runtime.getTools=()=>[{pluginId:'scoped',fullName:'scoped_tool'},{pluginId:'global',fullName:'global_tool'},{pluginId:'pi.browser',fullName:'browser_tool'}];
 let ran=0;plugins.runtime.getCommands=()=>[{pluginId:'scoped',id:'scoped.command',run:async()=>{ran++;}},{pluginId:'global',id:'global.command',run:async()=>{}}];
 assert.deepEqual(plugins.tools('/projects/one/sub').map(tool=>tool.fullName),['scoped_tool','global_tool']);
 assert.deepEqual(plugins.tools('/projects/two').map(tool=>tool.fullName),['global_tool','browser_tool']);assert.deepEqual(plugins.tools(null).map(tool=>tool.fullName),['global_tool']);
 assert.deepEqual(plugins.state([],'/projects/two').commands.map(command=>command.id),['global.command']);await assert.rejects(plugins.command('scoped.command','/projects/two'),/不存在或已停用/);await plugins.command('scoped.command','/projects/one/sub');assert.equal(ran,1);assert.equal(plugins.workspace,'/projects/one/sub');
});
test('concurrent plugin refreshes retain their own workspace scope',async()=>{
 const records=[{id:'scoped',enabled:false,scope:{mode:'projects',projects:['/projects/one']}}];
 const plugins=new Plugins({call:async()=>{await delay(20);return {plugins:records};}},root);
 plugins.runtime.getCommands=()=>[{pluginId:'scoped',id:'scoped.command',run:async()=>{}}];
 plugins.workspace='/projects/one';const one=plugins.refresh(false);
 plugins.workspace='/projects/two';const two=plugins.refresh(false);
 assert.deepEqual((await one).commands.map(command=>command.id),['scoped.command']);assert.deepEqual((await two).commands,[]);await plugins.close();
});
test('a refresh after disabling a plugin does not reuse an older snapshot',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/plugin-refresh-')),pluginPath=join(directory,'plugin');await mkdir(pluginPath);
 await writeFile(join(pluginPath,'manifest.json'),JSON.stringify({schemaVersion:1,id:'test.refresh',name:'Refresh test',version:'0.1.0',main:'main.cjs',permissions:[]}));
 await writeFile(join(pluginPath,'main.cjs'),"module.exports.onLoad=async()=>{await pi.commands.register({id:'test.refresh.run',title:'Run',run:async()=>{}})};");
 let enabled=true,release;const gate=new Promise(resolve=>{release=resolve;});let listed;const started=new Promise(resolve=>{listed=resolve;});let calls=0;
 const core={call:async method=>{if(method!=='plugins.list')return {grantedPermissions:[]};const snapshot=enabled;calls++;if(calls===1){listed();await gate;}return {plugins:[{id:'test.refresh',enabled:snapshot,path:pluginPath,scope:{mode:'global',projects:[]}}]};}};
 const plugins=new Plugins(core,directory);t.after(()=>plugins.close());const first=plugins.refresh(false);await started;enabled=false;const second=plugins.refresh(false);release();
 assert.equal((await first).plugins[0].loaded,true);const latest=await second;assert.equal(latest.plugins[0].loaded,false);assert.equal(latest.commands.length,0);assert.equal(calls,2);
});
test('real plugin process registers and executes a scoped command',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/plugin-command-')),pluginPath=join(directory,'plugin');await mkdir(pluginPath);
 await writeFile(join(pluginPath,'manifest.json'),JSON.stringify({schemaVersion:1,id:'test.command',name:'Command test',version:'0.1.0',main:'main.cjs',permissions:['notify']}));
 await writeFile(join(pluginPath,'main.cjs'),"module.exports.onLoad=async()=>{await pi.commands.register({id:'test.command.run',title:'Run test',run:async()=>{await pi.ui.showToast('fixture ran');}});await pi.commands.register({id:'test.command.notify',title:'Notify',run:async()=>{await pi.ui.notify({title:'Result',body:'Details'});}})};");
 const record={id:'test.command',enabled:true,path:pluginPath,scope:{mode:'projects',projects:[directory]}},core={call:async method=>method==='plugins.list'?{plugins:[record]}:{grantedPermissions:['notify']}},plugins=new Plugins(core,directory);t.after(()=>plugins.close());
 const loaded=await plugins.refresh();assert.equal(loaded.plugins[0].runtimeError,null);assert.ok(plugins.state([],directory).commands.some(command=>command.id==='test.command.run'));assert.equal(plugins.state([],null).commands.length,0);
 await assert.rejects(plugins.command('test.command.run',null),/不存在或已停用/);const result=await plugins.command('test.command.run',directory);assert.ok(result.events.some(event=>event.type==='toast'&&event.message==='fixture ran'));
 const notification=await plugins.command('test.command.notify',directory);assert.ok(notification.events.some(event=>event.type==='toast'&&event.message==='Result: Details'));
});
test('plugin external links use the system opener and retain URL validation',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/plugin-external-')),pluginPath=join(directory,'plugin');await mkdir(pluginPath);
 await writeFile(join(pluginPath,'manifest.json'),JSON.stringify({schemaVersion:1,id:'test.external',name:'External test',version:'0.1.0',main:'main.cjs',permissions:['shell.openExternal']}));
 await writeFile(join(pluginPath,'main.cjs'),"module.exports.onLoad=async()=>{await pi.commands.register({id:'test.external.open',title:'Open',run:async()=>pi.shell.openExternal('https://example.com/path')});await pi.commands.register({id:'test.external.bad',title:'Bad',run:async()=>pi.shell.openExternal('file:///etc/passwd')})};");
 const record={id:'test.external',enabled:true,path:pluginPath,scope:{mode:'global',projects:[]}},core={call:async method=>method==='plugins.list'?{plugins:[record]}:{grantedPermissions:['shell.openExternal']}},opened=[];
 const plugins=new Plugins(core,directory,async url=>{opened.push(url);});t.after(()=>plugins.close());
 const loaded=await plugins.refresh();assert.equal(loaded.plugins[0].runtimeError,null);
 await plugins.command('test.external.open',null);assert.deepEqual(opened,['https://example.com/path']);
 await assert.rejects(plugins.command('test.external.bad',null));assert.equal(opened.length,1);
});
test('refresh before a plugin command preserves events emitted while loading',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/plugin-load-event-')),pluginPath=join(directory,'plugin');await mkdir(pluginPath);
 await writeFile(join(pluginPath,'manifest.json'),JSON.stringify({schemaVersion:1,id:'test.load',name:'Load test',version:'0.1.0',main:'main.cjs',permissions:[]}));
 await writeFile(join(pluginPath,'main.cjs'),"module.exports.onLoad=async()=>{await pi.ui.showToast('loaded');await pi.commands.register({id:'test.load.run',title:'Run',run:async()=>{}})};");
 const record={id:'test.load',enabled:true,path:pluginPath,scope:{mode:'global',projects:[]}},core={call:async method=>method==='plugins.list'?{plugins:[record]}:{grantedPermissions:[]}},plugins=new Plugins(core,directory);t.after(()=>plugins.close());
 await plugins.refresh(false);const result=await plugins.command('test.load.run',null);
 assert.ok(result.events.some(event=>event.type==='toast'&&event.message==='loaded'));assert.deepEqual(plugins.state().events,[]);
});
test('authorized plugin clipboard calls wait for native results',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/plugin-clipboard-')),pluginPath=join(directory,'plugin');await mkdir(pluginPath);
 await writeFile(join(pluginPath,'manifest.json'),JSON.stringify({schemaVersion:1,id:'test.clipboard',name:'Clipboard test',version:'0.1.0',main:'main.cjs',permissions:['clipboard.read','clipboard.write']}));
 await writeFile(join(pluginPath,'main.cjs'),"module.exports.onLoad=async()=>{await pi.commands.register({id:'test.clipboard.run',title:'Run',run:async()=>{const text=await pi.clipboard.readText();await pi.clipboard.writeText(text+'!');const history=await pi.clipboard.getHistory();await pi.ui.showToast(history[0].text)}})};");
 const record={id:'test.clipboard',enabled:true,path:pluginPath,scope:{mode:'global',projects:[]}},core={call:async method=>method==='plugins.list'?{plugins:[record]}:{grantedPermissions:['clipboard.read','clipboard.write']}},clipboard=new ClipboardBridge(2000),plugins=new Plugins(core,directory,undefined,clipboard);t.after(async()=>{clipboard.close();await plugins.close();});
 const loaded=await plugins.refresh();assert.equal(loaded.plugins[0].runtimeError,null);const command=plugins.command('test.clipboard.run',null);
 const take=async()=>{for(let i=0;i<100;i++){const item=clipboard.take();if(item)return item;await delay(10);}throw Error('missing clipboard request');};
 const read=await take();assert.equal(read.operation,'read');clipboard.complete(read.id,'hello');const write=await take();assert.equal(write.operation,'write');assert.equal(write.text,'hello!');clipboard.complete(write.id);const result=await command;assert.ok(result.events.some(event=>event.message==='hello!'));
});
test('pasted image reaches a real plugin clipboard history through Host IPC',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/plugin-image-history-')),pluginPath=join(directory,'plugin');await mkdir(pluginPath);
 await writeFile(join(pluginPath,'manifest.json'),JSON.stringify({schemaVersion:1,id:'test.imagehistory',name:'Image history test',version:'0.1.0',main:'main.cjs',permissions:['clipboard.read']}));
 await writeFile(join(pluginPath,'main.cjs'),"module.exports.onLoad=async()=>{await pi.commands.register({id:'test.imagehistory.run',title:'Read history',run:async()=>{const e=(await pi.clipboard.getHistory())[0];await pi.ui.showToast(JSON.stringify({type:e?.type,format:e?.format,width:e?.width,height:e?.height,typed:e?.data instanceof Uint8Array,bytes:Array.from(e?.data?.slice(0,8)||[])}))}})};");
 const app=await startServer({port:0,directory});t.after(()=>app.close());
 await app.core.call('plugins.installFromPath',{path:pluginPath,enable:true});await app.core.call('plugins.grantPermissions',{id:'test.imagehistory',permissions:['clipboard.read']});
 const {session}=await app.core.call('session.create',{projectPath:directory,mode:'agent'});
 const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;};
 const bytes=await readFile(new URL('../assets/deckwise-mark-dark.png',import.meta.url));
 await post('/api/composer/paste',{sessionId:session.id,files:[{name:'screenshot',mimeType:'image/png',data:bytes.toString('base64')}]});
 const result=await post('/api/plugins',{action:'command',id:'test.imagehistory.run'});const event=result.events.find(e=>e.type==='toast');assert.ok(event);
 const image=JSON.parse(event.message);assert.equal(image.type,'image');assert.equal(image.format,'png');assert.equal(image.typed,true);assert.ok(image.width>0&&image.height>0);assert.deepEqual(image.bytes,[137,80,78,71,13,10,26,10]);
});
test('host delivers an event from a real plugin process to the event poll',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/plugin-event-host-')),pluginPath=join(directory,'plugin');await mkdir(pluginPath);
 await writeFile(join(pluginPath,'manifest.json'),JSON.stringify({schemaVersion:1,id:'test.hostevent',name:'Host event test',version:'0.1.0',main:'main.cjs',permissions:[]}));
 await writeFile(join(pluginPath,'main.cjs'),"module.exports.onLoad=async()=>{setTimeout(()=>void pi.ui.showToast('background event'),300)};");
 const app=await startServer({port:0,directory});t.after(()=>app.close());
 await app.core.call('plugins.installFromPath',{path:pluginPath,enable:true});
 const response=await fetch(app.url+'/api/plugins',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'list'})});assert.equal(response.status,200);
 let events=[];for(let i=0;i<100&&!events.length;i++){await delay(20);events=(await (await fetch(app.url+'/api/plugin-events')).json()).events;}
 assert.ok(events.some(event=>event.type==='toast'&&event.message==='background event'));assert.deepEqual((await (await fetch(app.url+'/api/plugin-events')).json()).events,[]);
});
test('MCP runs in its selected workspace, discovers tools, and refuses disabled servers',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/native-mcp-'));const app=await startServer({port:0,directory});t.after(()=>app.close());
 const script=join(directory,'mcp-fixture.mjs');await writeFile(script,`import{createInterface}from'node:readline';createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;let result=m.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'local-test',version:'1'}}:m.method==='tools/list'?{tools:[{name:'workspace',description:'read cwd',inputSchema:{type:'object',properties:{},additionalProperties:false}}]}:{content:[{type:'text',text:process.cwd()}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
 const {project}=await app.core.call('projects.create',{path:directory});
 const {session}=await app.core.call('session.create',{projectPath:project.path,mode:'agent'});
 await app.core.call('courseware.task.set',{sessionId:session.id,taskType:'plain',educationContext:{}});
 await app.core.call('mcp.upsert',{server:{id:'local-test',label:'local',transport:'stdio',command:process.execPath,args:[script],level:'global',enabled:true}});
 const state=await app.agents.get(session.id);const tools=state.registry.snapshot().tools().filter(row=>row.tool.name.startsWith('mcp_'));assert.equal(tools.length,1);
 const result=await state.mcp.callTool(tools[0].tool.name,{},directory);assert.equal(result.content[0].text,directory);
 await app.core.call('mcp.setEnabled',{id:'local-test',enabled:false});await state.refreshExtensions();assert.equal(state.registry.snapshot().tools().filter(row=>row.tool.name.startsWith('mcp_')).length,0);
 await assert.rejects(()=>state.mcp.callTool(tools[0].tool.name,{},directory),/unknown|not active/);
});
test('ask policy blocks a write until one explicit approval, and abort never dispatches it',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/native-permissions-'));const app=await startServer({port:0,directory});t.after(()=>app.close());
 const {session}=await app.core.call('session.create',{projectPath:directory,mode:'agent',permissionMode:'ask'});
 await app.core.call('session.configure',{id:session.id,mode:'agent',permissionMode:'ask'});
 let dispatched=false;const operation=app.agents.permissions.authorize(session.id,'Write',{path:'x.md'}).then(()=>{dispatched=true;});
 for(let i=0;i<50&&!app.agents.permissions.list(session.id).length;i++)await delay(10);
 assert.equal(dispatched,false);const [pending]=app.agents.permissions.list(session.id);assert.ok(pending);
 app.agents.permissions.resolve(session.id,pending.requestId,'allow-once');await operation;assert.equal(dispatched,true);
 const denied=app.agents.permissions.authorize(session.id,'Write',{path:'y.md'});const rejected=assert.rejects(denied,/取消/);
 for(let i=0;i<50&&!app.agents.permissions.list(session.id).length;i++)await delay(10);app.agents.permissions.abort(session.id);await rejected;
});

test('project Skills and MCP are visible only in their owning workspace',async t=>{
 process.env.DECKWISE_NEXT_MODEL_MODE='faux';t.after(()=>delete process.env.DECKWISE_NEXT_MODEL_MODE);
 const directory=await mkdtemp(join(root,'.tools/results/native-scope-'));const app=await startServer({port:0,directory});t.after(()=>app.close());
 const one=await mkdtemp(join(directory,'project-one-')),two=await mkdtemp(join(directory,'project-two-'));
 const script=join(directory,'scope-mcp.mjs');await writeFile(script,`import{createInterface}from'node:readline';createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;const result=m.method==='initialize'?{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'scope',version:'1'}}:m.method==='tools/list'?{tools:[{name:'scope',description:'project only',inputSchema:{type:'object',properties:{}}}]}:{content:[{type:'text',text:process.cwd()}]};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
 for(const path of [one,two])await app.core.call('projects.create',{path});
 const{skill}=await app.core.call('skills.create',{skill:{name:'Scoped guide',description:'workspace one',body:'scope-one-evidence',enabled:true,level:'project',projectPath:one}});
 await app.core.call('mcp.upsert',{server:{id:'scope-only',label:'scope',transport:'stdio',command:process.execPath,args:[script],level:'project',projectPath:one,enabled:true}});
 const create=async path=>{const{session}=await app.core.call('session.create',{projectPath:path,mode:'agent'});await app.core.call('courseware.task.set',{sessionId:session.id,taskType:'plain',educationContext:{}});return app.agents.get(session.id);};
 const a=await create(one),b=await create(two);assert.equal(a.registry.snapshot().tools().filter(row=>row.tool.name.startsWith('mcp_')).length,1);assert.equal(b.registry.snapshot().tools().filter(row=>row.tool.name.startsWith('mcp_')).length,0);
 const post=async input=>{const response=await fetch(app.url+'/api/composer/skills',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});return {status:response.status,body:await response.json()};};
 const listA=await post({projectPath:one,sessionId:a.session.id}),listB=await post({projectPath:two,sessionId:b.session.id});assert.ok(listA.body.skills.some(item=>item.id===skill.id));assert.ok(!listB.body.skills.some(item=>item.id===skill.id));assert.equal((await post({projectPath:two,sessionId:a.session.id})).status,400);
 const activeA=await app.core.call('skills.active',{projectPath:one}),activeB=await app.core.call('skills.active',{projectPath:two});assert.ok(activeA.skills.some(item=>item.id===skill.id));assert.ok(!activeB.skills.some(item=>item.id===skill.id));
 const submitted=await app.agents.submit(a.session.id,{text:`/${skill.id} 按该指南处理`,attachments:[],requestId:'skill-prompt-1'});await (await a.harness.submission(submitted.submissionId,context)).wait(context);
 assert.ok((await a.conversation.context(context)).messages.some(message=>message.role==='user'&&typeof message.content==='string'&&message.content.includes(`Call the \`Skill\` tool with id ${JSON.stringify(skill.id)}`)));
 assert.ok((await app.agents.state(a.session.id)).entries.some(entry=>entry.role==='user'&&entry.text===`/${skill.id} 按该指南处理`));
 const tool=a.registry.snapshot().tools().find(row=>row.tool.name==='Skill').tool;
 const result=await tool.execute({id:skill.id});assert.match(JSON.stringify(result),/scope-one-evidence/);
 const other=b.registry.snapshot().tools().find(row=>row.tool.name==='Skill').tool;await assert.rejects(()=>other.execute({id:skill.id}),/未启用或不在本项目/);
});

test('plugin panels and docked views serve the same scoped plugin bridge and close when disabled',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/plugin-panels-')),path=join(directory,'plugin');await mkdir(path);
 const id='test.panels',permissions=['ui.panel','ui.view'];
 await writeFile(join(path,'manifest.json'),JSON.stringify({
  schemaVersion:1,id,name:'Panel test',version:'0.1.0',main:'main.cjs',permissions,
  ui:{panel:'index.html'},contributes:{views:[{id:'hello',title:'Hello view',entry:'index.html'}]},
 }));
 await writeFile(join(path,'index.html'),'<!doctype html><title>Hello plugin</title>');
 await writeFile(join(path,'main.cjs'),`
 module.exports.onLoad=()=>pi.commands.register({id:'test.panels.open',title:'Open panel',run:()=>pi.ui.openPanel()});
 module.exports.onPanelInvoke=async(channel,payload)=>({channel,text:payload.text,workspace:(await pi.workspace.get())?.path});
 `);
 const record={id,path,enabled:true,scope:{mode:'projects',projects:[directory]}};
 const plugins=new Plugins({call:async method=>method==='plugins.list'?{plugins:[record]}:{grantedPermissions:permissions}},directory);
 t.after(()=>plugins.close());
 const {plugins:[installed]}=await plugins.refresh();assert.equal(installed.runtimeError,null);
 assert.deepEqual(plugins.views(null),[]);
 assert.equal(plugins.views(directory)[0].title,'Hello view');
 await assert.rejects(plugins.openView(id,'hello',null),/未启用/);
 const view=await plugins.openView(id,'hello',directory);
 const {events}=await plugins.command('test.panels.open',directory);
 const work=events.find(event=>event.type==='panel');assert.ok(work?.url);
 await plugins.bind('another-session',join(directory,'other'));
 for(const panel of [view,work]){
  const page=await fetch(panel.url);
  assert.equal(page.status,200);
  assert.match(page.headers.get('content-security-policy'),/connect-src 'self'/);
  assert.match(await page.text(),/pluginBridge/);
  const endpoint=new URL('__deckwise_plugin_bridge__',panel.url);
  const invoke=origin=>fetch(endpoint,{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({channel:'fixture.echo',payload:{text:'你好'}})});
  assert.equal((await invoke('https://incorrect.invalid')).status,403);
  assert.deepEqual(await (await invoke(endpoint.origin)).json(),{value:{channel:'fixture.echo',text:'你好',workspace:directory}});
 }
 const stream=await fetch(new URL('__deckwise_plugin_events__',view.url));
 assert.match(stream.headers.get('content-type'),/event-stream/);
 const reader=stream.body.getReader();
 await reader.read();plugins.updateAppearance({theme:'dark',language:'zh-CN'});
 assert.match(Buffer.from((await reader.read()).value).toString(),/event: appearance:changed\ndata: .*"base":"dark"/);
 await reader.cancel();
 record.enabled=false;
 const state=await plugins.refresh();
 assert.equal(state.plugins[0].loaded,false);
 assert.ok(state.events.some(e=>e.type==='panel-closed'&&e.url===view.url));
 await assert.rejects(fetch(view.url));
});
