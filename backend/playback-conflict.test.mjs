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
