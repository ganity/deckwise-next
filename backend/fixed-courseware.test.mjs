import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedCourseware} from './fixed-courseware.mjs';

test('fixed build confirms the pinned snapshot and recovers the original team publication',async()=>{
  const session={id:'lesson',mode:'agent',projectPath:'/workspace'},projectId='native-deck';
  const snapshot={snapshotId:'snapshot-1',projectId},teamProjectId='ad2889e4-50f0-459c-a80c-750688e0d052';
  const build={buildId:'build-1',directory:'/build'};
  const project={teachingRevision:9,source:{sha256:'test-source'}};
  let intent;
  const calls=[];
  const dispatch=fixedCourseware({
    outputDirectory:'/out',sessionOf:async()=>session,assertIdle:async()=>{},
    getState:async()=>({narration:{withSaved:async(_,__,run)=>run({project})}}),
    auth:{getCoursewarePrincipal:()=>({key:'account',assertCurrent(){}}),coursewareMedia:{
      async uploadAndPublishFixedBuild(_,__,___,____,channel,signal,id){calls.push([channel,id]);assert.equal(signal.aborted,false);throw Error('connection closed');},
      async queryFixedBuildPublication(selection,_,id){calls.push([selection.channel,id]);},
    }},
    core:{async call(name,args){
      if(name==='courseware.task.get')return {task:{}};
      assert.equal(args.principalKey,'account');
      if(name==='courseware.fixedShare.prepare')intent={intentId:'published-attempt',receiptAware:args.receiptAware,state:'unknown',selection:args.selection};
      if(name==='courseware.fixedShare.complete'){assert.equal(args.intentId,intent.intentId);intent={...intent,state:'bound'};}
      return {intent};
    }},
    domain:{async buildNativePlayback(input){
      if(!input.reviewedWarningCodes.length){
        input.rememberSnapshot(snapshot);
        throw Object.assign(Error('review required'),{code:'CONTENT_REVIEW_REQUIRED',diagnostics:[{code:'EFFECT',severity:'warning'}]});
      }
      assert.deepEqual(input.snapshot,snapshot);
      assert.deepEqual(input.reviewedWarningCodes,['EFFECT']);
      return {snapshot,build};
    },async openCoursewareBuildUpload(){return {manifestHash:'manifest-1'};}},
  });
  const act=(action,args={})=>dispatch({sessionId:session.id,action,...args});
  const review=await act('build',{teachingRevision:9,sourceSha256:'test-source'});
  await assert.rejects(act('approve',{id:review.id,codes:['UNRELATED']}),/确认全部/);
  const ready=await act('approve',{id:review.id,codes:['EFFECT']});
  assert.equal(ready.snapshotId,snapshot.snapshotId);
  await assert.rejects(act('share',{id:ready.id,teamProjectId,channel:'formal'}),/查询原记录/);
  assert.equal((await act('share-status')).intent.state,'unknown');
  assert.equal((await act('share-recover',{intentId:intent.intentId})).intent.state,'bound');
  assert.deepEqual(calls,[['formal','published-attempt'],['formal','published-attempt']]);
});
