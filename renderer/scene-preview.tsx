import React from 'react';
import {createRoot} from 'react-dom/client';
import {MaicQuiz} from './vendor/packages/courseware-runtime/src/player/components/courseware/MaicQuiz';
import {MaicSlidePreview} from './vendor/packages/courseware-runtime/src/player/components/courseware/MaicSlidePreview';
import {createMaicInteractionCanvas} from './vendor/packages/courseware-runtime/src/maic-interaction-canvas';
import './vendor/packages/courseware-runtime/src/player.css';
import './vendor/packages/courseware-runtime/src/maic-quiz.css';

const params=new URLSearchParams(location.search);
const container=document.getElementById('root')!;
const root=createRoot(container,{onUncaughtError(error){container.textContent=`预览无法显示：${error instanceof Error?error.message:String(error)}`;}});
async function render(){
  const response=await fetch(`/api/workflow?id=${encodeURIComponent(params.get('session')??'')}`,{cache:'no-store'});
  if(!response.ok)throw Error('无法读取课件规划');
  const {plan}=await response.json();
  if(!plan||plan.sha256!==params.get('plan'))throw Error('课件规划已变化，请重新打开预览');
  const page=plan.pages.find((item:any)=>item.pageId===params.get('page'));
  if(!page)throw Error('页面不存在');
  const content=page.quiz?<MaicQuiz content={page.quiz}/>:page.teaching?.question?.text?<MaicSlidePreview canvas={createMaicInteractionCanvas(page.pageId,page.title,page.teaching.question.text)}/>:null;
  if(!content)throw Error('此页面没有可预览的互动内容');
  root.render(<div data-player-mode="preview">{content}</div>);
}
void render().catch(error=>root.render(<p role="alert">{error instanceof Error?error.message:String(error)}</p>));
