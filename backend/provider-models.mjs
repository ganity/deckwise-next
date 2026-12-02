import {discoverProviderModels} from './vendor/main/model-discovery.ts';
import {ModelsDevCatalog,modelInfoFromModelsDev} from './vendor/main/models-dev-catalog.ts';
import {fileURLToPath} from 'node:url';
import {effectiveContextWindow,effectiveMaxTokens} from './domain.mjs';

export const modelsDev = new ModelsDevCatalog({catalogPath:fileURLToPath(new URL('./vendor/resources/models.dev/api.json',import.meta.url))});
export function publishedModel(provider, modelId, baseUrl=provider?.baseUrl, vendorKey=provider?.vendorKey){
 const model=modelsDev.findModel({vendorKey,baseUrl,modelId});
 return model&&{...modelInfoFromModelsDev(model,provider?.id??''),modelId};
}

const apiStyle=value=>({'chat-completions':'chat_completions',anthropic:'anthropic_messages'}[value]??value??'responses');
function endpoint(value){
 const url=new URL(value);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('无效模型服务地址');
 return url.href.replace(/\/+$/,'');
}
export async function testProviderConnection(core,id,vendorOAuth){
 const local=await core.call('providers.testConnection',{id});
 if(!local.ok)return {...local,network:'skipped'};
 const {provider}=await core.call('providers.get',{id});
 try{
  if(provider.authKind==='oauth')await vendorOAuth.resolveAuth(id);
  else if(provider.baseUrl&&provider.type!=='managed'){
   const secret=await core.call('providers.getSecret',{id});
   await discoverProviderModels({baseUrl:endpoint(provider.baseUrl),apiStyle:apiStyle(provider.apiStyle),apiKey:secret.value??secret.secretValue??secret.secret,headers:provider.headers});
  }else return {...local,network:'skipped'};
  return {ok:true,network:'ok'};
 }catch(error){return {ok:false,network:'failed',message:error.message};}
}
/** Live discovery never sends a stored credential to an unsaved endpoint. */
export async function listProviderModels(core,input,vendorOAuth){
 await modelsDev.loadLocal();
 const provider=input.providerId?(await core.call('providers.get',{id:input.providerId})).provider:null;
 if(input.providerId&&!provider)throw Error('服务商不存在');
 const cached=provider?(await core.call('providers.listModels',{providerId:provider.id})).models??[]:[];
 const withConfigured=(models,baseUrl)=>{
  const decorate=model=>{
   const published=publishedModel(provider,model.modelId,baseUrl,input.vendorKey);
   const binding=provider?.models?.find(item=>item.id.toLowerCase()===model.modelId.toLowerCase());
   const contextWindow=effectiveContextWindow(published?.contextWindow??model.contextWindow,binding?.contextWindow,binding?.contextWindowSource);
   const maxTokens=effectiveMaxTokens(published?.maxTokens??model.maxTokens,binding?.maxTokens,binding?.maxTokensSource);
   return {...model,...published,source:model.source,contextWindow,maxTokens};
  };
  const rows=new Map(models.map(model=>[model.modelId.toLowerCase(),decorate(model)]));
  for(const binding of provider?.models??[])if(!rows.has(binding.id.toLowerCase()))rows.set(binding.id.toLowerCase(),decorate({modelId:binding.id,displayName:binding.alias||binding.id,source:'user'}));
  return [...rows.values()];
 };
 if(input.source==='cache'||provider?.type==='managed'||provider?.id==='deckwise-managed')return {models:withConfigured(cached),source:'cache'};
 if(provider?.authKind==='oauth'){
  if(!provider.hasOauth||!vendorOAuth)return {models:withConfigured(cached),source:'cache'};
  try{
   const models=await vendorOAuth.listModels(provider.id);
   return {models:withConfigured(models.map(model=>({...model,providerId:provider.id,source:'discovered'}))),source:'remote'};
  }catch(error){return {models:withConfigured(cached),source:'cache',error:error instanceof Error?error.message:String(error)};}
 }
 const baseUrl=endpoint(input.baseUrl??provider?.baseUrl??''),style=apiStyle(input.apiStyle??provider?.apiStyle),headers=input.headers??provider?.headers;
 if(headers&&(!Array.isArray(headers)&&typeof headers==='object'?Object.entries(headers).some(([key,value])=>!key||typeof value!=='string'||/[\r\n]/.test(key+value)):true))throw Error('无效自定义请求头');
 const sameEndpoint=provider&&baseUrl===endpoint(provider.baseUrl)&&style===apiStyle(provider.apiStyle);
 const fallback=error=>{
  const catalog=modelsDev.modelsForProvider({vendorKey:input.vendorKey??provider?.vendorKey,baseUrl,providerId:provider?.id??''});
  return catalog.length?{models:withConfigured(catalog,baseUrl),source:'catalog',error}:{models:withConfigured(cached,baseUrl),source:'cache',error};
 };
 let apiKey=input.apiKey??'';
 if(!apiKey&&sameEndpoint){const secret=await core.call('providers.getSecret',{id:provider.id});apiKey=secret.secretValue??secret.secret??secret.value??'';}
 // Editing headers is also an explicit user action; reserved auth headers are
 // filtered by the original discovery module, never accepted as credentials.
 try{
  const discovered=await discoverProviderModels({baseUrl,apiStyle:style,apiKey,headers});
  if(!discovered.length)return fallback('服务商返回空模型列表');
  const models=discovered.map(model=>({...cached.find(item=>item.modelId===model.modelId),...model,providerId:provider?.id??'',source:'discovered'}));
  if(sameEndpoint){
   const latest=(await core.call('providers.get',{id:provider.id})).provider;
   if(latest&&endpoint(latest.baseUrl)===baseUrl&&apiStyle(latest.apiStyle)===style)await core.call('providers.cacheModels',{providerId:provider.id,models});
  }
  return {models:withConfigured(models,baseUrl),source:'remote'};
 }catch(error){return fallback(error instanceof Error?error.message:String(error));}
}
