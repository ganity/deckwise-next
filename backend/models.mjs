import { createModels, createProvider } from '@earendil-works/pi-ai/models';
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy';
import { googleGenerativeAIApi } from '@earendil-works/pi-ai/api/google-generative-ai.lazy';
import { openAICodexResponsesApi } from '@earendil-works/pi-ai/api/openai-codex-responses.lazy';
import { piMessagesApi } from '@earendil-works/pi-ai/api/pi-messages.lazy';
import {effectiveContextWindow,effectiveMaxTokens,nativeWebSearchToolFor,hasSavedCourseware} from './domain.mjs';
import { createAgentModels } from '../model.mjs';
import {managedProviderId,managedModelId,managedBaseUrl,managedBinding,managedToken} from './managed-models.mjs';
import {nativeWebSearchTransport} from '../native/origin/native-web-search-transport.ts';
import {contextWindow} from './context-usage.mjs';
import {modelsDev,publishedModel} from './provider-models.mjs';

export function coursewareStageTools(tools,task){
  if (!task || !tools) return tools;
  const saved=hasSavedCourseware(task);
  return tools.filter(({name})=>{
    if(name.startsWith('courseware_scene_'))return !saved && task.taskType==='scene';
    if(name==='courseware_presentation_prepare' || name==='courseware_presentation_adopt')return task.taskType==='plain' && !saved;
    if(name==='courseware_presentation_preview')return task.taskType==='plain';
    if(name.startsWith('ppt_'))return saved && !task.canonicalProjectId;
    if(name.startsWith('courseware_narration_') || name==='courseware_activity_insert')return saved && !task.canonicalProjectId;
    if(name.startsWith('courseware_media_'))return saved && (!task.canonicalProjectId || name==='courseware_media_context');
    return true;
  });
}

function managedQuotaResult(message) {
  const error=message.errorMessage;
  const start=typeof error==='string'?error.indexOf('{'):-1;
  if(message.stopReason!=='error'||start<0)return message;
  let body;
  try{body=JSON.parse(error.slice(start));}catch{return message;}
  if((body?.error??body)?.code!=='AccountQuotaExceeded')return message;
  // Both chat and auxiliary tool calls use the provider runtime's terminal quota classification.
  return {...message,errorMessage:`托管模型账户额度已用完 (insufficient_quota)\n${error}`};
}

export async function resolveModels(core, auth, session, existing, {delegatedProvider,vendorOAuth}={}) {
  // Simulation is available only by explicit test/development selection.
  if (process.env.DECKWISE_NEXT_MODEL_MODE === 'faux') return {...await createAgentModels(),webSearch:{enabled:false,supported:false},isReady:async()=>true};
  const provider = delegatedProvider ?? (session.providerId && session.providerId !== managedProviderId ? (await core.call('providers.get', { id: session.providerId })).provider : undefined);
  const managed = !provider || provider.type === 'managed' || provider.id === 'deckwise-managed';
  const missingProvider = !!session.providerId && session.providerId !== managedProviderId && !provider;
  const modelId = session.modelId || provider?.defaultModelId || provider?.models?.[0]?.id || managedModelId();
  const providerId = delegatedProvider ? `subagent/${provider.id}/${modelId}` : managed ? 'deckwise-managed' : provider.id;
  const apiStyle = provider?.apiStyle ?? 'responses';
  const apiFor = style => /responses/.test(style) ? 'openai-responses' : style==='google_generative_ai' ? 'google-generative-ai' : /anthropic|messages/.test(style) ? 'anthropic-messages' : 'openai-completions';
  const oauth=provider?.authKind==='oauth'&&provider.hasOauth&&vendorOAuth;
  const vendorModel=oauth?await oauth.bindingFor(provider.id,modelId):undefined;
  if(oauth&&!vendorModel)throw Error('此账户没有提供所选模型');
  const api=vendorModel?.api??apiFor(apiStyle);
  const managedWindow=managed?contextWindow((await core.call('settings.get')).managedContextWindow):undefined;
  const binding=managed?managedBinding(modelId,managedWindow):provider?.models?.find(item=>item.id===modelId);
  if (provider && !managed && !vendorModel) await modelsDev.loadLocal();
  const published=provider&&!managed&&!vendorModel?publishedModel(provider,modelId):undefined;
  const models = existing ?? createModels();
  const model = { ...vendorModel, id: modelId, name: vendorModel?.name??modelId, provider: providerId, api,
    baseUrl: vendorModel?.baseUrl??(managed ? managedBaseUrl() : provider.baseUrl),
    reasoning: session.supportsReasoning ?? (binding?.thinkingLevels?.some(level=>level!=='off') || vendorModel?.reasoning || published?.reasoning || provider?.supportsReasoning || false),
    input: (binding?.supportsImages??session.supportsVision??vendorModel?.input.includes('image')??published?.modalities?.input.includes('image')??provider?.supportsVision)?['text','image']:['text'],
    contextWindow: managedWindow ?? effectiveContextWindow(published?.contextWindow, binding?.contextWindow, binding?.contextWindowSource) ?? vendorModel?.contextWindow ?? provider?.contextWindow ?? 128000,
    maxTokens: effectiveMaxTokens(published?.maxTokens, binding?.maxTokens, binding?.maxTokensSource) ?? vendorModel?.maxTokens ?? provider?.maxOutputTokens ?? 8192,
    cost: vendorModel?.cost??{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, headers:{...vendorModel?.headers,...provider?.headers},
  };
  const resolveKey = async () => {
    if (missingProvider) throw Error('所选模型服务商已移除，请重新选择模型');
    if (managed) return managedToken(auth);
    if (provider.authKind === 'none') return 'unused';
    const result = await core.call('providers.getSecret', { id: provider.id });
    const value = result.secretValue ?? result.secret ?? result.value;
    if (!value) throw new Error('模型未配置 API Key');
    return value;
  };
  const route=nativeWebSearchTransport({apiStyle,baseUrl:model.baseUrl,enabled:true});
  const searchApi=managed||oauth?api:apiFor(route.apiStyle);
  const hostedTool=nativeWebSearchToolFor(searchApi),webSearch={supported:!!hostedTool};
  const adapters={'openai-responses':openAIResponsesApi,'openai-completions':openAICompletionsApi,'anthropic-messages':anthropicMessagesApi,'google-generative-ai':googleGenerativeAIApi,'openai-codex-responses':openAICodexResponsesApi,'pi-messages':piMessagesApi};
  const adapterFor=api=>{
    if(!adapters[api])throw Error('Next 当前不支持此账户的模型协议');
    return adapters[api]();
  };
  const adapter=adapterFor(api),searchAdapter=searchApi===api?adapter:adapterFor(searchApi);
  const searchMessages=new WeakSet(), coursewareRequests=new WeakMap();
  const withSearch=method=>(base,context,options)=>{
    const search=context.messages.some(message=>searchMessages.has(message));
    const requestMessage=context.messages.findLast(message=>coursewareRequests.has(message));
    if(requestMessage){
      const task=coursewareRequests.get(requestMessage);
      context={...context,messages:context.messages.map(message=>message.role==='system' && message.toolsAdded
        ? {...message,toolsAdded:coursewareStageTools(message.toolsAdded,task)} : message)};
    }
    const target=vendorModel?{...base,provider:vendorModel.provider}:search?{...base,api:searchApi,baseUrl:route.baseUrl??base.baseUrl}:base;
    const stream=(search?searchAdapter:adapter)[method](target,context,{
      ...options,onPayload:async(payload,model)=>{
        let next=(await options?.onPayload?.(payload,model))??payload;
        // Durable uses canonical levels; omit removes the adapters' implicit off controls.
        if(session.thinkingLevel==='omit'){
          next={...next};
          for(const field of ['reasoning','reasoning_effort','thinking','enable_thinking'])delete next[field];
          if(next.config?.thinkingConfig){next.config={...next.config};delete next.config.thinkingConfig;}
          if(next.output_config){next.output_config={...next.output_config};delete next.output_config.effort;if(!Object.keys(next.output_config).length)delete next.output_config;}
        }
        // The managed DeepSeek gateway ignores effort:none without its explicit thinking switch.
        else if(managed&&model.api==='openai-responses'&&/^deepseek-/i.test(model.id)&&next.reasoning?.effort==='none')next={...next,thinking:{type:'disabled'}};
        return search&&hostedTool?{...next,tools:[...(next.tools??[]),hostedTool]}:next;
      },
    });
    if(!managed)return stream;
    return {
      async *[Symbol.asyncIterator](){
        for await(const event of stream)yield event.type==='error'?{...event,error:managedQuotaResult(event.error)}:event;
      },
      async result(){return managedQuotaResult(await stream.result());},
    };
  };
  webSearch.mark=(messages,{search=true,task}={})=>{
    const index=messages.findLastIndex(message=>message.role==='user');
    if(index<0)return messages;
    const copy=[...messages];
    copy[index]={...messages[index]};
    if(search)searchMessages.add(copy[index]);
    if(task)coursewareRequests.set(copy[index],task);
    return copy;
  };
  models.setProvider(createProvider({ id: providerId, name: provider?.name ?? 'DeckWise AI', baseUrl: model.baseUrl, models: [model],
    api: {...adapter,stream:withSearch('stream'),streamSimple:withSearch('streamSimple')},
    auth: { apiKey: { name: 'API Key', resolve: async () => ({ auth: oauth?await oauth.resolveAuth(provider.id):{ apiKey: await resolveKey() } }) } },
  }));
  const isReady=async()=>{
    if(missingProvider)return false;
    if(!managed&&provider.enabled===false)return false;
    if(!managed&&(oauth||provider.authKind==='none'))return true;
    if(managed&&auth.getState().status==='authenticated')return true;
    try{return !!await resolveKey();}catch{return false;}
  };
  return { models,webSearch,isReady, reference: { provider: providerId, modelId }, model,
    info: { mode: managed ? 'managed' : 'custom', modelId, providerId } };
}

const providerAlias = value => String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');

export function delegatedModelBinding(providers, pin, parent) {
  const slash = pin.indexOf('/');
  if (slash < 1 || slash === pin.length - 1) throw Error('子 Agent 模型须使用「服务商/模型 ID」');
  const providerId = pin.slice(0, slash), modelId = pin.slice(slash + 1);
  const exact = providers.find(provider => provider.id === providerId);
  const alias = providerAlias(providerId);
  const byVendor = alias ? providers.filter(provider => providerAlias(provider.vendorKey) === alias) : [];
  const byName = alias ? providers.filter(provider => providerAlias(provider.name) === alias) : [];
  const provider = exact ?? (byVendor.length === 1 ? byVendor[0] : byName.length === 1 ? byName[0] : null);
  if (!provider) {
    if (byVendor.length > 1 || byName.length > 1) throw Error('子 Agent 模型匹配了多个服务商，请使用服务商 ID');
    throw Error('子 Agent 模型的服务商不存在或已停用');
  }
  const binding = provider.models?.find(item => item.id.toLowerCase() === modelId.toLowerCase());
  if (!binding?.availableForSubagents) {
    if (`${parent.provider}/${parent.modelId}` === pin) return null;
    throw Error('请先在模型设置中开启「允许子 Agent 使用」');
  }
  return {provider,binding};
}

export async function registerDelegatedModel(core, auth, models, {provider,binding}, vendorOAuth) {
  const result = await resolveModels(core, auth, {modelId:binding.id,thinkingLevel:binding.defaultThinkingLevel}, models, {delegatedProvider:provider,vendorOAuth});
  return {...result,thinkingLevel:binding.defaultThinkingLevel==='omit'?'off':binding.defaultThinkingLevel??'off'};
}
