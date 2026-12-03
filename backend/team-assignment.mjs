import {isDeepStrictEqual} from 'node:util';

export function teamAssignment({auth,core,sessionOf,getEditor,getEditorSession,isBusy}) {
  const assigningCourseware=new Set();
  return async input=>{
    const principal=auth.getCoursewarePrincipal();
    const editor=getEditor();
    const session=await sessionOf(input.sessionId);
    const check=()=>{
      principal.assertCurrent();
      const status=editor?.status();
      if(getEditor()!==editor||getEditorSession()!==session.id||session.mode!=='agent'||!status?.ready||
        status.readOnly||status.dirty||status.saving||isBusy(session.id))
        throw Error('请在当前会话打开并保存课件后再设置归属');
    };
    check();
    const sourceSha256=editor.sourceHash();
    if(!sourceSha256)throw Error('请先保存课件');
    const checkSource=()=>{
      check();
      if(editor.sourceHash()!==sourceSha256)throw Error('课件已变化，请重新核对');
    };
    const {task}=await core.call('courseware.task.get',{sessionId:session.id});
    checkSource();
    const source=task?.importPath??task?.generatedPath;
    if(!source||editor.status().sourcePath!==source)throw Error('当前编辑器与任务课件不匹配');
    const projects=await auth.coursewareMedia.getTeamProjects();
    checkSource();
    const project=projects.find(item=>item.projectId===task.teamProjectId);
    if(task.teamProjectId&&project?.role!=='OWNER')throw Error('只有课件所有者可以设置归属团队');
    const groups=()=>auth.coursewareMedia.coursewareGroups({action:'list'});
    const reviewFor=selected=>auth.coursewareMedia.coursewareGroups({action:'review',groupId:input.groupId,projectId:selected?.projectId});
    if(input.action==='list'){
      const available=await groups();
      checkSource();
      return {groups:available,groupId:project?.groupId,needsSync:project?.teachingReady===false};
    }else if(input.action==='review'){
      if(project?.groupId&&project.groupId!==input.groupId)throw Error('课件已归属其他团队');
      const review=project?.groupId?null:await reviewFor(project);
      checkSource();
      return {...review,groupId:input.groupId,sourceSha256};
    }else if(input.action==='confirm'){
      if(assigningCourseware.has(session.id))throw Error('课件正在归属团队');
      assigningCourseware.add(session.id);
      try {
        const {task:latest}=await core.call('courseware.task.get',{sessionId:session.id});
        checkSource();
        if(latest?.teamProjectId!==task.teamProjectId||(latest?.importPath??latest?.generatedPath)!==source)
          throw Error('课件团队绑定已变化，请重新读取');
        if(project?.groupId&&project.groupId!==input.groupId)throw Error('课件已归属其他团队');
        const group=(await groups()).find(item=>item.groupId===input.groupId&&!item.archived);
        checkSource();
        if(!group)throw Error('当前团队不可用');
        const review=project?.groupId?null:await reviewFor(project);
        checkSource();
        if(!isDeepStrictEqual({...review,groupId:input.groupId,sourceSha256},input.review))throw Error('课件或团队访问范围已变化，请重新核对');
        let target=project;
        if(!target){
          const projectId=await auth.coursewareMedia.createTeamProject(session.title.trim().slice(0,120)||'课件',undefined,session.id);
          checkSource();
          target=(await auth.coursewareMedia.getTeamProjects()).find(item=>item.projectId===projectId);
          checkSource();
          if(target?.role!=='OWNER'||(target.groupId&&target.groupId!==input.groupId))
            throw Error('当前账号无法将此课件归属该团队');
        }
        if(target.teachingReady!==true){
          await editor.prepareTeamSource(target.projectId);
          checkSource();
        }
        if(!target.groupId){
          const latestReview=await reviewFor(target);
          checkSource();
          if(!isDeepStrictEqual(latestReview,review))throw Error('团队访问范围已变化，请重新核对');
          await auth.coursewareMedia.coursewareGroups({action:'share',groupId:input.groupId,projectId:target.projectId,...review,keepOutsideAccess:false});
          checkSource();
        }
        await core.call('courseware.task.bindTeam',{sessionId:session.id,teamProjectId:target.projectId});
        checkSource();
        return {assigned:true};
      } finally { assigningCourseware.delete(session.id); }
    }else throw Error('无效课件团队归属操作');
  };
}
