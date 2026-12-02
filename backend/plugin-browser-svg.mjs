import {readFile,realpath,stat} from 'node:fs/promises';
import {dirname,extname,resolve} from 'node:path';
import {within} from './core.mjs';

const imageTypes={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp'};

export async function screenshotSvg(page,path,workspace) {
  if(extname(path).toLowerCase()!=='.svg'||(await stat(path)).size>10_000_000)throw Error('请选择 10 MB 以内的项目 SVG 文件');
  const markup=await readFile(path,'utf8');
  const refs=await page.evaluate(markup=>{
    const doc=new DOMParser().parseFromString(markup,'image/svg+xml');
    if(doc.querySelector('parsererror')||doc.documentElement.localName!=='svg')throw Error('无效 SVG');
    return [...new Set([...doc.querySelectorAll('image')].map(node=>node.getAttribute('href')??node.getAttribute('xlink:href')??'')
      .filter(href=>href&&!href.startsWith('#')&&!href.startsWith('data:')))];
  },markup);
  const images=Object.create(null);let imageBytes=0;
  for(const href of refs){
    const file=await realpath(resolve(dirname(path),href));
    if(!within(workspace,file))throw Error('SVG 图片必须在项目内');
    const info=await stat(file),mime=imageTypes[extname(file).toLowerCase()];
    imageBytes+=info.size;
    if(!mime||!info.isFile()||imageBytes>20_000_000)throw Error('SVG 图片类型或大小超出限制');
    images[href]=`data:${mime};base64,${(await readFile(file)).toString('base64')}`;
  }
  return page.evaluate(async({markup,images})=>{
    const svg=new DOMParser().parseFromString(markup,'image/svg+xml').documentElement;
    for(const node of svg.querySelectorAll('image')){
      const field=node.hasAttribute('href')?'href':'xlink:href',href=node.getAttribute(field);
      if(href&&Object.hasOwn(images,href))node.setAttribute(field,images[href]);
    }
    const viewBox=svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
    const width=viewBox?.[2]||Number.parseFloat(svg.getAttribute('width'));
    const height=viewBox?.[3]||Number.parseFloat(svg.getAttribute('height'));
    if(!(width>0&&height>0&&Number.isFinite(width)&&Number.isFinite(height)))throw Error('SVG 缺少有效尺寸');
    const canvas=document.createElement('canvas');canvas.width=1920;canvas.height=Math.min(2160,Math.max(1,Math.round(1920*height/width)));
    const context=canvas.getContext('2d');context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
    // Chromium disables scripts and external loads when SVG is rendered as an image.
    const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
    try{
      const image=new Image();image.src=url;await image.decode();
      context.drawImage(image,0,0,canvas.width,canvas.height);
      return canvas.toDataURL('image/png').split(',')[1];
    }finally{URL.revokeObjectURL(url);}
  },{markup,images});
}
