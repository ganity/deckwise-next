import {cleanup,colorScheme,computed,effect,Image,Scroll,setColorScheme,signal,View,windowSize} from 'nsh';
import {Button} from 'nsh/base';
import {isAvailable,titleBar} from 'nsh/desktop';
import type {DesktopAuthState} from '../renderer/vendor/packages/shared/src/protocol';
import lightMark from '../assets/deckwise-mark-light.png';
import darkMark from '../assets/deckwise-mark-dark.png';
import {NativeDesktop} from './Desktop';
import {host,request} from './api';
import {labels,setAppLanguage} from './origin/labels';
import {Text} from './Typography';
import {For} from './ui';
import {windowCaptionRight,windowTitleBarHeight} from './window-chrome';

function accountKey(state:DesktopAuthState|undefined) {
  if(state?.status!=='authenticated'||!state.profile)return '';
  const {tenantId,userId}=state.profile;
  return Number.isSafeInteger(tenantId)&&Number.isSafeInteger(userId)?`${tenantId}:${userId}`:'';
}

export function AuthGate(props:{registerClose:(close?:()=>void)=>void}) {
  const state=signal<DesktopAuthState>({status:'restoring'});
  const desktop=signal<{key:string;initial:any}|null>(null);
  const error=signal(''),busy=signal(false),qrError=signal(false),qrRevision=signal(0);
  const expiresAt=computed(()=>{
    const current=state();
    return current.status==='waitingForScan'?current.expiresAt:null;
  });
  const secondsLeft=signal<number|null>(null);
  const expired=()=>expiresAt()!==null&&secondsLeft()===0;
  effect(()=>{
    const deadline=expiresAt();
    if(deadline===null){secondsLeft.set(null);return;}
    let countdown:ReturnType<typeof setTimeout>;
    const tick=()=>{
      const remaining=deadline-Date.now();
      secondsLeft.set(Math.max(0,Math.ceil(remaining/1000)));
      if(remaining>0)countdown=setTimeout(tick,Math.min(1000,remaining));
    };
    tick();
    return ()=>clearTimeout(countdown);
  });
  const timeLeft=()=>{
    const seconds=secondsLeft()??0;
    return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`;
  };
  let stopped=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const schedule=(step:()=>void)=>{clearTimeout(timer);timer=setTimeout(step,2000);};
  cleanup(()=>{stopped=true;clearTimeout(timer);});

  const start=async()=>{
    if(stopped||busy())return;
    clearTimeout(timer);
    busy.set(true);error.set('');qrError.set(false);state.set({status:'restoring'});
    try{
      const next=await request('/api/auth/start',{});
      if(stopped)return;
      qrRevision.set(qrRevision()+1);
      state.set(next);
      if(next.status==='waitingForScan')schedule(poll);
    }catch(cause){
      if(stopped)return;
      state.set({status:'signedOut'});
      error.set(cause instanceof Error?cause.message:String(cause));
    }finally{if(!stopped)busy.set(false);}
  };
  const poll=async()=>{
    const current=state();
    if(stopped||current.status!=='waitingForScan'||Date.now()>=current.expiresAt)return;
    busy.set(true);
    try{
      const next=await request('/api/auth/poll',{ticket:current.ticket});
      if(stopped)return;
      state.set(next);error.set('');
      if(next.status==='authenticated')void restore();
    }catch(cause){
      if(!stopped)error.set(cause instanceof Error?cause.message:String(cause));
    }finally{
      if(!stopped){
        busy.set(false);
        const deadline=expiresAt();
        if(deadline!==null&&Date.now()<deadline)schedule(poll);
      }
    }
  };
  const restore=async()=>{
    try{
      const initial=await request('/api/bootstrap');
      if(stopped)return;
      setColorScheme(initial.settings?.theme??'system');
      setAppLanguage(initial.settings?.language,initial.systemLanguage);
      const next:DesktopAuthState=initial.auth??{status:'restoring'};
      const key=accountKey(next);
      error.set('');
      state.set(next);
      if(key)desktop.set({key,initial});
      else if(next.status==='waitingForScan')schedule(poll);
      else if(next.status==='signedOut')void start();
      else schedule(restore);
    }catch(cause){
      if(stopped)return;
      error.set(`业务 Host 未连接：${cause instanceof Error?cause.message:String(cause)}`);
      schedule(restore);
    }
  };
  void restore();

  const wide=()=>windowSize().width>840;
  const padding=()=>wide()?Math.min(76,windowSize().width*0.06):36;
  const panelWidth=()=>Math.min(1080,windowSize().width-(wide()?Math.min(192,windowSize().width*0.12):40));
  const qr=()=>{
    const current=state();
    return current.status==='waitingForScan'&&!expired()
      ? `${host}/api/auth/qr.png?v=${encodeURIComponent(current.ticket)}&revision=${qrRevision()}`
      : '';
  };
  const copy=labels.auth;
  const message=()=>{
    const current=state();
    return error()||(current.status==='signedOut'?current.message:'')||(qr()&&qrError()?'二维码加载失败':'');
  };
  return <>
    <For each={desktop()?[desktop()!.key]:[]}>{()=>{
      const mounted=desktop()!;
      return <NativeDesktop initial={mounted.initial} registerClose={props.registerClose}
        onBootstrap={value=>{
          if(desktop()!==mounted)return false;
          const key=accountKey(value.auth);
          if(key===mounted.key)return true;
          if(key)desktop.set({key,initial:value});
          else{
            desktop.set(null);state.set(value.auth??{status:'restoring'});
            if(state().status==='signedOut')void start();
            else if(state().status==='waitingForScan')schedule(poll);
            else schedule(restore);
          }
          return false;
        }}/>;
    }}</For>
    <If when={!desktop()}>
      <View testID="auth-gate" class="flex-1 bg-background">
        <View desktop={{windowDrag:isAvailable}} style={{height:windowTitleBarHeight,marginLeft:titleBar().left,marginRight:windowCaptionRight()}}/>
        <Scroll class="flex-1" style={{backgroundImage:colorScheme()==='dark'
          ?'radial-gradient(circle at 76% 18%, #222222 0%, #181818 42%)'
          :'radial-gradient(circle at 76% 18%, #f4f4f4 0%, #ffffff 42%)'}}>
          <View class="items-center justify-center" style={{minHeight:windowSize().height-windowTitleBarHeight}}>
            <View class="w-full max-w-[1080px] rounded-3xl overflow-hidden border border-border bg-background" style={{
              width:panelWidth(),
              minHeight:wide()?560:undefined,
              flexDirection:wide()?'row':'column',marginTop:24,marginBottom:28,
              boxShadow:colorScheme()==='dark'?'0 8px 30px #00000040':'0 8px 30px #00000014',
            }}>
              <View class="flex-1 min-w-0 justify-center items-start" style={{padding:padding()}}>
                <View class="flex-row gap-3 items-center">
                  <View class="w-[54px] h-[54px] rounded-xl bg-secondary items-center justify-center">
                    <Image src={colorScheme()==='dark'?darkMark:lightMark} class="h-[42px] w-[42px]"/>
                  </View>
                  <Text class="text-xl font-semibold text-foreground">DeckWise</Text>
                </View>
                <View class="px-3 py-1.5 rounded-full bg-secondary" style={{marginTop:wide()?42:28}}><Text class="text-sm text-foreground">{copy.educationEdition}</Text></View>
                <Text role="header" class="mt-[18px] mb-3 text-2xl font-semibold text-foreground">{copy.title}</Text>
                <Text class="text-lg text-muted-foreground">{copy.description}</Text>
                <View class="w-full flex-row gap-3" style={{marginTop:wide()?54:34}}>
                  <For each={[copy.stepOpenWechat,copy.stepScan,copy.stepEnter]}>{(step,i)=>
                    <View class="flex-1 min-w-0 gap-2.5">
                      <View class="w-full flex-row items-center gap-3">
                        <View class="w-[30px] h-[30px] rounded-full bg-foreground items-center justify-center">
                          <Text class="text-sm font-semibold text-background">{i+1}</Text>
                        </View>
                        <If when={i<2}><View class="h-px flex-1 bg-border"/></If>
                      </View>
                      <Text class="text-sm text-foreground">{step}</Text>
                    </View>
                  }</For>
                </View>
              </View>
              <View class="justify-center items-center bg-muted" style={{width:wide()?Math.max(320,panelWidth()*7/18):undefined,paddingHorizontal:24,paddingVertical:padding()}}>
                <View class="w-[284px] h-[284px] rounded-2xl bg-white items-center justify-center" style={{boxShadow:'0 2px 8px #0000001a'}}>
                  <If when={!!qr()&&!qrError()}><Image src={qr()} accessibilityLabel={copy.qrAlt} onError={()=>qrError.set(true)} class="h-[264px] w-[264px]"/></If>
                  <If when={expired()}><Text role="alert" class="px-4 text-center text-sm text-[#666666]">{copy.qrExpired}</Text></If>
                  <If when={!expired()&&!qr()&&!message()}><Text class="text-sm text-[#666666]">{labels.common.loading}</Text></If>
                </View>
                <Text class="mt-7 text-xl text-center font-semibold text-foreground">{copy.scanPrompt}</Text>
                <If when={!expired()&&!!message()}><Text role="alert" class="mt-2 text-sm text-center text-destructive">{message()}</Text></If>
                <If when={!expired()&&!message()&&state().status==='waitingForScan'}><Text class="mt-2 text-sm text-muted-foreground">{copy.waiting}</Text></If>
                <If when={expiresAt()!==null&&!expired()}>
                  <Text class="mt-2 text-sm text-muted-foreground">{copy.qrCountdown.replace('{{time}}',timeLeft())}</Text>
                </If>
                <If when={expired()||state().status==='signedOut'||(!!qr()&&!!message())}>
                  <Button accessibilityLabel={copy.refreshQr} onPress={()=>void start()} disabled={busy()} class="mt-7 min-h-[46px] self-stretch items-center justify-center rounded-xl bg-foreground px-4 disabled:opacity-40">
                    <Text class="text-sm font-semibold text-background">{copy.refreshQr}</Text>
                  </Button>
                </If>
              </View>
            </View>
          </View>
        </Scroll>
      </View>
    </If>
  </>;
}
