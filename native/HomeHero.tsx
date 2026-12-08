import {Text} from './Typography';
import {selectItemClass} from './ui';
import {colorScheme,Image,View} from 'nsh';
import {Button,Select} from 'nsh/base';
import {labels} from './origin/labels';
import {OriginalIcon} from '../DeckWiseIcon';
import type {Store} from './Desktop';
import {quickstarts} from './origin/quickstart';
import light from '../assets/home-mascot-light.gif';
import dark from '../assets/home-mascot-dark.gif';

export function HomeHero(props:{s?:Store;onChoose:(prompt:string)=>void}) {
 const title=labels.chat.emptyTitleInProject.split('{{project}}');
 const projects=()=>props.s?.boot().projects.filter((project:any)=>!props.s?.boot().sessionSidebar?.projects?.[project.path]?.archived)??[];
 const path=()=>props.s?.selectedProject()??'';
 const name=()=>projects().find((project:any)=>project.path===path())?.name;
 const selectProject=(value:string|null)=>{
  const s=props.s;
  if(!s||!value||value===path())return;
  if(value==='open-folder'||value==='clone-git'){
   s.newProject(value==='open-folder'?'local':'git',selected=>void s.run(()=>s.newSession(selected)));
   return;
  }
  void s.run(()=>s.newSession(value));
 };
 return <View testID="home-hero" class="w-full max-w-[784px] self-center px-6 gap-5">
  <View class="items-center gap-4"><Image src={colorScheme()==='dark'?dark:light} class="h-[100px] w-[100px]"/><If when={!!name()}>
   <View class="flex-row flex-wrap items-center justify-center gap-1">
    <Text class="text-[28px] font-medium text-foreground">{title[0]}</Text>
    <Select accessibilityLabel={labels.project.switchProject} value={path()} items={[
      ...projects().map((project:any)=>({value:project.path,title:project.name??project.path})),
      {value:'open-folder',title:labels.project.openFolder},
      {value:'clone-git',title:labels.project.clone},
    ]} onChange={event=>selectProject(event.value)} trigger={
      <View class="min-w-0 flex-row items-center gap-1 rounded-md px-1 hover:bg-secondary">
       <Text class="text-[28px] font-medium text-foreground">{name()}</Text><OriginalIcon name="IconChevronDown" size={15}/>
      </View>
    } popupClass="rounded-lg border border-border bg-popover p-1" itemClass={selectItemClass}/>
    <Text class="text-[28px] font-medium text-foreground">{title[1]}</Text>
   </View>
  </If>
  <If when={!name()}><Text class="text-[28px] text-center font-medium text-foreground">{labels.chat.emptyTitle}</Text></If><View class="flex-row items-center gap-2"><View class="w-[6px] h-[6px] rounded-full bg-[#40c977]"/><Text class="text-xs text-muted-foreground">AI 课件生成与编辑</Text></View></View>
  <View class="rounded-2xl bg-muted p-4 gap-3"><View class="flex-row items-start gap-3"><View class="flex-1 gap-1"><Text class="text-sm font-medium text-foreground">从一个主题开始</Text><Text class="text-xs text-muted-foreground">分析材料、生成页面、应用内编辑，一条流程完成</Text></View><Text class="rounded-full bg-secondary px-2 py-1 text-[10px] text-muted-foreground">PPTX</Text></View><View class="flex-row flex-wrap gap-2">{quickstarts.map(([label,prompt])=><Button accessibilityLabel={label} onPress={()=>props.onChoose(prompt)} class="min-w-[160px] min-h-[60px] flex-1 items-start justify-center gap-1 rounded-xl border border-border bg-background dark:bg-secondary/40 px-3 py-2.5 hover:bg-secondary"><Text class="text-sm font-medium text-foreground">{label}</Text><Text class="w-full truncate text-xs text-muted-foreground">{prompt}</Text></Button>)}</View></View>
 </View>;
}
