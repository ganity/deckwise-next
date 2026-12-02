import {mount,signal,Text,View} from 'nsh';
import {run} from 'process';

function Probe(){
 const status=signal('正在检查原生沙箱');
 void run('/usr/bin/bwrap',['--unshare-user','--unshare-pid','--ro-bind','/','/','--proc','/proc','/usr/bin/true'],{timeoutMs:5000})
  .then(result=>status.set(result.code===0?'原生沙箱可用':'原生沙箱不可用：'+result.stderr.slice(0,400)))
  .catch(error=>status.set('原生沙箱探测失败：'+String(error)));
 return <View class="flex-1 p-6"><Text>{status()}</Text></View>;
}
mount(Probe);
