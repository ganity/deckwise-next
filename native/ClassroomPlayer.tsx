import {cleanup,openUrl,platform,signal,View,WebView} from 'nsh';
import {host} from './api';
import {currentAppLocale} from './origin/labels';
import {Text} from './Typography';
import {Action,DesktopDialog,Empty} from './ui';
import {nativeWebviewSandboxAvailable} from './webview-sandbox';

export type ClassroomPreview={url:string;nativeWebview?:{testOnlySandboxBypass?:boolean}};

export function classroomPreview(result:ClassroomPreview):ClassroomPreview {
  const url=new URL(result.url);
  if(url.origin!==host||url.pathname!=='/classroom-preview'||!url.searchParams.get('token'))throw Error('课堂播放地址无效');
  url.searchParams.set('lang',currentAppLocale());
  return {...result,url:url.href};
}

export function ClassroomPlayer(props:{preview:ClassroomPreview;title:string;onClose:()=>void}) {
  const initiallyAvailable=platform.os!=='linux'||props.preview.nativeWebview?.testOnlySandboxBypass===true;
  const embedded=signal(initiallyAvailable),checked=signal(initiallyAvailable),error=signal('');
  let disposed=false;
  cleanup(()=>{disposed=true;});
  if(!initiallyAvailable)void nativeWebviewSandboxAvailable().then(available=>{
    if(!disposed){embedded.set(available);checked.set(true);}
  });
  return <DesktopDialog id="classroom-player" title={props.title} onDismiss={props.onClose} width={1080} height={790} class="rounded-xl border border-border bg-background" backdropClass="bg-black/50">
    <View class="h-12 flex-row items-center gap-2 border-b border-border px-3">
      <Text class="flex-1 text-sm font-semibold text-foreground">{props.title}</Text>
      <Action label="在浏览器打开课堂" onPress={()=>void openUrl(props.preview.url)}/>
      <Action label="关闭课堂播放" onPress={props.onClose}/>
    </View>
    <If when={embedded()&&!error()}><WebView src={props.preview.url} class="flex-1 min-h-0" onError={event=>error.set(event.message)}/></If>
    <If when={checked()&&(!embedded()||!!error())}><Empty title="课堂播放已就绪" description={error()||'此设备的内嵌播放器不可用，可使用系统浏览器。'}/></If>
  </DesktopDialog>;
}
