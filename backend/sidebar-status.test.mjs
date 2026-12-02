import {test} from 'node:test';
import assert from 'node:assert/strict';
import {LiveDoc} from '@earendil-works/pi-durable';
import {Agents} from './agents.mjs';

test('sidebar status reads current durable runs and pending permissions for every open session',async()=>{
 const agents=new Agents({}, {}, '', ()=>{}, {});let running=true;
 const harness={snapshot:async(token,id)=>{assert.equal(token,LiveDoc);return id===1&&running?{run:{}}:undefined;}};
 agents.sessions.set('background',{conversation:{id:1},harness});
 agents.sessions.set('idle',{storage:{scanSubmissions:async()=>({items:[{id:7,type:'input',status:'done',entry:1}]})},conversation:{id:9},harness});
 agents.permissions.pending.set('approval',{sessionId:'background',requestId:'approval'});
 assert.deepEqual(await agents.sidebarStatus(),{background:{running:true,permission:true},idle:{running:false,permission:false,latest:{id:7,outcome:'completed',conversationId:9}}});
 running=false;agents.permissions.pending.clear();
 assert.deepEqual(await agents.sidebarStatus(),{background:{running:false,permission:false},idle:{running:false,permission:false,latest:{id:7,outcome:'completed',conversationId:9}}});
 assert.equal(agents.sessions.get('background').busy,false);
});
