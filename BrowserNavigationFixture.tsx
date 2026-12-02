import {mount,signal,View} from 'nsh';
import {Button} from 'nsh/base';
import {Text} from './native/Typography';
import {BrowserPanel} from './native/BrowserPanel';
function App(){const url=signal('http://127.0.0.1:18955/one.html'),shown=signal(true);return <View class="flex-1"><Button accessibilityLabel="切换测试面板" onPress={()=>shown.set(!shown())}><Text>切换</Text></Button><View class="flex-1" style={{display:shown()?'flex':'none'}}><BrowserPanel url={url()} onUrlChange={value=>url.set(value)}/></View><If when={!shown()}><Text>其他面板</Text></If></View>;}
mount(App);
