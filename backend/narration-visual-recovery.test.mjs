import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from './node_modules/@napi-rs/canvas/index.js';
import {generateNativeNarration} from './domain.mjs';

for (const taskType of ['plain','scene','import'])
for (const mode of ['verified-text', 'no-verified-text', 'rejected-content']) {
 test(`${taskType} visual format recovery keeps only verified evidence: ${mode}`, async()=>{
  const label='3da9cfb1-f488-44c3-a8d9-c2381c4415af',picture='e54eeec1-85c7-4746-a1aa-b952af1955fa';
  const unknown='00000000-0000-4000-8000-000000000000';
  const project={schemaVersion:'deckwise-courseware/1',projectId:'import-recovery',taskType,title:'认识人民币',
   source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
   pages:[{pageId:'p1',actions:[],locked:false,reviewState:'review'}]};
  const objects=[{objectId:picture,kind:'image',text:'',bbox:[150,10,100,80]},
   ...(mode==='no-verified-text'?[]:[{objectId:label,kind:'text',text:'1元 = 10角',bbox:[10,10,120,50]}])];
  const capture=()=>({editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},
   text:'1元 = 10角',evidence:{width:640,height:360,notes:'旧备注称图中有十枚硬币。',objects},
   view:{viewId:'view',pageId:'p1',project:structuredClone(project),teaching:{pageType:'slide'}}});
  const output=value=>({text:JSON.stringify(value)});
  let observations=0,reviews=0,writes=0;
  const result=await generateNativeNarration({sessionId:'s',selected:[1],instruction:'重新生成老师讲解。',
   model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
   teaching:{native:async(operation,args)=>{
    if(operation==='narration-context')return {value:capture()};
    if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
    assert.equal(operation,'write');writes++;
    assert.ok(args.actions.every(a=>!a.attention||a.attention.objectIds.every(id=>id===label)));
    project.pages[0].actions=args.actions;project.teachingRevision='after';
    return {value:{pageId:'p1',project:structuredClone(project)}};
   }},
   completeVision:async({data})=>{
    const input=JSON.parse(data);
    if(input.reviewKind==='narration_semantics'){
     reviews++;
     assert.equal(input.notes,'','Unverified old notes must not survive the fallback');
     return output({issues:mode==='rejected-content'?[{blockIndex:0,kind:'content',message:'讲解错误，不能保存。'}]:[]});
    }
    observations++;
    return output({summary:'图中有十枚硬币。',issues:[],objects:[
     {objectId:unknown,role:'十枚硬币',text:'',aliases:['硬币'],teachingTarget:true},
    ]});
   },
   complete:async({messages})=>{
    assert.notEqual(mode,'no-verified-text','No trusted object means no narration generation');
    const input=JSON.parse(messages[0].content);
    if(input.requestedPageNumbers)return output({goal:'认识人民币单位',pages:[{pageNumber:1,purpose:'认识单位换算',bridge:'观察',focus:'一元等于十角'}]});
    assert.equal(input.evidence.notes,'');
    assert.ok(input.evidence.objects.every(o=>o.objectId===label),'Invented and unverified picture IDs must be excluded');
    return output({blocks:[{type:'speech',text:'一元等于十角。',attention:{type:'spotlight',objectIds:[label]}}]});
   },persist:async()=>{},
  });
  assert.equal(observations,2,'Visual format repair is bounded');
  assert.equal(result.saved,mode==='verified-text',JSON.stringify(result.failures));
  assert.equal(writes,Number(mode==='verified-text'));
  assert.equal(reviews>0,mode!=='no-verified-text','Recovered narration still requires an independent review');
 });
}
