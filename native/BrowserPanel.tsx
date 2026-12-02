import {cleanup,effect,openUrl,platform,signal,View,WebView,type WebViewRef} from 'nsh';
import {Input,Text,fieldSurface} from './Typography';
import {Button} from 'nsh/base';
import {OriginalIcon,type OriginalGlyph} from '../DeckWiseIcon';
import {Action,Empty} from './ui';
import {nativeWebviewSandboxAvailable} from './webview-sandbox';
import {normalizeBrowserUrl} from './browser-url.mjs';

export function BrowserPanel(props:{url:string;onUrlChange:(url:string)=>void;resolveFile?:(path:string)=>Promise<string>}){
 const address=signal(props.url),src=signal(props.url),available=signal(platform.os!=='linux'),checked=signal(platform.os!=='linux'),failure=signal(''),back=signal(false),forward=signal(false),loading=signal(false),focused=signal(false);
 let web:WebViewRef|undefined,disposed=false,current=props.url,navigation=Promise.resolve();
 if(platform.os==='linux')void nativeWebviewSandboxAvailable().then(value=>{if(!disposed){available.set(value);checked.set(true);}});
 cleanup(()=>{disposed=true;});
 effect(()=>{const next=props.url;if(next===current)return;current=next;address.set(next);src.set(next);failure.set('');});
 const icon=(label:string,name:OriginalGlyph,onPress:()=>void,disabled=false)=><Button accessibilityLabel={label} disabled={disabled} onPress={onPress} class="h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-secondary disabled:opacity-50"><OriginalIcon name={name} size={14}/></Button>;
 const navigate=()=>{const requested=address().trim();navigation=navigation.catch(()=>{}).then(async()=>{if(disposed)return;let input=requested;const explicitFile=/^(?:file:\/\/|\.{1,2}[\\/]|\/|[a-z]:[\\/])/i.test(input);if(props.resolveFile&&(explicitFile||/\.html?$/i.test(input))){try{input=await props.resolveFile(input);}catch{if(disposed)return;if(explicitFile){failure.set('无法打开项目文件');return;}}}if(disposed)return;const url=normalizeBrowserUrl(input);if(!url){failure.set('请输入有效的 HTTP 或 HTTPS 网址');return;}failure.set('');focused.set(false);address.set(url);if(url===current)web?.reload();else{current=url;src.set(url);props.onUrlChange(url);}});return navigation;};
 return <View class="flex-1 min-h-0" testID="browser-panel"><View class="min-h-11 px-2 py-1 flex-row items-center gap-1 border-b border-border">{icon('后退','IconChevronLeft',()=>{focused.set(false);web?.goBack();},!back())}{icon('前进','IconChevronRight',()=>{focused.set(false);web?.goForward();},!forward())}{icon(loading()?'停止加载':'刷新',loading()?'IconClose':'IconRefresh',()=>loading()?web?.stopLoading():web?.reload(),!available())}<Input accessibilityLabel="浏览器地址" value={address()} onChange={event=>address.set(event.value)} onSubmit={navigate} onFocus={()=>focused.set(true)} onBlur={()=>focused.set(false)} class={`h-8 flex-1 min-w-0 rounded-md px-2 text-xs text-foreground ${fieldSurface}`}/>{icon('打开网址','IconChevronRight',navigate)}{icon('系统浏览器打开','IconExternal',()=>void openUrl(current),!current)}</View>
 <If when={!!failure()}><Text class="px-3 py-2 text-xs text-destructive">{failure()}</Text></If>
 <If when={checked()&&available()&&!!src()}><WebView ref={value=>{web=value??undefined;}} src={src()} class="flex-1" onNavigationStateChange={event=>{if(/^https?:\/\/\S+$/i.test(event.url)){current=event.url;props.onUrlChange(event.url);if(!focused())address.set(event.url);}back.set(event.canGoBack);forward.set(event.canGoForward);loading.set(event.loading);}} onError={event=>failure.set(event.message)}/></If>
 <If when={!src()}><Empty title="输入网址或项目 HTML 路径"/></If>
 <If when={checked()&&!available()&&!!src()}><Empty title="当前系统无法内嵌浏览器" description="WebKit 沙箱不可用，可在系统浏览器打开此网址。"><Action label="在系统浏览器中打开" onPress={()=>void openUrl(current)}/></Empty></If>
 </View>;
}
