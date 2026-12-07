import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { probeMedia } from './media-codec.mjs';
import { referenceDigest, stageReference } from './canvas-references.mjs';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

export function canvasVideo(directory, auth, core, requestHash) {
  const db=new Database(join(directory,'canvas-mxapi.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS video_orders (
    scope TEXT NOT NULL, key TEXT NOT NULL, record TEXT NOT NULL, bytes BLOB, PRIMARY KEY(scope,key)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS generation_references (
    scope TEXT NOT NULL, digest TEXT NOT NULL, metadata TEXT NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY(scope,digest)
  )`);
  return {
    close:()=>db.close(),
    async run(sessionId, action, args={}) {
      const principal=auth.getCoursewarePrincipal(), client=auth.coursewareMedia.video;
      const scope=createHash('sha256').update(JSON.stringify([principal.key,sessionId])).digest('hex');
      const current=()=>principal.assertCurrent();
      const load=key=>{
        const row=typeof key==='string'&&uuid.test(key)&&db.query('SELECT record,bytes IS NOT NULL AS cached FROM video_orders WHERE scope=? AND key=?').get(scope,key);
        if(!row)throw Error('当前任务中没有此视频订单');
        return {...JSON.parse(row.record),cached:!!row.cached};
      };
      const save=(job,bytes)=>db.query('UPDATE video_orders SET record=?,bytes=COALESCE(bytes,?) WHERE scope=? AND key=?')
        .run(JSON.stringify(job),bytes??null,scope,job.key);
      const bound=async()=>{
        const {session}=await core.call('session.get',{id:sessionId,messageLimit:1});
        const project=await core.call('courseware.mediaRelay.scope',{sessionId});
        current();
        if(session?.mode!=='agent'||project.sessionId!==sessionId)throw Error('请在当前任务的 Agent 模式操作');
        return project.teamProjectId??undefined;
      };
      const clearUploads=async job=>{
        const remaining=[];
        for(const key of job.uploadKeys??[]){
          try{current();await auth.removeGenerationReference(key);}
          catch{remaining.push(key);}
        }
        if(remaining.length!==(job.uploadKeys??[]).length)save({...job,uploadKeys:remaining});
      };
      if(action==='reference'){
        await bound();
        if(!['image','video'].includes(args.kind))throw Error('无效的参考模式');
        const {reference,bytes}=await stageReference(directory,sessionId,args.path,args.kind==='image');
        current();
        if(args.kind==='image'){
          await core.call('courseware.mediaCanvas.image.reference.import',{
            sessionId,principalKey:principal.key,bytesBase64:bytes.toString('base64'),
            mimeType:reference.mimeType,width:reference.width,height:reference.height,
          });
          current();
        }
        current();
        const {preview,...metadata}=reference;
        db.query('INSERT OR IGNORE INTO generation_references(scope,digest,metadata,bytes) VALUES(?,?,?,?)')
          .run(scope,reference.revision,JSON.stringify(metadata),bytes);
        return reference;
      }
      if(action==='models')return client.models(true);
      if(action==='list')return db.query('SELECT record,bytes IS NOT NULL AS cached FROM video_orders WHERE scope=? ORDER BY rowid DESC').all(scope)
        .map(row=>({...JSON.parse(row.record),cached:!!row.cached}));
      if(action==='quote')return client.quote(args.model,args.durationSeconds,args.referenceVideoSeconds,args.measured,args.operation==='edit',args.resolution);
      if(action==='submit'){
        const project=await bound();
        if(typeof args.key!=='string'||!uuid.test(args.key))throw Error('视频订单编号无效');
        const {revision,document}=await core.call('courseware.mediaCanvas.get',{sessionId,projectId:'canvas:'+sessionId});
        const draft=document?.drafts.find(item=>item.id===args.draftId);
        if(!draft||draft.kind!=='video'||revision!==args.expectedRevision||draft.revision!==args.expectedDraftRevision)throw Error('视频草稿已变化，请重新确认');
        const operation=args.operation==='edit'||args.operation==='extend'?args.operation:undefined;
        if(operation&&draft.references.length!==1)throw Error('请选择一段原视频');
        const mxapi=typeof args.model==='string'&&args.model.startsWith('mxapi-');
        if(args.ratio!==undefined&&!['16:9','9:16','1:1','4:3','3:4','21:9','adaptive'].includes(args.ratio))throw Error('无效的视频比例');
        const frameRoles=args.frameRoles;
        if(frameRoles!==undefined&&(!Array.isArray(frameRoles)||frameRoles[0]!=='first_frame'||frameRoles.length>2||
          (frameRoles.length===2&&frameRoles[1]!=='last_frame')||frameRoles.length!==draft.references.length||operation))
          throw Error('请选择首帧，尾帧可选');
        const input={kind:'video',model:args.model,input:draft.prompt,parameters:{duration:operation==='edit'?-1:args.durationSeconds,
          ...(operation?{ratio:'adaptive',omni_reference_task_type:operation}:args.ratio?{ratio:args.ratio}:{}),
          ...(args.resolution?{resolution:args.resolution}:{}),...(frameRoles?{frameRoles}:{})}};
        const uploads=[];
        const counts={image:0,video:0,audio:0};
        let inlineBytes=0, videoMs=0, audioMs=0;
        const references=[];
        for(const ref of draft.references){
          const digest=ref.revision;
          let bytes, kind, mimeType, durationMs, sha256=digest;
          if(ref.assetId==='canvas-upload:'+digest){
            const row=db.query('SELECT metadata,bytes FROM generation_references WHERE scope=? AND digest=?').get(scope,digest);
            if(!row)throw Error('请重新添加已丢失的参考文件：'+ref.label);
            ({kind,mimeType,durationMs}=JSON.parse(row.metadata));
            bytes=Buffer.from(row.bytes);
          }else if(ref.assetId.startsWith('canvas-image:')){
            const intentId=ref.assetId.slice(13);
            const saved=await core.call('courseware.mediaCanvas.image.asset.get',{sessionId,principalKey:principal.key,intentId});
            const asset=saved.intent?.asset;
            if(!asset||asset.sha256!==digest||asset.byteLength>8*1024*1024)throw Error('参考图已变化或大于 8 MiB');
            kind='image';
            mimeType=asset.mimeType;
            bytes=Buffer.from(await Bun.file(saved.path).arrayBuffer());
          }else if(ref.assetId.startsWith('canvas-video:')){
            const source=load(ref.assetId.slice(13));
            if(source.state!=='ready'||source.task?.taskId!==digest||source.project!==project)throw Error('原视频版本已变化');
            if(draft.references.length===1&&(!args.measured||operation==='edit')){
              input.parameters.canvasReferenceVideoTaskId=digest;
              continue;
            }
            const archived=await this.run(sessionId,'archive',{key:source.key});
            ({bytes,mimeType}=archived);
            ({durationMs}=await probeMedia(join(directory,'media-tmp'),bytes,true));
            kind='video';
            sha256=referenceDigest(bytes);
          }else throw Error('无法读取参考素材：'+ref.label);

          if(!Object.hasOwn(counts,kind)||!bytes?.length||referenceDigest(bytes)!==sha256)
            throw Error('参考文件已损坏：'+ref.label);
          counts[kind]++;
          if(kind==='video'){
            if(bytes.length>16*1024*1024||!durationMs||durationMs<2000)throw Error('参考视频过大或时长不足：'+ref.label);
            const payload={kind,sha256,durationMs};
            videoMs+=durationMs;
            uploads.push({payload,bytes,mimeType});
            references.push(payload);
          }else{
            inlineBytes+=bytes.length;
            if(kind==='audio')audioMs+=durationMs;
            if(kind==='audio'&&mxapi){
              const payload={kind:'audioUrl',sha256,durationMs};
              uploads.push({payload,bytes,mimeType});
              references.push(payload);
            }else references.push({kind,asset:{sha256,mimeType,byteLength:bytes.length,bytesBase64:bytes.toString('base64')}});
          }
        }
        if(counts.image>4||counts.video>2||counts.audio>2||inlineBytes>12*1024*1024||videoMs>15000||audioMs>15000)
          throw Error('图片最多 4 张，视频和音频各最多 2 段且各合计不超过 15 秒，图片和音频合计不超过 12 MiB');
        if(!mxapi&&counts.audio&&!counts.image&&!counts.video)throw Error('使用参考音频时，请同时添加一张图片或一段视频');
        if(operation&&(!mxapi||(!counts.video&&!input.parameters.canvasReferenceVideoTaskId)))
          throw Error('当前模型或素材不支持该视频操作');
        if(frameRoles){
          const model=(await client.models(true)).find(model=>model.model===args.model);
          if(!model?.supportsFirstLastFrames||counts.image!==frameRoles.length)throw Error('所选模型或素材不支持首尾帧');
          if(model.framesRequireAdaptiveRatio)input.parameters.ratio='adaptive';
        }else if(mxapi&&(references.length>1||counts.audio)){
          const model=(await client.models()).find(model=>model.model===args.model);
          if(!model?.supportsMultimodalReference)throw Error('该 MXAPI 视频模型仅支持一张参考图或一段参考视频');
          if(!counts.image&&!counts.video&&!model.supportsAudioOnlyReference)
            throw Error('该 MXAPI 视频模型需要同时添加参考图或参考视频');
        }
        if(!frameRoles&&references.length===1&&references[0].kind==='image'&&(mxapi||draft.references[0].assetId.startsWith('canvas-image:')))
          input.referenceImage=references[0].asset;
        else if(references.length)input.references=references;
        current();
        const job={key:args.key,title:draft.title,prompt:draft.prompt,project,hash:requestHash(input),state:'submission_unknown',task:null};
        const inserted=db.query('INSERT OR IGNORE INTO video_orders(scope,key,record) VALUES(?,?,?)').run(scope,job.key,JSON.stringify(job));
        if(!inserted.changes){
          const old=load(job.key);
          if(old.hash!==job.hash||old.project!==project)throw Error('视频订单已绑定另一份素材');
          return old;
        }
        try{
          for(const {payload,bytes,mimeType} of uploads){
            current();
            const uploaded=await auth.uploadGenerationReference(bytes,mimeType);
            (job.uploadKeys??=[]).push(uploaded.key);
            save(job);
            payload.url=uploaded.url;
          }
        }catch(error){
          save({...job,state:'failed'});
          await clearUploads({...job,state:'failed'});
          throw error;
        }
        const task=await client.submit(job.key,input,args.quote,project,current,async()=>{
          if(await bound()!==project)throw Error('视频任务归属已变化');
          const latest=await core.call('courseware.mediaCanvas.get',{sessionId,projectId:'canvas:'+sessionId});
          if(latest.revision!==revision)throw Error('视频草稿已变化，请重新确认');
          return project;
        },args.durationSeconds,true);
        current();
        const updated={...job,state:task.state,task};
        save(updated);
        if(['ready','failed','cancelled'].includes(task.state))await clearUploads(updated);
        return load(job.key);
      }
      const job=load(args.key);
      const ref=job.task&&{taskId:job.task.taskId,requestHash:job.hash,idempotencyKey:job.key};
      if(action==='status'){
        const task=ref?await client.get(ref):await client.find({idempotencyKey:job.key,requestHash:job.hash});
        current();
        if(task)save({...job,state:task.state,task});
        const updated=task?{...job,state:task.state,task}:job;
        if(['ready','failed','cancelled'].includes(updated.state))await clearUploads(updated);
        return load(job.key);
      }
      if(action==='generatedReference'){
        if(job.state!=='ready'||!job.task?.taskId)throw Error('原视频尚未完成');
        if(args.direct)return {assetId:'canvas-video:'+job.key,revision:job.task.taskId,label:job.title,kind:'video'};
        const {bytes}=await this.run(sessionId,'archive',{key:job.key});
        const {durationMs}=await probeMedia(join(directory,'media-tmp'),bytes,true);
        return {assetId:'canvas-video:'+job.key,revision:job.task.taskId,label:job.title,kind:'video',durationMs};
      }
      if(action==='archive'){
        if(!ref||job.state!=='ready')throw Error('视频尚未完成');
        if(!job.cached){
          const {bytes}=await client.download(ref,true);
          current();
          save(job,bytes);
        }
        return {key:job.key,mimeType:'video/mp4',bytes:Buffer.from(db.query('SELECT bytes FROM video_orders WHERE scope=? AND key=?').get(scope,job.key).bytes)};
      }
      throw Error('无效的视频画布操作');
    },
  };
}
