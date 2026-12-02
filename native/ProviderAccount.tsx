import {cleanup,Clipboard,openUrl,Scroll,signal,View} from 'nsh';
import {Dialog} from 'nsh/base';
import {Input,Text,fieldSurface} from './Typography';
import {Action,Choose,For,dialogStyle} from './ui';
import {request} from './api';
import type {OAuthLoginEvent,OAuthPromptRequest,OAuthVendor} from '../renderer/vendor/packages/shared/src/types/providers';

const call=(action:string,params:Record<string,unknown>={})=>request('/api/providers/oauth',{action,...params});

export function ProviderAccount(props:{onClose:()=>void;onConnected:()=>Promise<void>}) {
 const vendors=signal<OAuthVendor[]>([]),loading=signal(true),loginId=signal(''),message=signal(''),error=signal(''),prompt=signal<OAuthPromptRequest|null>(null);
 const value=signal(''),link=signal(''),code=signal(''),sending=signal(false);
 let disposed=false,timer:ReturnType<typeof setTimeout>|undefined,cursor=0;
 const report=(cause:unknown)=>error.set(cause instanceof Error?cause.message:String(cause));
 const close=()=>{
  const id=loginId();
  if(id)void call('cancel',{loginId:id}).catch(()=>{});
  loginId.set('');
  props.onClose();
 };
 cleanup(()=>{disposed=true;clearTimeout(timer);if(loginId())void call('cancel',{loginId:loginId()}).catch(()=>{});});
 void call('list').then(result=>{if(!disposed)vendors.set(result.vendors??[]);}).catch(report).finally(()=>loading.set(false));
 const showLink=(url:string)=>{
  try{const target=new URL(url);if(target.protocol==='https:'&&!target.username&&!target.password)link.set(target.href);}catch{}
 };
 const handle=async(event:OAuthLoginEvent)=>{
  switch(event.kind){
   case 'authUrl': showLink(event.url);message.set(event.instructions??'请在浏览器完成授权。');break;
   case 'deviceCode': showLink(event.verificationUri);code.set(event.userCode);message.set('请在授权页面输入此设备代码。');break;
   case 'prompt': prompt.set(event.request);value.set(event.request.options?.[0]?.id??'');break;
   case 'promptCancelled': if(prompt()?.promptId===event.promptId){prompt.set(null);value.set('');}break;
   case 'progress':
   case 'info': message.set(event.message);if(event.kind==='info'&&event.links?.[0])showLink(event.links[0].url);break;
   case 'done': loginId.set('');await props.onConnected();props.onClose();break;
   case 'error': loginId.set('');prompt.set(null);value.set('');error.set(event.message);break;
   case 'cancelled': loginId.set('');prompt.set(null);value.set('');message.set('授权已取消');break;
  }
 };
 const poll=async(id:string)=>{
  if(disposed||loginId()!==id)return;
  try{
   const result=await call('events',{loginId:id,cursor});
   if(disposed||loginId()!==id)return;
   cursor=result.cursor;
   for(const event of result.events as OAuthLoginEvent[])await handle(event);
  }catch(cause){if(!disposed)report(cause);}
  if(!disposed&&loginId()===id)timer=setTimeout(()=>void poll(id),500);
 };
 const start=async(vendor:OAuthVendor)=>{
  if(loading()||loginId())return;
  loading.set(true);error.set('');message.set('正在发起授权…');link.set('');code.set('');cursor=0;
  try{
   const result=await call('start',{vendorId:vendor.vendorId});
   if(disposed){await call('cancel',{loginId:result.loginId});return;}
   loginId.set(result.loginId);void poll(result.loginId);
  }catch(cause){if(!disposed)report(cause);}
  finally{if(!disposed)loading.set(false);}
 };
 const submit=async()=>{
  const current=prompt(),id=loginId();
  if(sending()||!current||!id)return;
  sending.set(true);error.set('');
  try{
   const result=await call('respond',{loginId:id,promptId:current.promptId,value:value()});
   if(result.accepted&&prompt()?.promptId===current.promptId){prompt.set(null);value.set('');}
  }catch(cause){if(!disposed)report(cause);}
  finally{if(!disposed)sending.set(false);}
 };
 return <Dialog open onOpenChange={event=>{if(!event.open)close();}} style={dialogStyle(560,500)} class="gap-4 rounded-xl border border-border bg-popover p-5" backdropClass="bg-black/40">
  <Text class="text-lg font-semibold text-foreground">连接模型账户</Text>
  <Scroll class="min-h-0 flex-1"><View class="gap-3">
   <If when={!loginId()}><For each={vendors()}>{vendor=><View class="flex-row flex-wrap items-center gap-2 rounded-lg bg-muted p-3">
    <View class="flex-1"><Text class="text-sm font-medium text-foreground">{vendor.name}</Text><If when={vendor.accounts.length>0}><Text class="text-xs text-muted-foreground">已连接 {vendor.accounts.filter(account=>account.connected).length} 个账户</Text></If></View>
    <Action label={vendor.loginLabel??'连接 '+vendor.name} disabled={loading()} onPress={()=>void start(vendor)}/>
   </View>}</For></If>
   <If when={!!message()}><Text class="text-sm text-muted-foreground">{message()}</Text></If>
   <If when={!!code()}><View class="flex-row items-center gap-3"><Text class="text-lg font-semibold text-foreground">{code()}</Text><Action label="复制设备代码" onPress={()=>void Clipboard.writeText(code()).catch(report)}/></View></If>
   <If when={!!link()}><View class="flex-row gap-2"><Action label="打开授权页面" onPress={()=>void openUrl(link())}/><Action label="复制授权链接" onPress={()=>void Clipboard.writeText(link()).catch(report)}/></View></If>
   <If when={!!prompt()}>
    <Text class="text-sm text-foreground">{prompt()?.message}</Text>
    <If when={prompt()?.type==='select'}><Choose label="授权选项" value={value()} options={prompt()?.options?.map(option=>[option.id,option.label])??[]} onChange={value.set}/></If>
    <If when={prompt()?.type!=='select'}><Input accessibilityLabel="授权回复" value={value()} masked={prompt()?.type==='secret'||prompt()?.type==='manual_code'} placeholder={prompt()?.placeholder} onChange={event=>value.set(event.value)} onSubmit={submit} class={`h-9 rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/></If>
    <Action label="提交授权回复" primary disabled={sending()} onPress={()=>void submit()}/>
   </If>
   <If when={!!error()}><Text class="text-sm text-destructive">{error()}</Text></If>
  </View></Scroll>
  <View class="flex-row justify-end"><Action label={loginId()?'取消授权':'关闭'} onPress={close}/></View>
 </Dialog>;
}
