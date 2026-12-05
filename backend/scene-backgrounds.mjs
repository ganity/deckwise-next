import {createCanvas} from '@napi-rs/canvas';
import {decodeImageCanvas} from './electron-adapter.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const hash = /^[a-f0-9]{64}$/u;
const page = /^scene-\d{3}$/u;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const mime = bytes => bytes[0]===255&&bytes[1]===216?'image/jpeg':
  bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':undefined;

// A reviewed redraw supersedes an earlier uploaded background only when that page's master actually switches.
function activeHistory(history,images,planSha256,pageId) {
  const master=images.find(row=>row.current&&row.selected&&row.manualSelection&&row.planSha256===planSha256&&
    row.pageId===pageId&&row.target.kind==='visualMaster')?.intentId??null;
  return {master,items:history.filter(item=>item.master===undefined||item.master===master)};
}

export class SceneBackgrounds {
  constructor(directory,sessionId) {
    this.directory=join(directory,'scene-backgrounds',sessionId);
    this.tail=Promise.resolve();
  }
  async get(planSha256) {
    if(!hash.test(planSha256))throw Error('课件规划无效');
    return readFile(join(this.directory,planSha256+'.json'),'utf8').then(JSON.parse,error=>{
      if(error.code==='ENOENT')return {};
      throw error;
    });
  }
  selected(history,planSha256,images) {
    return Object.fromEntries(Object.entries(history).flatMap(([pageId,items])=>{
      const selected=activeHistory(items,images,planSha256,pageId).items.at(-1);
      return selected?[[pageId,selected]]:[];
    }));
  }
  async image(id) {
    if(!hash.test(id))throw Error('图片引用无效');
    const bytes=await readFile(join(this.directory,id+'.image'));
    const type=mime(bytes);
    if(!type||sha256(bytes)!==id)throw Error('已保存的背景原图不可用');
    return {bytes,mime:type};
  }
  change({planSha256,pageId,expected,id,bytes,name,images=[]}) {
    const operation=this.tail.then(async()=>{
      if(!page.test(pageId))throw Error('课件页面无效');
      const backgrounds=await this.get(planSha256);
      const {items:prior,master}=activeHistory(backgrounds[pageId]??[],images,planSha256,pageId);
      if((prior.at(-1)?.id??null)!==expected)throw Error('背景已改变，请刷新目标页');
      if(id){
        if(!bytes?.length||bytes.length>30*1024*1024||!mime(bytes)||sha256(bytes)!==id)
          throw Error('原图背景支持 30 MB 内的 PNG 和 JPEG');
        if(expected===id)return {selected:prior.at(-1),canUndo:prior.length>0};
        await mkdir(this.directory,{recursive:true,mode:0o700});
        await writeFile(join(this.directory,id+'.image'),bytes,{flag:'wx',mode:0o600}).catch(error=>{if(error.code!=='EEXIST')throw error;});
        await this.image(id);
        backgrounds[pageId]=[...prior,{id,name,master}].slice(-20);
      }else{
        if(!prior.length)throw Error('没有可以撤销的背景改动');
        backgrounds[pageId]=prior.slice(0,-1);
      }
      const path=join(this.directory,planSha256+'.json'),temp=path+'.'+randomUUID();
      try {await writeFile(temp,JSON.stringify(backgrounds),{flag:'wx',mode:0o600});await rename(temp,path);}
      finally {await rm(temp,{force:true});}
      const updated=backgrounds[pageId];
      return {selected:updated.at(-1)??null,canUndo:updated.length>0};
    });
    this.tail=operation.catch(()=>{});
    return operation;
  }
}

export async function sceneBackgroundPreview(bytes, base, layers, load) {
  const canvas=createCanvas(640,400),ctx=canvas.getContext('2d');
  ctx.drawImage(await decodeImageCanvas(bytes),0,0,canvas.width,canvas.height);
  if(base){
    const scale=Math.min(1280/base.width,800/base.height);
    const width=Math.max(1,Math.round(base.width*scale))/2,height=Math.max(1,Math.round(base.height*scale))/2;
    const left=Math.floor(640-width)/2,top=Math.floor(400-height)/2;
    for(const layer of layers.sort((a,b)=>(a.asset.sourceZIndex??0)-(b.asset.sourceZIndex??0))){
      const [x1,y1,x2,y2]=layer.asset.normalizedBoundingBox;
      const png=await decodeImageCanvas(await load(layer.intentId));
      ctx.drawImage(png,left+x1*width/1000,top+y1*height/1000,(x2-x1)*width/1000,(y2-y1)*height/1000);
    }
  }
  return canvas.toDataURL('image/png');
}
