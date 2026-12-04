import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {root} from './core.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {startServer} from './server.mjs';
import {teamOnlineDeployment} from './team-online.mjs';

const groupId='f56034cf-ba11-4a7f-a682-297e123328df';
const projectId='6d98f323-8272-4bdb-aa0b-0dd753328105';
const sourceId='08f01b38-7664-4c47-b891-fbe5cc598c16';
const token='a'.repeat(43);
const buildId='a'.repeat(64),manifestSha256='b'.repeat(64);
const group={groupId,name:'科学组',role:'OWNER',memberCount:1,archived:false};
const project={projectId,title:'光合作用',ownerUserId:11,createdAt:'2026-11-26T00:00:00Z',role:'VIEWER',groupId,teachingReady:true};

test('team directory, invitations and read-only online mount use the current platform account',async t=>{
  const observed=[];
  let revokeViewer=false;
  const remote=createServer(async (request,response)=>{
    const chunks=[];
    for await(const chunk of request)chunks.push(chunk);
    const body=chunks.length?JSON.parse(Buffer.concat(chunks)):null;
    observed.push({method:request.method,url:request.url,body,auth:request.headers.authorization});
    const path=request.url.split('?')[0];
    let data,code=200;
    if(path==='/courseware/team/projects')data=[project];
    else if(path==='/courseware/team/groups')data=[group];
    else if(path===`/courseware/team/groups/${groupId}/invitation`)data=request.method==='POST'?{token}:null;
    else if(path==='/courseware/team/groups/invitations/preview'||path==='/courseware/team/groups/invitations/accept')data={groupId,name:group.name};
    else if(path===`/courseware/team/projects/${projectId}/publish/shared/fixed-playback`){
      const pptxType='application/vnd.openxmlformats-officedocument.presentationml.presentation';
      const files=[['manifest.json',manifestSha256],['package.json',buildId],['report.json','c'.repeat(64)],['source.pptx','d'.repeat(64)]]
        .map(([path,sha256])=>({file:{path,sha256,mimeType:path==='source.pptx'?pptxType:'application/json',byteLength:1},
          downloadUrl:'https://files.aliyuncs.com/signed?key=fixture'}));
      const build={buildId,snapshotId:sourceId,packageSha256:buildId};
      data={pointer:{...build,projectId,channel:'shared',version:1},
        fixedBuild:{build,manifestSha256,files,expiresAt:new Date(Date.now()+3_600_000).toISOString()}};
    }else if(/\/native-clients\/[a-f0-9-]+$/u.test(path)){
      data=null;
      if(revokeViewer)code=46100;
    }else if(path===`/courseware/team/projects/${projectId}/editing-session/open`){
      const config={documentType:'slide',document:{key:'lesson-doc',fileType:'pptx',permissions:{edit:false}},
        editorConfig:{mode:'view',user:{id:'tenant-9-user-15-client-'+body.clientId}}};
      const exp=Math.floor(Date.now()/1000)+90;
      data={projectId,sessionEpoch:1,source:{revision:sourceId,sha256:'f'.repeat(64)},documentKey:'lesson-doc',
        docsUserId:config.editorConfig.user.id,expiresAtEpochMillis:exp*1000,clientId:body.clientId,
        configJson:JSON.stringify({...config,token:'eyJhbGciOiJIUzI1NiJ9.'+Buffer.from(JSON.stringify({...config,exp})).toString('base64url')+'.signed'})};
    }
    response.writeHead(data===undefined?404:200,{'content-type':'application/json'});
    response.end(JSON.stringify({code,data}));
  });
  await new Promise(resolve=>remote.listen(0,'127.0.0.1',resolve));
  t.after(()=>remote.close());
  const origin='http://127.0.0.1:'+remote.address().port;
  const previous=process.env.DECKWISE_PLATFORM_BASE_URL;
  process.env.DECKWISE_PLATFORM_BASE_URL=origin;
  t.after(()=>{if(previous===undefined)delete process.env.DECKWISE_PLATFORM_BASE_URL;else process.env.DECKWISE_PLATFORM_BASE_URL=previous;});
  const directory=await mkdtemp(join(root,'.tools/results/team-'));
  const app=await startServer({port:0,directory});
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const post=async(path,body,status=200)=>{
    const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    const data=await response.json();
    assert.equal(response.status,status,JSON.stringify(data));
    return data;
  };
  const groups=(input,status)=>post('/api/team/groups',input,status);
  await groups({action:'list'},400);
  const auth=app.agents.auth;
  auth.accessToken='team-token';
  auth.setState({status:'authenticated',profile:{tenantId:9,userId:15}});
  assert.deepEqual(await groups({action:'list'}),[group]);
  assert.deepEqual(await post('/api/team',{action:'list'}),{projects:[project]});
  assert.match(observed.at(-1).url,/includeTitle=true&includeGroups=true&includeTeachingReady=true/);
  const {link}=await groups({action:'createInvitation',groupId});
  assert.equal(link,origin+'/courseware/team/groups/invite#'+token);
  const before=observed.length;
  await groups({action:'previewInvitation',link:link.replace(origin,'https://different.example')},400);
  assert.equal(observed.length,before);
  assert.deepEqual(await groups({action:'previewInvitation',link}),{groupId,name:group.name});
  assert.deepEqual(observed.at(-1).body,{token});
  assert.deepEqual(await groups({action:'acceptInvitation',link}),{groupId,name:group.name});
  await groups({action:'revokeInvitation',groupId});
  assert.deepEqual(observed.at(-1),{method:'DELETE',url:`/courseware/team/groups/${groupId}/invitation`,body:null,auth:'Bearer team-token'});

  const play=await post('/api/team',{action:'play',projectId,channel:'shared'});
  const playToken=new URL(play.url).searchParams.get('token');
  const preview=await (await fetch(app.url+'/classroom-preview/data/'+playToken)).json();
  assert.equal(preview.team.expected.buildId,buildId);
  assert.equal(preview.team.selection.files[0].downloadUrl,'');

  const launch=await post('/api/team/online',{action:'open',projectId});
  assert.equal(launch.readOnly,true);
  assert.equal(launch.configJson,undefined);
  const url=new URL(launch.url);
  assert.notEqual(url.origin,app.url);
  const response=await fetch(url);
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  const html=await response.text();
  assert.ok(html.includes(JSON.stringify(url.href)));
  assert.match(html,/lesson-doc/);
  assert.equal((await fetch(url)).status,410);
  const bridge=(body,origin=url.origin)=>fetch(new URL('bridge',url),{
    method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify(body),
  });
  assert.equal((await bridge({type:'poll'},'https://different.example')).status,403);
  assert.equal((await bridge({type:'ready',requestId:'wrong'})).status,400);
  assert.deepEqual(await (await bridge({type:'poll'})).json(),{state:'opening'});

  const command=JSON.parse(html.match(/const pins = (.+);/)[1]).open;
  const {configJson,expiresAtEpochMillis,...binding}=command;
  revokeViewer=true;
  assert.equal((await bridge({...binding,type:'ready'})).status,200);
  let state;
  for(let i=0;i<25;i++){
    state=await (await bridge({type:'poll'})).json();
    if(state.state==='error')break;
    await delay(20);
  }
  assert.deepEqual(state,{state:'error',error:'COURSEWARE_ONLINE_ACCESS_CHANGED'});
  assert.ok(observed.some(call=>/\/native-clients\/[a-f0-9-]+$/u.test(call.url)&&call.body?.nativeReady===false));

  auth.setState({status:'signedOut'});
  assert.deepEqual(await (await bridge({type:'poll'})).json(),{state:'error',error:'COURSEWARE_ONLINE_AUTH_CHANGED'});
  await post('/api/team/online',{action:'close',token:launch.token});
  assert.equal((await bridge({type:'poll'})).status,404);
});

test('team Docs deployment uses pinned paths and rejects arbitrary API endpoints',()=>{
  assert.equal(new URL(teamOnlineDeployment({}).apiUrl).pathname,'/deckwise-office/web-apps/apps/api/documents/api.js');
  assert.throws(()=>teamOnlineDeployment({
    DECKWISE_DOCS_ONLINE_ENTRY_URL:'https://desk.example/courseware-online.html',
    DECKWISE_DOCS_API_URL:'https://desk.example/another/api.js',
  }),/INVALID_DEPLOYMENT/);
});

test('assignment works with the editor closed, rejects stale reviews, and resumes an interrupted sync',async()=>{
  const {teamAssignment}=await import('./team-assignment.mjs');
  const session={id:'local-lesson',title:'光合作用',mode:'agent',projectPath:'/workspace'};
  let revision=1, project, shared=false, synced=false, failBinding=true, created=0,syncs=0,shares=0,valid=true;
  let task={generatedPath:'/workspace/lesson.pptx'};
  let sha256='f'.repeat(64),visible;
  const assign=teamAssignment({
    auth:{
      getCoursewarePrincipal:()=>({assertCurrent:()=>{if(!valid)throw Error('account changed');}}),
      coursewareMedia:{
        getTeamProjects:async()=>project?[{...project}]:[],
        createTeamProject:async(title,_,sessionId)=>{
          assert.equal(title,session.title);assert.equal(sessionId,session.id);
          if(!project){created++;project={projectId,role:'OWNER',teachingReady:false};}
          return projectId;
        },
        coursewareGroups:async input=>{
          if(input.action==='list')return [group];
          if(input.action==='review')return {version:revision,recipients:[],outsideCollaborators:[]};
          assert.equal(input.action,'share');assert.equal(input.keepOutsideAccess,false);
          assert.ok(synced);assert.equal(input.version,revision);shares++;shared=true;project.groupId=groupId;
        },
      },
    },
    core:{call:async(method,input)=>{
      if(method==='courseware.task.get')return {task};
      assert.equal(method,'courseware.task.bindTeam');assert.equal(input.teamProjectId,projectId);assert.ok(shared);
      if(failBinding){failBinding=false;throw Error('interrupted binding');}
      task={...task,teamProjectId:projectId};
    }},
    sessionOf:async()=>session,visibleEditor:()=>visible,isBusy:()=>false,
    readSourceHash:async(workspace,path)=>{assert.equal(workspace,session.projectPath);assert.equal(path,task.generatedPath);return sha256;},
    prepareTeamSource:async(sessionId,sourceHash,check,id)=>{
      assert.equal(sessionId,session.id);assert.equal(sourceHash,sha256);assert.equal(id,projectId);
      check();syncs++;synced=true;project.teachingReady=true;
    },
  });
  const review=()=>assign({action:'review',sessionId:session.id,groupId});
  const confirm=review=>assign({action:'confirm',sessionId:session.id,groupId,review});
  const previousSource=await review();
  sha256='e'.repeat(64);
  await assert.rejects(confirm(previousSource),/课件或团队访问范围已变化/);
  visible={sessionId:session.id,editor:{status:()=>({sourcePath:task.generatedPath,dirty:true})}};
  await assert.rejects(review(),/请先保存当前课件/);
  visible=undefined;
  const stale=await review();
  revision++;
  await assert.rejects(confirm(stale),/访问范围已变化/);
  await assert.rejects(confirm({...await review(),groupId:sourceId}),/访问范围已变化/);
  assert.equal(created,0);
  await assert.rejects(confirm(await review()),/interrupted binding/);
  await confirm(await review());
  assert.equal(task.teamProjectId,projectId);
  assert.equal(created,1);assert.equal(syncs,1);assert.equal(shares,1);
  assert.deepEqual(await assign({action:'list',sessionId:session.id}),{groups:[group],groupId,needsSync:false});
  valid=false;
  await assert.rejects(review(),/account changed/);
});
