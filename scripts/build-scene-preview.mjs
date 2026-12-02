import {build} from '../backend/node_modules/esbuild/lib/main.js';
import {mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
const root=resolve(import.meta.dirname,'..'),out=resolve(root,'.tools/business/scene-preview');
await mkdir(out,{recursive:true});
await build({entryPoints:[resolve(root,'renderer/scene-preview.tsx')],outfile:resolve(out,'preview.js'),bundle:true,format:'esm',platform:'browser',target:'chrome130',jsx:'automatic',nodePaths:[resolve(root,'renderer/node_modules')],define:{'process.env.NODE_ENV':'"production"'},loader:{'.woff2':'dataurl','.woff':'dataurl','.ttf':'dataurl','.png':'dataurl','.svg':'dataurl'}});
