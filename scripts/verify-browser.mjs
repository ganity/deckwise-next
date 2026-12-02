import {createServer} from 'node:http';
import {spawn} from 'node:child_process';

const requests=[];
const server=createServer((request,response)=>{
 requests.push(request.url);
 const page=request.url==='/one.html'?'ONE':request.url==='/two.html'?'TWO':null;
 response.writeHead(page?200:404,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
 response.end(page?`<!doctype html><title>Page ${page}</title><p>PAGE ${page}</p>`:'Not found');
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(18955,'127.0.0.1',resolve);});
try{
 const child=spawn(process.execPath,['scripts/nsh.mjs','test','BrowserNavigation.test.tsx','--target','linux'],{stdio:'inherit'});
 const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
 if(code!==0)process.exitCode=code??1;
 else if(JSON.stringify(requests.filter(url=>url==='/one.html'||url==='/two.html').slice(0,3))!==JSON.stringify(['/one.html','/two.html','/two.html'])){console.error('Same-address submission did not reload the page');process.exitCode=1;}
}finally{await new Promise(resolve=>server.close(resolve));}
