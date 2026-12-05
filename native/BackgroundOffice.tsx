import {cleanup, platform, signal, WebView} from 'nsh';
import {isAvailable} from 'nsh/desktop';
import {request} from './api';
import {nativeWebviewSandboxAvailable} from './webview-sandbox';

export function BackgroundOffice() {
  if (!isAvailable) return null;
  const urls = signal<string[]>([]);
  let disposed = false;
  let timer: ReturnType<typeof setTimeout>;
  const poll = async (available: boolean) => {
    try {
      const state = await request('/api/desktop/office-surfaces?webview='+(available?'ready':'unavailable'));
      const next = available || state.testOnlySandboxBypass === true ? state.urls : [];
      if (!disposed && JSON.stringify(next) !== JSON.stringify(urls())) urls.set(next);
    } catch {
      // Keep the active editor through a transient polling failure.
    } finally {
      if (!disposed) timer = setTimeout(() => void poll(available), 600);
    }
  };
  void (async () => {
    const available = platform.os !== 'linux' || await nativeWebviewSandboxAvailable();
    if (!disposed) await poll(available);
  })();
  cleanup(() => { disposed = true; clearTimeout(timer); });
  return <Each of={urls()} key={url=>url}>{url => <WebView src={url()} incognito allowNavigation={['127.0.0.1']}
    style={{position:'absolute',left:-4096,top:0,width:1280,height:800}}/>}</Each>;
}
