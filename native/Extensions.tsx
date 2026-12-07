import {Text,Input,fieldSurface} from './Typography';
import { cleanup, Scroll, signal, View, openUrl } from 'nsh';
import {AlertDialog,Button} from 'nsh/base';
import {Menu} from 'nsh/desktop';
import {OriginalIcon} from '../DeckWiseIcon';
import {matchesCapabilitySearch,projectDisplayName} from './origin/capability';
import type { Store } from './Desktop';
import { Toggle, For, Action, Choose, Empty, Row, Section } from './ui';
import { request, rpc } from './api';
import {sanitizeSkillSources,type SkillMarketSource} from '../renderer/vendor/packages/shared/src/skill-catalog';

import {DEFAULT_SKILL_SOURCES} from './origin/skill-market-defaults';

const skillSlug=(name:string)=>[...name.trim()].slice(0,120).join('').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,64).replace(/-$/,'');
const marketFailureLabels:Record<string,string>={policy:'来源不符合公开网络规则','fake-ip':'本地代理返回了虚拟地址',unresolved:'域名解析失败',network:'网络请求失败'};

const kinds:Record<string,{method:string;key:string;label:string}>= {
  skills:{method:'skills',key:'skills',label:'Skill'},subagents:{method:'agents',key:'subagents',label:'子 Agent'},
  mcp:{method:'mcp',key:'servers',label:'MCP 服务'},plugins:{method:'plugins',key:'plugins',label:'插件'},
};
export function Extensions({s,kind}:{s:Store;kind:string}) {
  const rows=signal<any[]>([]),query=signal(''),loading=signal(true),status=signal('');
  const info=kinds[kind],level=signal('all');
  const projects=()=>s.boot().projects??[];
  const selectedProject=signal(s.selectedProject()||s.boot().sessions.find((item:any)=>item.id===s.sessionId())?.projectPath||projects()[0]?.path||'');
  const projectPath=()=>selectedProject();
  const scoped=kind==='skills'||kind==='mcp';
  const scope=(row?:any)=>({level:row?.__level??(level()==='project'?'project':'global'),...((row?.__projectPath??projectPath())?{projectPath:row?.__projectPath??projectPath()}:{})});
  const visible=()=>rows().filter(row=>(!scoped||level()==='all'||row.__level===level())&&matchesCapabilitySearch(query(),row.name,row.label,row.id,row.description));
  let generation=0;
  const load=async()=>{
    const current=++generation,atProject=projectPath();loading.set(true);
    try{
      const next=scoped?(await Promise.all(['global',...(atProject?['project']:[])].map(async tier=>{
        const result=await rpc(info.method+'.list',{level:tier,...(atProject?{projectPath:atProject}:{})});
        return (result[info.key]??[]).map((row:any)=>({...row,__level:tier,__projectPath:atProject}));
      }))).flat():((kind==='plugins'?await request('/api/plugins',{action:'list'}):await rpc(info.method+'.list',{}))[info.key]??[]);
      if(current===generation)rows.set(next);
    }finally{if(current===generation)loading.set(false);}
  };
  const marketKind=kind==='skill-market'?'skills':'mcp';
  let searchTimer:ReturnType<typeof setTimeout>|undefined;
  const installed=signal<Set<string>>(new Set());
  const loadInstalled=async()=>{
    const {skills}=await rpc('skills.list',{level:'global'});
    installed.set(new Set((skills??[]).map((skill:any)=>skill.id)));
  };
  const searchMarket=async(initial=false)=>{
    clearTimeout(searchTimer);
    const current=++generation;
    const apply=(result:any)=>{
      if(current!==generation)return;
      rows.set(result.entries??[]);
      loading.set(false);
    };
    status.set('搜索中…');
    try{
      if(initial){
        const offline=await request('/api/market',{kind:marketKind,query:''});
        if(current!==generation)return;
        apply(offline);
        if(kind!=='skill-market'){status.set('');return;}
      }
      const result=await request('/api/market',{kind:marketKind,query:query(),remote:true});
      if(current!==generation)return;
      apply(result);
      const failures=(result.failedSources??[]).map((name:string)=>{
        const detail=result.failureDetails?.[name];
        return detail?`${name}（${marketFailureLabels[detail.kind]??marketFailureLabels.network}${detail.host?` · ${detail.host}`:''}）`:name;
      });
      status.set(failures.length?'部分来源不可用 '+failures.join('、'):'搜索完成');
    }catch(cause){
      if(current===generation)status.set('搜索失败：'+(cause instanceof Error?cause.message:String(cause)));
    }finally{
      if(current===generation)loading.set(false);
    }
  };
  const updateMarketQuery=(value:string)=>{
    query.set(value);
    if(kind!=='skill-market')return;
    generation++;
    clearTimeout(searchTimer);
    searchTimer=setTimeout(()=>void searchMarket(),250);
  };
  cleanup(()=>{generation++;clearTimeout(searchTimer);});
  if(info)void s.run(load);
  else{
    void searchMarket(true);
    if(kind==='skill-market')void loadInstalled().catch(()=>{});
  }
  const localSkill=async(action:'import'|'import-folder'|'reveal',item?:any)=>{
    const result=await request(action==='reveal'?'/api/skills/local':'/api/skills/local/import',{action,...scope(item),id:item?.id});
    if(action!=='reveal'&&!result.canceled){await load();s.notice.set('Skill 已导入');}
  };
  const skillRuntime=async(row:any)=>{
    const args={...scope(row),id:row.id};
    const status=await request('/api/skills/local',{action:'runtime-status',...args});
    if(!status.runtimes.length){s.notice.set('此 Skill 未包含 Python 或 JavaScript 脚本');return;}
    const result=await AlertDialog.show({title:'Skill 脚本环境',description:status.runtimes.map((runtime:any)=>{
      const packages=Array.isArray(runtime.dependencies)?runtime.dependencies:Object.entries(runtime.dependencies).map(([name,version])=>name+' '+version);
      return runtime.runtime+' · '+(runtime.ready?'已准备':'需要准备')+' · '+runtime.image+(packages.length?'\n依赖：'+packages.join('、'):'');
    }).join('\n\n')+'\n\n脚本在本机 Docker 的独立环境中运行。准备环境时会下载所列镜像及依赖。',
      actions:[{id:'cancel',label:'关闭',role:'cancel'},...status.runtimes.map((runtime:any)=>({id:runtime.runtime,label:'准备 '+runtime.runtime}))]});
    if(!status.runtimes.some((runtime:any)=>runtime.runtime===result))return;
    const job=await request('/api/skills/local',{action:'runtime-install',...args,runtime:result,revision:status.revision});
    for(;;){
      const result=await request('/api/skills/local',{action:'runtime-install-status',...args,requestId:job.requestId});
      if(!result.pending)break;
      await new Promise(resolve=>setTimeout(resolve,300));
    }
    s.notice.set('Skill 脚本环境已准备');
  };
  const sources=()=>{const value=s.boot().settings.skillMarketSources;return Array.isArray(value)?sanitizeSkillSources(value):DEFAULT_SKILL_SOURCES;};
  const saveSources=async(next:SkillMarketSource[])=>{
    await rpc('settings.set',{skillMarketSources:next});
    await s.reload();
    await searchMarket();
  };
  const addSource=(item?:SkillMarketSource)=>s.edit(item?'编辑 Skill 来源':'添加 Skill 来源',[
    {id:'name',label:'来源名称',value:item?.name,required:true},
    {id:'url',label:'GitHub 仓库或目录地址',value:item?.url,required:true},
  ],async value=>{
    const entry={id:item?.id??crypto.randomUUID(),name:value.name.trim(),url:value.url.trim()};
    const [validated]=sanitizeSkillSources([entry]);
    if(!validated)throw Error('请输入有效的 HTTPS Skill 来源');
    await saveSources([...sources().filter(candidate=>candidate.id!==entry.id),validated]);
  });
  const install=async(entry:any)=>{
    if(kind==='skill-market'){
      const document=await request('/api/market/skill',{entry});
      s.edit('安装 Skill',[{id:'name',label:'名称',value:document.name,required:true},{id:'description',label:'描述',value:document.description},{id:'body',label:'Skill 指南',value:document.body,multiline:true,required:true}],async value=>{await rpc('skills.create',{skill:{...value,id:entry.id,level:'global',enabled:true}});await loadInstalled();s.notice.set('Skill 已安装');});
    }else{
      s.edit('安装 MCP 服务',(entry.inputs??[]).map((input:any)=>({id:input.name,label:input.label??input.name,value:input.defaultValue,secret:input.secret,required:!input.optional})),async values=>{
        const server=await request('/api/market/mcp',{entry,values});
        await rpc('mcp.upsert',{server:{...server,level:'global',enabled:false}});s.notice.set('MCP 已安装；检查配置后启用。');
      },[entry.description,entry.transport==='http'?entry.url:[entry.command,...entry.args??[]].join(' ')].join('\n'));
    }
  };
  const edit=async(item?:any)=>{
    let current=item;
    if(item&&['skills','subagents'].includes(kind)){const result=await rpc(info.method+'.read',{id:item.id,...(kind==='skills'?scope(item):{})});current={...item,...(result.skill??result.subagent??result),...(result.body===undefined?{}:{body:result.body})};}
    if(kind==='skills'||kind==='subagents'){
      const modelOptions:[string,string][]=[['','继承主会话'],...(s.boot().providers??[]).filter((provider:any)=>provider.enabled!==false&&(provider.authKind!=='oauth'||provider.hasOauth)).flatMap((provider:any)=>(provider.models??[]).filter((model:any)=>model.availableForSubagents).map((model:any)=>[`${provider.id}/${model.id}`,`${provider.name} · ${model.alias||model.id}`] as [string,string]))];
      if(current?.model&&!modelOptions.some(([id])=>id===current.model))modelOptions.push([current.model,current.model]);
      s.edit(`${item?'编辑':'新建'}${info.label}`, [
        {id:'name',label:'名称',value:current?.name,required:true,detail:kind==='skills'?values=>{
          const id=current?.id||skillSlug(values.name);
          return id?`Skill ID ${id}`:'名称需要包含英文字母或数字，以生成 Skill ID';
        }:undefined},{id:'description',label:'描述',value:current?.description,required:kind==='skills'},
        {id:'body',label:kind==='skills'?'Skill 指南':'系统指令',value:current?.body??current?.content??(kind==='skills'?'## 使用时机\n\n## 执行步骤\n':'') ,multiline:true,required:true,detail:kind==='skills'?values=>`${new TextEncoder().encode(values.body).length} / 131072 字节`:undefined},
        ...(kind==='skills'&&item?[{id:'enabled',label:'启用 Skill',value:String(current?.enabled!==false),options:[['true','启用'],['false','停用']] as [string,string][] }]:[]),
        ...(kind==='subagents'?[{id:'tools',label:'允许工具（逗号分隔）',value:current?.tools?.join(',')??'Read,Skill'},{id:'model',label:'子 Agent 模型',value:current?.model??'',options:modelOptions}]:[]),
      ],async value=>{
        if(kind==='skills'&&!item&&!skillSlug(value.name))throw Error('名称需要包含英文字母或数字');
        const document={...value,enabled:kind==='skills'?value.enabled!=='false':current?.enabled??true,...(kind==='skills'?scope(item):{tools:value.tools.split(',').map((v:string)=>v.trim()).filter(Boolean)})};
        const params=item?{id:item.id,[kind==='skills'?'skill':'subagent']:document}:{[kind==='skills'?'skill':'subagent']:document};
        await rpc(info.method+'.'+(item?'update':'create'),params);await load();
      });
    }else if(kind==='mcp'){
      s.edit(item?'编辑 MCP 服务':'添加 MCP 服务',[
        {id:'id',label:'标识',value:current?.id,required:true},{id:'label',label:'名称',value:current?.label,required:true},
        {id:'transport',label:'传输方式',value:current?.transport??'stdio',options:[['stdio','标准输入输出'],['http','HTTP']]},
        {id:'command',label:'可执行文件',value:current?.command},{id:'args',label:'参数（每行一个）',value:current?.args?.join('\n'),multiline:true},
        {id:'url',label:'HTTP URL',value:current?.url},{id:'env',label:'环境变量 JSON（不会发送给模型）',value:JSON.stringify(current?.env??{},null,2),multiline:true},{id:'headers',label:'HTTP 请求头 JSON',value:JSON.stringify(current?.headers??{},null,2),multiline:true},
      ],async value=>{const server={...value,env:JSON.parse(value.env),headers:JSON.parse(value.headers),args:value.args.split('\n').filter(Boolean),...scope(item),enabled:current?.enabled??false};if(value.transport==='stdio')delete server.url;else{delete server.command;delete server.args;}await rpc('mcp.upsert',{server});await load();});
    }
  };
  const rowActions=(row:any)=>{
    const actions=[] as {label:string;run:()=>void|Promise<unknown>}[];
    if(kind==='plugins')actions.push({label:'插件权限',run:()=>s.edit('插件权限',[{id:'permissions',label:'已授予权限（每行一个）',value:row.permissions?.join('\n'),multiline:true}],async value=>{
      const granted=value.permissions.split('\n').filter(Boolean),removed=(row.permissions??[]).filter((name:string)=>!granted.includes(name));
      if(removed.length)await rpc('plugins.revokePermissions',{id:row.id,permissions:removed});
      if(granted.length)await rpc('plugins.grantPermissions',{id:row.id,permissions:granted});await load();
    })});
    if(kind==='mcp'&&s.sessionId())actions.push({label:'测试连接',run:async()=>{const result=await request('/api/mcp/test',{sessionId:s.sessionId(),id:row.id,...scope(row)});s.notice.set(result.state==='ready'?`连接成功：${result.toolCount} 个工具`:result.message??result.state);}});
    if(scoped&&projectPath())actions.push({label:row.__level==='global'?'移动到项目':'移动到全局',run:async()=>{await rpc(info.method+'.transfer',{id:row.id,from:scope(row),to:{level:row.__level==='global'?'project':'global',projectPath:projectPath()}});await load();}});
    if(kind!=='plugins'){
      actions.push({label:'编辑',run:()=>edit(row)});
      if(kind==='skills')actions.push({label:'脚本环境',run:()=>skillRuntime(row)},{label:'在文件管理器中显示',run:()=>localSkill('reveal',row)});
      actions.push({label:'删除',run:()=>s.remove('删除此扩展？',async()=>{await rpc(info.method+'.remove',{id:row.id,...(scoped?scope(row):{})});await load();})});
    }
    return actions;
  };
  const openMenu=async(row:any)=>{
    const actions=rowActions(row);let chosen=-1;
    await Menu.popup(actions.map((action,index)=>({label:action.label,onSelect:()=>{chosen=index;}})));
    if(chosen>=0)await actions[chosen].run();
  };
  return <Scroll class="flex-1"><View class="w-full px-10 pt-14 pb-10 gap-6">
    <If when={!!info}>
      <Text class="text-[28px] font-semibold text-foreground">{kind==='skills'?'Skills':kind==='mcp'?'MCP':kind==='subagents'?'子 Agent':'插件'}</Text>
      <View class="flex-row flex-wrap items-center gap-2">
        <If when={scoped}><View class="flex-row rounded-[10px] bg-muted p-0.5">{[['all','全部'],['global','全局'],['project','项目']].map(([tier,label])=><Button accessibilityLabel={'显示'+label+'扩展'} onPress={()=>level.set(tier)} class={level()===tier?'h-8 px-3 rounded-lg bg-secondary flex-row items-center gap-1.5':'h-8 px-3 rounded-lg flex-row items-center gap-1.5'}><Text class="text-sm text-foreground">{label}</Text><Text class="text-xs text-muted-foreground">{rows().filter(row=>tier==='all'||row.__level===tier).length}</Text></Button>)}</View></If>
        <View class={`h-8 min-w-[170px] max-w-[300px] flex-1 flex-row items-center gap-2 rounded-[10px] px-3 ${fieldSurface}`}><OriginalIcon name="IconSearch" size={13}/><Input accessibilityLabel="搜索扩展" placeholder="搜索名称和描述…" value={query()} onChange={event=>query.set(event.value)} class="flex-1 text-sm text-foreground"/><If when={!!query()}><Button accessibilityLabel="清除扩展搜索" onPress={()=>query.set('')} class="w-5 h-6 items-center justify-center"><OriginalIcon name="IconX" size={11}/></Button></If></View>
        <If when={scoped&&projects().length>0}><Choose label="扩展项目" value={projectPath()} options={projects().map((project:any)=>[project.path,projectDisplayName(project.path,project.name)])} onChange={value=>{selectedProject.set(value);void s.run(load);}}/></If>
        <View class="flex-1"/>
        <If when={kind!=='plugins'}><Action label={'添加'+info?.label} primary disabled={scoped&&level()==='project'&&!projectPath()} onPress={()=>void s.run(()=>edit())}/></If>
        <If when={kind==='skills'}><Action label="导入本地 Skill" disabled={level()==='project'&&!projectPath()} onPress={()=>void s.run(()=>localSkill('import'))}/><Action label="导入 Skill 文件夹" disabled={level()==='project'&&!projectPath()} onPress={()=>void s.run(()=>localSkill('import-folder'))}/></If>
        <If when={scoped}><Action label="浏览市场" onPress={()=>s.go(kind==='skills'?'skill-market':'mcp-market')}/></If>
        <If when={kind==='plugins'}><Action label="插件启动器" onPress={()=>s.go('launcher')}/><Action label="插件市场" onPress={()=>s.go('plugin-market')}/></If>
      </View>
      <View class="gap-1.5">
        <If when={loading()&&!rows().length}><Text class="text-xs text-muted-foreground">正在读取扩展…</Text></If>
        <If when={!loading()&&!visible().length}><View class="items-center gap-3 py-16"><OriginalIcon name="IconFolderOpen" size={24}/><Text class="text-base text-foreground">{query()?'没有匹配的扩展':'还没有'+info?.label}</Text><Text class="text-xs text-muted-foreground">{query()?'试试其他名称或描述关键词':'添加后保存在此应用的独立扩展目录中。'}</Text></View></If>
        <For each={visible()}>{(row:any,index:number)=><View class="gap-1.5">
          <If when={scoped&&(index===0||visible()[index-1]?.__level!==row.__level)}><View class="flex-row items-center gap-2 px-1 pt-2 pb-1"><Text class="text-xs font-medium text-muted-foreground">{row.__level==='global'?'全局':'项目'}</Text><Text class="flex-1 truncate text-xs text-muted-foreground">{row.__level==='project'?row.__projectPath:''}</Text><Text class="rounded-full bg-secondary px-2 text-xs text-muted-foreground">{rows().filter(item=>item.__level===row.__level).length}</Text></View></If>
          <View class="flex-row items-center gap-3 rounded-[10px] bg-muted px-3.5 py-[11px] hover:bg-secondary">
            <View class="w-7 h-7 items-center justify-center"><OriginalIcon name={kind==='skills'?'IconBookOpen':kind==='mcp'?'IconServer':kind==='subagents'?'IconBot':'IconPlug'} size={18}/></View>
            <View class="flex-1 min-w-0 gap-[3px]"><View class="flex-row items-center gap-2"><Text class="text-base font-medium text-foreground">{row.name??row.label??row.id}</Text><If when={scoped}><Text class="rounded-full bg-secondary px-2 py-0.5 text-[10px] text-muted-foreground">{row.__level==='global'?'全局':'项目'}</Text></If><If when={row.bundled}><Text class="text-[10px] text-muted-foreground">内置</Text></If></View><Text class="text-xs text-muted-foreground">{row.limitation??row.runtimeError??row.description??row.version??''}</Text></View>
            <Toggle label={'启用 '+(row.name??row.label??row.id)} checked={row.enabled===true||row.status==='enabled'} onChange={enabled=>void s.run(async()=>{await rpc(info.method+(kind==='plugins'?(enabled?'.enable':'.disable'):'.setEnabled'),{id:row.id,pluginId:row.id,enabled,...(scoped?scope(row):{})});await load();})}/>
            <Button accessibilityLabel={'更多操作 '+(row.name??row.label??row.id)} onPress={()=>void s.run(()=>openMenu(row))} class="w-7 h-7 rounded-md items-center justify-center hover:bg-secondary"><OriginalIcon name="IconMore" size={16}/></Button>
          </View>
        </View>}</For>
      </View>
    </If>
    <If when={!info}><Section title={kind==='skill-market'?'Skill 市场':'MCP 市场'}>
      <View class="flex-row gap-2">
        <Input accessibilityLabel="搜索市场" value={query()} onChange={event=>updateMarketQuery(event.value)} placeholder="名称或关键词" class={`flex-1 h-9 rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/>
        <Action label="搜索" onPress={()=>void searchMarket()}/>
        <If when={kind==='skill-market'}><Action label="添加来源" onPress={()=>addSource()}/></If>
      </View>
      <If when={kind==='skill-market'}>
        <For each={sources()}>{source=><Row title={source.name} description={source.url}>
          <Action label="编辑来源" onPress={()=>addSource(source)}/>
          <Action label="移除来源" onPress={()=>void s.run(()=>saveSources(sources().filter(item=>item.id!==source.id)))}/>
        </Row>}</For>
      </If>
      <Text class="text-xs text-muted-foreground">{status()}</Text>
      <If when={status().startsWith('搜索失败')}><Action label="重试" onPress={()=>void searchMarket()}/></If>
      <For each={rows()}>{(entry:any)=><Row title={entry.name??entry.title??entry.id} description={entry.description??entry.url}>
        <If when={installed().has(entry.id)}><Text class="text-xs text-muted-foreground">已安装</Text></If>
        <If when={!installed().has(entry.id)}><Action label="安装" primary onPress={()=>void s.run(()=>install(entry))}/></If>
        <If when={!!entry.url}><Action label="打开项目" onPress={()=>void s.run(()=>openUrl(entry.url))}/></If>
      </Row>}</For>
    </Section></If>
  </View></Scroll>;
}
