import {leafName} from '../renderer/vendor/apps/desktop/src/lib/chat-links';
// Adapted from Sidebar.tsx compareSessions/compareOptionalDate. Missing dates
// stay last in both directions; equal values use the durable session id.
type Session={id:string;title?:string;createdAt?:string;updatedAt?:string};
const date=(value?:string)=>{const parsed=value?Date.parse(value):NaN;return Number.isFinite(parsed)?parsed:null;};
export function compareSessions(a:Session,b:Session,sort:string):number {
 if(sort==='name')return (a.title??'未命名任务').localeCompare(b.title??'未命名任务',undefined,{sensitivity:'base'})||a.id.localeCompare(b.id);
 const field=sort==='oldest'||sort==='created'?'createdAt':'updatedAt';
 const first=date(a[field]),second=date(b[field]);
 if(first===null&&second!==null)return 1;
 if(second===null&&first!==null)return -1;
 return (first!==null&&second!==null?(sort==='oldest'?first-second:second-first):0)||a.id.localeCompare(b.id);
}

type Project={path:string;name?:string};
type ProjectSession=Session & {projectPath?:string};
export function sortSidebarProjects<T extends Project>(projects:T[],sessions:ProjectSession[],sidebar:any,sort:string):T[] {
 const meta=sidebar?.projects??{},sessionMeta=sidebar?.sessions??{},showArchived=!!sidebar?.showArchived;
 const dates=new Map<string,number>();
 if(sort!=='name')for(const session of sessions){
  if(!showArchived&&sessionMeta[session.id]?.archived)continue;
  const field=sort==='oldest'||sort==='created'?'createdAt':'updatedAt',value=date(session[field]);
  if(!session.projectPath||value===null||value<=0)continue;
  const previous=dates.get(session.projectPath);
  dates.set(session.projectPath,previous===undefined?value:sort==='oldest'?Math.min(previous,value):Math.max(previous,value));
 }
 return projects.filter(project=>showArchived||!meta[project.path]?.archived).sort((a,b)=>{
  const priority=Number(!!meta[a.path]?.archived)-Number(!!meta[b.path]?.archived)||Number(!!meta[b.path]?.pinned)-Number(!!meta[a.path]?.pinned);
  if(priority)return priority;
  if(sort==='name'){const byName=(meta[a.path]?.name??a.name??leafName(a.path)).localeCompare(meta[b.path]?.name??b.name??leafName(b.path),undefined,{sensitivity:'base'});if(byName)return byName;}
  else {const first=dates.get(a.path),second=dates.get(b.path);if(first===undefined&&second!==undefined)return 1;if(second===undefined&&first!==undefined)return -1;if(first!==undefined&&second!==undefined&&first!==second)return sort==='oldest'?first-second:second-first;}
  return a.path.localeCompare(b.path);
 });
}

// Matches the original sidebar's calendar buckets, including its missing-date fallback.
export function groupSessionsByTime<T extends {updatedAt?:string}>(sessions:T[],now=new Date()) {
 const today=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
 const groups:{label:string;items:T[]}[]=['','昨天','近 7 天','近 14 天','更早'].map(label=>({label,items:[]}));
 for(const session of sessions){const value=session.updatedAt?Date.parse(session.updatedAt):NaN;const index=!Number.isFinite(value)?3:value>=today?0:value>=today-86400000?1:value>=today-6*86400000?2:value>=today-13*86400000?3:4;groups[index].items.push(session);}
 return groups.filter(group=>group.items.length);
}
