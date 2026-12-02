import {View} from 'nsh';
import type {Store} from './Desktop';
import {Text} from './Typography';
import {labels} from './origin/labels';
import {Action,For} from './ui';
import {request,rpc} from './api';

const titles:Record<string,string>={provider:labels.onboarding.addProvider,secret:labels.onboarding.saveKey,project:labels.onboarding.openProject,prompt:labels.onboarding.firstPrompt};
type Step={id:string;title:string;done:boolean;action:string};

export function Onboarding(props:{s:Store;focus:()=>void}) {
  const s=props.s;
  const steps=():Step[]=>{
    const {providers,onboarding}=s.boot();
    const managed=providers.some((item:any)=>item.id==='deckwise-managed'&&item.enabled&&item.models?.length);
    return (onboarding?.steps??[]).filter((step:Step)=>!managed||!['provider','secret'].includes(step.id));
  };
  const act=(step:Step)=>{
    if(step.action==='settings.providers')s.go('settings-agent');
    if(step.action==='project.open')void s.run(async()=>{
      const {folders}=await request('/api/project/pick-folders',{multiple:false});
      if(folders[0])await s.openProject(folders[0]);
    });
    if(step.action==='chat.focus')props.focus();
  };
  const dismiss=()=>void s.run(async()=>{await rpc('settings.set',{onboardingDismissed:true});await s.reload();});
  return <If when={s.boot().onboarding?.showChecklist&&steps().some(step=>!step.done)}>
    <View testID="onboarding-checklist" class="w-full max-w-[560px] self-center rounded-lg bg-popover border border-border px-3 py-2 gap-1">
      <View class="flex-row items-center"><Text class="text-sm font-medium text-foreground flex-1">{labels.onboarding.title}</Text><Action label="关闭开始使用" text={labels.onboarding.dismiss} onPress={dismiss}/></View>
      <View class="flex-row flex-wrap gap-1"><For each={steps()}>{step=><Action label={titles[step.id]??step.title} text={step.done?`✓ ${titles[step.id]??step.title}`:undefined} disabled={step.done} onPress={()=>act(step)}/>}</For></View>
    </View>
  </If>;
}
