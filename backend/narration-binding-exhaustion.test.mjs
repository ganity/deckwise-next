import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {CoursewareSavedNarration} from './domain.mjs';

for (const taskType of ['import','plain','scene'])
for (const mode of ['optional','instruction','required-effect','effect-type']) test(`exhausted binding preserves speech and mandatory requirements: ${taskType}/${mode}`, async () => {
 const scene=taskType==='scene',mandatory=mode==='instruction',requiredEffect=mode==='required-effect';
 const cup='3da9cfb1-f488-44c3-a8d9-c2381c4415af',paper='e54eeec1-85c7-4746-a1aa-b952af1955fa';
 const bytes=await readFile(new URL('../fixtures/demo.pptx',import.meta.url)),sha256=createHash('sha256').update(bytes).digest('hex');
 let project={schemaVersion:'deckwise-courseware/1',projectId:'fixture',taskType,title:'观察材料',
  source:{sha256,revision:'source'},teachingRevision:'before',pages:[{pageId:'p1',actions:[],locked:false,reviewState:'review'}]};
 const elements=[{id:cup,kind:'text',text:'透明杯',bbox:[10,10,80,40]},{id:paper,kind:'text',text:'纸巾',bbox:[150,10,80,40]}];
 let saves=0,reviews=0,generations=0;
 const host={call:async(method,args)=>{
  if(method==='courseware.project.context'){
   const teaching={pageType:'slide',phase:'practice',objective:'观察材料',durationSeconds:30,requiredObjects:[],requiredEffects:['highlight']};
   return {project,...(requiredEffect?{teachingRequirements:[{pageId:'p1',teaching}]}:{}),
    ...(scene?{sceneObjects:{schemaVersion:'deckwise-scene-objects/1',sourceSha256:sha256,requiresReview:true,pages:[{pageId:'p1',objects:[],...(requiredEffect?{teaching}:{})}]}}:{}),
    mapping:{sourceSha256:sha256,revision:'mapping',pages:[{pageId:'p1',objects:elements.map(e=>({objectId:e.id,importElementId:e.id}))}]}};
  }
  if(method==='courseware.project.get')return {project};
  if(method==='courseware.scenePlan.get')return null;
  if(method==='session.get')return {session:{mode:'agent'}};
  if(method==='courseware.nativeRepairs.read')return {revision:0,failures:{}};
  if(method==='courseware.pageEvidence')return {width:640,height:360,text:'透明杯 纸巾',notes:'',elements};
  if(method==='courseware.narration.save'){
   saves++;project={...project,teachingRevision:'after',pages:[{...project.pages[0],actions:args.write.actions}]};return {project};
  }
  assert.fail(method);
 }};
 const output=value=>({text:JSON.stringify(value)});
 const complete=async({messages})=>{
  const input=JSON.parse(messages[0].content);
  if(requiredEffect) assert.equal(input.requestedPageNumbers,undefined,"one body page with an objective uses the writer directly");
  if(input.requestedPageNumbers)return output({goal:'观察材料',pages:[{pageNumber:1,purpose:'观察',bridge:'继续',focus:'材料'}]});
  if(input.reviewKind==='narration_semantics'){
   reviews++;
   if(mode==='effect-type')return output({issues:input.blocks[1].attention?.type==='spotlight'?[]:[
    {blockIndex:1,kind:'binding',message:'这句话明确要求聚光纸巾。',attentionType:'spotlight'}]});
   return output({issues:input.blocks[1].attention?[{blockIndex:1,kind:'binding',message:'此聚光无法安全对应物体。'}]:
    mandatory?[{blockIndex:1,kind:'requirement',message:'用户明确要求该句聚光，不可省略。'}]:[]});
  }
  if(input.focusableBlocks)return output({focuses:[{blockIndex:1,objectIds:[paper]}]});
  generations++;
  return output({blocks:[{type:'speech',text:'请观察透明杯。',attention:{type:'spotlight',objectIds:[cup]}},
   {type:'speech',text:'再看看纸巾。',attention:{type:requiredEffect||mode==='effect-type'?'highlight':'spotlight',objectIds:[paper],...(requiredEffect||mode==='effect-type'?{requestedHighlight:true}:{})}}]});
 };
 const saved=new CoursewareSavedNarration(()=>host,()=> 's',complete,async()=>({modelKey:'fixture'}));
 saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/lesson.pptx',project,bytes,check:async()=>{}});
 const result=await saved.execute('s','courseware_narration_propose',{pageNumbers:[1],sourceSha256:sha256,
  instruction:mandatory||mode==='effect-type'?'该句必须聚光纸巾。':'讲解图中的材料，使用适当的视觉提示。'},()=>true);
 if(mode==='effect-type'){
  assert.equal(result.saved,true,JSON.stringify(result.failures));assert.equal(reviews,2);assert.equal(generations,1);
  assert.deepEqual(project.pages[0].actions.map(a=>[a.text,a.attention]),[
   ['请观察透明杯。',{type:'spotlight',objectIds:[cup]}],['再看看纸巾。',{type:'spotlight',objectIds:[paper]}]]);
  return;
 }
 assert.equal(reviews,4,'The original words need an independent review after exhausted cues are removed');
 assert.equal(generations,1,'Binding repair must not regenerate the script');
 assert.equal(saves,mandatory?0:1,JSON.stringify(result.failures));
 assert.equal(result.saved,!mandatory);
 if(requiredEffect){
  assert.deepEqual(project.pages[0].actions.map(a=>a.text),['请观察透明杯。','再看看纸巾。']);
  assert.ok(project.pages[0].actions.every(a=>a.attention===undefined));
  assert.ok(result.diagnostics.some(d=>/unresolved required effects remain in saved-course acceptance/.test(d.message)));
  assert.equal(result.audioReady,false,'saving the first script is not completed teaching');
 }
 if(mode==='optional'){
  assert.deepEqual(project.pages[0].actions.map(a=>a.text),['请观察透明杯。','再看看纸巾。']);
  assert.deepEqual(project.pages[0].actions[0].attention,{type:'spotlight',objectIds:[cup]});
  assert.equal(project.pages[0].actions[1].attention,undefined);
 }
});

for(const change of ['target','type'])test(`saved import corrects the timed cue ${change} without regenerating speech or audio`, async () => {
 const bytes=await readFile(new URL('../fixtures/demo.pptx',import.meta.url)),sha256=createHash('sha256').update(bytes).digest('hex');
 const answer='11111111-1111-4111-a111-111111111111', books='22222222-2222-4222-a222-222222222222';
 const speech={id:'teacher',type:'speech',source:'generated',text:'请观察右边的书，有几本？',audioAssetId:'tts-'+'3'.repeat(64),durationMs:2500,pauseAfterMs:5000};
 let project={schemaVersion:'deckwise-courseware/1',projectId:'fixture',taskType:'import',title:'清点图书',
  source:{sha256,revision:'source'},teachingRevision:'before',pages:[{pageId:'p1',actions:[speech],locked:false,reviewState:'review'}]};
 const elements=[{id:answer,kind:'text',text:'共有八本',bbox:[0,0,100,30]},{id:books,kind:'shape',text:'右侧书本',bbox:[0,60,100,80]}];
 let plans=0,reviews=0,write;
 const complete=async({messages})=>{
  const request=JSON.parse(messages[0].content);
  if(request.reviewKind==='narration_semantics'){
   reviews++;
   assert.equal(request.savedAudioDurationsMs.teacher,2500);
   const cue=request.blocks[0].visualCues[0];
   assert.equal(cue.endMs,2500);
   if(change==='type')return {text:JSON.stringify({issues:cue.effect.type==='spotlight'?[]:[{blockIndex:0,kind:'binding',attentionType:'spotlight',message:'聚光当前书本。'}]})};
   return {text:JSON.stringify({issues:cue.effect.elementId===books?[]:[{blockIndex:0,kind:'binding',objectIds:[books],message:'等待回答时请聚光书本。'}]})};
  }
  plans++;assert.ok(request.speeches);
  return {text:JSON.stringify({focuses:[{speechId:'teacher',type:change==='type'?'highlight':'spotlight',objectIds:[change==='type'?books:answer]}]})};
 };
 const host={call:async(method,args)=>{
  if(method==='courseware.project.context')return {project,mapping:{sourceSha256:sha256,revision:'mapping',pages:[{pageId:'p1',objects:elements.map(e=>({objectId:e.id,importElementId:e.id}))}]}};
  if(method==='courseware.nativeRepairs.read')return {revision:0,failures:{}};
  if(method==='courseware.nativeRepairs.write')return {revision:1,failures:args.failures};
  if(method==='courseware.project.get')return {project};
  if(method==='session.get')return {session:{mode:'agent'}};
  if(method==='courseware.pageEvidence')return {width:640,height:360,text:'右侧书本，共有八本',notes:'',elements};
  if(method==='courseware.narration.save'){write=args.write;project={...project,teachingRevision:'after',pages:[{...project.pages[0],actions:write.actions}]};return {project};}
  assert.fail(method);
 }};
 const saved=new CoursewareSavedNarration(()=>host,()=> 's',complete,async()=>({modelKey:'fixture'}));
 saved.withSaved=async(_id,_dispatch,read)=>read({host,jobId:'j',path:'/lesson.pptx',project,bytes,check:async()=>{}});
 const result=await saved.execute('s','courseware_narration_propose',{pageNumbers:[1],sourceSha256:sha256,repairRequiredTeaching:true,instruction:'保留讲解和语音，改正聚光。'},()=>true);
 assert.equal(result.saved,true,JSON.stringify(result.failures));assert.equal(plans,1);assert.equal(reviews,2);
 const {visualCues,...preserved}=write.actions[0],{durationMs,...expected}=speech;
 assert.deepEqual(preserved,expected);assert.equal(visualCues[0].effect.elementId,books);
});
