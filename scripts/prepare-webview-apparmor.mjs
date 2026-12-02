import {realpath,mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../',import.meta.url));
const executable=await realpath(root+'.tools/nsh-v0.8.0/nsh/runtime/linux/nsh-linux-host');
if(/["\n\r\\*?\[\]{}]/.test(executable))throw Error('Runtime path contains AppArmor pattern characters');
const output=root+'.tools/apparmor/deckwise-next-nsh';
await mkdir(root+'.tools/apparmor',{recursive:true});
await writeFile(output,`# Generated for this checkout only. Regenerate if the runtime path changes.
# Follows Ubuntu 24.04's application-specific user namespace profile pattern.
abi <abi/4.0>,
include <tunables/global>

profile deckwise-next-nsh "${executable}" flags=(unconfined) {
  userns,
}
`);
execFileSync('/usr/sbin/apparmor_parser',['--skip-kernel-load','--skip-cache',output],{stdio:'inherit'});
console.log('Syntax checked; NOT installed or loaded: '+output);
