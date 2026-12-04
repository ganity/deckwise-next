import {expect,open,test} from 'nsh/test';

const origin='http://127.0.0.1:8795';
const groupId='f56034cf-ba11-4a7f-a682-297e123328df';
const otherTeam='Primary School Teaching and Curriculum Development Team';
const projectId='6d98f323-8272-4bdb-aa0b-0dd753328105';
const token='08f01b38-7664-4c47-b891-fbe5cc598c16';
const bootstrap={settings:{theme:'light'},projects:[],sessions:[],groups:[],providers:[],
  auth:{status:'authenticated',profile:{tenantId:9,userId:15}}};

test('signed-in desktop opens a shared lesson from the sidebar without a local task',async()=>{
  let opened='',closed='',members='';
  let missingSource=false;
  const app=await open('./App.tsx',{width:1400,height:950,network:{
    [origin+'/api/bootstrap']:{body:bootstrap},
    ['POST '+origin+'/api/team']:{body:{projects:[{projectId,groupId,title:'光合作用',role:'VIEWER',ownerUserId:14}]}},
    ['POST '+origin+'/api/team/groups']:request=>{
      const {action,groupId:id}=JSON.parse(request.body??'{}');
      if(action==='members'){members=id;return {body:[{userId:15,name:'林老师',role:'MEMBER'}]};}
      return {body:[{groupId,name:'科学组',role:'MEMBER',archived:false,memberCount:1},
        {groupId:'other-team',name:otherTeam,role:'MEMBER',archived:false,memberCount:8}]};
    },
    ['POST '+origin+'/api/team/online']:request=>{
      const value=JSON.parse(request.body??'{}');
      if(value.action==='close'){closed=value.token;return {body:{closed:true}};}
      opened=value.projectId;
      if(missingSource)return {status:400,body:{error:'COURSEWARE_ONLINE_PLATFORM_46402'}};
      return {body:{token,url:`http://127.0.0.1:9412/online-editor/${token}/`,readOnly:true}};
    },
    [`http://127.0.0.1:9412/online-editor/${token}/`]:{body:'<html><title>在线课件</title></html>'},
  }});
  await app.waitFor('label:打开团队课件 光合作用');
  await app.press('label:打开团队课件 光合作用');
  await app.waitFor('text:只读');
  expect(opened).toBe(projectId);
  await app.press('label:关闭在线课件');
  await app.waitUntil(()=>closed===token);
  missingSource=true;
  await app.press('label:打开团队课件 光合作用');
  await app.waitFor('text:课件还没有保存稿。请课件所有者从原任务保存课件和讲解词，再重新归属团队。');
  await app.press('label:关闭在线课件');
  await app.press('label:管理教学团队');
  await app.waitFor('id:work-panel >> label:切换到 教学团队');
  await app.waitFor('id:work-panel >> label:团队操作');
  expect(app.shows('id:main-pane >> id:home-hero')).toBe(true);
  await app.press('label:关闭 教学团队');
  await app.waitFor('id:work-panel',{state:'gone'});
  await app.press('label:科学组');
  await app.waitFor('id:work-panel >> label:切换到 教学团队');
  await app.waitFor('label:打开 光合作用');
  await app.press('id:team-workspace >> label:切换团队');
  await app.chooseMenuItem(otherTeam);
  await app.waitFor('id:team-workspace >> text:'+otherTeam);
  await app.waitFor('text:暂无团队课件');
  await app.press('id:team-workspace >> label:切换团队');
  await app.chooseMenuItem('科学组');
  await app.waitFor('label:打开 光合作用');
  expect(members).toBe('');
  expect(app.shows('label:播放团队版')).toBe(false);
  await app.waitFor('label:光合作用 操作');
  await app.press('id:work-panel >> label:成员');
  await app.waitFor('text:林老师');
  expect(members).toBe(groupId);
  expect(app.shows('label:创建邀请链接')).toBe(false);
},60000);
