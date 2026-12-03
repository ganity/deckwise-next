import {authenticated} from '../fixtures/desktop-auth.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {startServer} from '../backend/server.mjs';
import {root} from '../backend/core.mjs';
process.env.DECKWISE_NEXT_MODEL_MODE='faux';
const directory=await mkdtemp(join(root,'.tools/results/sort-desktop-'));let app=await startServer({port:8795,directory}),child;
app.agents.auth.setState(authenticated);
try{
 const post=async(path,data)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;};
 const {project}=await post('/api/project/create',{name:'排序项目'});
 await post('/api/session/create',{title:'Task A',projectPath:project.path,conversationOnly:true});
 await post('/api/session/create',{title:'Task B',projectPath:project.path,conversationOnly:true});
 await post('/api/session/sort',{sort:'name'});await app.close();app=await startServer({port:8795,directory});
 app.agents.auth.setState(authenticated);
 child=spawn('xvfb-run',['-a',process.execPath,'scripts/nsh.mjs','test','NativeSortRestart.test.tsx','--target','linux'],{cwd:root,stdio:'inherit'});
 const [code]=await once(child,'exit');assert.equal(code,0,'native sort restart failed');console.log('PASS: restarted host restores task order in native desktop');
}finally{if(child?.exitCode===null)child.kill('SIGTERM');await app.close();}
