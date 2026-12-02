import {mount,signal,View} from 'nsh';
import {Button} from 'nsh/base';
import {Composer} from './native/Composer';
import {Text} from './native/Typography';

function App(){
 const version=signal('A'),error=signal('');
 return <View class="flex-1 p-8"><Button accessibilityLabel="切换服务商配置" onPress={()=>version.set(version()==='A'?'B':'A')}><Text>切换配置</Text></Button><Text>{error()}</Text><Composer draft={{text:'',attachments:[]}} onChange={()=>{}} onAttach={async()=>{}} onSubmit={async()=>{}} configuration={{}} providers={[{id:'catalog',name:'Vendor',version:version(),enabled:true,hasSecret:true,models:[{id:'chosen'}]}]} onConfigure={async()=>{}} onError={message=>error.set(message)} /></View>;
}
mount(App);
