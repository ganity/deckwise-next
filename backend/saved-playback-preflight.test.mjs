import test from 'node:test';
import assert from 'node:assert/strict';
import {CoursewareSavedMedia} from './domain.mjs';

for (const stale of [false, true]) test(`an ${stale ? 'outdated' : 'unfinished'} assessment does not hide a body page playback defect`, async () => {
 const sha256='a'.repeat(64);
 const pages=[
  {pageId:'body',locked:false,reviewState:'ready',actions:[
   {id:'speech',type:'speech',text:'Observe the shape.',durationMs:1200,audioAssetId:'audio',
    visualCues:[{id:'cue',atMs:0,endMs:600,effect:{type:'element_animation',elementId:'shape',effect:'fadeIn'}}]},
  ]},
  {pageId:'quiz',locked:false,reviewState:'ready',actions:[]},
 ];
 const project={schemaVersion:'deckwise-courseware/1',projectId:'lesson',taskType:'plain',title:'Shapes',
  source:{sha256,revision:sha256},teachingRevision:'teaching',pages};
 const ir={schemaVersion:'slide-ir/1',pages:[
  {id:'slide-1',width:960,height:540,elements:[{id:'art',type:'shape',sourceShapeId:'2',left:0,top:0,width:40,height:40}]},
  {id:'slide-2',width:960,height:540,elements:[]},
 ]};
 const context={project,assessmentPageIds:['quiz'],savedObjects:{pages:[
  {pageId:'body',objects:[{objectId:'shape',sourceShapeId:'2'}]},
  {pageId:'quiz',objects:[]},
 ]}};
 const scene={id:'quiz',actions:[{id:'question',type:'speech',text:'Which shape?',audioId:'old-voice',audioUrl:'/old-voice'}]};
 const classroom=stale?{scenes:[scene],audioManifest:[{sceneId:'quiz',actionId:'question',audioId:'old-voice',url:'/old-voice'}]}:null;
 const seed={project,sourceRevision:stale?'old-source':sha256,currentSourceRevision:sha256,classroom,ir};
 const before=structuredClone({project,seed});
 const host={call:async method=>{
  if(method==='courseware.classroom.source')return seed;
  assert.equal(method,'courseware.project.context');
  return context;
 }};
 const media=new CoursewareSavedMedia();
 const result=await media.playbackPreflight({host,project,check:async()=>{}},'session',
  {pages,media:[],identity:{pages:[{pageId:'body',objects:[{logicalId:'shape',sourceShapeId:'2'}]},{pageId:'quiz',objects:[]}]}});
 assert.equal(result.ready,false);
 assert.deepEqual(result.issues.map(({code,pageNumber})=>[code,pageNumber]),[
  ['NATIVE_SPEECH_ANIMATION_MISSING',1],
 ]);
 assert.deepEqual({project,seed},before);
 if (!stale) {
  seed.classroom={scenes:[{id:'body',metadata:{nativePageId:'body',nativeTeachingRevision:'teaching',nativeTeachingSyncPending:true,nativeCueRepairPending:true,nativeTeachingSyncReason:'invalid focus'}}]};
  const retry=await media.playbackPreflight({host,project,check:async()=>{}},'session',
   {pages,media:[],identity:{pages:[{pageId:'body',objects:[{logicalId:'shape',sourceShapeId:'2'}]},{pageId:'quiz',objects:[]}]}});
  assert.equal(retry.ready,false);
  assert.ok(retry.issues.some(i=>i.code==='NATIVE_CUE_REPAIR_REQUIRED' && i.pageNumber===1 && i.message==='invalid focus'));
 }

});
