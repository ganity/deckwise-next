import type {ChatEntry} from '../ChatMessage';
export type ProcessStep={kind:'thinking'|'tool';id:string;entry:ChatEntry;call?:NonNullable<ChatEntry['calls']>[number];status?:string;result?:string};
export type ChatTurn={kind:'assistant-turn';id:string;process:ProcessStep[];musicFailures:string[];responses:ChatEntry[];content:string;actionId?:string;modelId?:string;usage?:{inputTokens:number;outputTokens:number;totalTokens:number};durationMs?:number;startedAt?:number;endedAt?:number;active:boolean;thinking:boolean;failed:boolean;awaitingConfirmation?:boolean;steps:number;mode:'compact'|'detailed'};
export type ChatRow={kind:'message';id:string;entry:ChatEntry}|ChatTurn;
export function buildChatTranscript(entries:ChatEntry[],options?:{busy?:boolean;thinkingDisplayMode?:unknown;confirmedSaveId?:string}):ChatRow[];
