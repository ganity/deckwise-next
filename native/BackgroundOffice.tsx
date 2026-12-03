import {cleanup, signal, WebView} from 'nsh';
import {isAvailable} from 'nsh/desktop';
import {request} from './api';

export function BackgroundOffice() {
  if (!isAvailable) return null;
  const urls = signal<string[]>([]);
  let disposed = false;
  let timer: ReturnType<typeof setTimeout>;
  const poll = async () => {
    try {
      const state = await request('/api/desktop/office-surfaces');
      if (!disposed && JSON.stringify(state.urls) !== JSON.stringify(urls())) urls.set(state.urls);
    } catch {
      // Keep the active editor through a transient polling failure.
    } finally {
      if (!disposed) timer = setTimeout(poll, 600);
    }
  };
  void poll();
  cleanup(() => { disposed = true; clearTimeout(timer); });
  return <Each of={urls()} key={url=>url}>{url => <WebView src={url()} incognito allowNavigation={['127.0.0.1']}
    style={{position:'absolute',left:-4096,top:0,width:1280,height:800}}/>}</Each>;
}
