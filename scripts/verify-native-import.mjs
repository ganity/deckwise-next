import {authenticated} from '../fixtures/desktop-auth.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {startServer} from '../backend/server.mjs';
import {root} from '../backend/core.mjs';

const directory=await mkdtemp(join(root,'.tools/results/native-import-'));
const app=await startServer({port:8795,directory,pickFiles:async()=>[join(root,'fixtures/real-courseware/source.pptx')]});
app.agents.auth.setState(authenticated);
let child;
try {
 const response=await fetch(app.url+'/api/project/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'导入验证'})});
 assert.equal(response.status,200,await response.text());
 child=spawn('xvfb-run',['-a',process.execPath,'scripts/nsh.mjs','test','NativeImportLive.test.tsx','--target','linux'],{cwd:root,stdio:'inherit',env:{...process.env,GDK_BACKEND:'x11',DECKWISE_NEXT_MODEL_MODE:'faux'}});
 const [code]=await once(child,'exit');assert.equal(code,0,'native import test failed');
 console.log('PASS: native home, task creation, selected real PPTX, import and embedded editor');
} finally {if(child?.exitCode===null)child.kill('SIGTERM');await app.close();}
