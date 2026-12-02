import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import {chromium} from 'playwright-core';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const source='/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A';
const dest=resolve(root,'native/origin');
const require=createRequire(resolve(root,'renderer/package.json'));
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),lucide=require('lucide-react');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
if(process.argv.includes('--verify')){
 const saved=JSON.parse(await readFile(resolve(dest,'manifest.json'),'utf8'));
 for(const [relative,sha] of Object.entries(saved.files))if(digest(await readFile(resolve(source,relative)))!==sha)throw Error('Source changed: '+relative);
 for(const [relative,sha] of Object.entries(saved.outputs))if(digest(await readFile(resolve(root,relative)))!==sha)throw Error('Copied output changed: '+relative);
 console.log(`Verified ${Object.keys(saved.files).length} original sources and ${Object.keys(saved.outputs).length} native outputs.`);
 process.exit(0);
}
const manifest={source,files:{},derived:{},outputs:{}};
await mkdir(dest,{recursive:true});
async function read(relative){const bytes=await readFile(resolve(source,relative));manifest.files[relative]=digest(bytes);return bytes;}
for(const [from,to] of [
 ['apps/desktop/src/lib/settings-search.ts','settings-search.ts'],
 ['apps/desktop/src/lib/work-panel-resize.ts','work-panel-resize.ts'],
 ['apps/desktop/src/lib/fonts.ts','fonts.ts'],
 ['packages/shared/src/font-size.ts','font-size.ts'],
])await writeFile(resolve(dest,to),await read(from));

// Keep the original catalog's wording without a React/i18next dependency.
const catalogSource=(await read('packages/i18n/src/locales/zh-CN/index.ts')).toString();
const compiled=ts.transpileModule(catalogSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const context={exports:{}};vm.runInNewContext(compiled,context);
await writeFile(resolve(dest,'labels.ts'),'// Generated from the read-only DeckWise Chinese catalog.\nexport const labels = '+JSON.stringify(context.exports.zhCN,null,2)+' as const;\n');
const chatPath='renderer/vendor/apps/desktop/src/components/ChatSurface.tsx';
const chat=await readFile(resolve(root,chatPath),'utf8');
manifest.outputs[chatPath]=digest(chat);
const start=chat.indexOf('[\n                    [');
const end=chat.indexOf('].map(([label, prompt])',start);
if(start<0||end<0)throw Error('Home quickstart source changed');
const prompts=vm.runInNewContext(chat.slice(start,end+1));
await writeFile(resolve(dest,'quickstart.ts'),'// Copied from ChatSurface: reviewed drafts, never automatic model submissions.\nexport const quickstarts = '+JSON.stringify(prompts,null,2)+' as const;\n');
const capability=(await read('apps/desktop/src/components/settings/AgentCapabilityLayout.tsx')).toString();
const helpers=['projectDisplayName','matchesCapabilitySearch'].map(name=>{
 const start=capability.indexOf('export function '+name+'('),end=capability.indexOf('\n}',start);
 if(start<0||end<0)throw Error('Original capability helper changed: '+name);
 return capability.slice(start,end+2);
}).join('\n\n');
await writeFile(resolve(dest,'capability.ts'),'// Exact pure helpers from AgentCapabilityLayout.tsx.\n'+helpers+'\n');
const iconSource=(await read('apps/desktop/src/components/icons.tsx')).toString();
const imports=[];
for(const [,name,component] of iconSource.matchAll(/export const (Icon\w+) = icon\((\w+)\);/g)){
 if(!lucide[component])throw Error('Missing original Lucide icon '+component);
 for(const [scheme,color] of [['light','#5d5d5d'],['dark','#b4b4b4']]){
  const relative=`assets/icons/${name}-${scheme}.svg`;
  await mkdir(dirname(resolve(root,relative)),{recursive:true});
  const svg=renderToStaticMarkup(React.createElement(lucide[component],{size:24,color,strokeWidth:1.75}));
  await writeFile(resolve(root,relative),svg);manifest.derived[relative]=digest(svg);
  imports.push(`import ${name}${scheme} from '../../${relative}';`);
 }
}
const names=[...iconSource.matchAll(/export const (Icon\w+) = icon\((\w+)\);/g)].map(match=>match[1]);
await writeFile(resolve(dest,'icons.ts'),imports.join('\n')+'\nexport const originalIcons = {\n'+names.map(name=>`  ${name}:{light:${name}light,dark:${name}dark}`).join(',\n')+'\n};\n');
for(const name of ['home-mascot-light.gif','home-mascot-dark.gif']){
 await writeFile(resolve(root,'assets',name),await read('apps/desktop/src/assets/'+name));
}
for(const name of ['geist','inter','noto-sans-sc','lxgw-wenkai']){
 await mkdir(resolve(root,'assets/fonts'),{recursive:true});
 await writeFile(resolve(root,'assets/fonts',name+'.woff2'),await read('apps/desktop/src/assets/fonts/'+name+'.woff2'));
}
for(const name of ['OFL-Geist.txt','OFL-Inter.txt','OFL-NotoSansSC.txt','OFL-LXGWWenKai.txt']){
 await writeFile(resolve(root,'assets/fonts',name),await read('apps/desktop/src/assets/fonts/licenses/'+name));
}
const tokens=(await read('apps/desktop/src/styles/tokens.css')).toString();
const sizes=Object.fromEntries([...tokens.matchAll(/--text-([\w-]+): calc\((\d+(?:\.\d+)?)px \* var\(--font-scale\)\)/g)].map(([,name,size])=>[name,Number(size)]));
await writeFile(resolve(dest,'type-ramp.ts'),'// Generated from DeckWise tokens.css, before user font scaling.\nexport const typeRamp:Record<string,number> = '+JSON.stringify(sizes,null,2)+';\n');
// Resolve the source CSS, including color-mix, rather than approximate its colors.
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN??'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
let theme;
try{
 const page=await browser.newPage();await page.setContent('<style>'+tokens+'</style>');
 theme=await page.evaluate(()=>{
  const mapping={background:'bg-primary',foreground:'text-primary',card:'tile','card-foreground':'text-primary',popover:'bg-elevated-opaque','popover-foreground':'text-primary',primary:'text-primary','primary-foreground':'bg-primary',secondary:'tile-deep','secondary-foreground':'text-primary',muted:'tile','muted-foreground':'text-muted',accent:'bg-active','accent-foreground':'text-primary',border:'border-default',input:'field-inset-bg',ring:'border-strong',sidebar:'bg-sidebar','sidebar-foreground':'text-primary','sidebar-accent':'bg-active','sidebar-accent-foreground':'text-primary'};
  const out={theme:{radius:'0.625rem'},light:{},dark:{}};
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const cx=canvas.getContext('2d');
  const probe=document.createElement('span');document.body.append(probe);
  for(const scheme of ['light','dark']){
   document.documentElement.dataset.theme=scheme;
   probe.style.color='var(--ds-bg-primary)';const base=getComputedStyle(probe).color;
   for(const [key,source] of Object.entries(mapping)){
    probe.style.color='var(--ds-'+source+')';const color=getComputedStyle(probe).color;
    cx.clearRect(0,0,1,1);cx.fillStyle=base;cx.fillRect(0,0,1,1);cx.fillStyle=color;cx.fillRect(0,0,1,1);
    const pixel=cx.getImageData(0,0,1,1).data;out[scheme][key]='#'+[...pixel].slice(0,3).map(value=>value.toString(16).padStart(2,'0')).join('');
   }
  }
  return {cssVars:out};
 });
}finally{await browser.close();}
await writeFile(resolve(dest,'theme.json'),JSON.stringify(theme,null,2)+'\n');
for(const name of ['tokens.css','settings.css','sidebar-threads.css','chrome.css','chat-shell.css','composer.css','courseware-task-dialog.css','extensions.css','work-panel.css']){
 await mkdir(resolve(dest,'styles'),{recursive:true});await writeFile(resolve(dest,'styles',name),await read('apps/desktop/src/styles/'+name));
}
for(const dir of ['native/origin','assets/icons','assets/fonts']){
 for(const file of await readdir(resolve(root,dir),{recursive:true,withFileTypes:true})){
  if(!file.isFile()||file.name==='manifest.json')continue;
  const absolute=resolve(file.parentPath??file.path,file.name),relative=absolute.slice(root.length+1);
  manifest.outputs[relative]=digest(await readFile(absolute));
 }
}
for(const name of ['home-mascot-light.gif','home-mascot-dark.gif'])manifest.outputs['assets/'+name]=digest(await readFile(resolve(root,'assets',name)));
await writeFile(resolve(dest,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log(`Copied ${Object.keys(manifest.files).length} source files; generated ${names.length} original Lucide icons in both themes.`);
