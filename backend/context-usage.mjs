// The ring represents the latest request, including cached context. Providers
// may report only a total; match DeckWise's fallback and ignore invalid counts.
export function contextOccupancy(usage){
 const count=value=>typeof value==='number'&&Number.isFinite(value)&&value>0?Math.round(value):0;
 return count(usage.input)+count(usage.output)+count(usage.reasoningTokens)+count(usage.cacheRead)+count(usage.cacheWrite)||count(usage.totalTokens);
}
export function contextWindow(value){return typeof value==='number'&&Number.isFinite(value)&&value>0?Math.round(value)||128000:128000;}
export function hasReportedUsage(message){return !!message?.usage&&(message.stopReason!=='aborted'||contextOccupancy(message.usage)>0);}

import {modelIdsMatch} from '../native/origin/composer-models.js';
import {BACKGROUND_CONTEXT as context} from '@earendil-works/chord/context';
import {effectiveContextWindow} from './domain.mjs';
import {modelsDev,publishedModel} from './provider-models.mjs';
export async function previousUsageMessage(state,before,insideTurn=false){
 if(!before)return undefined;
 const conversation=state.conversation,key=`${conversation.id}:${before}:${insideTurn}`;
 if(state.usageLookup?.key===key)return state.usageLookup.result;
 const result=(async()=>{let cursor,message,found=insideTurn;const entries=[];
  do{const page=await conversation.entries({maxEntryId:before-1},100,cursor,context);cursor=page.next;
   for(const entry of page.items){entries.push(entry);for(const item of (entry.model??[]).slice().reverse()){
    if(!found&&item.role==='assistant'&&hasReportedUsage(item)){message=item;found=true;}
    else if(found&&item.role==='user')return {message,entries:entries.reverse()};
   }}
  }while(cursor);
  return found?{message,entries:entries.reverse()}:undefined;
 })();
 state.usageLookup={key,result};
 try{return await result;}catch(error){if(state.usageLookup?.result===result)state.usageLookup=undefined;throw error;}
}
export async function usageContextWindow(core,message){
 if(!message?.provider)return 128000;
 if(message.provider==='deckwise-managed'){
  try{return contextWindow((await core.call('settings.get')).managedContextWindow);}catch{return 128000;}
 }
 const [providerResult,catalogResult]=await Promise.allSettled([
  core.call('providers.get',{id:message.provider}),message.model?core.call('providers.listModels',{providerId:message.provider}):Promise.resolve({models:[]}),
 ]);
 const provider=providerResult.status==='fulfilled'?providerResult.value.provider:undefined;
 const models=catalogResult.status==='fulfilled'?catalogResult.value.models??[]:[];
 const binding=message.model?provider?.models?.find(item=>modelIdsMatch(item.id,message.model)):undefined;
 if(provider&&message.model)await modelsDev.loadLocal();
 const published=message.model?(provider&&publishedModel(provider,message.model)?.contextWindow)??models.find(item=>modelIdsMatch(item.modelId,message.model))?.contextWindow:undefined;
 const valid=value=>typeof value==='number'&&value>=0.5?value:undefined;
 return contextWindow(effectiveContextWindow(valid(published),valid(binding?.contextWindow),binding?.contextWindowSource)??provider?.contextWindow);
}
