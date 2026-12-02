import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { startServer } from '../backend/server.mjs';
import { root } from '../backend/core.mjs';

// Both children and data belong to this independent project. No Cargo/rustup.
// Never attach to a stale NSH development server from an earlier prototype.
const probe=createServer();
const uiPort=Number(process.env.DECKWISE_NEXT_UI_PORT??8792);
if(!Number.isInteger(uiPort)||uiPort<1024||uiPort>65535)throw Error('DECKWISE_NEXT_UI_PORT 必须为 1024–65535');
await new Promise((resolve,reject)=>{
 probe.once('error',error=>reject(new Error(`NSH UI 端口 ${uiPort} 不可用；可用 DECKWISE_NEXT_UI_PORT 指定空闲端口 (${error.code})`)));
 probe.listen(uiPort,'127.0.0.1',()=>probe.close(resolve));
});
const app=await startServer({port:8795});
console.log(`DeckWise business Host: ${app.url}`);
const target=process.argv.includes('--web')?'web':process.platform==='win32'?'windows':process.platform==='darwin'?'macos':'linux';
const ui=spawn(process.execPath,['scripts/nsh.mjs','run','--target',target,'--port',String(uiPort)],{cwd:root,stdio:'inherit',detached:process.platform!=='win32'});
let closing;
const close=()=>closing??=(async()=>{
 if(ui.exitCode===null){try{if(process.platform==='win32')ui.kill('SIGTERM');else process.kill(-ui.pid,'SIGTERM');}catch(error){if(error.code!=='ESRCH')throw error;}}
 await app.close();
})();
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void close());
try{const [code]=await once(ui,'exit');process.exitCode=code??0;}
finally{await close();}
