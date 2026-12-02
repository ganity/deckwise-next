import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from './node_modules/@napi-rs/canvas/index.js';
import {CoursewareProgress} from './courseware-progress.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateNativeNarration} from './domain.mjs';

for(const taskType of ['scene','plain','import'])for(const mode of ['recovered','content-error','second-timeout','cancelled','text-only-recovered','text-only-second-timeout','restart','text-only-split'])test(`narration review recovery is bounded and preserves cancellation: ${taskType}/${mode}`,async t=>{
 const textOnly=mode.startsWith('text-only');
 const id='3da9cfb1-f488-44c3-a8d9-c2381c4415af';
 const project={schemaVersion:'deckwise-courseware/1',projectId:'timeout',taskType,title:'认识长度',source:{sha256:'a'.repeat(64),revision:'source'},teachingRevision:'before',
  pages:[{pageId:'page',actions:[],locked:false,reviewState:'review'}]};
 const capture=()=>({editor:{projectId:'workspace',documentId:'pptx',sessionId:'office',editGeneration:1},text:'1厘米',
  evidence:{width:640,height:360,notes:'',objects:[{objectId:id,kind:'text',text:'1厘米',bbox:[10,10,100,50]}]},
  view:{viewId:'view',pageId:'page',project:structuredClone(project),teaching:{pageType:'slide'}}});
 const output=value=>({text:JSON.stringify(value)});let writes=0,visualReviews=0,textReviews=0,generations=0;
 const split=mode==='text-only-split', segments=[];
 const directory=mode==='restart'||split?mkdtempSync(join(tmpdir(),'narration-resume-')):null;
 let progress=directory?new CoursewareProgress(join(directory,'pi.sqlite')):undefined, interrupted=true;
 if(directory)t.after(()=>{progress.close();rmSync(directory,{recursive:true});});
 const run=()=>generateNativeNarration({progress,turnId:interrupted?'first':'resume',sessionId:'s',selected:[1],instruction:'说明一厘米的长度。',model:{modelKey:'fixture'},canDispatch:()=>true,assertModel:async()=>{},
  teaching:{native:async(operation,args)=>{
   if(operation==='narration-context')return {value:capture()};
   if(operation==='narration-visual')return {value:{dataUrl:createCanvas(64,36).toDataURL('image/png')}};
   assert.equal(operation,'write');writes++;project.pages[0].actions=args.actions;project.teachingRevision='after';
   return {value:{pageId:'page',project:structuredClone(project)}};
  }},
  completeVision:textOnly?undefined:async({data})=>{
   if(JSON.parse(data).reviewKind==='narration_semantics'){visualReviews++;throw new DOMException('model stopped',mode==='cancelled'?'AbortError':'TimeoutError');}
   return output({summary:'页面文字标明1厘米。',issues:[],objects:[{objectId:id,role:'长度单位',aliases:['厘米'],text:'1厘米',teachingTarget:true}]});
  },
  complete:async({system,messages,maxOutputTokens})=>{
   const input=JSON.parse(messages[0].content);
   if(input.reviewKind==='narration_semantics'){
    textReviews++;
    assert.equal(maxOutputTokens,3072);
    if(split){
      segments.push(input.segmentStart ?? 'whole');
      if(input.segmentStart===undefined)throw Object.assign(Error('truncated'),{code:'MODEL_OUTPUT_TRUNCATED'});
      assert.equal(input.pageSequence.length,2);assert.equal(input.blocks.length,1);
      assert.equal(input.blocks[0].blockIndex,input.segmentStart);
      if(input.segmentStart===1&&interrupted)throw Object.assign(Error('truncated'),{code:'MODEL_OUTPUT_TRUNCATED'});
      return output({issues:[]});
    }
    if(!textOnly){assert.match(system,/verified written observations/);assert.match(system,/unsupported claims/);
      assert.equal(input.visualSummary,'页面文字标明1厘米。');}
    assert.equal(input.blocks[0].text,'这段长一厘米。');
    assert.equal(input.instruction,'说明一厘米的长度。');
    if(mode==='restart'&&interrupted||mode.endsWith('second-timeout')||textOnly&&textReviews===1)throw new DOMException('text review timed out','TimeoutError');
    if(mode==='content-error')return output({issues:[{blockIndex:0,kind:'requirement',message:'讲解仍缺少用户要求的必要说明。'}]});
    return output({issues:[]});
   }
   if(input.requestedPageNumbers)return output({goal:'认识长度',pages:[{pageNumber:1,purpose:'认识厘米',bridge:'观察',focus:'长度'}]});
   generations++;return output({blocks:[{type:'speech',text:'这段长一厘米。'},...(split?[{type:'speech',text:'现在观察刻度。'}]:[])]});
  },persist:async()=>{},
 });
 let result=await run();
 if(split){
   assert.equal(result.saved,false);assert.deepEqual(segments,['whole',0,1]);assert.equal(writes,0);
   progress.close();progress=new CoursewareProgress(join(directory,'pi.sqlite'));interrupted=false;
   result=await run();assert.equal(result.saved,true,JSON.stringify(result.failures));assert.equal(generations,1);
   assert.deepEqual(segments,['whole',0,1,1]);assert.equal(writes,1);return;
 }
 if(mode==='restart'){
   assert.equal(result.saved,false);assert.equal(generations,1);
   const before=progress.list('s')[0];
   assert.ok(before.draftHash);assert.equal(before.state,'paused');
   progress.close();progress=new CoursewareProgress(join(directory,'pi.sqlite'));interrupted=false;
   result=await run();
   assert.equal(result.saved,true,JSON.stringify(result.failures));assert.equal(generations,1);assert.equal(writes,1);
   assert.equal(progress.list('s')[0].draftHash,before.draftHash);
   assert.equal(progress.list('s')[0].state,'approved');
   return;
 }
 const recovered=mode.endsWith('recovered');
 assert.equal(result.saved,recovered,JSON.stringify(result.failures));assert.equal(writes,Number(recovered));
 if(mode==='content-error'){assert.ok(visualReviews>0&&visualReviews<=3);assert.ok(textReviews>0&&textReviews<=3);assert.ok(generations>0&&generations<=3);}
 else {assert.equal(visualReviews,Number(!textOnly));assert.equal(textReviews,textOnly?2:Number(mode!=='cancelled'));assert.equal(generations,1);}
});
