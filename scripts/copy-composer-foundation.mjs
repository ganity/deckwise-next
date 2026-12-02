import {build} from '../backend/node_modules/esbuild/lib/main.js';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
const root=resolve(import.meta.dirname,'..'),source=resolve(root,'../deckwise-desktop-worktrees/courseware-par-A');
const files=['apps/desktop/src/lib/composer-models.ts','apps/desktop/src/lib/session-thinking.ts'];
const hashes={};for(const file of files)hashes[file]=createHash('sha256').update(await readFile(resolve(source,file))).digest('hex');
const built=await build({stdin:{contents:`export {composerModelsForProvider,composerProviderDisplayName,composerModelBinding,composerProviderSearchText,composerModelMatchesQuery,composerModelBadges} from ${JSON.stringify(resolve(source,files[0]))};export {NAMED_ENDPOINT_PRESETS} from ${JSON.stringify(resolve(source,'packages/shared/src/provider-presets.ts'))};export {modelIdsMatch} from ${JSON.stringify(resolve(source,'packages/shared/src/types/models.ts'))};export {initialThinkingLevelForBinding} from ${JSON.stringify(resolve(source,'packages/shared/src/thinking-levels.ts'))};export {formatTokenCount,bindingForCustomModel,bindingFromModelInfo} from ${JSON.stringify(resolve(source,'packages/shared/src/model-catalog.ts'))};export {thinkingLevelForProvider,thinkingProviderForModel} from ${JSON.stringify(resolve(source,'apps/desktop/src/features/chat/composer/model.ts'))};`,resolveDir:root,loader:'ts'},outfile:resolve(root,'native/origin/composer-models.js'),bundle:true,format:'esm',platform:'browser',metafile:true,plugins:[{name:'shared-model-helpers',setup(build){
 build.onResolve({filter:/^@pi-desktop\/shared$/},()=>({path:'model-helpers',namespace:'original'}));
 build.onLoad({filter:/.*/,namespace:'original'},()=>({contents:`export {modelIdsMatch} from ${JSON.stringify(resolve(source,'packages/shared/src/types/models.ts'))};export {PERMISSION_MODES} from ${JSON.stringify(resolve(source,'packages/shared/src/types/permissions.ts'))};export {bindingSupportsImages,modelMatchesFilter} from ${JSON.stringify(resolve(source,'packages/shared/src/model-catalog.ts'))};`,loader:'ts',resolveDir:source}));
}}]});
for(const file of Object.keys(built.metafile.inputs)){const path=resolve(root,file);if(path.startsWith(source+'/'))hashes[path.slice(source.length+1)]=createHash('sha256').update(await readFile(path)).digest('hex');}

await writeFile(resolve(root,'native/origin/session-thinking.ts'),await readFile(resolve(source,files[1])));
await writeFile(resolve(root,'native/origin/composer-source.json'),JSON.stringify({source,files:hashes},null,2)+'\n');
