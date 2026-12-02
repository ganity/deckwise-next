import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {delimiter,join} from 'node:path';
import test from 'node:test';
import {root} from './core.mjs';
import {startServer} from './server.mjs';

test('project creation groups local roots and activates a cloned repository',async t=>{
  const directory=await mkdtemp(join(root,'.tools/results/project-create-'));
  const primary=join(directory,'course'),materials=join(directory,'materials'),gitBin=join(directory,'bin');
  await Promise.all([primary,materials,gitBin].map(path=>mkdir(path)));
  await writeFile(join(gitBin,'git'),[
    '#!/bin/sh',
    '[ "$1" = clone ] && [ "$2" = -- ] && [ "$3" = https://example.com/team/training.git ] || exit 1',
    'mkdir -- "$4"',
  ].join('\n'),{mode:0o700});
  const originalPath=process.env.PATH;
  process.env.PATH=gitBin+delimiter+originalPath;
  t.after(()=>{process.env.PATH=originalPath;});
  const app=await startServer({port:0,directory});t.after(()=>app.close());
  const create=async(data,status=200)=>{
    const response=await fetch(app.url+'/api/project/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
    const result=await response.json();
    assert.equal(response.status,status,JSON.stringify(result));
    return result;
  };
  const {group}=await create({source:'local',name:'联合项目',folders:[primary,materials,primary]});
  assert.equal(group.primaryPath,primary);
  assert.deepEqual(group.roots.map(root=>root.path),[primary,materials]);
  const data=await (await fetch(app.url+'/api/bootstrap')).json();
  assert.equal(data.projects.find(project=>project.path===primary).name,'联合项目');
  await create({source:'local',name:'不支持的路径',folders:['/tmp']},400);
  await create({source:'git',url:'file:///tmp/training.git',parentPath:directory},400);
  const cloned=await create({source:'git',url:'https://example.com/team/training.git',parentPath:directory});
  assert.equal(cloned.project.name,'training');
  assert.equal(cloned.project.path,join(directory,'training'));
  assert.equal((await app.core.call('workspace.get')).workspace.path,cloned.project.path);
});
