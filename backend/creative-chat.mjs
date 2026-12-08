import { Database } from 'bun:sqlite';
import { compileReferencePrompt, imageOutput } from './generation-references.ts';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const kinds=['image','video','music'];
const incompatibleBilling='COURSEWARE_MEDIA_SUCCESS_BILLING_UNAVAILABLE';
const invalidImageRequest='COURSEWARE_MEDIA_PLATFORM_46001';
const imageErrors={
  [invalidImageRequest]:'网关拒绝了图片请求（46001）。请检查所选模型和参考图。',
  COURSEWARE_MEDIA_HTTP_422:'图片网关拒绝了提交（422）。请检查网关版本和提交参数。',
  COURSEWARE_MEDIA_PLATFORM_46010:'图片网关或计费服务暂不可用。如果本轮已经提交，可查询原订单。',
  COURSEWARE_MEDIA_PLATFORM_46016:'图片网关尚未启用画布计费。请管理员在 LLM-HA 的「计费」页启用后重试。',
};
const canvasErrors={
  'Media canvas workspace or mode changed':'创作会话校验未通过，订单未提交。请重新打开这条创作，再点「重试生成」。',
  'Media canvas workspace changed':'创作工作区已变化或无法访问，订单未提交。请重新打开这条创作，再点「重试生成」。',
  'Media canvas session is read-only':'当前创作会话无法保存生成草稿，订单未提交。',
};
const creativeError=(error,kind)=>error===incompatibleBilling?'图片网关尚未升级到成功后扣费，这轮没有下单。升级后可重新生成。':
  Object.hasOwn(canvasErrors,error)?canvasErrors[error]:kind==='image'&&Object.hasOwn(imageErrors,error)?imageErrors[error]:error;
function candidateId(song){
  const id=song.result?.custom_id??song.result?.customId;
  return typeof id==='string'||Number.isSafeInteger(id)?String(id):undefined;
}

export function creativeChat(directory, auth, core, services) {
  const db=new Database(join(directory,'creative-chat.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS creative_sessions (
    owner TEXT PRIMARY KEY, child TEXT UNIQUE, principal TEXT NOT NULL, request TEXT NOT NULL,
    team TEXT, title TEXT NOT NULL, UNIQUE(principal,request)
  );
  CREATE TABLE IF NOT EXISTS creative_rounds (
    seq INTEGER PRIMARY KEY, owner TEXT NOT NULL, request TEXT NOT NULL, input TEXT NOT NULL,
    order_json TEXT, error TEXT, UNIQUE(owner,request)
  );
  CREATE TABLE IF NOT EXISTS creative_drafts (owner TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  if(!db.query('PRAGMA table_info(creative_rounds)').all().some(column=>column.name==='proposal'))
    db.exec('ALTER TABLE creative_rounds ADD COLUMN proposal TEXT');
  const bySession=db.query('SELECT * FROM creative_sessions WHERE owner=? OR child=?');
  const getRound=db.query('SELECT * FROM creative_rounds WHERE owner=? AND request=?');
  const bySequence=db.query('SELECT * FROM creative_rounds WHERE owner=? AND seq<? ORDER BY seq DESC LIMIT ?');
  const serialize=row=>{
    const order=row.order_json?JSON.parse(row.order_json):null;
    return {...row,input:JSON.parse(row.input),order,order_json:undefined,error:creativeError(row.error,order?.kind),
      ...(row.error===incompatibleBilling?{errorCode:incompatibleBilling}:{})};
  };
  const active=new Map();
  const creating=new Map();
  const memberships=new Map();
  let closing=false;

  function authorize(id, required=false) {
    const row=bySession.get(id,id);
    if(!row){
      if(required)throw Error('创作会话不存在');
      return;
    }
    const principal=auth.getCoursewarePrincipal();
    if(row.principal!==principal.key)throw Error('此创作属于其他登录账户');
    return {...row,principal};
  }
  const hasSession=id=>Boolean(bySession.get(id,id));
  const projectList=items=>items.filter(item=>!hasSession(item.id));
  function allowNewOrders(){
    if(process.env.DECKWISE_CREATIVE_READ_ONLY==='1')throw Error('创作已暂停新订单，已有作品仍可查看和保存');
  }
  async function create(input, defaults) {
    if(closing)throw Error('创作正在退出');
    const principal=auth.getCoursewarePrincipal(), key=input.requestId, team=input.teamProjectId??null;
    if(!uuid.test(key)||team!==null&&!uuid.test(team))throw Error('无效创作会话');
    const pending=principal.key+key;
    if(creating.has(pending)){
      const existing=creating.get(pending);
      if(existing.team!==team)throw Error('创作会话归属已确定');
      return existing.task;
    }
    const task=(async()=>{
      const existing=db.query('SELECT owner,team FROM creative_sessions WHERE principal=? AND request=?').get(principal.key,key);
      if(existing){
        if(existing.team!==team)throw Error('创作会话归属已确定');
        return {id:existing.owner};
      }
      if(team&&!(await auth.coursewareMedia.getTeamProjects()).some(project=>project.projectId===team))
        throw Error('你已无法访问所选团队课件项目');
      principal.assertCurrent();
      const path=join(directory,'creative',createHash('sha256').update(pending).digest('hex'));
      await mkdir(path,{recursive:true,mode:0o700});
      const {sessions}=await core.call('session.list');
      const previous=sessions.find(session=>session.projectPath===path);
      const {session}=previous?{session:previous}:await core.call('session.create',{title:'新创作',mode:'agent',projectPath:path,
          providerId:defaults.defaultProviderId,modelId:defaults.defaultModelId});
      principal.assertCurrent();
      db.query('INSERT INTO creative_sessions(owner,principal,request,team,title) VALUES(?,?,?,?,?)')
        .run(session.id,principal.key,key,team,'新创作');
      return {id:session.id};
    })().finally(()=>creating.delete(pending));
    creating.set(pending,{team,task});
    return task;
  }
  function teamProjects(principal) {
    const {key}=principal;
    let projects=memberships.get(key);
    if(!projects){
      projects=auth.coursewareMedia.getTeamProjects().finally(()=>memberships.delete(key));
      memberships.set(key,projects);
    }
    return projects;
  }
  async function check(scope) {
    if(scope.team&&!(await teamProjects(scope.principal)).some(project=>project.projectId===scope.team))
      throw Error('你已无法访问这个团队创作');
    scope.principal.assertCurrent();
  }
  async function chat(id,checked=false) {
    const scope=authorize(id,true);
    if(!checked)await check(scope);
    if(scope.child)return scope.child;
    await core.call('courseware.mediaCanvas.creative.bind',{sessionId:scope.owner,teamProjectId:scope.team});
    const child=await core.call('courseware.mediaCanvas.chat.open',{sessionId:scope.owner});
    scope.principal.assertCurrent();
    db.query('UPDATE creative_sessions SET child=? WHERE owner=?').run(child.id,scope.owner);
    return child.id;
  }
  function remember(id, requestId, input) {
    const scope=authorize(id,true);
    if(!uuid.test(requestId)||typeof input.text!=='string'||!input.text.trim()||input.text.length>4000||
        !(input.mode==='agent'||kinds.includes(input.mode))||!Array.isArray(input.references)||input.references.length>8)
      throw Error('无效创作消息');
    if(input.mode==='agent'){
      for(const kind of ['image','video']){
        const settings=input.agentSettings?.[kind];
        if(settings===undefined)continue;
        if(!settings||typeof settings!=='object'||Array.isArray(settings)||
            settings.model!==undefined&&(typeof settings.model!=='string'||settings.model.length>256))
          throw Error('无效的创作设置');
        if(kind==='image'&&settings.imageFormat!==undefined){
          const {imageFormat}=settings;
          if(!imageFormat||typeof imageFormat!=='object'||Array.isArray(imageFormat)||
              Object.values(imageFormat).some(value=>typeof value!=='string'||value.length>24))
            throw Error('无效的图片尺寸');
        }
        if(kind==='video'&&(settings.durationSeconds!==undefined&&!Number.isSafeInteger(settings.durationSeconds)||
            settings.ratio!==undefined&&typeof settings.ratio!=='string'||
            settings.resolution!==undefined&&typeof settings.resolution!=='string'))
          throw Error('无效的视频设置');
      }
      if(input.source&&(!uuid.test(input.source)||!getRound.get(id,input.source)?.order_json))throw Error('找不到所引用的作品');
    }
    if(input.frameRoles!==undefined&&(
        input.mode!=='video'||input.source||input.extendVideo||input.editVideo||
        !Array.isArray(input.frameRoles)||input.frameRoles.length!==input.references.length||
        input.frameRoles[0]!=='first_frame'||input.frameRoles.length>2||
        (input.frameRoles.length===2&&input.frameRoles[1]!=='last_frame')||
        input.references.some(ref=>ref?.kind!=='image')))throw Error('请选择首帧，尾帧可选');
    for(const ref of input.references){
      if(!ref||ref.role!==undefined&&ref.role!=='appearance'||ref.number!==undefined&&(!Number.isSafeInteger(ref.number)||ref.number<1)||typeof ref.assetId!=='string'||ref.assetId.length>160||typeof ref.label!=='string'||!ref.label.trim()||
          ref.label.length>200||typeof ref.revision!=='string'||ref.revision.length>128||!['image','video','audio'].includes(ref.kind))
        throw Error('无效参考素材');
    }
    if(!getRound.get(id,requestId))allowNewOrders();
    const snapshot=JSON.stringify(input);
    db.query('INSERT OR IGNORE INTO creative_rounds(owner,request,input) VALUES(?,?,?)').run(id,requestId,snapshot);
    const row=getRound.get(id,requestId);
    if(row.input!==snapshot){
      // Earlier clients sent stable attachment numbers but the server discarded them.
      const legacy=JSON.stringify({...input,references:input.references.map(({number,...ref})=>ref)});
      if(row.input!==legacy)throw Error('同一条消息的内容已改变');
    }
    scope.principal.assertCurrent();
    db.query("UPDATE creative_sessions SET title=? WHERE owner=? AND title='新创作'").run(input.text.trim().slice(0,48),id);
    return serialize(row);
  }
  function rounds(id,before=Number.MAX_SAFE_INTEGER,limit=40) {
    authorize(id,true);
    if(!Number.isSafeInteger(before)||before<1)throw Error('无效历史位置');
    return bySequence.all(id,before,limit).map(serialize);
  }
  async function archivedImage(id,key) {
    const image=(await services.owner(id)).canvasImages;
    const args={sessionId:id,intentId:key};
    const cached=await image.local(args);
    let job=cached?.asset?cached:await image.status(args);
    if(job.phase==='submitted'){
      const row=getRound.get(id,key);
      const order=JSON.parse(row?.order_json??'null');
      if(order?.kind==='image'&&!order.submitted)
        db.query('UPDATE creative_rounds SET order_json=?,error=NULL WHERE seq=?').run(JSON.stringify({...order,submitted:true}),row.seq);
    }
    if(!job.asset&&job.task?.state==='ready'){
      job=(await image.archive(args)).image;
    }
    return job;
  }
  async function imageJobs(id, keys) {
    authorize(id,true);
    if(!Array.isArray(keys)||keys.length>40||keys.some(key=>!uuid.test(key)))throw Error('无效作品列表');
    const owner=await services.owner(id);
    const present=keys.filter(key=>JSON.parse(getRound.get(id,key)?.order_json??'null')?.kind==='image');
    const jobs=await Promise.all(present.map(intentId=>owner.canvasImages.local({sessionId:id,intentId})));
    return jobs.filter(Boolean);
  }
  async function context(id, before, limit) {
    await check(authorize(id,true));
    const recent=rounds(id,before,limit);
    const [images,videos,music]=await Promise.all([
      imageJobs(id,recent.filter(row=>row.order?.kind==='image').map(row=>row.request)),
      services.video.run(id,'list'),services.music.run(id,'list'),
    ]);
    const lookup=db.query('SELECT order_json FROM creative_rounds WHERE owner=? AND request=?');
    const version=order=>{
      if(!order)return;
      let number=1, parent=order;
      while(parent?.source&&parent.action==='edit'){
        const prior=JSON.parse(lookup.get(id,parent.source)?.order_json??'null');
        if(!prior||prior.kind!==order.kind)break;
        number++;
        parent=prior;
      }
      return number;
    };
    return recent.map(({seq,request,input,order,error,proposal})=>{
      const pending=!order&&proposal?JSON.parse(proposal):null;
      const job=order?.kind==='image'?images.find(job=>job.intentId===request):
        (order?.kind==='video'?videos:music).find(job=>job.key===request);
      const candidates=order?.kind==='music'&&Array.isArray(job?.result)?job.result.map((item,index)=>({
        number:index+1,id:candidateId(item),title:item.result?.title,
        state:item.status,
      })):order?.kind==='image'?[{number:1,id:'canvas-image:'+request,sha256:job?.asset?.sha256}]:undefined;
      return {seq,request,text:input.text,kind:order?.kind??pending?.kind,source:order?.source??pending?.source,action:order?.action??pending?.action,version:version(order),
        state:job?.asset?'ready':job?.task?.state??job?.state??job?.phase??
          (pending?.choices?'needs_choice':pending?'waiting_source':undefined),
        page:order?.page??pending?.page,pageName:order?.pageName??pending?.pageName,
        choices:pending?.choices,candidates,error};
    });
  }
  function clarify(id, requestId, args) {
    authorize(id,true);
    const row=getRound.get(id,requestId);
    if(!row||row.order_json||!['edit','repeat','extend'].includes(args.action)||
        !kinds.includes(args.kind)||typeof args.prompt!=='string'||!args.prompt.trim()||args.prompt.length>4000||
        !Array.isArray(args.choices)||args.choices.length<2||args.choices.length>4)throw Error('无效的作品选项');
    if(row.proposal){
      const stored=JSON.parse(row.proposal);
      if(stored.choices)return stored.choices;
      throw Error('这轮已经确定了来源');
    }
    const seen=new Set();
    const choices=args.choices.map(choice=>{
      const prior=getRound.get(id,choice?.source);
      const key=JSON.stringify([choice?.source,choice?.candidateId]);
      if(!prior||prior.seq>=row.seq||!prior.order_json||seen.has(key))throw Error('只能选择本对话中的已有作品');
      seen.add(key);
      return {source:prior.request,label:JSON.parse(prior.input).text.slice(0,80),
        ...(choice.candidateId?{candidateId:choice.candidateId}:{})};
    });
    db.query('UPDATE creative_rounds SET proposal=? WHERE seq=?').run(JSON.stringify({...args,choices}),row.seq);
    return choices;
  }
  async function choose(id,requestId,number) {
    authorize(id,true);
    const row=getRound.get(id,requestId);
    const proposal=JSON.parse(row?.proposal??'null');
    const choice=Number.isSafeInteger(number)&&proposal?.choices?.[number-1];
    if(!choice)throw Error('此轮暂无这个选项');
    if(proposal.choice!==undefined&&proposal.choice!==number)throw Error('这轮已经选定其他作品');
    const chosen={...proposal,choice:number,source:choice.source,candidateId:choice.candidateId};
    db.query('UPDATE creative_rounds SET proposal=? WHERE seq=?').run(JSON.stringify(chosen),row.seq);
    return generate(id,requestId,chosen);
  }
  async function generate(id, requestId, proposal) {
    if(closing)throw Error('创作正在退出');
    const scope=authorize(id,true);
    const row=getRound.get(id,requestId);
    if(!row)throw Error('请先发送创作要求');
    const previous=active.get(id);
    if(previous){
      if(previous.requestId===requestId)return previous.task;
      await previous.task.catch(()=>{});
      return generate(id,requestId,proposal);
    }
    if(row.proposal)proposal=JSON.parse(row.proposal);
    else db.query('UPDATE creative_rounds SET proposal=? WHERE seq=?').run(JSON.stringify(proposal),row.seq);
    const task=(async()=>{
      await check(scope);
      const round=serialize(row), input=round.input;
      if(proposal.choices&&proposal.choice===undefined)throw Error('请先选择本轮要继续的作品');
      const kind=proposal.kind;
      let prompt=(proposal.prompt??input.prompt??input.text).trim();
      if(!['new','edit','repeat','extend'].includes(proposal.action))throw Error('无效生成方式');
      if(proposal.action!=='new'&&!proposal.source)throw Error('请先确定要继续的作品');
      if(!kinds.includes(kind)||!prompt||prompt.length>4000)throw Error('无效生成要求');
      if(kind==='image'&&proposal.action==='extend')throw Error('图片不支持续长');
      if(kind==='image'&&proposal.imageCount!==undefined&&proposal.imageCount!==1)throw Error('当前图片模型每笔订单只生成一张图片。请分别发送每张图的要求。');
      const references=[...input.references];
      const owner=await services.owner(id);
      const service=kind==='video'?services.video:services.music;
      const savedOrder=row.order_json&&JSON.parse(row.order_json);
      const editVideo=kind==='video'&&proposal.action==='edit'&&input.editVideo===true;
      if(savedOrder?.submitted)return savedOrder;
      if(row.error===incompatibleBilling)throw Error(incompatibleBilling);
      const imageArgs={sessionId:id,intentId:requestId};
      const localImage=kind==='image'?await owner.canvasImages.local(imageArgs):null;
      async function submitImage(){
        const status=localImage?.phase==='submission-unknown'?await owner.canvasImages.status(imageArgs):localImage;
        if(status?.phase==='submission-unknown')throw Error(row.error===invalidImageRequest?row.error:'网关暂未返回原图片订单的回执');
        if(status?.phase==='rejected')throw Error(row.error===invalidImageRequest?row.error:'原图片订单已被拒绝');
        if(status?.phase==='submitted')return;
        allowNewOrders();
        const {quoteId}=await owner.canvasImages.quote(imageArgs);
        const result=await owner.canvasImages.submitConfirmed({...imageArgs,quoteId},true);
        if(result.phase!=='submitted')throw Error(result.phase==='rejected'?'原图片订单已被拒绝':'正在核对原图片订单');
      }
      if(savedOrder){
        if(kind==='image'&&localImage){
          await submitImage();
          const committed={...savedOrder,submitted:true};
          db.query('UPDATE creative_rounds SET order_json=?,error=NULL WHERE seq=?').run(JSON.stringify(committed),row.seq);
          return committed;
        }
        if(kind!=='image'&&(await service.run(id,'list')).some(job=>job.key===requestId)){
          const job=await service.run(id,'status',{key:requestId});
          if(['submission_unknown','submission-unknown','submitting'].includes(job.state))throw Error('正在核对原订单，尚未收到网关回执');
          const committed={...savedOrder,submitted:true};
          db.query('UPDATE creative_rounds SET order_json=?,error=NULL WHERE seq=?').run(JSON.stringify(committed),row.seq);
          return committed;
        }
      }
      allowNewOrders();
      let inherited, extend, sourceOrder;
      if(proposal.source){
        const source=getRound.get(id,proposal.source);
        if(!source||source.seq>=row.seq)throw Error('找不到这轮之前的指定作品');
        if(!source.order_json){
          if(source.proposal&&!source.error)return {key:requestId,kind,source:proposal.source,state:'waiting_source'};
          throw Error('所选轮次没有可用的媒体订单');
        }
        const prior=sourceOrder=JSON.parse(source.order_json);
        if(source.error&&!prior.submitted)throw Error('来源订单尚未成功，请先恢复原作品');
        if(!prior.submitted)return {key:requestId,kind,source:proposal.source,state:'waiting_source'};
        if(proposal.action!=='new'&&(proposal.page&&prior.page&&proposal.page!==prior.page||proposal.pageName&&prior.pageName&&proposal.pageName!==prior.pageName))
          throw Error('所选作品不属于指定页，请重新选择');

        if(proposal.action==='extend'&&kind==='music'){
          if(kind!=='music'||prior.kind!=='music')throw Error('续写需要选定原歌曲');
          const track=await services.music.run(id,'status',{key:prior.key});
          if(track.state==='failed')throw Error('源音乐生成失败，请选择其他候选');
          if(track.state!=='ready')return {key:requestId,kind,source:proposal.source,state:'waiting_source'};
          const songs=(track.result??[]).map(candidateId);
          const available=songs.filter(Boolean);
          const selected=proposal.candidateId??(available.length===1?available[0]:undefined);
          if(!selected||!songs.includes(selected))throw Error('请指明要续写的候选歌曲');
          inherited=prior;
          extend={sourceKey:prior.key,candidateId:selected};
        }else if(proposal.action==='repeat'){
          if(prior.kind!==kind)throw Error('重新生成需要相同类型');
          inherited=prior;
          prompt=proposal.prompt?.trim()||prior.prompt||prompt;
          for(const ref of prior.references??[])if(!references.some(item=>item.assetId===ref.assetId))references.push(ref);
        }else if(prior.kind==='image'&&kind!=='music'){
          const job=await archivedImage(id,prior.key);
          if(!job.asset){
            if(['failed','rejected','cancelled'].includes(job.task?.state??job.phase))throw Error('源图片生成失败，请选择其他作品');
            return {key:requestId,kind,source:proposal.source,state:'waiting_source'};
          }
          const ref={assetId:'canvas-image:'+prior.key,revision:job.asset.sha256,label:job.draft.title,kind:'image',role:'base'};
          const existing=references.findIndex(item=>item.assetId===ref.assetId);
          if(kind==='image'){
            if(existing>=0)references.splice(existing,1);
            references.unshift(ref);
          }else if(existing<0)references.push(ref);
        }else if(prior.kind==='video'&&kind==='video'){
          const job=await services.video.run(id,'status',{key:prior.key});
          if(['failed','cancelled'].includes(job.state))throw Error('源视频生成失败，请选择其他作品');
          if(job.state!=='ready')return {key:requestId,kind,source:proposal.source,state:'waiting_source'};
          const ref=await services.video.run(id,'generatedReference',{key:prior.key,direct:editVideo});
          if(!references.some(item=>item.assetId===ref.assetId))references.push(ref);
        }else if(prior.kind==='music'&&kind==='music'){
          inherited=prior;
        }else throw Error('当前模型无法按所选方式继续编辑该作品');
      }
      if(kind==='image'&&references.some(ref=>ref.kind!=='image')||kind==='music'&&references.length)
        throw Error('当前生成类型不支持这些参考素材');
      if(kind==='image'&&references.length>4)throw Error('编辑底图与参考图合计最多 4 张，请移除一张参考图');
      if(kind==='video'&&proposal.action!=='repeat'){
        // Keep the teacher's stable @ tokens when the model paraphrases the instruction.
        const hasTokens=/@(?:图片|视频|音频)[0-9]+/u.test(input.text);
        // Older desktop snapshots stored the compiled prompt but omitted attachment numbers.
        const numbered=input.references.every(ref=>Number.isSafeInteger(ref.number));
        const sourcePrompt=hasTokens?(numbered?input.text:input.prompt??input.text):prompt;
        prompt=compileReferencePrompt(sourcePrompt,references);
        if(references.length>1){
          const images=references.filter(ref=>ref.kind==='image');
          const uses=images.flatMap((ref,index)=>ref.role==='appearance'?['图片'+(index+1)+'仅参考角色外观']:
            ref.role==='base'?['图片'+(index+1)+'是转视频的原图']:[]);
          if(uses.length)prompt=uses.join('；')+'。'+prompt;
        }
      }
      if(kind==='image'&&proposal.action!=='repeat'&&/@图片[0-9]+/u.test(input.text)&&
          input.references.every(ref=>Number.isSafeInteger(ref.number))){
        prompt=compileReferencePrompt(input.text,references);
      }
      if(kind==='image'&&references.length>1&&references.some(ref=>ref.role)&&!(proposal.action==='repeat'&&prompt===inherited?.prompt)){
        const roles=references.map((ref,index)=>ref.role==='base'?'图'+(index+1)+'是待修改的底图':
          ref.role==='appearance'?'图'+(index+1)+'仅用于参考角色外观':'图'+(index+1)+'是辅助参考图');
        prompt=roles.join('；')+'。'+prompt;
      }
      const models=kind==='image'?await owner.canvasImages.models({sessionId:id}):
        kind==='video'?await service.run(id,'models'):(await service.run(id,'models')).generation.map(model=>({model}));
      const extendVideo=kind==='video'&&proposal.action==='extend';
      const frameRoles=kind==='video'?(input.frameRoles??inherited?.frameRoles):undefined;
      const audioOnly=references.length>0&&references.every(ref=>ref.kind==='audio');
      if(extendVideo&&(sourceOrder?.kind!=='video'||references.length!==1||references[0].kind!=='video'))
        throw Error('续长需要一段原视频');
      if(editVideo&&(sourceOrder?.kind!=='video'||references.length!==1||references[0].kind!=='video'))
        throw Error('编辑需要一段原视频');
      const available=models.filter(model=>editVideo?model.supportsVideoEdit:extendVideo?model.supportsVideoExtension:frameRoles?model.supportsFirstLastFrames:!references.length||(kind==='video'
        ? (audioOnly?model.supportsAudioOnlyReference:model.supportsMultimodalReference) || references.length===1&&(
          references[0].kind==='image'&&model.supportsReferenceImage || references[0].kind==='video'&&model.supportsVideoReference)
        :model.supportsReferenceImage));
      const agentSettings=input.mode==='agent'&&proposal.action!=='repeat'?input.agentSettings?.[kind]:undefined;
      const explicitVideo=kind==='video'&&input.mode===kind&&(input.frameRoles||input.videoOptionsSelected===true);
      const explicitSettings=kind===input.mode&&(input.imageParameters||explicitVideo);
      const wanted=savedOrder?.model||(explicitSettings?input.model:undefined)||proposal.model||agentSettings?.model||(kind===input.mode?input.model:undefined)||inherited?.model;
      const selected=wanted?available.find(model=>model.model===wanted):available[0];
      if(wanted&&!selected)throw Error('所选模型 '+wanted+' 不支持这组输入，请选择其他模型');
      if(!selected)throw Error('当前没有支持这组素材的模型');
      const durationSeconds=editVideo?30:(explicitVideo?input.durationSeconds:proposal.durationSeconds)??agentSettings?.durationSeconds??inherited?.durationSeconds??input.durationSeconds??5;
      const mxapiVideo=kind==='video'&&selected.model.startsWith('mxapi-');
      const measured=kind==='video'&&(!mxapiVideo||editVideo);
      const operation=editVideo?'edit':extendVideo?'extend':undefined;
      if(kind==='video'&&(!Number.isSafeInteger(durationSeconds)||durationSeconds<4||durationSeconds>(selected.maxDurationSeconds??30)))
        throw Error('视频时长超出所选模型的范围');
      const ratio=operation||frameRoles&&selected.framesRequireAdaptiveRatio?'adaptive':
        (explicitVideo?input.ratio:proposal.ratio)??agentSettings?.ratio??inherited?.ratio??input.ratio;
      if(input.mode==='agent'&&kind==='video'&&ratio&&selected.videoRatios&&!selected.videoRatios.includes(ratio)&&!operation&&!(frameRoles&&selected.framesRequireAdaptiveRatio))
        throw Error('所选模型不支持该视频比例');
      const resolution=kind==='video'&&!operation?(proposal.resolution??agentSettings?.resolution??input.resolution??inherited?.resolution):undefined;
      if(resolution!==undefined&&!selected.videoResolutions?.includes(resolution))throw Error('所选模型不支持该视频分辨率');
      let imageParameters=kind==='image'?(input.imageParameters??inherited?.imageParameters):undefined;
      if(kind==='image'&&input.mode==='agent'&&proposal.action!=='repeat'){
        const options=selected.imageOptions;
        const requestedRatio=proposal.ratio;
        const requestedResolution=proposal.resolution;
        if(requestedRatio&&requestedRatio!=='adaptive'&&!options?.ratios?.includes(requestedRatio))
          throw Error('所选模型未提供该图片比例');
        if(requestedResolution&&!options?.resolutions.includes(requestedResolution))
          throw Error('所选模型未提供该图片分辨率');
        const format=agentSettings?.imageFormat;
        const sizes=imageOutput(options,requestedRatio||requestedResolution?{
          ratio:requestedRatio??format?.ratio,resolution:requestedResolution??format?.resolution,
        }:format);
        if(sizes.error)throw Error(sizes.error);
        imageParameters=sizes.parameters;
      }
      const instrumental=inherited?.instrumental??input.instrumental??true, lyrics=inherited?.lyrics??input.lyrics;
      const page=proposal.page??(proposal.action==='new'?undefined:sourceOrder?.page);
      if(page!==undefined&&(!Number.isSafeInteger(page)||page<1||page>500))throw Error('无效的创作页码');
      const pageName=proposal.pageName??sourceOrder?.pageName;
      if(pageName!==undefined&&(typeof pageName!=='string'||pageName.length>80))throw Error('无效的创作页名');
      const order={key:requestId,kind,prompt,model:selected.model,source:proposal.source,action:proposal.action,references,
        durationSeconds,ratio:input.mode==='agent'&&kind!=='video'?undefined:ratio,instrumental,lyrics,extend,page,pageName,resolution,frameRoles,imageParameters};
      const prepareDraft=async()=>{
        const canvas=await owner.canvas.run(id,'get',{});
        const document={...(canvas.document??{version:1,projectId:canvas.projectId,revision:0,viewport:{x:0,y:0,zoom:1},drafts:[]})};
        const draftId='deckwise-generator-'+kind;
        const expectedDraftRevision=(document.drafts.find(draft=>draft.id===draftId)?.revision??0)+1;
        document.drafts=document.drafts.filter(draft=>draft.id!==draftId);
        document.drafts.push({id:draftId,kind,title:round.input.text.trim().slice(0,70),prompt,
          references:references.map(({assetId,revision,label})=>({assetId,revision,label})),revision:expectedDraftRevision,x:40,y:40});
        document.revision++;
        scope.principal.assertCurrent();
        const saved=await owner.canvas.run(id,'set',{expectedRevision:canvas.revision,document});
        return {draftId,expectedDraftRevision,expectedRevision:saved.revision,model:order.model};
      };
      if(kind==='image'){
        db.query('UPDATE creative_rounds SET order_json=?,error=NULL WHERE seq=?').run(JSON.stringify(order),row.seq);
        if(!localImage){
          const args=await prepareDraft();
          const {phase}=await owner.canvasImages.prepare({...args,...imageArgs,...(imageParameters?{parameters:imageParameters}:{})});
          if(phase!=='prepared')throw Error('图片订单状态已改变');
        }
        await submitImage();
      }else{
        const args=await prepareDraft();
        const referenceVideoSeconds=Math.ceil(references.reduce((sum,ref)=>sum+(ref.kind==='video'?ref.durationMs??0:0),0)/1000);
        const quote=await service.run(id,'quote',kind==='video'?{model:order.model,durationSeconds,referenceVideoSeconds,measured,operation,
          ...(resolution?{resolution}:{})}:{operation:'generate',model:order.model});
        if(measured&&!/-v2-[0-9]+$/u.test(quote.priceVersion))throw Error('视频服务尚未启用按实际时长结算');
        db.query('UPDATE creative_rounds SET order_json=?,error=NULL WHERE seq=?').run(JSON.stringify(order),row.seq);
        await service.run(id,'submit',{...args,key:requestId,quote,...(kind==='video'?{durationSeconds,ratio,measured,operation,
          ...(resolution?{resolution}:{}),...(frameRoles?{frameRoles}:{})}:
          {operation:'generate',instrumental,extend,...(!instrumental&&lyrics?{lyrics,tags:prompt}:{})})});
      }
      const committed={...order,submitted:true};
      db.query('UPDATE creative_rounds SET order_json=?,error=NULL WHERE seq=?').run(JSON.stringify(committed),row.seq);
      return committed;
    })().catch(failure=>{
      const message=String(failure.message??failure);
      db.query('UPDATE creative_rounds SET error=? WHERE seq=?').run(message.slice(0,400),row.seq);
      const friendly=creativeError(message,proposal.kind);
      if(friendly!==message)throw Object.assign(Error(friendly),{code:message});
      throw failure;
    }).finally(()=>active.delete(id));
    active.set(id,{requestId,task});
    return task;
  }

  async function generateBatch(id,requestId,input,count,proposal){
    if(!uuid.test(requestId)||!Number.isSafeInteger(count)||count<2||count>4||
        !['video','image'].includes(input.mode)||input.editVideo||input.extendVideo)throw Error('生成数量必须为 1 至 4');
    const keys=db.transaction(()=>{
      return Array.from({length:count},(_,index)=>{
        const digest=createHash('sha256').update(requestId+':'+index).digest('hex');
        const key=index===0?requestId:[digest.slice(0,8),digest.slice(8,12),digest.slice(12,16),digest.slice(16,20),digest.slice(20,32)].join('-');
        const row=remember(id,key,{...input,natural:false,batch:{index:index+1,count}});
        if(!row.proposal)db.query('UPDATE creative_rounds SET proposal=? WHERE seq=?').run(JSON.stringify(proposal),row.seq);
        return key;
      });
    })();
    return Promise.allSettled(keys.map(key=>generate(id,key,proposal)));
  }

  return {authorize, check, allowNewOrders, hasSession, projectList, create, chat, remember, rounds, context, imageJobs, generate, generateBatch, archivedImage, clarify, choose,
    resume(id){
      if(closing||active.has(id))return;
      const pending=db.query(`SELECT request,proposal FROM creative_rounds WHERE owner=? AND proposal IS NOT NULL AND (json_extract(proposal,'$.choices') IS NULL OR json_extract(proposal,'$.choice') IS NOT NULL)
        AND (order_json IS NULL OR COALESCE(json_extract(order_json,'$.submitted'),0)=0) AND error IS NULL ORDER BY seq LIMIT 10`).all(id);
      for(const row of pending)void generate(id,row.request,JSON.parse(row.proposal)).catch(()=>{});
    },
    round(id,key){authorize(id,true);const row=getRound.get(id,key);return row&&serialize(row);},
    async close(){
      closing=true;
      await Promise.allSettled([...active.values(),...creating.values()].map(item=>item.task));
      db.close();
    },
    async list(){
      const principal=auth.getCoursewarePrincipal();
      const sessions=db.query('SELECT owner AS id, title, team FROM creative_sessions WHERE principal=? ORDER BY rowid DESC').all(principal.key);
      if(!sessions.some(session=>session.team))return sessions;
      const projects=await teamProjects(principal).catch(()=>[]);
      principal.assertCurrent();
      return sessions.filter(session=>!session.team||projects.some(project=>project.projectId===session.team));
    },
    draft(id,value){
      authorize(id,true);
      if(value!==undefined){
        const json=JSON.stringify(value);
        if(json.length>450000)throw Error('草稿过大');
        db.query('INSERT INTO creative_drafts(owner,value) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET value=excluded.value').run(id,json);
      }
      const row=db.query('SELECT value FROM creative_drafts WHERE owner=?').get(id);
      return row?JSON.parse(row.value):null;
    },
  };
}
