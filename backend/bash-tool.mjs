import {randomUUID} from 'node:crypto';

export const DEFAULT_BASH_TIMEOUT_MS=60_000;
export const MAX_BASH_TIMEOUT_MS=21_600_000;

/** Reuse the original Host's shell, approvals, bounded output and process-tree cancellation. */
export async function runBash(core,sessionId,{command,timeoutMs=DEFAULT_BASH_TIMEOUT_MS},signal){
 if(typeof command!=='string'||!command.trim()||command.length>65536)throw Error('Bash 命令无效');
 if(!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>MAX_BASH_TIMEOUT_MS)throw Error('Bash 超时必须为 1000–21600000 毫秒');
 if(signal?.aborted)throw Error('命令已取消');
 const {session}=await core.call('session.get',{id:sessionId,messageLimit:1});
 if(session?.mode!=='agent'||!session.projectPath)throw Error('命令执行需要有工作区的 Agent 会话');
 const {effective}=await core.call('commandShells.list');
 if(!effective?.available)throw Error('当前系统没有可用命令行');
 if(signal?.aborted)throw Error('命令已取消');
 const toolCallId=randomUUID();let aborted=false;
 const abort=()=>{aborted=true;void core.call('tools.abort',{sessionId,toolCallId}).catch(()=>{});};
 signal?.addEventListener('abort',abort,{once:true});
 try{
  const result=await core.call('tools.execute',{sessionId,toolCallId,toolName:'Bash',mode:'agent',args:{command},expectedCommandShellId:effective.id,expectedCommandShellDialect:effective.dialect,timeoutMs});
  // Close the small race between dispatch and Host cancellation registration.
  if(aborted)throw Error('命令已取消，请检查实际文件，勿盲目重放');
  return result;
 }finally{signal?.removeEventListener('abort',abort);core.emit?.('shell-finished',{sessionId,toolCallId});}
}
