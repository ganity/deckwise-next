import {build} from '../backend/node_modules/esbuild/lib/main.js';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
const root=resolve(import.meta.dirname,'..'),source=resolve(root,'../deckwise-desktop-worktrees/courseware-par-A');
const path=file=>JSON.stringify(resolve(source,'apps/desktop/src/lib',file));
const built=await build({stdin:{contents:`export {buildTranscriptEntries,assistantTurnContent,assistantTurnUsage,assistantTurnResponseDuration,assistantTurnResponseOutputTokens,assistantTurnResponseOutputIsEstimated} from ${path('assistant-turns.ts')};export {projectTurnProcess,isTurnThinking,visibleProcessSteps,hasFailedProcessTool,resolveThinkingDisplayMode,turnProcessTiming} from ${path('turn-process.ts')};export {formatToolDuration} from ${path('tool-display.ts')};`,resolveDir:root,loader:'ts'},outfile:resolve(root,'native/origin/transcript.js'),bundle:true,format:'esm',platform:'browser',metafile:true});
const files={};for(const file of Object.keys(built.metafile.inputs)){const absolute=resolve(root,file);if(absolute.startsWith(source+'/'))files[absolute.slice(source.length+1)]=createHash('sha256').update(await readFile(absolute)).digest('hex');}
await writeFile(resolve(root,'native/origin/transcript-source.json'),JSON.stringify({source,files},null,2)+'\n');
