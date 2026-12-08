import {signal} from 'nsh';
import {checkForUpdate,shellInfo,type AppUpdate} from 'nsh/updater';

export const updateReady=signal(false);
export const update=signal<AppUpdate|null>(null);
export const updateWork=signal<'checking'|'downloading'|''>('');
export const updateStatus=signal('');
export const updateError=signal(false);
let checkStarted=false;

export async function checkAppUpdate(enabled:boolean, automatic=false) {
  if(updateWork()||updateReady()||(automatic&&checkStarted))return;
  if(!enabled||!shellInfo().version){
    if(!automatic)updateStatus.set('此安装未启用应用内更新');
    return;
  }
  checkStarted=true;
  updateWork.set('checking');updateStatus.set('');updateError.set(false);update.set(null);
  try{
    const offer=await checkForUpdate();
    update.set(offer);
    updateStatus.set(offer?'发现新版本 '+offer.version:'当前已是最新稳定版');
  }catch{
    if(!automatic){
      updateStatus.set('无法检查更新，请稍后重试');
      updateError.set(true);
    }
  }finally{updateWork.set('');}
}
