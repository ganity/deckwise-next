const params=new URLSearchParams(location.search);
export async function presentationRequest(action:string,args:object={}){
 const response=await fetch('/api/presentation',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:params.get('session'),path:params.get('path'),action,...args})});
 const value=await response.json();if(!response.ok)throw Error(value.error??'无法读取页面预览');return value;
}
export const api={pptPreviewOpen:()=>presentationRequest('open'),pptPreviewRequest:<T,>(_path:string,_sessionId:string,route:string,method='GET',body?:unknown):Promise<T>=>presentationRequest('request',{route,method,body})};
export const useAppStore=(select:any)=>select({closeWorkPanelTab:()=>window.dispatchEvent(new Event('presentation-closed'))});
