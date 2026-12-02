import {build} from '../backend/node_modules/esbuild/lib/main.js';
import {mkdir,readFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
const root=resolve(import.meta.dirname,'..');
await mkdir(resolve(root,'.tools/business'),{recursive:true});
const timeline=resolve(root,'renderer/vendor/packages/courseware-runtime/src/teaching-timeline-preview.ts');
const changes=[
  ['summary: z.string().trim().max(4000), keyPoints: z.array(z.string().trim().min(1).max(1000)).max(8)', 'summary: z.string().trim().max(4000), keyPoints: z.array(z.string().trim().max(1000)).max(8), label: z.string().optional()'],
  ['chapterSummary: z.string().trim().min(1).max(4000), sourceSceneIds: z.array(z.string().min(1).max(128)).max(100)', 'chapterSummary: z.string().trim().max(4000), sourceSceneIds: z.array(z.string().min(1).max(128)).max(100), sourceOutlineIds: z.array(z.string()).optional(), keyTerms: z.array(z.string()).optional()'],
  ["question: z.string().trim().min(1).max(4000),", "question: z.string().trim().min(1).max(4000), constraintPrompt: z.string().optional(),"],
];
await build({entryPoints:[resolve(root,'renderer/vendor/packages/courseware-runtime/src/teaching-preview.ts')],outfile:resolve(root,'.tools/business/teaching-preview.mjs'),bundle:true,platform:'browser',format:'esm',target:'chrome130',define:{'process.env':'{}'},nodePaths:[resolve(root,'renderer/node_modules')],plugins:[{name:'canonical-checkpoint-preview',setup(build){build.onLoad({filter:/teaching-timeline-preview\.ts$/},async args=>{if(args.path!==timeline)return;let source=await readFile(args.path,'utf8');for(const [before,after] of changes){if(source.split(before).length!==2)throw Error('Teaching preview source changed; review canonical checkpoint adaptation');source=source.replace(before,after);}return {contents:source,loader:'ts',resolveDir:dirname(args.path)};});}}]});
