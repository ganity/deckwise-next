import {Scroll,signal,View} from 'nsh';
import type {Store} from './Desktop';
import {request,rpc} from './api';
import {labels} from './origin/labels';
import {Input,Text,fieldSurface} from './Typography';
import {Action,Empty,For,Row,Section} from './ui';

type Project = {path:string;name?:string};
type Session = {id:string;projectPath:string;title:string;mode:string;updatedAt?:string};

export function Projects(props:{s:Store;inSettings?:boolean}) {
  const s = props.s;
  const query = signal(''), order = signal<'recent'|'name'>('recent');
  const copy = labels.project;
  const name = (project:Project) => project.name ?? project.path.split(/[\\/]/).at(-1) ?? project.path;
  const meta = (project:Project) => s.boot().sessionSidebar?.projects?.[project.path];
  const allSessions = ():Session[] => s.boot().sessions;
  const search = () => query().trim().toLowerCase();
  const includes = (value:string) => value.toLowerCase().includes(search());
  const visible = (project:Project) => includes(name(project)) || includes(project.path);
  const sessions = (project:Project) => allSessions().filter(item=>item.projectPath===project.path);
  const updated = (project:Project) => sessions(project).reduce((latest,item)=>Math.max(latest,Date.parse(item.updatedAt??'')||0),0);
  const projects = () => (s.boot().projects as Project[]).filter(project=>visible(project)||sessions(project).some(item=>includes(item.title))).sort((a,b)=>
    (order()==='recent'?updated(b)-updated(a):0)||name(a).localeCompare(name(b)));
  const categories = [
    {id:'pinned',title:'已置顶',contains:(project:Project)=>!meta(project)?.archived&&!!meta(project)?.pinned},
    {id:'active',title:'项目',contains:(project:Project)=>!meta(project)?.archived&&!meta(project)?.pinned},
    {id:'archived',title:'已归档',contains:(project:Project)=>!!meta(project)?.archived},
  ];
  const groupOf = (project:Project) => s.boot().groups.find((group:any)=>group.primaryPath===project.path||group.roots?.some((root:any)=>root.path===project.path));
  const edit = (project:Project) => {
    const group=groupOf(project);
    if(!group)return;
    s.edit('编辑项目',[
      {id:'name',label:'项目名称',value:group.name??name(project),required:true},
      {id:'folders',label:'项目文件夹（每行一个）',value:group.roots?.map((root:any)=>root.path).join('\n')??project.path,multiline:true,required:true},
    ],async value=>{
      await rpc('project.group.update',{groupId:group.id,name:value.name,folders:value.folders.split('\n').map((path:string)=>path.trim()).filter(Boolean)});
      await s.reload();
    });
  };
  const memory = (project:Project) => void s.run(async()=>{
    const {memory}=await rpc('project.memory.get',{path:project.path});
    s.edit('项目记忆',[{id:'entries',label:'记忆条目 JSON（id、title、content）',value:JSON.stringify(memory?.entries??[],null,2),multiline:true}],async value=>{
      await rpc('project.memory.set',{path:project.path,entries:JSON.parse(value.entries)});
    });
  });
  const instructions = (project:Project) => void s.run(async()=>{
    const group=groupOf(project);
    if(!group)return;
    const {content}=await rpc('project.group.instructions.get',{groupId:group.id});
    s.edit('项目指令',[{id:'content',label:'项目指令',value:content,multiline:true}],async value=>{
      await rpc('project.group.instructions.set',{groupId:group.id,content:value.content});
    });
  });
  const content = () => <View class="gap-3">
    <If when={!!props.inSettings}><Text class="text-sm text-muted-foreground">{copy.archiveSubtitle}</Text></If>
    <View class="flex-row flex-wrap items-center gap-2">
      <Action label={copy.sortRecent} selected={order()==='recent'} onPress={()=>order.set('recent')}/>
      <Action label={copy.sortName} selected={order()==='name'} onPress={()=>order.set('name')}/>
      <Input accessibilityLabel={copy.searchPlaceholder} placeholder={copy.searchPlaceholder} value={query()} onChange={event=>query.set(event.value)} class={`flex-1 min-w-[150px] h-9 rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/>
      <If when={!!query()}><Action label={copy.clearSearch} onPress={()=>query.set('')}/></If>
      <Action label="新建项目" primary onPress={()=>s.newProject()}/>
    </View>
    <If when={!projects().length}><Empty title={search()?'没有匹配的项目或任务':'还没有项目'}/></If>
    <For each={categories}>{category=><If when={projects().some(category.contains)}>
      <Section title={category.title}>
        <For each={projects().filter(category.contains)}>{project=><View class="rounded-xl bg-muted px-4 py-3 gap-2">
          <View class="flex-row items-center gap-2">
            <Text class="flex-1 text-base font-semibold text-foreground">{name(project)}</Text>
            <If when={s.selectedProject()===project.path}><Text class="text-xs text-muted-foreground">{copy.active}</Text></If>
          </View>
          <Text class="text-xs text-muted-foreground">{project.path}</Text>
          <View class="flex-row flex-wrap gap-2">
            <If when={!meta(project)?.archived}>
              <Action label={copy.open} onPress={()=>void s.run(()=>s.openProject(project.path))}/>
              <Action label="新建任务" onPress={()=>s.newTask(project.path)}/>
              <Action label={meta(project)?.pinned?copy.unpin:copy.pin} onPress={()=>void s.run(async()=>{
                const sessionSidebar=await request('/api/session/sidebar',{projectPath:project.path,key:'pinned',value:!meta(project)?.pinned});
                s.boot.set({...s.boot(),sessionSidebar});
              })}/>
            </If>
            <Action label={meta(project)?.archived?copy.restore:copy.archive} onPress={()=>void s.run(()=>s.archiveProject(project.path,!meta(project)?.archived))}/>
            <Action label="项目记忆" onPress={()=>memory(project)}/>
            <If when={!!groupOf(project)}><Action label="编辑项目" onPress={()=>edit(project)}/><Action label="项目指令" onPress={()=>instructions(project)}/></If>
            <Action label="移除项目" danger onPress={()=>void s.remove('移除此项目？',()=>rpc('projects.remove',{path:project.path}))}/>
          </View>
          <For each={sessions(project).filter(item=>visible(project)||includes(item.title))}>{item=>
            <Row title={item.title} description={item.mode==='agent'?'Agent 模式':'只读对话'}>
              <Action label="打开" onPress={()=>void s.run(()=>s.select(item.id))}/>
              <Action label="重命名任务" onPress={()=>s.renameTask(item.id)}/>
              <Action label="删除任务" danger onPress={()=>void s.remove('删除此任务？',()=>s.deleteTask(item.id))}/>
            </Row>
          }</For>
        </View>}</For>
      </Section>
    </If>}</For>
  </View>;
  return props.inSettings?content():<Scroll class="flex-1"><View class="max-w-[900px] w-full self-center px-8 py-6 gap-3"><Text class="text-xl font-semibold text-foreground">项目</Text>{content()}</View></Scroll>;
}
