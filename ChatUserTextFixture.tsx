import {mount,signal,View} from 'nsh';
import {Text} from './native/Typography';
import {ChatMessage} from './ChatMessage';
function App(){
 const opened=signal('');
 return <View class="flex-1 p-8"><ChatMessage entry={()=>({id:'fixture',role:'user',text:'请查看 @"资料/教学 设计.md" 和 https://example.com/lesson\n谢谢'})} workspacePath="/work" onOpenFileRef={file=>opened.set('file:'+file.path)} onLinkPress={url=>opened.set('url:'+url)}/><Text>{opened()}</Text></View>;
}

mount(App);
