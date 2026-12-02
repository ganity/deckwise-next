import test from 'node:test';
import assert from 'node:assert/strict';
import {createTeachingHandler} from './native-teaching-handler.mjs';

test('canceling a running fade candidate aborts generation and releases the saved-source operation',async()=>{
  const binding={projectId:'editor',documentId:'doc',sessionId:'binding'};
  const saved={...binding,sourcePath:'/workspace/source.pptx',path:'/workspace/revision.pptx',sha256:'a'.repeat(64)};
  const project={projectId:'project',source:{revision:'1',sha256:saved.sha256},teachingRevision:'1',pages:[{pageId:'page',locked:false}]};
  const core={call:async name=>name==='courseware.pageText'?{text:'文字'}:{project}};
  let started;const entered=new Promise(resolve=>{started=resolve;});let released=false;
  class Teaching {
    async withSaved(_session,operation,signal){try{return await operation(core,'job',saved,{...binding,page:1,editGeneration:0},'session',async()=>{});}finally{released=true;}}
    async assertCurrent(){}
  }
  const Stub=class{};
  const domain={CoursewareTeachingCoordinator:Teaching,CoursewareImageReview:Stub,CoursewareNativeFadeCoordinator:Stub,CoursewareSourceAdoption:Stub,CoursewarePortableMedia:Stub,CoursewareTtsCoordinator:Stub,CoursewareCanvasMusic:Stub,CoursewareNativeMedia:Stub,
    CoursewareNativeAudio:Stub,CoursewareOnlinePreparation:Stub,createClassroomNativeWriter:()=>()=>{},createNativeTeachingHandler:()=>()=>{},isCoursewareProject:()=>true,
    readLiveSource:async()=>Buffer.from('x'),sourceHash:()=>saved.sha256,adoptionRevision:async()=>({documentPath:saved.path,revision:'1'}),candidateHash:()=>`sha256:${'b'.repeat(64)}`,
    stagePageFadeCandidate:({signal})=>new Promise((_resolve,reject)=>{started();signal.addEventListener('abort',()=>reject(signal.reason),{once:true});})};
  const editor={status:()=>({ready:true,readOnly:false,dirty:false,saving:false}),binding:()=>binding,sourceHash:()=>saved.sha256};
  const handler=createTeachingHandler({domain,core,auth:{},agents:{sessions:new Map()},sessionId:'session',workspace:'/workspace',sourcePath:saved.sourcePath,editor,isCurrent:()=>true});
  let active=true;const pending=handler.stagePageFade(()=>active);await entered;active=false;
  await assert.rejects(pending,/候选生成已取消/);assert.equal(released,true);
});
