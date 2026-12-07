import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {root} from './core.mjs';
import {startServer} from './server.mjs';

test('browser plugin mounts its guest and isolates agent tools by session', {skip:!process.env.DECKWISE_TEST_CLASSROOM_BROWSER}, async t=>{
  const directory=await mkdtemp(join(root,'.tools/results/plugin-browser-'));
  const workspace=join(directory,'workspace');await mkdir(workspace);
  await writeFile(join(workspace,'page.html'),`<!doctype html><title>Browser fixture</title><input id="term" aria-label="Search"><button id="submit" onclick="document.querySelector('output').textContent=document.querySelector('input').value; console.log('submitted')">Go</button><output></output>`);
  await writeFile(join(workspace,'slide.svg'),'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400"><rect x="0" y="0" width="800" height="400" fill="red"/></svg>');
  const app=await startServer({port:0,directory});
  t.after(()=>app.close());
  const {project}=await app.core.call('projects.create',{path:workspace});
  const [first,second]=await Promise.all([1,2].map(()=>app.core.call('session.create',{projectPath:project.path,mode:'agent'}).then(result=>result.session)));
  const post=async(path,input)=>{
    const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;
  };
  const browserPlugin={pluginId:'pi.browser',viewId:'browser'};
  const panel=async sessionId=>post('/api/plugin-views',{action:'open',sessionId,...browserPlugin});
  const a=await panel(first.id),b=await panel(second.id);
  const shell=await chromium.launch({executablePath:process.env.DECKWISE_TEST_BROWSER_EXECUTABLE??'/usr/bin/google-chrome',headless:true,chromiumSandbox:true});
  t.after(()=>shell.close());
  const view=await shell.newPage();await view.goto(a.url);
  const invoke=(channel,payload={})=>view.evaluate(([channel,payload])=>window.pluginBridge.invoke(channel,payload),[channel,payload]);
  const svg=await invoke('browser.screenshot',{path:'slide.svg'});
  assert.equal(svg.mimeType,'image/png');assert.equal(Buffer.from(svg.data,'base64').readUInt32BE(16),1920);
  const state=await invoke('browser.navigate',{path:'page.html'});
  assert.equal(state.title,'Browser fixture');
  await view.locator('#guest img[src^="data:image/jpeg"]').waitFor({timeout:10000});
  const snapshot=await invoke('browser.snapshot');assert.match(JSON.stringify(snapshot),/Search/);
  await invoke('browser.fill',{selector:'#term',text:'browser tool'});
  assert.equal(await invoke('browser.evaluate',{expression:'document.querySelector("input").value'}),'browser tool');
  await invoke('browser.click',{selector:'#submit'});
  assert.match(JSON.stringify(await invoke('browser.evaluate',{expression:'document.querySelector("output").textContent'})),/browser tool/);
  assert.match(JSON.stringify(await invoke('browser.console')),/submitted/);
  const shot=await invoke('browser.screenshot');assert.equal(shot.mimeType,'image/jpeg');assert.ok(shot.data.length>100);
  const other=await shell.newPage();await other.goto(b.url);
  assert.equal(await other.evaluate(()=>window.pluginBridge.invoke('browser.getState')),null);
  const plugin=app.agents.plugins;
  const tool=plugin.tools(project.path).find(tool=>tool.pluginId==='pi.browser');assert.ok(tool);
  await plugin.runTool(tool,{action:'navigate',path:'page.html'},{sessionId:second.id,mode:'agent'},project.path);
  assert.equal((await other.evaluate(()=>window.pluginBridge.invoke('browser.getState'))).title,'Browser fixture');
  assert.ok((await (await fetch(app.url+'/api/plugin-events')).json()).events.some(event=>event.type==='view'&&event.sessionId===second.id));
  await post('/api/plugin-panel/close',{pluginId:'pi.browser',url:a.url});
  const reopened=await panel(first.id);await view.goto(reopened.url);
  assert.equal(await invoke('browser.getState'),null);
});

test('a plugin panel can read a real dropped file through its single-file grant',{skip:!process.env.DECKWISE_TEST_CLASSROOM_BROWSER},async t=>{
  const directory=await mkdtemp(join(root,'.tools/results/plugin-drops-'));
  const source=join(directory,'source.txt'),plugin=join(directory,'plugin');await mkdir(plugin);
  await writeFile(source,'learning material');
  await writeFile(join(plugin,'manifest.json'),JSON.stringify({schemaVersion:1,id:'test.drop',name:'Drop test',version:'0.1.0',main:'main.mjs',permissions:['fs.read','ui.view'],contributes:{views:[{id:'drop',title:'Drop',entry:'index.html'}]}}));
  await writeFile(join(plugin,'main.mjs'),'export function onLoad(){}');
  await writeFile(join(plugin,'index.html'),`<!doctype html><main style="height:100vh">Drop</main><script>
    window.addEventListener('dragover',event=>event.preventDefault());
    window.addEventListener('drop',async event=>{try {
      const path=pluginBridge.getDroppedFilePath(event.dataTransfer.files[0]);
      const {grantId}=await pluginBridge.invoke('fs.registerDropped',{path});
      const {bytes}=await pluginBridge.invoke('fs.readRange',{path,grantId,byteOffset:0,length:17});
      window.result=new TextDecoder().decode(bytes);
    }catch(error){window.result=error.message;}});
  </script>`);
  const app=await startServer({port:0,directory});t.after(()=>app.close());
  await app.core.call('plugins.installFromPath',{path:plugin,enable:true});
  await app.core.call('plugins.grantPermissions',{id:'test.drop',permissions:['fs.read','ui.view']});
  const {session}=await app.core.call('session.create',{projectPath:directory,mode:'agent'});
  const response=await fetch(app.url+'/api/plugin-views',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'open',sessionId:session.id,pluginId:'test.drop',viewId:'drop'})});
  const panel=await response.json();assert.equal(response.status,200,JSON.stringify(panel));
  const browser=await chromium.launch({executablePath:process.env.DECKWISE_TEST_BROWSER_EXECUTABLE??'/usr/bin/google-chrome',headless:true,chromiumSandbox:true});t.after(()=>browser.close());
  const view=await browser.newPage();await view.goto(panel.url);
  const cdp=await view.context().newCDPSession(view);
  const data={items:[],files:[source],dragOperationsMask:1};
  for(const type of ['dragEnter','dragOver','drop'])await cdp.send('Input.dispatchDragEvent',{type,x:40,y:40,data});
  await view.waitForFunction(()=>window.result!==undefined,null,{timeout:10000});
  assert.equal(await view.evaluate(()=>window.result),'learning material');
  const denied=await view.evaluate(path=>window.pluginBridge.invoke('fs.registerDropped',{path}).then(()=>false,()=>true),source);
  assert.equal(denied,true);
});

test('browser discovery includes Windows Edge and per-user macOS Chrome installations',async()=>{
  const {browserExecutables}=await import('./plugin-browser.mjs');
  const windows=browserExecutables('win32',{'ProgramFiles(x86)':'C:\\Apps x86',LOCALAPPDATA:'D:\\用户'});
  assert.ok(windows.includes('C:\\Apps x86\\Microsoft\\Edge\\Application\\msedge.exe'));
  assert.ok(windows.includes('D:\\用户\\Google\\Chrome\\Application\\chrome.exe'));
  const mac=browserExecutables('darwin',{},'/Users/老师');
  assert.ok(mac.includes('/Users/老师/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'));
  assert.ok(mac.includes('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'));
});
