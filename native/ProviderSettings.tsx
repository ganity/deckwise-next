import {cleanup,Scroll,signal,View,windowSize} from 'nsh';
import {Button,Dialog,Popover} from 'nsh/base';
import {Text,Input,fieldSurface} from './Typography';
import {Action,Choose,For,Toggle,dialogStyle} from './ui';
import {OriginalIcon} from '../DeckWiseIcon';
import {request,rpc} from './api';
import type {Store} from './Desktop';
import {bindingForCustomModel,bindingFromModelInfo,formatTokenCount,NAMED_ENDPOINT_PRESETS,composerProviderDisplayName,modelIdsMatch} from './origin/composer-models.js';
import {API_STYLES,THINKING_LEVELS,canonicalApiStyle,configuredModels,providerBaseUrl,providerPayload,providerReady} from './provider-config';
import {ProviderAccount} from './ProviderAccount';
import {ProviderImport} from './ProviderImport';
import {labels} from './origin/labels';
import {filterChosenModels,hidesAddedBinding} from '../renderer/vendor/apps/desktop/src/components/settings/model-chosen-filter';
import {modelMatchesFilter} from '../renderer/vendor/packages/shared/src/model-catalog';

const connectionMessage=(result:any)=>result.ok?(result.network==='ok'?'连接成功':'配置有效'):(result.message||'连接失败');
type ModelOption = {providerId:string;modelId:string;label:string};
type CatalogStatus = {source?:'bundled'|'remote'|'empty';modelCount?:number;fetchedAt?:string;lastError?:string};

export function ProviderSettings(props:{s:Store;managedContext?:any}){
 const editing=signal<any>(null),busy=signal(''),connecting=signal(false),importing=signal(false),connection=signal<Record<string,string>>({});
 const providers=()=>props.s.boot().providers??[];
 const catalogStatus=signal<CatalogStatus>(),catalogMessage=signal(''),refreshingCatalog=signal(false);
 let alive=true;
 cleanup(()=>{alive=false;});
 void rpc('providers.modelCatalogStatus').then(result=>{if(alive)catalogStatus.set(result.status);}).catch(()=>{});
 const refreshCatalog=async()=>{
  refreshingCatalog.set(true);catalogMessage.set('');
  try{
   const result=await rpc('providers.refreshModelCatalog');
   if(!alive)return;
   catalogStatus.set(result.status);
   catalogMessage.set(result.refreshed?labels.settings.modelCatalogUpdated:result.status?.lastError||labels.settings.modelCatalogUpdateFailed);
  }catch(error){if(alive)catalogMessage.set(error instanceof Error?error.message:labels.settings.modelCatalogUpdateFailed);}
  finally{if(alive)refreshingCatalog.set(false);}
 };
 const catalogLabel=()=>{
  const status=catalogStatus(),t=labels.settings;
  if(!status?.source)return t.catalogStatusUnknown;
  const source={bundled:t.catalogSourceBundled,remote:t.catalogSourceRemote,empty:t.catalogSourceEmpty}[status.source];
  return t.catalogStatusLine.replace('{{source}}',source).replace('{{models}}',String(status.modelCount??0)).replace('{{fetchedAt}}',status.fetchedAt?new Date(status.fetchedAt).toLocaleString():t.catalogNeverFetched);
 };
 const pickingDefault=signal(false),defaultQuery=signal('');
 const defaults=():ModelOption[]=>providers().filter(providerReady).flatMap((provider:any)=>configuredModels(provider).map(model=>({
  providerId:provider.id, modelId:model.id, label:`${composerProviderDisplayName(provider)} · ${model.alias||model.id}`,
 })));
 const selectedDefault=(option:ModelOption)=>{
  const settings=props.s.boot().settings;
  return option.providerId===settings.defaultProviderId&&modelIdsMatch(option.modelId,settings.defaultModelId??'');
 };
 const filteredDefaults=()=>defaults().filter(option=>`${option.label} ${option.modelId}`.toLowerCase().includes(defaultQuery().trim().toLowerCase()));
 const saveDefault=(option:ModelOption)=>{
  pickingDefault.set(false);
  mutate('default',async()=>{await rpc('settings.set',{defaultProviderId:option.providerId,defaultModelId:option.modelId});});
 };
 const mutate=(id:string,action:()=>Promise<void>)=>void props.s.run(async()=>{if(busy())return;busy.set(id);try{await action();await props.s.reload();}finally{busy.set('');}});
 const test=(id:string)=>void props.s.run(async()=>{if(busy())return;busy.set(id);try{
  const message=connectionMessage(await rpc('providers.testConnection',{id}));connection.set({...connection(),[id]:message});
 }finally{busy.set('');}});
 return <View class="gap-4">
  <View class="flex-row flex-wrap items-center gap-3 rounded-2xl bg-muted px-4 py-3.5">
   <View class="flex-1 min-w-0 gap-1"><Text class="text-base font-medium text-foreground">默认模型</Text><Text class="text-sm text-muted-foreground">{defaults().find(selectedDefault)?.label??(defaults().length?'尚未设置默认模型':'还没有可用的 AI 服务')}</Text></View>
   <Popover open={pickingDefault()} onOpenChange={event=>{if(event.open)defaultQuery.set('');pickingDefault.set(event.open);}} placement="bottom" align="end" popupStyle={{width:Math.min(364,windowSize().width-32)}} popupClass="gap-2 rounded-xl border border-border bg-popover p-2" trigger={<Button accessibilityLabel="更换默认模型" disabled={!!busy()||!defaults().length} class="rounded-md px-3 py-2 hover:bg-secondary"><Text class="text-sm text-foreground">更换模型</Text></Button>}>
    <Input autoFocus accessibilityLabel="筛选模型" placeholder="筛选模型" value={defaultQuery()} onChange={event=>defaultQuery.set(event.value)} onSubmit={()=>{const option=filteredDefaults()[0];if(option)saveDefault(option);}} class={`h-8 rounded-md px-2 text-sm text-foreground ${fieldSurface}`}/>
    <Scroll style={{maxHeight:Math.max(90,Math.min(252,windowSize().height-180))}}><View class="gap-1"><For each={filteredDefaults()}>{option=><Button accessibilityLabel={option.label} selected={selectedDefault(option)} onPress={()=>saveDefault(option)} class="rounded-md px-2 py-2 hover:bg-secondary selected:bg-secondary"><Text class="text-sm text-foreground">{option.label}</Text></Button>}</For><If when={!filteredDefaults().length}><Text class="p-2 text-sm text-muted-foreground">没有匹配的模型</Text></If></View></Scroll>
   </Popover>
  </View>
  <View class="flex-row flex-wrap items-center gap-3"><Text class="flex-1 text-base font-medium text-foreground">AI 服务</Text><Action label="导入模型配置" onPress={()=>importing.set(true)}/><Action label="连接模型账户" onPress={()=>connecting.set(true)}/><Action label="添加服务商" primary onPress={()=>editing.set({provider:null})}/></View>
  <For each={providers().filter((provider:any)=>provider.id==='deckwise-managed'||provider.authKind!=='oauth')}>{(provider:any)=><View class="rounded-xl border border-border px-4 py-3 gap-3">
   <View class="flex-row items-center gap-3"><OriginalIcon name="IconBot" size={18}/><View class="flex-1 min-w-0 gap-1"><Text class="text-sm font-medium text-foreground">{provider.type==='managed'?'DeckWise 内置 AI':provider.name}</Text><Text class="text-xs text-muted-foreground">{provider.type==='managed'?'课件内容与配图服务由平台统一提供。':provider.baseUrl??''}</Text></View><Text class="text-xs text-muted-foreground">{provider.type==='managed'?'平台统一配置':provider.hasOauth?'账户已连接':provider.hasSecret?'已配置密钥':provider.authKind==='none'?'无需密钥':'未配置密钥'}</Text><If when={provider.id!=='deckwise-managed'&&provider.type!=='managed'}><Toggle label={'启用服务商 '+provider.name} checked={provider.enabled!==false} disabled={!!busy()} onChange={enabled=>mutate(provider.id,async()=>{await rpc('providers.update',{id:provider.id,enabled});})}/></If><If when={provider.type==='managed'}><Action label="账户" onPress={()=>props.s.go('settings-account')}/></If></View>
   <View class="flex-row flex-wrap gap-2"><For each={configuredModels(provider)}>{model=><Text class="rounded-md bg-secondary px-2 py-1 text-xs text-muted-foreground">{model.alias||model.id}</Text>}</For></View>
   <If when={provider.type!=='managed'&&provider.id!=='deckwise-managed'}><View class="flex-row items-center gap-2"><Action label={'测试连接 '+provider.name} text="测试连接" disabled={!!busy()} onPress={()=>test(provider.id)}/><If when={!!connection()[provider.id]}><Text class="text-xs text-muted-foreground">{connection()[provider.id]}</Text></If></View></If>
   <View class="flex-row flex-wrap gap-2"><If when={provider.id!=='deckwise-managed'&&provider.type!=='managed'&&!provider.pluginId}><Action text="编辑" label={'编辑服务商 '+provider.name} disabled={!!busy()} onPress={()=>editing.set({provider})}/><Action text="复制" label={'复制服务商 '+provider.name} disabled={!!busy()} onPress={()=>editing.set({provider:null,copy:{...provider,name:provider.name+'（副本）'}})}/><Action text="删除" label={'删除服务商 '+provider.name} danger disabled={!!busy()} onPress={()=>void props.s.remove('删除此服务商？',()=>rpc('providers.delete',{id:provider.id}))}/></If><Action text="设为默认" label={'设为默认 '+provider.name} disabled={!!busy()||!providerReady(provider)} onPress={()=>saveDefault({providerId:provider.id,modelId:configuredModels(provider)[0].id,label:''})}/></View>
   <If when={provider.type==='managed'}>{props.managedContext}</If>
  </View>}</For>
  <If when={!providers().some((provider:any)=>provider.type==='managed')}>{props.managedContext}</If>
  <For each={providers().filter((provider:any)=>provider.type!=='managed'&&provider.authKind==='oauth')}>{(provider:any)=><View class="flex-row flex-wrap items-center gap-2 rounded-xl border border-border px-4 py-3">
   <Text class="flex-1 text-sm text-foreground">{composerProviderDisplayName(provider)}</Text><Action text="配置模型" label={'配置账户模型 '+provider.name} disabled={!!busy()||!provider.hasOauth} onPress={()=>editing.set({provider})}/><Action text="移除账户" label={'移除账户 '+provider.name} danger disabled={!!busy()} onPress={()=>void props.s.remove('移除此模型账户？',()=>request('/api/providers/oauth',{action:'delete',providerId:provider.id}))}/>
  </View>}</For>
  <View class="flex-row flex-wrap items-center gap-2"><Text class="flex-1 text-xs text-muted-foreground">{catalogLabel()}</Text><Action label={refreshingCatalog()?labels.settings.refreshingModelCatalog:labels.settings.refreshModelCatalog} disabled={refreshingCatalog()} onPress={()=>void refreshCatalog()}/></View>
  <If when={!!catalogMessage()}><Text class="text-xs text-muted-foreground">{catalogMessage()}</Text></If>
  <If when={!!editing()}><ProviderDialog s={props.s} provider={editing()?.provider} copy={editing()?.copy} onClose={()=>editing.set(null)}/></If>
  <If when={connecting()}><ProviderAccount onClose={()=>connecting.set(false)} onConnected={props.s.reload}/></If>
  <If when={importing()}><ProviderImport onClose={()=>importing.set(false)} onImported={props.s.reload}/></If>
 </View>;
}
function ProviderDialog(props:{s:Store;provider?:any;copy?:any;onClose:()=>void}){
 const original=props.provider??props.copy;
 const account=props.provider?.authKind==='oauth';
 const presets=NAMED_ENDPOINT_PRESETS.filter(item=>API_STYLES.some(([id])=>id===item.apiStyle));
 const preset=signal(props.copy?'custom':presets.find(item=>item.baseUrl===original?.baseUrl&&item.apiStyle===canonicalApiStyle(original?.apiStyle??''))?.id??'custom');
 const name=signal(original?.name??''),url=signal(original?.baseUrl??'https://api.openai.com/v1'),style=signal(canonicalApiStyle(original?.apiStyle??'responses')),secret=signal(''),headers=signal(JSON.stringify(original?.headers??{},null,2));
 const models=signal<any[]>(configuredModels(original)),catalog=signal<any[]>([]),query=signal(''),chosenQuery=signal(''),manual=signal(''),expanded=signal(models()[0]?.id??''),advanced=signal(false),busy=signal(false),loading=signal(false),failure=signal(''),discoveryError=signal('');
 const testing=signal(false),testMessage=signal('');
 let savedProvider=props.provider;const makeDefault=!props.provider&&!props.copy;
 let generation=0,alive=true;cleanup(()=>{alive=false;generation++;});
 const draft=()=>({name:name(),baseUrl:url(),apiStyle:style(),secret:secret(),headers:headers(),models:models()});
 const changed=()=>{failure.set('');generation++;loading.set(false);catalog.set([]);discoveryError.set('');};
 const test=async()=>{
  testing.set(true);testMessage.set('');
  try{testMessage.set(connectionMessage(await rpc('providers.testConnection',{id:props.provider.id})));}
  catch(error){testMessage.set(error instanceof Error?error.message:String(error));}finally{testing.set(false);}
 };
 const discover=async()=>{
  const current=++generation;loading.set(true);discoveryError.set('');
  try{
   if(account){
    const result=await rpc('providers.listModels',{providerId:props.provider.id});
    if(alive&&current===generation){catalog.set(result.models??[]);discoveryError.set(result.error??'');}
    return;
   }
   const baseUrl=providerBaseUrl(url(),style());let customHeaders:any;try{customHeaders=JSON.parse(headers());}catch{throw Error('请求头必须是 JSON 对象');}
   const vendorKey=presets.find(item=>item.id===preset())?.vendorKey;
   const result=await rpc('providers.listModels',{...(props.provider?{providerId:props.provider.id}:{}),baseUrl,apiStyle:style(),vendorKey,...(secret()?{apiKey:secret()}:{}),headers:customHeaders});
   if(alive&&current===generation){catalog.set(result.models??[]);discoveryError.set(result.error??'');}
  }catch(error){if(alive&&current===generation)discoveryError.set(error instanceof Error?error.message:String(error));}finally{if(alive&&current===generation)loading.set(false);}
 };
 if(props.provider)void discover();
 const catalogRows=()=>catalog().map(item=>({id:item.modelId,displayName:item.displayName??item.modelId}));
 const chosenRows=()=>filterChosenModels(models(),chosenQuery(),catalogRows());
 const rows=()=>{const all=new Map(catalog().map(item=>[item.modelId.toLowerCase(),item]));for(const model of models())if(!all.has(model.id.toLowerCase()))all.set(model.id.toLowerCase(),{modelId:model.id,displayName:model.alias||model.id});return [...all.values()].filter(item=>(item.modelId+' '+item.displayName).toLowerCase().includes(query().trim().toLowerCase()));};
 const selected=(id:string)=>models().some(item=>item.id.toLowerCase()===id.toLowerCase());
 const add=(item:any)=>{
  if(selected(item.modelId))return;
  const binding=catalog().includes(item)?bindingFromModelInfo(item):bindingForCustomModel(item.modelId);
  if(hidesAddedBinding([binding],chosenQuery(),catalogRows()))chosenQuery.set('');
  models.set([...models(),binding]);expanded.set(item.modelId);
 };
 const removeModels=(ids:Set<string>)=>{
  const remaining=models().filter(item=>!ids.has(item.id.toLowerCase()));
  models.set(remaining);
  if(!remaining.length)chosenQuery.set('');
 };
 const publishedDocuments=(id:string)=>{
  const model=catalog().find(item=>item.modelId.toLowerCase()===id.toLowerCase());
  return !!model&&modelMatchesFilter({...model,capabilities:model.capabilities??[]},'pdf');
 };
 const update=(id:string,patch:any)=>models.set(models().map(item=>item.id===id?{...item,...patch}:item));
 const save=async()=>{
  if(busy())return;failure.set('');busy.set(true);
  try{const input={...providerPayload(savedProvider,draft()),...(!account?{vendorKey:presets.find(item=>item.id===preset())?.vendorKey??original?.vendorKey??'custom'}:{})};const result=await rpc(savedProvider?'providers.update':'providers.create',input);savedProvider=result.provider??savedProvider;const id=savedProvider?.id;
   if(id&&(makeDefault||props.s.boot().settings.defaultProviderId===id))await rpc('settings.set',{defaultProviderId:id,defaultModelId:input.defaultModelId});
   await props.s.reload();props.onClose();
  }catch(error){failure.set(error instanceof Error?error.message:String(error));}finally{busy.set(false);}
 };

 return <Dialog open closeOnBackdropPress={!busy()} onOpenChange={event=>{if(!event.open&&!busy())props.onClose();}} style={dialogStyle(1040,720)} class="rounded-xl border border-border bg-popover p-4 gap-3" backdropClass="bg-black/40">
  <View class="flex-row items-center gap-2"><Text class="flex-1 text-base font-semibold text-foreground">{props.copy?'复制 AI 服务':props.provider?'编辑 AI 服务':'添加 AI 服务'}</Text><If when={!account}><Action label="高级设置" disabled={busy()} onPress={()=>advanced.set(!advanced())}/></If><Action label="取消" disabled={busy()} onPress={props.onClose}/><Action label={busy()?'保存中…':'保存服务商'} primary disabled={busy()||!models().length} onPress={()=>void save()}/></View>
  <If when={account}><ProviderField label="名称" value={name()} disabled={busy()} onChange={value=>name.set(value)}/></If>
  <If when={!account}>
  <View class="flex-row items-center gap-3"><Text class="text-xs text-muted-foreground">服务</Text><Choose field label="服务类型" disabled={busy()} value={preset()} options={ [['custom','自定义服务'],...presets.map(item=>[item.id,item.name] as [string,string])] } onChange={value=>{const before=presets.find(item=>item.id===preset()),next=presets.find(item=>item.id===value);preset.set(value);if(next){if(!name().trim()||name()===before?.name)name.set(next.name);url.set(next.baseUrl);style.set(next.apiStyle);}changed();}}/></View>
  <View class="flex-row gap-3"><ProviderField label="名称" value={name()} disabled={busy()} onChange={value=>name.set(value)}/><ProviderField label="API Base URL" value={url()} disabled={busy()} onChange={value=>{url.set(value);preset.set('custom');changed();}}/></View>
  <View class="flex-row items-end gap-3"><ProviderField label={props.provider?"API Key（留空保留）":"API Key"} value={secret()} masked disabled={busy()} onChange={value=>{secret.set(value);changed();}}/><View class="flex-1 gap-1"><Text class="text-xs text-muted-foreground">API 类型</Text><Choose field label="API 类型" disabled={busy()} value={style()} options={API_STYLES.some(([id])=>id===style())?API_STYLES:[...API_STYLES,[style(),style()]]} onChange={value=>{style.set(value);changed();}}/></View></View>
  <If when={advanced()}><View class="gap-1"><Text class="text-xs text-muted-foreground">自定义请求头（JSON）</Text><Input accessibilityLabel="自定义请求头" multiline disabled={busy()} value={headers()} onChange={event=>{headers.set(event.value);changed();}} class={`h-20 rounded-lg px-3 py-2 text-xs text-foreground ${fieldSurface}`}/></View></If>
  </If>
  <If when={!!props.provider}><View class="flex-row items-center gap-2"><Action label={testing()?'正在测试…':'测试连接'} disabled={testing()||busy()} onPress={()=>void test()}/><If when={!!testMessage()}><Text class="text-xs text-muted-foreground">{testMessage()}</Text></If></View></If>
  <If when={!!failure()}><Text class="text-xs text-destructive">{failure()}</Text></If>
  <View class={windowSize().width<720?'flex-1 min-h-0 gap-3':'flex-1 min-h-0 flex-row gap-3'}>
   <View testID="provider-available" class="flex-1 min-w-0 min-h-0 rounded-lg bg-[#ededed] dark:bg-[#0d0d0d] p-2 gap-2"><View class="flex-row items-center gap-2"><Text class="flex-1 text-sm font-medium text-foreground">服务商模型</Text><Action label={loading()?'读取中…':'获取模型列表'} disabled={loading()||busy()} onPress={()=>void discover()}/></View><Input accessibilityLabel="搜索服务商模型" placeholder="搜索名称或模型 ID" value={query()} onChange={event=>query.set(event.value)} class={`h-8 rounded-md px-2 text-sm text-foreground ${fieldSurface}`}/>
    <If when={!!discoveryError()}><Text class="text-xs text-destructive">{discoveryError()}</Text></If><View class="flex-row gap-2"><Action label="添加筛选结果" disabled={busy()||!rows().length} onPress={()=>{for(const item of rows())add(item);}}/><Action label="移除筛选结果" disabled={busy()} onPress={()=>removeModels(new Set(rows().map(item=>item.modelId.toLowerCase())))}/></View>
    <Scroll testID="provider-model-list" class="flex-1 min-h-0 rounded-md bg-[#f7f7f7] dark:bg-[#161616]"><For each={rows()}>{item=><Button accessibilityLabel={'选择模型 '+item.modelId} disabled={busy()} onPress={()=>selected(item.modelId)?removeModels(new Set([item.modelId.toLowerCase()])):add(item)} class="min-h-11 px-2 py-2 flex-row items-center gap-2 rounded-md hover:bg-secondary"><View class="flex-1 min-w-0 gap-1"><Text class="text-sm text-foreground">{item.displayName||item.modelId}</Text><Text class="text-xs text-muted-foreground">{item.modelId}</Text></View><If when={selected(item.modelId)}><OriginalIcon name="IconCheck" size={14}/></If></Button>}</For></Scroll>

   </View>
   <View testID="provider-chosen" class="flex-1 min-w-0 min-h-0 rounded-lg bg-[#ededed] dark:bg-[#0d0d0d] p-2 gap-2"><Text class="text-sm font-medium text-foreground">已选模型 · {models().length}</Text><Input accessibilityLabel="搜索已选模型" disabled={busy()||!models().length} value={chosenQuery()} onChange={event=>chosenQuery.set(event.value)} placeholder="搜索已选模型" class={`h-8 rounded-md px-2 text-sm text-foreground ${fieldSurface}`}/><Text class="text-xs text-muted-foreground">第一个模型为此服务商的默认模型。</Text>
    <Scroll testID="provider-chosen-list" class="flex-1 min-h-0 rounded-md bg-[#f7f7f7] dark:bg-[#161616] px-2"><View class="gap-2"><If when={!chosenRows().length}><Text class="py-2 text-xs text-muted-foreground">{models().length?'没有匹配的已选模型':'尚未选择模型'}</Text></If><Each of={chosenRows()} key={item=>item.id}>{model=><View class="border-b border-border pb-3 gap-2"><Button accessibilityLabel={'配置模型 '+model().id} onPress={()=>expanded.set(expanded()===model().id?'':model().id)} class="flex-row items-center gap-2 py-2"><OriginalIcon name={expanded()===model().id?'IconChevronDown':'IconChevronRight'} size={12}/><Text class="flex-1 text-sm text-foreground">{model().alias||model().id}</Text><Text class="text-xs text-muted-foreground">{formatTokenCount(Number(model().contextWindow)||0)}</Text></Button>
     <If when={expanded()===model().id}><View class="gap-3"><Text class="text-xs text-muted-foreground">{model().id}</Text><ProviderField caption="模型别名" label={"模型别名 "+model().id} value={model().alias??""} disabled={busy()} onChange={alias=>update(model().id,{alias})}/><View class="flex-row gap-2"><ProviderField caption="上下文上限" label={"上下文上限 "+model().id} value={String(model().contextWindow??"")} disabled={busy()} onChange={contextWindow=>update(model().id,{contextWindow,contextWindowSource:"user"})}/><ProviderField caption="输出上限" label={"输出上限 "+model().id} value={String(model().maxTokens??"")} disabled={busy()} onChange={maxTokens=>update(model().id,{maxTokens,maxTokensSource:"user"})}/></View><Choose label={'图片输入 '+model().id} disabled={busy()} value={model().supportsImages==null?'auto':String(model().supportsImages)} options={ [['auto','跟随模型能力'],['true','支持图片'],['false','不支持图片']] } onChange={value=>update(model().id,{supportsImages:value==='auto'?null:value==='true'})}/>
      <View class="gap-1">
       <Text class="text-xs text-muted-foreground">PDF 输入能力</Text>
       <Choose label={'PDF 输入 '+model().id} disabled={busy()} value={model().supportsDocuments==null?'auto':String(model().supportsDocuments)}
        options={[['auto',publishedDocuments(model().id)?'跟随模型能力（支持 PDF）':'跟随模型能力（未标注支持 PDF）'],['true','支持 PDF'],['false','不支持 PDF']]}
        onChange={value=>update(model().id,{supportsDocuments:value==='auto'?null:value==='true'})}/>
      </View>
      <View class="flex-row items-center gap-2"><Text class="flex-1 text-xs text-muted-foreground">允许子 Agent 使用</Text><Toggle label={'允许子 Agent 使用 '+model().id} checked={model().availableForSubagents===true} disabled={busy()} onChange={availableForSubagents=>update(model().id,{availableForSubagents})}/></View><Text class="text-xs text-muted-foreground">支持的思考级别</Text><View class="flex-row flex-wrap gap-1"><For each={THINKING_LEVELS}>{level=><Action text={level} label={level+' '+model().id} primary={(model().thinkingLevels??[]).includes(level)} disabled={busy()} onPress={()=>update(model().id,{thinkingLevels:(model().thinkingLevels??[]).includes(level)?model().thinkingLevels.filter((item:string)=>item!==level):[...(model().thinkingLevels??[]),level]})}/>}</For></View><Choose label={'默认思考 '+model().id} disabled={busy()} value={model().defaultThinkingLevel??''} options={[['','默认'],['omit','不发送思考参数'],...THINKING_LEVELS.filter(level=>(model().thinkingLevels??[]).includes(level)).map(level=>[level,level] as [string,string])]} onChange={value=>update(model().id,{defaultThinkingLevel:value||null})}/></View></If>
     <View class="flex-row gap-2"><Action text="设为首选" label={'设为首选 '+model().id} disabled={busy()||models()[0]?.id===model().id} onPress={()=>models.set([model(),...models().filter(item=>item.id!==model().id)])}/><Action text="移除" label={'移除模型 '+model().id} disabled={busy()} onPress={()=>removeModels(new Set([model().id.toLowerCase()]))}/></View>
    </View>}</Each></View></Scroll>
    <If when={!account}><View class="flex-row gap-2"><Input accessibilityLabel="手动模型 ID" value={manual()} disabled={busy()} onChange={event=>manual.set(event.value)} placeholder="手动输入模型 ID" class={`h-8 flex-1 min-w-0 rounded-md px-2 text-sm text-foreground ${fieldSurface}`}/><Action label="添加模型" disabled={busy()||!manual().trim()||selected(manual().trim())} onPress={()=>{const id=manual().trim();add(catalog().find(item=>item.modelId.toLowerCase()===id.toLowerCase())??{modelId:id});manual.set('');}}/></View></If>
   </View>
  </View>
 </Dialog>;
}

function ProviderField(props:{label:string;caption?:string;value:string;disabled:boolean;masked?:boolean;onChange:(value:string)=>void}){
 return <View class="flex-1 min-w-0 gap-1"><Text class="text-xs text-muted-foreground">{props.caption??props.label}</Text><Input accessibilityLabel={props.label} masked={props.masked} disabled={props.disabled} value={props.value} onChange={event=>props.onChange(event.value)} class={`h-9 rounded-lg px-3 text-sm text-foreground ${fieldSurface}`}/></View>;
}
