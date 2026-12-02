import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from './node_modules/@napi-rs/canvas/index.js';
import {generateNativeNarration} from './domain.mjs';

for(const taskType of ['plain','scene','import'])for(const mode of ['repaired','persistent','preserved'])test(`uncertain narration is repaired against evidence without unbounded retries: ${taskType}/${mode}`,async()=>{
 const persistent=mode==='persistent',preserved=mode==='preserved';
 const id='3da9cfb1-f488-44c3-a8d9-c2381c4415af';
 const project={schemaVersion:'deckwise-courseware/1',projectId:'uncertain',taskType,title:'长方形',source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',pages:[{pageId:'page',actions:[],locked:false,reviewState:'review'}]};
 const capture=()=>({editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:'长方形有四条边',
  evidence:{width:640,height:360,notes:'',objects:[{objectId:id,kind:'text',text:'长方形有四条边',bbox:[10,10,100,50]}]},
  view:{viewId:'view',pageId:'page',project:structuredClone(project),teaching:{pageType:'slide'}}});
 const output=value=>({text:JSON.stringify(value)});let writes=0,reviews=0,generations=0;
 if(preserved)project.pages[0].actions=[{id:'original',type:'speech',text:'刚才我们数过边了。'}];
 const result=await generateNativeNarration({sessionId:'s',selected:[1],instruction:'根据画面重新生成讲解。',model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  repairRequiredTeaching:preserved,
  teaching:{native:async(operation,args)=>{
   if(operation==='narration-context')return {value:capture()};
   if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
   assert.equal(operation,'write');writes++;project.pages[0].actions=args.actions;project.teachingRevision='after';return {value:{pageId:'page',project:structuredClone(project)}};
  }},
  completeVision:async({data})=>{
   const input=JSON.parse(data);
   if(input.reviewKind==='narration_semantics'){
    reviews++;
    if(persistent||reviews===1)return output({issues:[{blockIndex:0,kind:'uncertain',message:'上一页是否已经数过边无法从本页证据确定；删除这个承接断言，直接讲解本页可见的四条边。'}]});
    assert.equal(input.blocks[0].text,'请看，长方形有四条边。');return output({issues:[]});
   }
   return output({summary:'本页标明长方形有四条边，未提供上一页教学进度。',issues:[],objects:[{objectId:id,role:'边数',aliases:['四条边'],text:'长方形有四条边',teachingTarget:true}]});
  },
  complete:async({messages})=>{
   const input=JSON.parse(messages[0].content);
   if(input.requestedPageNumbers)return output({goal:'认识长方形',pages:[{pageNumber:1,purpose:'认识四条边',bridge:'观察',focus:'边数'}]});
   if(generations)assert.match(input.repair.error,/删除这个承接断言/);
   generations++;if(preserved)return output({focuses:[]});return output({blocks:[{type:'speech',text:generations===1?'刚才我们数过边了。':'请看，长方形有四条边。'}]});
  },persist:async()=>{},
 });
 assert.equal(result.saved,mode==='repaired',JSON.stringify(result.failures));assert.equal(writes,Number(mode==='repaired'));
 assert.equal(generations,persistent?3:preserved?1:2,JSON.stringify(result));assert.equal(reviews,persistent?3:preserved?1:2,JSON.stringify(result));
 if(mode!=='repaired')assert.equal(result.failures[0].code,'COURSEWARE_NARRATION_EVIDENCE_UNCERTAIN');
 if(preserved)assert.equal(project.pages[0].actions[0].text,'刚才我们数过边了。');
});
