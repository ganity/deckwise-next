import {signal,View} from 'nsh';
import {Action,Choose,For,Row,Toggle} from './ui';
import {Text} from './Typography';
import {labels} from './origin/labels';
import {request} from './api';
import type {Store} from './Desktop';

type Candidate={id:string;source:string;title:string;updatedAt:string;messageCount:number|null};

export function HistoryImport(props:{s:Store}) {
  const candidates=signal<Candidate[]|null>(null), selected=signal<string[]>([]);
  const target=signal(props.s.selectedProject()||props.s.boot().projects[0]?.path||'');
  const filter=signal(''), busy=signal<'scan'|'import'|''>(''), status=signal(''), error=signal('');
  const sources:Record<string,string>={'pi':'Pi Agent','claude-code':'Claude Code',codex:'Codex',opencode:'OpenCode'};
  const visible=()=>candidates()?.filter(item=>!filter()||item.source===filter())??[];
  const targets=():[string,string][]=>props.s.boot().projects.map((item:{path:string;name?:string})=>[item.path,item.name??item.path]);
  const scan=async()=>{
    if(busy())return;
    busy.set('scan');status.set('');error.set('');
    try{
      const result=await request('/api/import/sessions/scan',{});
      candidates.set(result.sessions);
      selected.set([]);filter.set('');
    }catch(cause){error.set(cause instanceof Error?cause.message:String(cause));}
    finally{busy.set('');}
  };
  const run=async()=>{
    if(busy()||!selected().length||!target())return;
    const ids=selected(), projectPath=target();
    busy.set('import');error.set('');
    let imported=0, skipped=0;
    const failures=new Set<string>();
    try{
      for(const [index,candidateId] of ids.entries()){
        status.set(`正在导入 ${index+1}/${ids.length}…`);
        try{
          const result=await request('/api/import/session',{candidateId,projectPath});
          if(result.imported)imported++;
          else skipped++;
        }catch(cause){
          failures.add(candidateId);
          error.set(cause instanceof Error?cause.message:String(cause));
        }
      }
      selected.set(ids.filter(id=>failures.has(id)));
      status.set(`已导入 ${imported} 个，跳过 ${skipped} 个，失败 ${failures.size} 个`);
      await props.s.reload();
    }catch(cause){error.set(cause instanceof Error?cause.message:String(cause));}
    finally{busy.set('');}
  };
  return <View class="gap-2">
    <View class="flex-row flex-wrap items-center gap-2">
      <Action label={busy()==='scan'?labels.settings.importScanning:'扫描本机会话'} disabled={!!busy()} onPress={()=>void scan()}/>
      <If when={!!candidates()?.length}>
        <Choose label="会话来源" value={filter()} disabled={!!busy()} options={ [['','所有来源'],...Object.entries(sources)] } onChange={filter.set}/>
        <Choose label="导入到项目" value={target()} disabled={!!busy()} options={targets()} onChange={target.set}/>
        <Action label="选择当前列表" disabled={!!busy()||!visible().length} onPress={()=>selected.set([...new Set([...selected(),...visible().map(item=>item.id)])])}/>
        <Action label="清空选择" disabled={!!busy()||!selected().length} onPress={()=>selected.set([])}/>
        <Action label={'导入所选会话'+(selected().length?`（${selected().length}）`:'')} primary disabled={!!busy()||!selected().length||!target()} onPress={()=>void run()}/>
      </If>
    </View>
    <If when={!!status()}><Text class="text-sm text-muted-foreground">{status()}</Text></If>
    <If when={!!error()}><Text class="text-sm text-destructive" role="alert">{error()}</Text></If>
    <If when={!!candidates()&&!visible().length}><Text class="text-sm text-muted-foreground">没有找到可导入的会话</Text></If>
    <If when={!!candidates()?.length&&!targets().length}><Text class="text-sm text-muted-foreground">先新建项目，再选择导入位置。</Text></If>
    <For each={visible()}>{item=><Row title={item.title} description={[sources[item.source]??item.source,item.updatedAt?.slice(0,10),item.messageCount===null?undefined:`${item.messageCount} 条消息`].filter(Boolean).join(' · ')}>
      <Toggle label={'选择 '+item.title} disabled={!!busy()} checked={selected().includes(item.id)} onChange={checked=>selected.set(checked?[...selected(),item.id]:selected().filter(id=>id!==item.id))}/>
    </Row>}</For>
  </View>;
}
