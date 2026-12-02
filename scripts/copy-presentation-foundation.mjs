import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {transform} from '../backend/node_modules/esbuild/lib/main.js';
const root=resolve(import.meta.dirname,'..'),source=resolve(root,'../deckwise-desktop-worktrees/courseware-par-A/apps/desktop/src/lib/ppt-master-project.ts');
let text=await readFile(source,'utf8');
// The source uses the global Electron bridge; bind that same inspector to a
// session-scoped filesystem adapter instead. The inspection rules are unchanged.
text=text.replace('import type { FsEntry, UiMessage } from "@pi-desktop/shared";','type FsEntry = any; type UiMessage = any;').replace('import { api } from "./api";','export function createPptProjectInspector(api:any) {').replaceAll('export type ','type ').replaceAll('export function ','function ').replace('function createPptProjectInspector','export function createPptProjectInspector').replace('export async function ','async function ');
text+='\nreturn {referencedProject,inspectProject,pptMasterRepairPrompt,phaseLabel};\n}\n';
const out=resolve(root,'backend/origin');await mkdir(out,{recursive:true});
await writeFile(resolve(out,'ppt-master-project.mjs'),(await transform(text,{loader:'ts',format:'esm',target:'node24'})).code);
await writeFile(resolve(out,'ppt-master-source.json'),JSON.stringify({source,sha256:createHash('sha256').update(await readFile(source)).digest('hex'),adaptation:'Bind original inspection helpers to a per-session filesystem adapter; omit renderer type imports.'},null,2)+'\n');
