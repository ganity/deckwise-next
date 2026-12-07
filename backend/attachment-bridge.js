// WiseOffice's desktop module receives a single read-only in-memory document.
(() => {
 const params=new URLSearchParams(location.search);
 let receive,opening=false;
 const fail=message=>{
  const notice=document.createElement('p');
  notice.textContent='无法打开附件：'+message;document.body.replaceChildren(notice);
  document.body.dataset.previewState='error';
 };
 window.deckwiseEditorHost={
  onCommand(handler){receive=handler;return ()=>{receive=undefined;};},
  async sendEvent(event){
   const message=event.message;
   if(message?.type==='document:ready'&&!opening){
    opening=true;
    try{
     const response=await fetch('/attachment?token='+encodeURIComponent(params.get('token')));
     if(!response.ok)throw Error('请重新打开预览');
     receive?.({type:'document:open-buffer',id:'preview',payload:{fileName:'document.'+params.get('ext'),buffer:await response.arrayBuffer(),readonly:true}});
    }catch(error){fail(error.message);}
   }
   if(message?.type==='document:opened')document.body.dataset.previewState=message.payload?.readonly?'ready':'error';
   if(message?.type==='document:error')fail(message.payload?.message??'文件无法读取');
  }
 };
})();
