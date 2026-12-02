import {Text,Input,fieldSurface} from './Typography';
import {cleanup,computed,effect,keymap,Scroll,signal,View} from 'nsh';
import type {Store} from './Desktop';
import {Action,Empty,For,Row,Section} from './ui';
import {request,rpc} from './api';
import {searchSettings} from './origin/settings-search';
import {compareSessions} from './session-order';
import {handlePluginResult} from './PluginLauncher';

type Session={id:string;title:string;projectPath?:string;updatedAt?:string;archived?:boolean};
type Hit={session:Session;projectName?:string;messageCount:number;matches:{role:string;snippet:string;messageId:string}[]};
type Command={id:string;name:string;description?:string};
const builtins:Command[]=[
  {id:'builtin.session.new',name:'新建任务',description:'/new'},
  {id:'builtin.agent.compact',name:'压缩对话上下文',description:'/compact'},
  {id:'builtin.mode.agent',name:'切换到 Agent 模式',description:'/agent-mode'},
  {id:'builtin.mode.plan',name:'切换到 Plan 模式',description:'/plan-mode'},
  {id:'builtin.mode.goal',name:'切换到 Goal 模式',description:'/goal-mode'},
];

export function Search(props:{s:Store;translate:(key:string)=>string}) {
  const s=props.s;
  const query=signal(''),hits=signal<Hit[]>([]),offset=signal<number|null>(null),searched=signal(''),loading=signal(false);
  const commands=signal<Command[]>([]),active=signal(-1),composing=signal(false);
  let generation=0;
  cleanup(()=>{generation++;});
  const load=async(text:string,more=false)=>{
    if(!text.trim()||!s.searchOpen())return;
    const id=++generation;
    loading.set(true);
    try{
      const result=await rpc('search.sessions',{query:text,offset:more?offset():0,limit:30});
      if(id!==generation||!s.searchOpen())return;
      hits.set(more?[...hits(),...result.hits]:result.hits);
      offset.set(result.nextOffset??null);
      searched.set(text);
    }finally{if(id===generation)loading.set(false);}
  };
  effect(()=>{
    const text=query();
    const timer=setTimeout(()=>{if(text.trim())void s.run(()=>load(text));},180);
    return ()=>clearTimeout(timer);
  });
  effect(()=>{
    const projectPath=s.selectedProject();
    let cancelled=false;
    commands.set([]);
    void request('/api/composer/skills',{projectPath}).then(result=>{
      if(!cancelled)commands.set(result.commands??[]);
    }).catch(()=>{});
    return ()=>{cancelled=true;};
  });
  const input=(value:string)=>{
    generation++;hits.set([]);offset.set(null);searched.set('');loading.set(false);active.set(-1);query.set(value);
  };
  const recents=computed(()=>{
    if(query().trim())return [];
    const state=s.boot();
    const sessions=(state.sessions as Session[]).filter(session=>session.title?.trim()&&
      !['new task','new chat','新建课件','新建任务','新对话','未命名任务'].includes(session.title.trim().toLowerCase())&&
      !session.archived&&!state.sessionSidebar?.sessions?.[session.id]?.archived)
      .sort((a,b)=>compareSessions(a,b,'recent')).slice(0,30);
    const now=new Date(),today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
    const cutoff=(days:number)=>new Date(now.getFullYear(),now.getMonth(),now.getDate()-days).getTime();
    const dates=[today.getTime(),cutoff(1),cutoff(7),cutoff(30)];
    const groups=['今天','昨天','近 7 天','近 30 天','更早'].map(label=>({label,sessions:[] as Session[]}));
    for(const session of sessions){const date=Date.parse(session.updatedAt??'');const index=dates.findIndex(value=>date>=value);groups[index<0?4:index].sessions.push(session);}
    return groups.filter(group=>group.sessions.length);
  });
  const pages=[['pulls','Pull Requests'],['scheduled','定时任务']] as const;
  const pageHits=computed(()=>query().trim()?pages.filter(([,title])=>title.toLowerCase().includes(query().trim().toLowerCase())):[]);
  const settingsHits=computed(()=>searchSettings(query(),props.translate));
  const commandHits=computed(()=>{
    const term=query().trim().toLowerCase();
    return [...builtins,...commands()].filter(command=>(command.id!=='builtin.agent.compact'||!!s.sessionId())&&
      (term?[command.id,command.name,command.description].some(value=>value?.toLowerCase().includes(term)):command.id!=='builtin.session.new'));
  });
  const projectName=(session:Session)=>s.boot().projects.find((project:{path:string})=>project.path===session.projectPath)?.name??session.projectPath?.split(/[/\\]/).pop()??'临时任务';
  const openSession=(session:Session,messageId?:string)=>void s.run(async()=>{
    await s.select(session.id);
    if(messageId&&s.sessionId()===session.id)s.jumpTarget.set({sessionId:session.id,id:messageId});
  });
  const openPage=(page:string)=>{s.searchOpen.set(false);s.go(page);};
  const runCommand=(command:Command)=>{
    if(command.id==='builtin.session.new'){s.newTask();return;}
    void s.run(async()=>{
      const sessionId=s.sessionId();
      if(command.id==='builtin.agent.compact'){
        if(!sessionId||s.runningSessions()[sessionId])throw Error('请先等待当前回复完成，再压缩上下文');
        const {taskId}=await request('/api/chat/compact',{sessionId});
        if(!Number.isSafeInteger(taskId)||taskId<=0)throw Error('压缩任务编号无效');
        s.setCompaction(sessionId,taskId);
        s.go('conversation');
      }else if(command.id.startsWith('builtin.mode.')){
        const mode=command.id.slice('builtin.mode.'.length);
        if(sessionId){
          if(s.runningSessions()[sessionId])throw Error('请先等待当前回复完成，再切换模式');
          const session=s.boot().sessions.find((item:Session)=>item.id===sessionId);
          if(!session)throw Error('会话已改变');
          await rpc('session.configure',{id:sessionId,providerId:session.providerId,modelId:session.modelId,thinkingLevel:session.thinkingLevel,mode});
        }else await rpc('settings.set',{defaultMode:mode});
        await s.reload();
      }else handlePluginResult(s,await request('/api/plugins',{action:'command',id:command.id,projectPath:s.selectedProject()}));
      s.searchOpen.set(false);
    });
  };
  const options=computed(()=>[
    {id:'new',run:()=>s.newTask()},
    ...recents().flatMap(group=>group.sessions.map(session=>({id:session.id,run:()=>openSession(session)}))),
    ...hits().map(hit=>({id:hit.session.id,run:()=>openSession(hit.session,hit.matches?.[0]?.messageId)})),
    ...(offset()===null?[]:[{id:'more',run:()=>{if(!loading())void s.run(()=>load(query(),true));}}]),
    ...pageHits().map(([page])=>({id:page,run:()=>openPage(page)})),
    ...settingsHits().map(hit=>({id:hit.rowKey??hit.tab,run:()=>openPage('settings-'+hit.tab)})),
    ...commandHits().map(command=>({id:command.id,run:()=>runCommand(command)})),
  ]);
  const highlighted=(id:string)=>options()[active()]?.id===id;
  const move=(delta:number)=>{
    if(composing())return;
    const count=options().length,index=active();
    active.set(index<0?(delta>0?0:count-1):(index+count+delta)%count);
  };
  effect(()=>{if(!s.searchOpen()||composing())return;return keymap.bind({up:()=>move(-1),down:()=>move(1)},{when:'always'});});
  const submit=()=>{
    if(composing())return;
    const selected=options()[active()];
    if(selected)selected.run();
    else if(query().trim()&&!loading())void s.run(()=>load(query()));
  };
  return <View testID="global-search" class="flex-1 min-h-0 px-8 py-6 gap-4">
    <View class="flex-row gap-3">
      <Input autoFocus accessibilityLabel="搜索对话内容" placeholder="搜索对话、页面、设置和命令…" value={query()} onChange={event=>input(event.value)}
        onCompositionChange={event=>composing.set(event.composing)} onSubmit={submit} class={`h-10 flex-1 rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/>
      <Action label="搜索对话" primary disabled={!query().trim()||loading()} onPress={()=>void s.run(()=>load(query()))}/>
    </View>
    <Scroll class="flex-1">
      <Action label="新建任务" primary={highlighted('new')} onPress={()=>s.newTask()}/>
      <For each={recents()}>{group=><Section title={group.label}><For each={group.sessions}>{session=>
        <Row title={session.title} description={projectName(session)}><Action label={`打开 ${session.title}`} primary={highlighted(session.id)} onPress={()=>openSession(session)}/></Row>
      }</For></Section>}</For>
      <For each={hits()}>{hit=><Section title={hit.session.title} description={`${hit.projectName??projectName(hit.session)} · ${hit.messageCount} 条匹配消息`}>
        <For each={hit.matches??[]}>{match=><Row title={match.role==='user'?'用户':'助手'} description={match.snippet}><Action label="定位这条消息" onPress={()=>openSession(hit.session,match.messageId)}/></Row>}</For>
        <View class="flex-row"><Action label="打开匹配对话" primary={highlighted(hit.session.id)} onPress={()=>openSession(hit.session,hit.matches?.[0]?.messageId)}/></View>
      </Section>}</For>
      <If when={offset()!==null}><Action label="更多搜索结果" primary={highlighted('more')} disabled={loading()} onPress={()=>void s.run(()=>load(query(),true))}/></If>
      <If when={pageHits().length>0}><Section title="页面"><For each={pageHits()}>{([page,title])=><Action label={title} primary={highlighted(page)} onPress={()=>openPage(page)}/>}</For></Section></If>
      <If when={settingsHits().length>0}><Section title="设置"><For each={settingsHits()}>{hit=>
        <Action label={props.translate(hit.rowKey??hit.tabLabelKey)} primary={highlighted(hit.rowKey??hit.tab)} onPress={()=>openPage('settings-'+hit.tab)}/>
      }</For></Section></If>
      <If when={commandHits().length>0}><Section title="命令"><For each={commandHits()}>{command=>
        <Action label={command.name} primary={highlighted(command.id)} onPress={()=>runCommand(command)}/>
      }</For></Section></If>
      <If when={!!searched()&&!hits().length&&!pageHits().length&&!settingsHits().length&&!commandHits().length}><Empty title="没有匹配的对话、页面、设置或命令"/></If>
    </Scroll>
  </View>;
}
