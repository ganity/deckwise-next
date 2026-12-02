import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';

export class ScheduledRunner {
  running=new Map();stopped=false;
  constructor(core,agents,directory){Object.assign(this,{core,agents,directory});}
  async start(){
    const {runs}=await this.core.call('scheduled.listRuns',{limit:100});
    const {tasks}=await this.core.call('scheduled.list');
    for(const run of runs??[])if(run.status==='running'){
      const task=tasks.find(task=>task.id===run.taskId);
      if(task)void this.dispatch({...run,prompt:task.prompt,runId:run.id??run.runId}).catch(error=>this.log(error));
    }
    this.timer=setInterval(()=>void this.tick().catch(error=>this.log(error)),15000);this.timer.unref();
  }
  log(error){void appendFile(join(this.directory,'scheduled.log'),new Date().toISOString()+' '+error.message+'\n').catch(()=>{});}
  async tick(){
    if(this.stopped||this.ticking)return;this.ticking=true;
    try{const {ids}=await this.core.call('scheduled.due');for(const id of ids){if(this.stopped)break;await this.run(id,true);}}
    finally{this.ticking=false;}
  }
  async run(id,automatic=false){
    const result=await this.core.call('scheduled.run',{id,automatic});
    void this.dispatch(result).catch(error=>this.log(error));return result;
  }
  async dispatch(run){
    if(this.running.has(run.runId)||this.stopped)return;
    const operation=(async()=>{
      try{
        const state=await this.agents.get(run.sessionId);
        const receipt=await state.conversation.submit({type:'input',content:run.prompt,requestId:'scheduled-'+run.runId,whenBusy:'reject'},context);
        const settled=await receipt.wait(context);
        if(!this.stopped)await this.core.call('scheduled.finishRun',{runId:run.runId,status:settled.status==='done'?'completed':'failed',...(settled.status==='done'?{}:{errorCode:'AGENT_'+settled.status.toUpperCase()})});
      }catch(error){if(!this.stopped)await this.core.call('scheduled.finishRun',{runId:run.runId,status:'failed',errorCode:'AGENT_DISPATCH_FAILED'});throw error;}
    })();
    this.running.set(run.runId,operation);try{await operation;}finally{this.running.delete(run.runId);}
  }
  stop(){this.stopped=true;clearInterval(this.timer);}
}
