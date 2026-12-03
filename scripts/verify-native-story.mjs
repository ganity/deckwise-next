import {authenticated} from '../fixtures/desktop-auth.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {startServer} from '../backend/server.mjs';
import {root} from '../backend/core.mjs';
process.env.DECKWISE_NEXT_MODEL_MODE='faux';
const directory=await mkdtemp(join(root,'.tools/results/native-story-'));
const app=await startServer({port:8795,directory});app.agents.auth.setState(authenticated);let child;
const post=async(path,input)=>{const response=await fetch(app.url+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});const value=await response.json();assert.equal(response.status,200,JSON.stringify(value));return value;};
try{
 const {project}=await post('/api/project/create',{name:'故事审批验证'});
 const {session}=await post('/api/session/create',{title:'真实故事审批',projectPath:project.path,taskType:'scene',storyFirst:true});
 await app.core.call('courseware.story.begin',{sessionId:session.id});
 const story={title:'森林故事',summary:'寻找森林里的朋友',setting:'森林',objectives:['认识森林'],characters:[{name:'小熊',description:'森林里的朋友'}],beats:[{id:'one',title:'第一幕',event:'走进森林',objective:'认识森林',activity:'一起讨论'}],assumptions:[]};
 const saved=await app.core.call('courseware.story.save',{sessionId:session.id,expectedRevision:0,story});
 await assert.rejects(()=>app.core.call('courseware.story.decide',{sessionId:session.id,expectedRevision:0,sha256:saved.story.sha256,action:'approve'}));
 child=spawn('xvfb-run',['-a',process.execPath,'scripts/nsh.mjs','test','NativeStoryApproval.test.tsx','--target','linux','--junit','.tools/results/native-story-approval-junit.xml'],{cwd:root,stdio:'inherit',env:{...process.env,GDK_BACKEND:'x11'}});
 const [code]=await once(child,'exit');assert.equal(code,0,'native story test failed');
 const current=await app.core.call('courseware.story.get',{sessionId:session.id});assert.equal(current.story,null);
 console.log('PASS: live host story approval, revision guard and disable after approval');
}finally{if(child?.exitCode===null)child.kill('SIGTERM');await app.close();}
