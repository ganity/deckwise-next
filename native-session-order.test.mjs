import test from 'node:test';import assert from 'node:assert/strict';import {compareSessions,sortSidebarProjects} from './native/session-order.ts';
test('original sidebar ordering compares actual dates, keeps missing dates last and ties stable',()=>{
 const early={id:'b',title:'alpha',createdAt:'2026-11-07T09:00:00+08:00',updatedAt:'2026-11-07T09:00:00+08:00'},late={id:'a',title:'Alpha',createdAt:'2026-11-07T02:00:00Z',updatedAt:'2026-11-07T02:00:00Z'},missing={id:'c',createdAt:'invalid'};
 const order=sort=>[missing,early,late].sort((a,b)=>compareSessions(a,b,sort)).map(item=>item.id);
 assert.deepEqual(order('recent'),['a','b','c']);assert.deepEqual(order('created'),['a','b','c']);assert.deepEqual(order('oldest'),['b','a','c']);
 assert.ok(compareSessions(early,late,'name')>0);assert.ok(compareSessions({id:'b'},{id:'a'},'recent')>0);
});

test('project sorting follows session dates, names, pins and archive visibility',()=>{
 const projects=[{path:'/b',name:'Beta'},{path:'/a',name:'Alpha'},{path:'/c',name:'Charlie'},{path:'/d',name:'Delta'}];
 const sessions=[{id:'a1',projectPath:'/a',createdAt:'2024-01-01',updatedAt:'2024-04-01'},{id:'a2',projectPath:'/a',createdAt:'2024-03-01',updatedAt:'2024-03-01'},{id:'b1',projectPath:'/b',createdAt:'2024-02-01',updatedAt:'2024-05-01'},{id:'c1',projectPath:'/c',createdAt:'2023-01-01',updatedAt:'2025-01-01'}];
 const sidebar={sessions:{c1:{archived:true}},projects:{'/d':{pinned:true},'/c':{archived:true}}};
 const order=(sort,state=sidebar)=>sortSidebarProjects(projects,sessions,state,sort).map(project=>project.path);
 assert.deepEqual(order('recent'),['/d','/b','/a']);
 assert.deepEqual(order('oldest'),['/d','/a','/b']);
 assert.deepEqual(order('created'),['/d','/a','/b']);
 assert.deepEqual(order('name'),['/d','/a','/b']);
 assert.deepEqual(order('recent',{...sidebar,showArchived:true}),['/d','/b','/a','/c']);
 assert.deepEqual(order('name',{...sidebar,projects:{'/b':{name:'Aardvark'}}}),['/b','/a','/c','/d']);
});

test('unnamed Windows projects sort by their folder name across drives',()=>{
 const projects=[{path:'C:\\课程\\Zulu'},{path:'D:\\课件\\Alpha'}];
 assert.deepEqual(sortSidebarProjects(projects,[],{},'name'),[projects[1],projects[0]]);
});
