import {run} from 'process';

// The GTK host can have its own AppArmor profile; Node's result is not its permission.
export async function nativeWebviewSandboxAvailable() {
 try {
  const result=await run('/usr/bin/bwrap',['--unshare-user','--unshare-pid','--ro-bind','/','/','--proc','/proc','/usr/bin/true'],{timeoutMs:5000});
  return result.code===0;
 } catch {
  return false;
 }
}
