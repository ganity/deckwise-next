import {Scroll,signal,View} from 'nsh';
import {Dialog} from 'nsh/base';
import {Text} from './Typography';
import {Action,For,Toggle,dialogStyle} from './ui';
import {request} from './api';

type Candidate={source:string;externalId:string;name:string;baseUrl:string|null;modelIds:string[];hasSecret:boolean};
const sourceNames:Record<string,string>={'cc-switch':'CC Switch','claude-code':'Claude Code',opencode:'OpenCode',codex:'Codex',pi:'Pi'};
const key=(provider:Candidate)=>`${provider.source}:${provider.externalId}`;

export function ProviderImport(props:{onClose:()=>void;onImported:()=>Promise<void>}){
 const candidates=signal<Candidate[]>([]),selected=signal<string[]>([]),id=signal(''),busy=signal(false),result=signal(''),error=signal('');
 const run=async(action:'scan'|'import')=>{
  if(busy())return;busy.set(true);result.set('');error.set('');
  try{
   if(action==='scan'){
    id.set('');candidates.set([]);selected.set([]);
    const data=await request('/api/providers/import',{action});
    id.set(data.id);candidates.set(data.providers);selected.set(data.providers.map(key));
   }else{
    const data=await request('/api/providers/import',{action,id:id(),selected:selected()});
    result.set(`已导入 ${data.imported} 个，跳过 ${data.skipped} 个，失败 ${data.failed} 个`);
    await props.onImported();
   }
  }catch(cause){error.set(cause instanceof Error?cause.message:String(cause));}finally{busy.set(false);}
 };
 return <Dialog open closeOnBackdropPress={!busy()} onOpenChange={event=>{if(!event.open&&!busy())props.onClose();}} style={dialogStyle(680,520)} class="rounded-xl bg-popover p-5 gap-3" backdropClass="bg-black/40">
  <Text class="text-base font-semibold text-foreground">导入模型配置</Text>
  <Text class="text-xs text-muted-foreground">扫描本机 CC Switch、Claude Code、OpenCode、Codex 和 Pi 的模型设置。导入包含已保存的 API 密钥，订阅账户需单独连接。</Text>
  <View class="flex-row gap-2"><Action label={busy()?'处理中…':'扫描本机配置'} disabled={busy()} onPress={()=>void run('scan')}/><If when={candidates().length>0}><Action label={selected().length===candidates().length?'取消全选':'全选服务商'} disabled={busy()} onPress={()=>selected.set(selected().length===candidates().length?[]:candidates().map(key))}/></If></View>
  <Scroll class="flex-1 min-h-0"><View class="gap-2"><For each={candidates()}>{provider=><View class="flex-row items-center gap-2 rounded-md bg-secondary p-2"><View class="flex-1 min-w-0"><Text class="text-sm text-foreground">{provider.name} · {sourceNames[provider.source]??provider.source}</Text><Text class="text-xs text-muted-foreground">{provider.modelIds.length} 个模型 · {provider.hasSecret?'含 API 密钥':'无 API 密钥'}</Text><Text class="text-xs text-muted-foreground">{provider.baseUrl??''}</Text></View><Toggle label={'选择导入 '+provider.name} checked={selected().includes(key(provider))} disabled={busy()} onChange={enabled=>selected.set(enabled?[...selected(),key(provider)]:selected().filter(value=>value!==key(provider)))}/></View>}</For></View></Scroll>
  <If when={!!id()&&!candidates().length}><Text class="text-xs text-muted-foreground">未在本机发现可导入的模型配置。</Text></If>
  <If when={!!error()}><Text class="text-xs text-destructive">{error()}</Text></If><If when={!!result()}><Text class="text-xs text-foreground">{result()}</Text></If>
  <View class="flex-row justify-end gap-2"><Action label="关闭" disabled={busy()} onPress={props.onClose}/><Action label="导入所选服务商" primary disabled={busy()||!selected().length} onPress={()=>void run('import')}/></View>
 </Dialog>;
}
