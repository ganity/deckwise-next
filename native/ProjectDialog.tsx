import {Scroll, signal, View} from 'nsh';
import {Button} from 'nsh/base';
import {OriginalIcon, type OriginalGlyph} from '../DeckWiseIcon';
import {parseGitCloneUrl} from '../backend/vendor/main/git-clone-url';
import {request} from './api';
import {Input, Text, fieldSurface} from './Typography';
import {Action, DesktopDialog, For} from './ui';
import {labels} from './origin/labels';

type Source = 'empty' | 'local' | 'git';
export type ProjectInput = {name:string; source:Source; folders?:string[]; url?:string; parentPath?:string};
const maxNameLength = 80;
const folderName = (path:string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

export function ProjectDialog(props:{source?:Source; close:()=>void; create:(input:ProjectInput)=>Promise<void>}) {
  const source = signal<Source>(props.source ?? 'local');
  const name = signal(''), folders = signal<string[]>([]), url = signal(''), parent = signal('');
  const busy = signal(false), picking = signal(false), error = signal('');
  const clone = () => parseGitCloneUrl(url());
  let nameEdited = false;
  const changeSource = (value:Source) => {
    source.set(value);
    if (!nameEdited) name.set(value === 'git' ? clone()?.name.slice(0,maxNameLength) ?? '' : '');
  };
  const changeUrl = (value:string) => {
    url.set(value);
    if (!nameEdited) name.set(clone()?.name.slice(0,maxNameLength) ?? '');
  };
  const pick = async (multiple:boolean) => {
    if (picking() || busy()) return;
    picking.set(true);
    error.set('');
    try {
      const result = await request('/api/project/pick-folders',{multiple,...(!multiple?{cloneParent:true}:{})});
      if (!result.folders.length) return;
      if (multiple) folders.set([...new Set([...folders(),...result.folders])].slice(0,20));
      else parent.set(result.folders[0]);
    } catch (cause) {
      error.set(cause instanceof Error ? cause.message : String(cause));
    } finally {
      picking.set(false);
    }
  };
  const canSave = () => !!name().trim() && (source() === 'git' ? !!clone() && !!parent().trim() : source() === 'empty' || folders().length > 0);
  const save = async () => {
    if (busy() || picking() || !canSave()) return;
    busy.set(true);
    error.set('');
    try {
      const mode = source();
      await props.create({name:name().trim(),source:mode,...(mode==='local'?{folders:folders()}:mode==='git'?{url:clone()!.url,parentPath:parent().trim()}:{})});
    } catch (cause) {
      error.set(cause instanceof Error ? cause.message : String(cause));
    } finally {
      busy.set(false);
    }
  };
  const sources:[Source,string,OriginalGlyph][] = [['local','本地文件夹','IconMonitor'],['git',labels.project.createSourceGit,'IconBranch'],['empty','空项目','IconNewProject']];
  const fieldClass = `h-9 rounded-md px-3 text-sm text-foreground ${fieldSurface}`;

  return <DesktopDialog id="new-project" title="新建项目" busy={busy()||picking()} onDismiss={props.close} width={540} height={490} class="rounded-xl border border-border bg-popover p-6 gap-4" backdropClass="bg-black/40">
    <View class="flex-row items-center justify-between">
      <Text class="text-lg font-semibold text-foreground">新建项目</Text>
      <Button accessibilityLabel="关闭新建项目" disabled={busy()||picking()} onPress={props.close} class="h-8 w-8 items-center justify-center rounded-md hover:bg-secondary"><OriginalIcon name="IconClose" size={16}/></Button>
    </View>
    <Scroll class="flex-1 min-h-0"><View class="gap-4 pb-2">
      <View class="gap-2">
        <View class="flex-row justify-between"><Text class="text-sm font-medium text-foreground">{labels.project.createNameLabel}</Text><Text class="text-xs text-muted-foreground">{Array.from(name()).length}/{maxNameLength}</Text></View>
        <Input autoFocus accessibilityLabel={labels.project.createNameLabel} disabled={busy()} value={name()} onChange={event=>{nameEdited=true;name.set(Array.from(event.value).slice(0,maxNameLength).join(''));}} onSubmit={()=>void save()} class={fieldClass}/>
      </View>
      <View class="gap-2">
        <Text class="text-sm font-medium text-foreground">项目来源</Text>
        <View class="flex-row flex-wrap gap-2">
          <For each={sources}>{([value,label,icon])=><Button accessibilityLabel={label} selected={source()===value} disabled={busy()||picking()} onPress={()=>changeSource(value)} class="flex-1 min-w-[100px] h-10 rounded-md flex-row justify-center items-center gap-2 bg-secondary hover:bg-muted selected:border selected:border-foreground/25"><OriginalIcon name={icon} size={15}/><Text class="text-sm text-foreground">{label}</Text></Button>}</For>
        </View>
      </View>
      <If when={source()==='local'}><View class="gap-2">
        <Text class="text-sm font-medium text-foreground">项目文件夹</Text>
        <For each={folders()}>{(path,index)=><View class="rounded-md bg-muted px-3 py-2 flex-row items-center gap-3">
          <OriginalIcon name="IconFolder" size={17}/>
          <View class="flex-1 min-w-0"><Text class="text-sm text-foreground">{folderName(path)}</Text><Text class="text-xs text-muted-foreground">{path}</Text></View>
          <If when={index===0}><Text class="text-xs text-muted-foreground">主目录</Text></If>
          <Button accessibilityLabel={'移除文件夹 '+folderName(path)} disabled={busy()||picking()} class="h-8 w-8 items-center justify-center rounded-md hover:bg-secondary" onPress={()=>folders.set(folders().filter(folder=>folder!==path))}><OriginalIcon name="IconX" size={14}/></Button>
        </View>}</For>
        <Action label={labels.project.createAddFolder} disabled={busy()||picking()||folders().length>=20} onPress={()=>void pick(true)}/>
      </View></If>
      <If when={source()==='git'}><View class="gap-2">
        <Text class="text-sm font-medium text-foreground">Git 仓库地址</Text>
        <Input accessibilityLabel="Git 仓库地址" disabled={busy()} value={url()} onChange={event=>changeUrl(event.value)} placeholder="https://example.com/team/project.git" class={fieldClass}/>
        <If when={!!url().trim()&&!clone()}><Text class="text-xs text-destructive">请输入有效的 Git 仓库地址</Text></If>
        <Text class="text-sm font-medium text-foreground">克隆位置</Text>
        <View class="flex-row items-center gap-2"><Input accessibilityLabel="克隆位置" disabled={busy()} value={parent()} onChange={event=>parent.set(event.value)} placeholder="DeckWise 工作区内的已有文件夹" class={`flex-1 ${fieldClass}`}/><Action label="选择克隆位置" disabled={busy()||picking()} onPress={()=>void pick(false)}/></View>
        <Text class="text-xs text-muted-foreground">{clone()?labels.project.cloneDestHint.replace('{{name}}',clone()!.name):labels.project.cloneUrlHint}</Text>
      </View></If>
    </View></Scroll>
    <If when={!!error()}><Text class="text-xs text-destructive" role="alert">{error()}</Text></If>
    <View class="flex-row justify-end gap-2"><Action label={labels.common.cancel} disabled={busy()||picking()} onPress={props.close}/><Action label={busy()?'正在创建…':'保存'} text={busy()?'正在创建…':'创建项目'} primary disabled={busy()||picking()||!canSave()} onPress={()=>void save()}/></View>
  </DesktopDialog>;
}
