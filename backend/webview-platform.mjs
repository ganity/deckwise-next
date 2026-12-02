import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execute=promisify(execFile);
// WebKit aborts its GTK parent when bubblewrap cannot create its sandbox.
// Probe before mounting a WebView; never disable the production sandbox.
export async function probeWebviewSandbox(run=execute){
 if(process.platform!=='linux')return {available:true};
 try{await run('bwrap',['--unshare-user','--unshare-pid','--ro-bind','/','/','--proc','/proc','/usr/bin/true'],{timeout:5000,maxBuffer:16384});return {available:true};}
 catch(error){return {available:false,reason:'系统限制阻止了 WebKit 沙箱启动，已避免创建会导致桌面退出的内嵌浏览器。请使用系统浏览器编辑课件。',detail:String(error.stderr??error.message).trim().slice(0,500)};}
}
