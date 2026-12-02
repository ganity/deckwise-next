import { randomUUID } from 'node:crypto';

// A plugin call waits for the native window to perform the clipboard operation.
export class ClipboardBridge {
  pending = new Map();
  constructor(timeoutMs=15000){this.timeoutMs=timeoutMs;}
  request(operation,text){
    const id=randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('原生剪贴板未响应'));},this.timeoutMs);
      this.pending.set(id,{id,operation,text,resolve,reject,timer,claimed:false});
    });
  }
  take(){
    const item=[...this.pending.values()].find(entry=>!entry.claimed);
    if(!item)return null;
    item.claimed=true;
    return {id:item.id,operation:item.operation,...(item.operation==='write'?{text:item.text}:{})};
  }
  complete(id,value,error){
    const item=this.pending.get(id);if(!item||!item.claimed)return false;
    this.pending.delete(id);clearTimeout(item.timer);
    if(error)item.reject(Error(String(error)));
    else if(item.operation==='read'&&typeof value!=='string')item.reject(Error('剪贴板返回值无效'));
    else item.resolve(item.operation==='read'?value:undefined);
    return true;
  }
  close(){for(const item of this.pending.values()){clearTimeout(item.timer);item.reject(Error('剪贴板服务已关闭'));}this.pending.clear();}
}
