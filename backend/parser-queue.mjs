// Host has one parser for all sessions. Hold its slot until the owning job is released.
export class ParserQueue {
  busy=false; waiting=[]; jobs=new Set();
  async start(call,params) {
    await this.acquire();
    let returned=false;
    try {
      const result=await call('courseware.parseStart',params);
      returned=true;
      if (!result?.jobId || typeof result.jobId!=='string') throw Error('解析任务未返回有效标识');
      this.jobs.add(result.jobId);return result;
    } catch(error) {
      // A timed-out request may have started in Host; never admit another parse until recovery.
      if (!returned && !String(error.message).includes('超时')) this.releaseSlot();
      throw error;
    }
  }
  async release(call,params) {
    const result=await call('courseware.parseRelease',params);
    if(this.jobs.delete(params.jobId))this.releaseSlot();
    return result;
  }
  acquire() {
    if(!this.busy){this.busy=true;return Promise.resolve();}
    return new Promise((resolve,reject)=>{
      const item={resolve,reject};item.timer=setTimeout(()=>{this.waiting=this.waiting.filter(value=>value!==item);reject(Error('课件解析仍在进行，请稍后重试'));},120000);
      this.waiting.push(item);
    });
  }
  releaseSlot(){const next=this.waiting.shift();if(next){clearTimeout(next.timer);next.resolve();}else this.busy=false;}
  close(){for(const item of this.waiting){clearTimeout(item.timer);item.reject(Error('业务内核已关闭'));}this.waiting=[];}
}
