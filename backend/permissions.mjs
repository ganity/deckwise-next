import { randomUUID } from 'node:crypto';

// Matches the original pending-permissions.ts policy; enforce it without a UI.
export const PERMISSION_TIMEOUT_MS = 120_000;
/** Unsafe tools never resume after restart; their unanswered approvals expire with them. */
export class Permissions {
  pending = new Map();
  grants = new Set();
  constructor(core) {
    this.core=core;
    this.hostNotification=message=>{
      if(message.method!=='permissions.request')return;
      const item=message.params;if(!item?.requestId||!item.sessionId)return;
      const receivedAt=Date.now(),expiresAt=receivedAt+PERMISSION_TIMEOUT_MS;
      const timer=setTimeout(()=>this.expire(item.requestId),PERMISSION_TIMEOUT_MS);timer.unref?.();
      this.pending.set(item.requestId,{...item,args:item.argsPreview??{},native:true,receivedAt,expiresAt,timer});
    };
    this.shellFinished=({sessionId,toolCallId})=>{for(const [id,item] of this.pending)if(item.native&&item.sessionId===sessionId&&item.toolCallId===toolCallId){clearTimeout(item.timer);this.pending.delete(id);}};
    core?.on?.('notification',this.hostNotification);core?.on?.('shell-finished',this.shellFinished);
  }
  dispose(){this.abort();this.core?.off?.('notification',this.hostNotification);this.core?.off?.('shell-finished',this.shellFinished);}
  denyNative(item){void this.core.call('permissions.resolve',{requestId:item.requestId,decision:'deny'}).catch(()=>{});}
  async authorize(sessionId,toolName,args,readOnly=false,planSafeActions) {
    const {decision,risk}=await this.core.call('permissions.evaluate',{sessionId,toolName,args,declaredRisk:readOnly?'low':'medium',planSafeActions});
    if(decision==='deny')throw new Error('当前会话权限禁止此工具');
    if(decision==='allow-once'||decision==='allow-session')return;
    if(this.grants.has(sessionId+':'+toolName))return;
    await this.requestApproval(sessionId,toolName,args,risk??(readOnly?'low':'medium'));
    const {session}=await this.core.call('session.get',{id:sessionId,messageLimit:1});
    if(!readOnly&&session?.mode!=='agent')throw new Error('批准后会话权限已改变');
  }
  async requestApproval(sessionId,toolName,args,risk,once=false) {
    const requestId=randomUUID(),receivedAt=Date.now(),expiresAt=receivedAt+PERMISSION_TIMEOUT_MS;
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>this.expire(requestId),PERMISSION_TIMEOUT_MS);timer.unref?.();
      this.pending.set(requestId,{requestId,sessionId,toolName,args,risk,once,receivedAt,expiresAt,timer,resolve,reject});
    });
  }
  expire(requestId) {
    const item=this.pending.get(requestId);if(!item)return;
    clearTimeout(item.timer);this.pending.delete(requestId);if(item.native)this.denyNative(item);else item.reject(new Error('权限请求已超时，工具未执行'));
  }
  list(sessionId) {return [...this.pending.values()].filter(p=>p.sessionId===sessionId).map(({requestId,toolName,args,risk,once,receivedAt,expiresAt})=>({requestId,toolName,args,risk,once,receivedAt,expiresAt}));}
  resolve(sessionId,requestId,decision) {
    const item=this.pending.get(requestId);
    if(!item||item.sessionId!==sessionId)throw new Error('审批已失效');
    if(!['allow-once','allow-session','deny'].includes(decision))throw new Error('审批选项无效');
    if(item.once&&decision==='allow-session')throw new Error('此操作只能授权本次');
    if(Date.now()>=item.expiresAt){this.expire(requestId);throw new Error('审批已失效');}
    if(item.native){
      if(item.resolving)throw new Error('审批正在处理');item.resolving=true;
      return this.core.call('permissions.resolve',{requestId,decision}).then(()=>{clearTimeout(item.timer);this.pending.delete(requestId);return {resolved:true};}).finally(()=>{item.resolving=false;});
    }
    clearTimeout(item.timer);this.pending.delete(requestId);
    if(decision==='allow-session')this.grants.add(sessionId+':'+item.toolName);
    if(decision==='deny')item.reject(new Error('用户拒绝执行工具'));else item.resolve();
    return {resolved:true};
  }
  abort(sessionId) {for(const [id,item] of this.pending)if(!sessionId||item.sessionId===sessionId){clearTimeout(item.timer);this.pending.delete(id);if(item.native)this.denyNative(item);else item.reject(new Error('审批已取消，工具未执行'));}}
}
