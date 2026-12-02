import {randomUUID} from 'node:crypto';
import {draftMatchesExisting,modelConfigImportKey,providerCreateInputFromDraft,publicModelConfigCandidate,scanModelConfigs} from './domain.mjs';

export function modelConfigImport(core,scan=scanModelConfigs){
  let latest,revision=0,importing=false;
  return async input=>{
    if(input.action==='scan'){
      const current=++revision;
      const drafts=await scan();
      if(current!==revision)throw Error('此扫描结果已更新');
      const id=randomUUID();
      latest={id,drafts:new Map(drafts.map(draft=>[modelConfigImportKey(draft.source,draft.externalId),draft]))};
      return {id,providers:drafts.map(publicModelConfigCandidate)};
    }
    if(input.action!=='import'||importing||!latest||latest.id!==input.id||!Array.isArray(input.selected)||input.selected.length>1000)throw Error('请重新扫描并选择要导入的模型配置');
    const selected=[...new Set(input.selected)].map(key=>latest.drafts.get(key));
    importing=true;
    let imported=0,skipped=0,failed=0,first;
    try{
      const {providers}=await core.call('providers.list',{includeDisabled:true});
      const known=await Promise.all(providers.map(async provider=>{
        const secret=provider.hasSecret?await core.call('providers.getSecret',{id:provider.id}).catch(()=>null):null;
        return {...provider,secretValue:secret?.value??secret?.secretValue??secret?.secret};
      }));
      for(const draft of selected){
        if(!draft){failed++;continue;}
        if(draftMatchesExisting(draft,known)){skipped++;continue;}
        try{
          const {provider}=await core.call('providers.create',providerCreateInputFromDraft(draft));
          first??=provider;known.push(draft);imported++;
        }catch{failed++;}
      }
      if(first){
        const settings=await core.call('settings.get').catch(()=>null);
        if(settings&&!settings.defaultProviderId)await core.call('settings.set',{defaultProviderId:first.id,defaultModelId:first.defaultModelId??first.models?.[0]?.id}).catch(()=>{});
      }
      return {imported,skipped,failed};
    }finally{importing=false;}
  };
}
