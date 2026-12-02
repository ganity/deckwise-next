export function installBrowserGuest() {
  document.addEventListener('DOMContentLoaded',()=>{
    const guest=document.querySelector('#guest'),bridge=window.pluginBridge;
    if(!guest||!bridge)return;
    const image=document.createElement('img'),status=document.createElement('div');
    image.alt='浏览器页面';image.tabIndex=0;image.draggable=false;image.hidden=true;
    Object.assign(image.style,{position:'absolute',inset:'0',width:'100%',height:'100%',objectFit:'contain'});
    status.setAttribute('role','status');
    Object.assign(status.style,{position:'absolute',inset:'0',display:'grid',placeContent:'center',padding:'1rem',overflowWrap:'anywhere',pointerEvents:'none'});
    guest.append(image,status);
    let state,revision=0,loading=false,inputs=Promise.resolve();
    const cdp=(method,params)=>bridge.invoke('browser.cdp',{method,params});
    async function refresh(){
      if(document.hidden||!state?.url||state.loadError||loading)return;
      loading=true;
      const current=revision;
      try{
        const frame=await cdp('Page.captureScreenshot',{format:'jpeg',quality:55});
        if(current===revision&&frame?.data){image.src='data:image/jpeg;base64,'+frame.data;image.hidden=false;}
      }catch{}finally{loading=false;}
    }
    function update(next){
      if(next?.url!==state?.url||next?.loadError!==state?.loadError){revision++;image.hidden=true;}
      state=next;
      status.textContent=next?.loadError??'';
      void refresh();
    }
    function send(method,params){inputs=inputs.then(()=>cdp(method,params)).then(refresh,()=>{});}
    function mouse(event,type){
      if(!image.naturalWidth)return;
      const box=image.getBoundingClientRect();
      const ratio=Math.min(box.width/image.naturalWidth,box.height/image.naturalHeight);
      const x=(event.clientX-box.left-(box.width-image.naturalWidth*ratio)/2)/ratio;
      const y=(event.clientY-box.top-(box.height-image.naturalHeight*ratio)/2)/ratio;
      send('Input.dispatchMouseEvent',{type,x,y,button:['left','middle','right'][event.button]??'none',buttons:event.buttons,clickCount:event.detail||1,deltaX:event.deltaX,deltaY:event.deltaY});
    }
    image.addEventListener('mousedown',event=>{image.focus();mouse(event,'mousePressed');});
    image.addEventListener('mouseup',event=>mouse(event,'mouseReleased'));
    image.addEventListener('mousemove',event=>{if(event.buttons)mouse(event,'mouseMoved');});
    image.addEventListener('contextmenu',event=>event.preventDefault());
    image.addEventListener('wheel',event=>{event.preventDefault();mouse(event,'mouseWheel');},{passive:false});
    image.addEventListener('keydown',event=>{
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='v')return;
      event.preventDefault();
      const modifiers=Number(event.altKey)|Number(event.ctrlKey)*2|Number(event.metaKey)*4|Number(event.shiftKey)*8;
      if(event.key.length===1&&!(modifiers&7))send('Input.insertText',{text:event.key});
      else{
        const key={key:event.key,code:event.code,modifiers,windowsVirtualKeyCode:event.keyCode};
        send('Input.dispatchKeyEvent',{...key,type:'rawKeyDown'});
        send('Input.dispatchKeyEvent',{...key,type:'keyUp'});
      }
    });
    image.addEventListener('paste',event=>{event.preventDefault();send('Input.insertText',{text:event.clipboardData.getData('text/plain')});});
    const stop=bridge.on('browser:state',update), timer=setInterval(refresh,450);
    bridge.invoke('browser.getState').then(update,()=>{});
    window.addEventListener('pagehide',()=>{clearInterval(timer);stop();},{once:true});
  },{once:true});
}
