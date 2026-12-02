import {Scroll,signal,View} from 'nsh';
import {request} from './api';
import {Input,Text} from './Typography';
import {Action,Choose,DesktopDialog} from './ui';

type Source='empty'|'local'|'git';
export type ProjectInput={name:string;source:Source;folders?:string[];url?:string;parentPath?:string};

export function ProjectDialog(props:{source?:Source;close:()=>void;create:(input:ProjectInput)=>Promise<void>}) {
  const source=signal<Source>(props.source??'empty'),name=signal(''),folders=signal(''),url=signal(''),parent=signal('');
  const busy=signal(false),error=signal('');
  const paths=()=>folders().split('\n').map(path=>path.trim()).filter(Boolean);
  const run=async(action:()=>Promise<void>)=>{
    if(busy())return;
    busy.set(true);error.set('');
    try{await action();}catch(cause){error.set(cause instanceof Error?cause.message:String(cause));}
    finally{busy.set(false);}
  };
  const pick=(multiple:boolean)=>void run(async()=>{
    const result=await request('/api/project/pick-folders',{multiple});
    if(!result.folders.length)return;
    if(multiple)folders.set([...new Set([...paths(),...result.folders])].join('\n'));
    else parent.set(result.folders[0]);
  });
  const canSave=()=>source()==='git'?!!url().trim()&&!!parent().trim():!!name().trim()&&(source()==='empty'||!!paths().length);
  const save=()=>void run(async()=>{
    if(!canSave())return;
    const mode=source();
    await props.create({name:name().trim(),source:mode,...(mode==='local'?{folders:paths()}:mode==='git'?{url:url().trim(),parentPath:parent().trim()}:{})});
  });
  const field=(label:string,value:()=>string,change:(value:string)=>void,multiline=false,placeholder?:string)=>
    <View class="gap-2"><Text class="text-xs font-medium text-foreground">{label}</Text>
      <Input accessibilityLabel={label} disabled={busy()} value={value()} onChange={event=>change(event.value)} multiline={multiline}
        submitBehavior={multiline?'newline':undefined} placeholder={placeholder} class={`${multiline?'h-24 py-2':'h-9'} rounded-md border border-muted-foreground bg-input dark:bg-background px-3 text-sm text-foreground`}/>
    </View>;

  return <DesktopDialog id="new-project" title="新建项目" busy={busy()} closeOnBackdropPress={false} onDismiss={props.close} width={540} height={490} class="rounded-xl border border-border bg-popover p-6 gap-4" backdropClass="bg-black/40">
    <Text class="text-lg font-semibold text-foreground">新建项目</Text>
    <Scroll class="flex-1 min-h-0"><View class="gap-4 pb-2">
      <Choose label="项目来源" value={source()} options={[[ 'empty','空项目'],['local','本地文件夹'],['git','Git 仓库']]} disabled={busy()} onChange={value=>source.set(value as Source)}/>
      {field('项目名称',name,value=>name.set(value),false,source()==='git'?'默认使用仓库名':undefined)}
      <If when={source()==='local'}>
        {field('项目文件夹',folders,value=>folders.set(value),true,'每行一个 deckwise-next 内的路径，第一个是主目录')}
        <Action label="添加文件夹" disabled={busy()} onPress={()=>pick(true)}/>
      </If>
      <If when={source()==='git'}>
        {field('Git 仓库地址',url,value=>url.set(value))}
        {field('克隆位置',parent,value=>parent.set(value),false,'deckwise-next 内的已有文件夹')}
        <Action label="选择克隆位置" disabled={busy()} onPress={()=>pick(false)}/>
      </If>
    </View></Scroll>
    <If when={!!error()}><Text class="text-xs text-destructive">{error()}</Text></If>
    <View class="flex-row justify-end gap-2"><Action label="取消" disabled={busy()} onPress={props.close}/><Action label={busy()?'正在创建…':'保存'} primary disabled={busy()||!canSave()} onPress={save}/></View>
  </DesktopDialog>;
}
