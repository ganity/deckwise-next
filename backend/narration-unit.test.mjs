import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from './node_modules/@napi-rs/canvas/index.js';
import {generateNativeNarration} from './domain.mjs';

for (const [subject, term, speech, accepted] of [
  ['数学', 'cm', '这段长一厘米。', true],
  ['数学', 'cm', '这段长一米。', false],
  ['数学', 'm', '这段长一厘米。', false],
  ['数学', 'm', '这段长一米。', true],
  ['English', 'cm', '这段长一厘米。', false],
  ['英语', 'Hello', '你好。', false],
]) test(`literal narration vocabulary: ${subject}, ${term}, ${speech}`, async()=>{
  const objectId='3da9cfb1-f488-44c3-a8d9-c2381c4415af';
  const project={schemaVersion:'deckwise-courseware/1',projectId:'units',taskType:'import',title:'长度单位',
    educationContext:{schoolStage:'小学',subject},source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
    pages:[{pageId:'page',actions:[],locked:false,reviewState:'review'}]};
  const capture=()=>({editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:term,
    evidence:{width:640,height:360,notes:'',objects:[{objectId,kind:'text',text:term,bbox:[10,10,100,50]}]},
    view:{viewId:'view',pageId:'page',project:structuredClone(project),teaching:{pageType:'slide'}}});
  const output=value=>({text:JSON.stringify(value)});let writes=0;
  const result=await generateNativeNarration({sessionId:'session',selected:[1],instruction:'根据当前页面完整讲解',
    model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
    teaching:{native:async(operation,args)=>{
      if(operation==='narration-context')return {value:capture()};
      if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
      assert.equal(operation,'write');writes++;project.pages[0].actions=args.actions;project.teachingRevision='after';
      return {value:{pageId:'page',project:structuredClone(project)}};
    }},
    completeVision:async({data})=>output(JSON.parse(data).reviewKind==='narration_semantics'?{issues:[]}:
      {summary:term,issues:[],objects:[{objectId,role:'单位',aliases:[term],text:term,teachingTarget:true}]}),
    complete:async({system,messages})=>{
      if (!JSON.parse(messages[0].content).requestedPageNumbers) assert.match(system, /attention\.requestedHighlight/);
      return output(JSON.parse(messages[0].content).requestedPageNumbers?
      {goal:'认识单位',pages:[{pageNumber:1,purpose:'认识单位',bridge:'观察',focus:'单位',mustMention:[term]}]}:
      {blocks:[{type:'speech',text:speech}]});},persist:async()=>{},
  });
  assert.equal(writes,Number(accepted),JSON.stringify(result.failures));
  assert.equal(result.saved,accepted);
  if(!accepted)assert.match(result.failures[0].error,/Missing exact spoken teaching expressions/);
});
