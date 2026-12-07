import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {pickLocalPaths} from './file-picker.mjs';
import {startServer} from './server.mjs';
import {mkdtemp,mkdir,readFile,realpath,rename,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('native pickers preserve Unicode paths and distinguish cancel from an unavailable picker',async()=>{
 const paths=['/tmp/课程 一','/tmp/课\n程 二'];
 const mock=exe=>async (command,args)=>{
  assert.equal(command,exe);
  if(exe==='powershell.exe'){
   const script=Buffer.from(args.at(-1),'base64').toString('utf16le');
   assert.match(script,/\.Multiselect = \$false/);
  }else assert.match(args.at(-1),/app\.chooseFile/);
  return {stdout:JSON.stringify(paths)+'\n'};
 };
 assert.deepEqual(await pickLocalPaths({multiple:false},'darwin',mock('/usr/bin/osascript')),paths);
 assert.deepEqual(await pickLocalPaths({multiple:false},'win32',mock('powershell.exe')),paths);
 assert.deepEqual(await pickLocalPaths({folders:true,multiple:false},'linux',async (command,args)=>{
  assert.equal(command,'zenity');assert.ok(args.includes('--directory'));assert.ok(!args.includes('--multiple'));
  throw Object.assign(Error('canceled'),{code:1});
 }),[]);
 await assert.rejects(pickLocalPaths({},'linux',async()=>{throw Object.assign(Error('missing'),{code:'ENOENT'});}),/missing/);
});

test('Windows shell dialogs use the active DeckWise popup as owner',async()=>{
 for(const folders of [true,false]){
  const paths=folders?['C:\\课件','D:\\素材']:[];
  const result=await pickLocalPaths({folders,multiple:true},'win32',async(command,args)=>{
   assert.equal(command,'powershell.exe');
   const script=Buffer.from(args.at(-1),'base64').toString('utf16le');
   assert.match(script,/FindWindowEx\(IntPtr.Zero, main, "NshWindow", "DeckWise Next"\)/);
   assert.match(script,/while \(!IsWindowVisible\(main\)\)/);
   assert.match(script,/GetForegroundWindow\(\)/);
   assert.match(script,/foregroundProcess == mainProcess/);
   assert.match(script,/GetLastActivePopup\(main\)/);
   assert.match(script,/IsWindowEnabled\(window\)/);
   assert.match(script,/\$dialog\.ShowDialog\(\$owner\)/);
   if(folders)assert.match(script,/MessageBox\]::Show\(\$owner,/);
   return {stdout:JSON.stringify(paths)};
  });
  assert.deepEqual(result,paths);
 }
});

test('Windows PowerShell can compile the file picker owner',{skip:process.platform!=='win32'},async()=>{
 const result=await pickLocalPaths({},'win32',async(command,args,options)=>{
  const script=Buffer.from(args.at(-1),'base64').toString('utf16le');
  const ownerLookup='$owner = [DeckWisePickerOwner]::Find()';
  assert.ok(script.includes(ownerLookup));
  const nonInteractive=script.replace(ownerLookup,`return '[]'\n${ownerLookup}`);
  const encoded=Buffer.from(nonInteractive,'utf16le').toString('base64');
  const stdout=execFileSync(command,[...args.slice(0,-1),encoded],{...options,encoding:'utf8',timeout:15000});
  return {stdout};
 });
 assert.deepEqual(result,[]);
});

test('Windows does not open a second system picker while one is active',async()=>{
 let finish;
 const first=pickLocalPaths({},'win32',()=>new Promise(resolve=>{finish=resolve;}));
 try{
  await assert.rejects(pickLocalPaths({folders:true},'win32',async()=>({stdout:'[]'})),/选择器已打开/);
 }finally{
  finish({stdout:'[]'});
  await first;
 }
 assert.deepEqual(await pickLocalPaths({folders:true},'win32',async()=>({stdout:'[]'})),[]);
});

test('only folders selected by the native picker remain accessible after restart',async t=>{
 const temporary=await mkdtemp(join(tmpdir(),'deckwise-folders-'));
 const directory=join(temporary,'app-data'),folder=join(temporary,'外部 课程');
 await mkdir(folder,{recursive:true});
 let finish;
 let app=await startServer({port:0,directory,pickFolders:options=>{
  assert.deepEqual(options,{folders:true,multiple:true});
  return new Promise(resolve=>{finish=resolve;});
 }});
 t.after(async()=>{try{await app.close();}finally{await rm(temporary,{recursive:true,force:true});}});
 const post=async(path,body)=>{
  const response=await fetch(app.url+'/api/project/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  return {status:response.status,body:await response.json()};
 };
 assert.equal((await post('open',{path:folder})).status,400);
 const {body:job}=await post('pick-folders/start',{multiple:true});
 assert.deepEqual(await post('pick-folders/status',job),{status:200,body:{pending:true}});
 finish([folder]);
 const path=await realpath(folder);
 let completion;
 do{completion=await post('pick-folders/status',job);}while(completion.body.pending);
 assert.deepEqual(completion,{status:200,body:{folders:[path]}});
 assert.equal((await post('create',{source:'local',name:'外部项目',folders:[path]})).status,200);
 const opened=await post('open',{path});
 assert.equal(opened.status,200,JSON.stringify(opened.body));
 const sibling=join(temporary,'其他项目');await mkdir(sibling);
 const escape=join(path,'链接');
 await symlink(sibling,escape,process.platform==='win32'?'junction':'dir');
 assert.equal((await post('open',{path:escape})).status,400);
 await app.close();
 const grants=join(directory,'selected-project-roots.json');
 assert.deepEqual(JSON.parse(await readFile(grants,'utf8')),[path]);
 await writeFile(grants,JSON.stringify([path+'/']));
 app=await startServer({port:0,directory});
 const reopened=await post('open',{path});
 assert.equal(reopened.status,200,JSON.stringify(reopened.body));
 assert.equal((await post('open',{path:temporary})).status,400);
 const sessionResponse=await fetch(app.url+'/api/session/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectPath:path,conversationOnly:true})});
 const session=await sessionResponse.json();assert.equal(sessionResponse.status,200,JSON.stringify(session));
 assert.ok(await app.agents.get(session.session.id),'chat reopens in the external workspace');
 const unselected=join(temporary,'克隆目标');await mkdir(unselected);
 await app.close();app=await startServer({port:0,directory,pickFolders:async()=>[unselected]});
 assert.equal((await post('pick-folders',{cloneParent:true})).status,200);
 assert.equal((await post('open',{path:unselected})).status,400);
 // Removing the sidebar entry must also work while the selected drive is offline.
 const moved=join(temporary,'已移动');await rename(path,moved);
 const removed=await fetch(app.url+'/api/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({method:'projects.remove',params:{path:path+'/'}})});
 assert.equal(removed.status,200,await removed.text());
 await rename(moved,path);
 assert.equal((await post('open',{path})).status,400);
 await app.close();app=await startServer({port:0,directory});
 assert.equal((await post('open',{path})).status,400);

});

test('an unreadable grant record does not stop startup or grant access to external paths',async t=>{
 const temporary=await mkdtemp(join(tmpdir(),'deckwise-grants-')),directory=join(temporary,'data'),folder=join(temporary,'外部');
 await mkdir(directory);await mkdir(folder);
 await writeFile(join(directory,'selected-project-roots.json'),'["/unfinished');
 let app;t.after(async()=>{await app?.close();await rm(temporary,{recursive:true,force:true});});
 app=await startServer({port:0,directory,pickFolders:async()=>[folder]});
 const post=(route,body)=>fetch(app.url+'/api/project/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await post('open',{path:folder})).status,400);
 assert.equal((await post('pick-folders',{})).status,200);
 assert.equal((await post('open',{path:folder})).status,200);
});
