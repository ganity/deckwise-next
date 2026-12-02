import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile, lstat, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { root, within } from '../backend/core.mjs';

const manifestPath=join(root,'backend/runtime-snapshot.json');
// setup-nsh.py verifies the OS-specific NSH release archive and keeps this snapshot portable.
const roots=['backend/vendor','fixtures/skills','.tools/business','.tools/ppt-master'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function inventory(directory,result={}){
 for(const item of await readdir(directory,{withFileTypes:true})){
  const path=join(directory,item.name);
  if(item.isSymbolicLink()){assert.ok(within(root,await realpath(path)),`External runtime symlink: ${path}`);continue;}
  if(item.isDirectory()){if(!['node_modules','__pycache__'].includes(item.name))await inventory(path,result);}
  else if(item.isFile())result[relative(root,path)]=sha(await readFile(path));
 }
 return result;
}
const current={};for(const path of roots)await inventory(join(root,path),current);
if(process.argv.includes('--record')){
 await writeFile(manifestPath,JSON.stringify({kind:'independent adapted runtime snapshot',files:current},null,2)+'\n');
 console.log(`Recorded ${Object.keys(current).length} local runtime files; no source writes or compilation.`);
}else{
 const expected=JSON.parse(await readFile(manifestPath,'utf8')).files;
 assert.deepEqual(current,expected,'Runtime changed; review before explicitly recording a new snapshot.');
 let links=0;
 async function inspect(directory){for(const item of await readdir(directory,{withFileTypes:true})){const path=join(directory,item.name);if(item.isSymbolicLink()){assert.ok(within(root,await realpath(path)),`Dependency escapes project: ${path}`);links++;}else if(item.isDirectory())await inspect(path);}}
 await inspect(join(root,'backend/node_modules'));
 const sharp=join(root,'backend/node_modules/sharp');
 // Loads the copied native codec, including libvips via its packaged RPATH.
 const codec=(await import(join(sharp,'lib/index.js'))).default;
 assert.ok(codec.versions.vips);
 const officeOrigin=JSON.parse(await readFile(join(root,'.tools/office-origin.json'),'utf8'));
 assert.equal(sha(await readFile(join(root,'resources/wiseoffice/deckwise-bundle.json'))),officeOrigin.bundleManifestSha256);
 const bundle=JSON.parse(await readFile(join(root,'resources/wiseoffice/deckwise-bundle.json'),'utf8'));
 const pins=JSON.parse(await readFile(join(root,'resources/wiseoffice-source.json'),'utf8'));
 assert.equal(bundle.commit,pins.officeCommit);
 assert.equal(bundle.desktopCommit,pins.deckwiseCommit);
 assert.equal(bundle.dirty,false);
 assert.equal(bundle.desktopDirty,false);
 for(const file of bundle.files){assert.ok(within(join(root,'resources/wiseoffice'),join(root,'resources/wiseoffice',file.path)));assert.equal(sha(await readFile(join(root,'resources/wiseoffice',file.path))),file.sha256,'Office changed: '+file.path);}
 console.log(`Verified ${Object.keys(current).length} runtime files, ${links} confined dependency links, Sharp/libvips and ${bundle.files.length} Office assets.`);
}
