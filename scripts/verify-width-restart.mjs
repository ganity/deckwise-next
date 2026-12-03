import {authenticated} from '../fixtures/desktop-auth.mjs';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {startServer} from '../backend/server.mjs';
import {root} from '../backend/core.mjs';
process.env.DECKWISE_NEXT_MODEL_MODE='faux';
const directory=await mkdtemp(join(root,'.tools/results/width-desktop-'));let app=await startServer({port:8795,directory}),child;
app.agents.auth.setState(authenticated);
async function run(test){child=spawn('xvfb-run',['-a',process.execPath,'scripts/nsh.mjs','test',test,'--target','linux'],{cwd:root,stdio:'inherit'});const [code]=await once(child,'exit');assert.equal(code,0,test+' failed');}
try{
 const post=async(path,data)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;};
 const {project}=await post('/api/project/create',{name:'宽度项目'});await post('/api/session/create',{title:'宽度任务',projectPath:project.path,conversationOnly:true});
 await run('NativeWidthSave.test.tsx');const before=await(await fetch(app.url+'/api/bootstrap')).json();assert.ok(before.workPanelWidth>360,JSON.stringify(before.workPanelWidth));
 await app.close();app=await startServer({port:8795,directory});app.agents.auth.setState(authenticated);assert.equal((await(await fetch(app.url+'/api/bootstrap')).json()).workPanelWidth,before.workPanelWidth);
 await run('NativeWidthRestore.test.tsx');
 execFileSync('python3',['scripts/verify-width-images.py',String(before.workPanelWidth)],{cwd:root,stdio:'inherit'});
}finally{if(child?.exitCode===null)child.kill('SIGTERM');await app.close();}
