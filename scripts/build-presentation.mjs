import {build} from '../backend/node_modules/esbuild/lib/main.js';
import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const root=resolve(import.meta.dirname,'..'),out=resolve(root,'.tools/business/presentation'),original=resolve(root,'renderer/vendor/apps/desktop/src');
await mkdir(out,{recursive:true});
await build({entryPoints:[resolve(root,'renderer/presentation.tsx')],outfile:resolve(out,'presentation.js'),bundle:true,format:'esm',platform:'browser',target:'chrome130',jsx:'automatic',nodePaths:[resolve(root,'renderer/node_modules')],define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'native-presentation-bridge',setup(b){
 b.onLoad({filter:/[\\/]SvgEditorTab\.tsx$/},async args=>{
  const contents=await readFile(args.path,'utf8');
  const initial='const [current, setCurrent] = useState("");';
  if(!contents.includes(initial))throw Error('SVG 编辑器初始页适配需要随原版更新');
  return {loader:'tsx',contents:contents.replace(initial,`const [current, setCurrent] = useState(new URLSearchParams(location.search).get("slide") ?? "");`)};
 });
 b.onResolve({filter:/^\.\.\/\.\.\/(lib\/api|stores\/app-store)$/},args=>args.importer===resolve(original,'components/workpanel/SvgEditorTab.tsx')?{path:resolve(root,'renderer/presentation-bridge.ts')}:undefined);}}]});
const tokens=await readFile(resolve(original,'styles/tokens.css'),'utf8');
await writeFile(resolve(out,'tokens.css'),tokens.replace('@theme {',':root {'));
const source=resolve(process.env.DECKWISE_PPT_MASTER_SOURCE ?? resolve(root,'../deckwise-desktop-worktrees/courseware-par-A/apps/desktop/dist/ppt-master'));
await cp(source,resolve(root,'.tools/ppt-master'),{recursive:true,filter:src=>!src.includes('__pycache__')&&!src.endsWith('.pyc')});
await writeFile(resolve(out,'origin.json'),JSON.stringify({svgEditorSource:'renderer/vendor/apps/desktop/src/components/workpanel/SvgEditorTab.tsx',svgEditorSha256:createHash('sha256').update(await readFile(resolve(original,'components/workpanel/SvgEditorTab.tsx'))).digest('hex'),pythonDistribution:source,adaptation:'Original SVG editor with HTTP API/store adapters; original bundled Python distribution copied without modification.'},null,2)+'\n');
