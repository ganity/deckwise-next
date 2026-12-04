import {isDeepStrictEqual} from 'node:util';

export function teamAssignment({auth,core,sessionOf,visibleEditor,isBusy,readSourceHash,prepareTeamSource}) {
  const assigningCourseware=new Set();
  return async input=>{
    const principal=auth.getCoursewarePrincipal();
    const session=await sessionOf(input.sessionId);
    const {task}=await core.call('courseware.task.get',{sessionId:session.id});
    const source=task?.importPath??task?.generatedPath;
    if(session.mode!=='agent'||!session.projectPath||!source)throw Error('请先生成或导入并保存课件');
    principal.assertCurrent();
    const groups=()=>auth.coursewareMedia.coursewareGroups({action:'list'});
    const [projects,available]=await Promise.all([auth.coursewareMedia.getTeamProjects(),input.action==='list'?groups():undefined]);
    principal.assertCurrent();
    const project=projects.find(item=>item.projectId===task.teamProjectId);
    if(task.teamProjectId&&project?.role!=='OWNER')throw Error('只有课件所有者可以设置归属团队');
    if(input.action==='list')return {groups:available,groupId:project?.groupId,needsSync:project?.teachingReady===false};
    const reviewFor=selected=>auth.coursewareMedia.coursewareGroups({action:'review',groupId:input.groupId,projectId:selected?.projectId});
    const check=()=>{
      principal.assertCurrent();
      if(isBusy(session.id))throw Error('请等待课件任务完成后再设置归属');
      const visible=visibleEditor(),status=visible?.editor.status();
      if(status?.sourcePath===source&&(visible.sessionId!==session.id||status.readOnly||status.dirty||status.saving))
        throw Error('请先保存当前课件后再设置归属');
    };
    check();
    const sourceSha256=await readSourceHash(session.projectPath,source);
    const checkSource=async()=>{
      check();
      if(await readSourceHash(session.projectPath,source)!==sourceSha256)throw Error('课件已变化，请重新核对');
      check();
    };
    if(input.action==='review'){
      if(project?.groupId&&project.groupId!==input.groupId)throw Error('课件已归属其他团队');
      const review=project?.groupId?null:await reviewFor(project);
      await checkSource();
      return {...review,groupId:input.groupId,sourceSha256};
    }else if(input.action==='confirm'){
      if(assigningCourseware.has(session.id))throw Error('课件正在归属团队');
      assigningCourseware.add(session.id);
      try {
        const {task:latest}=await core.call('courseware.task.get',{sessionId:session.id});
        check();
        if(latest?.teamProjectId!==task.teamProjectId||(latest?.importPath??latest?.generatedPath)!==source)
          throw Error('课件团队绑定已变化，请重新读取');
        if(project?.groupId&&project.groupId!==input.groupId)throw Error('课件已归属其他团队');
        const group=(await groups()).find(item=>item.groupId===input.groupId&&!item.archived);
        check();
        if(!group)throw Error('当前团队不可用');
        const review=project?.groupId?null:await reviewFor(project);
        await checkSource();
        if(!isDeepStrictEqual({...review,groupId:input.groupId,sourceSha256},input.review))throw Error('课件或团队访问范围已变化，请重新核对');
        let target=project;
        if(!target){
          const projectId=await auth.coursewareMedia.createTeamProject(session.title.trim().slice(0,120)||'课件',undefined,session.id);
          check();
          target=(await auth.coursewareMedia.getTeamProjects()).find(item=>item.projectId===projectId);
          check();
          if(target?.role!=='OWNER'||(target.groupId&&target.groupId!==input.groupId))
            throw Error('当前账号无法将此课件归属该团队');
        }
        if(target.teachingReady!==true){
          await prepareTeamSource(session.id,sourceSha256,check,target.projectId);
          await checkSource();
        }
        if(!target.groupId){
          const latestReview=await reviewFor(target);
          await checkSource();
          if(!isDeepStrictEqual(latestReview,review))throw Error('团队访问范围已变化，请重新核对');
          await auth.coursewareMedia.coursewareGroups({action:'share',groupId:input.groupId,projectId:target.projectId,...review,keepOutsideAccess:false});
          check();
        }
        await core.call('courseware.task.bindTeam',{sessionId:session.id,teamProjectId:target.projectId});
        check();
        return {assigned:true};
      } finally { assigningCourseware.delete(session.id); }
    }else throw Error('无效课件团队归属操作');
  };
}
