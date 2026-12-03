import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from './node_modules/esbuild/lib/main.js';
const result=await build({entryPoints:['renderer/vendor/packages/courseware-runtime/src/conversion/lib/courseware/native-playback-preflight.ts'],bundle:true,platform:'node',format:'esm',write:false,nodePaths:['backend/node_modules','renderer/node_modules']});
const {inspectNativePlayback}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));

test('group and later child entrances report both saved speech owners without changing the source',()=>{
 const preset={version:1,class:'entr',id:10,subtype:0,verifiedSpeechMotion:true};
 const source={schemaVersion:'slide-ir/1',pages:[{id:'ir',width:960,height:540,elements:[
  {id:'child-ir',sourceShapeId:'2',sourceGroupShapeIds:['9'],type:'shape',left:0,top:0,width:40,height:40},
  {id:'other-ir',sourceShapeId:'3',sourceGroupShapeIds:['9'],type:'shape',left:50,top:0,width:40,height:40},
 ],pptxAnimation:{steps:[{id:'step',trigger:'click',items:['9','2'].map((shapeId,i)=>({id:'native-'+i,target:{shapeId},animationType:'in',startAtMs:0,durationMs:600,nativePreset:preset}))}]}}]};
 const pages=[{pageId:'p',actions:['group','child'].map((elementId,i)=>({id:'speech-'+i,type:'speech',text:'Look',durationMs:1000,audioAssetId:'audio',visualCues:[{id:'cue-'+i,atMs:0,endMs:600,effect:{type:'element_animation',elementId,effect:'fadeIn'}}]}))}];
 const identity={pages:[{pageId:'p',objects:[{logicalId:'child',sourceShapeId:'2',sourceObjectName:'Corner'},{logicalId:'other',sourceShapeId:'3'},{logicalId:'group',sourceShapeId:'9'}]}]};
 const before=structuredClone({source,pages});
 const result=inspectNativePlayback(source,'a'.repeat(64),pages,identity);
 assert.equal(result.ready,false);assert.equal(result.issues[0].code,'ANIMATION_TARGET_CONFLICT');
 assert.deepEqual(result.issues[0].animationRepair,{actionId:'speech-1',cueId:'cue-1',from:'fadeIn',to:'pulse'});
 assert.match(result.issues[0].message,/speech-0/);assert.match(result.issues[0].message,/speech-1/);assert.match(result.issues[0].message,/Corner/);assert.match(result.issues[0].message,/pulse/);
 assert.deepEqual({source,pages},before);
});

test('attention is blocked only when its target is hidden for the whole cue',()=>{
 const source={schemaVersion:'slide-ir/1',pages:[{id:'ir',width:960,height:540,elements:[
  {id:'circle',sourceShapeId:'2',sourceGroupShapeIds:['9'],type:'shape',left:0,top:0,width:40,height:40},
  {id:'label',sourceShapeId:'3',type:'text',content:'Label',left:50,top:0,width:40,height:40},
 ],pptxAnimation:{steps:[{id:'step',trigger:'click',items:[{id:'fade',target:{shapeId:'9'},animationType:'in',startAtMs:3000,durationMs:800,
  nativePreset:{version:1,class:'entr',id:10,subtype:0,verifiedSpeechMotion:true}}]}]}}]};
 const identity={pages:[{pageId:'p',objects:[{logicalId:'round',sourceShapeId:'2',sourceObjectName:'蓝色圆'},
  {logicalId:'label',sourceShapeId:'3'},{logicalId:'group',sourceShapeId:'9'}]}]};
 const focus={id:'focus',atMs:800,endMs:2800,effect:{type:'spotlight',elementId:'round'}};
 const highlight={id:'highlight',atMs:800,endMs:3000,effect:{type:'highlight',elementIds:['label','round']}};
 const fade={id:'fade',atMs:3000,endMs:3800,effect:{type:'element_animation',elementId:'group',effect:'fadeIn'}};
 const speech=(id,visualCues)=>({id,type:'speech',text:'看圆',durationMs:5000,audioAssetId:'audio',visualCues});
 const check=actions=>inspectNativePlayback(source,'a'.repeat(64),[{pageId:'p',actions}],identity);
 const bad=check([speech('first',[focus,fade,highlight])]);
 assert.equal(bad.ready,false);
 assert.deepEqual(bad.issues.map(i=>[i.code,i.pageNumber,i.actionId,i.cueId,i.objectId]),[
  ['ATTENTION_BEFORE_ENTRANCE',1,'first','focus','round'],['ATTENTION_BEFORE_ENTRANCE',1,'first','highlight','round']]);
 assert.match(bad.issues[0].message,/800.*2800.*3000/);
 assert.equal(check([speech('first',[{...focus,endMs:3001},fade])]).ready,true);
 assert.equal(check([speech('first',[fade]),speech('second',[focus])]).ready,true);
 assert.equal(check([speech('first',[focus]),speech('second',[fade])]).ready,false);
 assert.equal(check([speech('first',[{...highlight,effect:{type:'highlight',elementIds:['label']}},fade])]).ready,true);
 assert.equal(check([speech('first',[focus,{...fade,trigger:{version:1,kind:'start'}}])]).ready,true);
 assert.equal(check([speech('first',[focus,{...fade,trigger:{version:1,kind:'end'}}])]).ready,false);
 // Focusing the entire group is visible while a static sibling remains on screen.
 source.pages[0].elements[1].sourceGroupShapeIds=['9'];
 source.pages[0].pptxAnimation.steps[0].items[0].target.shapeId='2';
 const groupFocus={...focus,effect:{type:'spotlight',elementId:'group'}};
 const childFade={...fade,effect:{...fade.effect,elementId:'round'}};
 assert.equal(check([speech('first',[groupFocus,childFade])]).ready,true);

});
