import {open,test} from 'nsh/test';

// Expected to fail before the application-specific AppArmor rule is installed.
test('GTK host can create a WebKit sandbox with system restrictions still enabled',async()=>{
 const app=await open('./diagnostics/WebviewSandboxProbe.tsx',{width:800,height:300});
 await app.waitFor('text:原生沙箱可用',{timeout:10000});
});
