import type {ChatRow} from './chat-transcript.mjs';
export function contextInspector(usage:any, transcript:ChatRow[], entries?:any[]):any;
export function formatContextTokens(tokens:number):string;
export function contextColor(used:number,window:number,dark:boolean):string;
