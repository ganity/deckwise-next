import {bindingForCustomModel} from './origin/composer-models.js';

export const API_STYLES:[string,string][]=[['responses','OpenAI Responses'],['chat_completions','OpenAI Chat Completions'],['anthropic_messages','Anthropic Messages'],['google_generative_ai','Google Gemini']];
export const THINKING_LEVELS=['off','minimal','low','medium','high','xhigh','max'];
export const canonicalApiStyle=(value:string)=>({'chat-completions':'chat_completions',anthropic:'anthropic_messages'}[value]??value);
export function providerBaseUrl(value:string,style:string){
 const url=new URL(value.trim());
 if(!['http:','https:'].includes(url.protocol)||!url.hostname||url.username||url.password||url.search||url.hash)throw Error('请输入有效的 HTTP(S) API 地址，不含凭据、查询参数或片段');
 const suffix=style==='google_generative_ai'?/\/models$/i:style==='anthropic_messages'?/\/(messages|models)$/i:style==='chat_completions'?/\/(chat\/completions|models)$/i:/\/(responses|models)$/i;
 return value.trim().replace(/\/+$/,'').replace(suffix,'').replace(/\/+$/,'');
}
export function configuredModels(provider:any):any[]{
 if(provider?.models?.length)return provider.models.map((item:any)=>({...item}));
 return provider?.defaultModelId?[{...bindingForCustomModel(provider.defaultModelId),...(provider.contextWindow?{contextWindow:provider.contextWindow}:{}),...(provider.maxOutputTokens?{maxTokens:provider.maxOutputTokens}:{}),thinkingLevels:provider.supportedThinkingLevels??[],defaultThinkingLevel:provider.defaultThinkingLevel??null,supportsImages:provider.supportsVision??null}]:[];
}
export function providerReady(provider:any){return provider.enabled!==false&&configuredModels(provider).length>0&&(provider.hasSecret||provider.hasOauth||provider.authKind==='none');}
export function providerPayload(provider:any,draft:{name:string;baseUrl:string;apiStyle:string;secret:string;headers:string;models:any[]}){
 const name=draft.name.trim();
 if(!name)throw Error('请填写名称');
 if(!draft.models.length)throw Error('请至少添加一个模型');
 const ids=new Set<string>();
 const models=draft.models.map(model=>{
  const id=String(model.id??'').trim();if(!id||ids.has(id.toLowerCase()))throw Error('模型 ID 不能为空或重复');ids.add(id.toLowerCase());
  const limits:any={};for(const key of ['contextWindow','maxTokens']){const value=Number(model[key]);if(!Number.isSafeInteger(value)||value<1)throw Error('模型 Token 上限必须为正整数');limits[key]=value;}
  const levels=THINKING_LEVELS.filter(level=>(model.thinkingLevels??[]).includes(level));
  return {...model,id,...limits,thinkingLevels:levels,defaultThinkingLevel:model.defaultThinkingLevel==='omit'?'omit':levels.includes(model.defaultThinkingLevel)?model.defaultThinkingLevel:levels[0]??null};
 });
 if(provider?.authKind==='oauth')return {id:provider.id,name,models,defaultModelId:models[0].id};
 const apiStyle=canonicalApiStyle(draft.apiStyle),baseUrl=providerBaseUrl(draft.baseUrl,apiStyle);
 if(!API_STYLES.some(([id])=>id===apiStyle)&&apiStyle!==provider?.apiStyle)throw Error('请选择支持的 API 类型');
 let headers:any;try{headers=JSON.parse(draft.headers||'{}');}catch{throw Error('请求头必须是 JSON 对象');}
 if(!headers||Array.isArray(headers)||typeof headers!=='object'||Object.entries(headers).some(([key,value])=>!key.trim()||typeof value!=='string'||/[\r\n]/.test(key+value)))throw Error('请求头必须是字符串键值对象，不能包含换行');
 return {...(provider?{id:provider.id}:{type:'openai_compatible',protocol:'openai_compatible',authKind:'api_key_and_base_url',vendorKey:'custom'}),name,baseUrl,apiStyle,headers,models,defaultModelId:models[0].id,...(draft.secret.trim()?{secretValue:draft.secret.trim()}:{})};
}
