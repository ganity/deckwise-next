import {OriginalIcon} from '../DeckWiseIcon';
import type {DesktopAuthState} from '../renderer/vendor/packages/shared/src/protocol';
import {Text,fieldSurface} from './Typography';
import { effect, Image, Scroll, signal, View, setColorScheme, platform } from 'nsh';
import {Input} from 'nsh/base';
import {Button,Dialog,Slider} from 'nsh/base';
import {labels,languageOptions} from './origin/labels';
import {SETTINGS_NAV} from './origin/settings-search';
import {buildFontOptions,loadSystemFonts} from './origin/fonts';
import {FONT_SCALE_PRESETS,MIN_FONT_SCALE,MAX_FONT_SCALE,FONT_SCALE_STEP,resolveFontScale} from './origin/font-size';
import type { Store } from './Desktop';
import { Toggle, For, Action, Choose, Empty, dialogStyle } from './ui';
import { request, rpc } from './api';
import {ProviderSettings} from './ProviderSettings';
import {ProviderImport} from './ProviderImport';
import {HistoryImport} from './HistoryImport';
import {ShortcutSettings} from './ShortcutSettings';
import {Projects} from './Projects';
import {AboutSettings,CommandShellSettings,NetworkSettings} from './SettingsSystem';
import {localeInfo,resolveLocale} from '../renderer/vendor/packages/i18n/src/index';

function Row(props:{title:string;description?:string;children?:any}) {
 return <View class="min-h-[58px] flex-row flex-wrap items-center gap-6 rounded-2xl bg-muted px-4 py-3.5"><View class="flex-1 min-w-[160px] gap-1"><Text class="text-base font-medium text-foreground">{props.title}</Text><If when={!!props.description}><Text class="text-sm text-muted-foreground">{props.description}</Text></If></View>{props.children}</View>;
}
function Section(props:{title:string;description?:string;children?:any}) {
 return <View class="gap-2 pb-7"><Text class="pb-1 text-base font-medium text-foreground">{props.title}</Text><If when={!!props.description}><Text class="pb-2 text-sm text-muted-foreground">{props.description}</Text></If>{props.children}</View>;
}
function LanguagePicker(props:{value:string;system?:string;onChange:(id:string)=>void}) {
 const open=signal(false),query=signal('');
 const options=()=>{
  const detected=localeInfo(resolveLocale(props.system));
  return [{id:'auto',nativeName:labels.settings.languageAuto,englishName:labels.settings.languageAutoDesc.replace('{{state}}',detected.nativeName),search:`auto system ${detected.englishName} ${detected.id}`},...languageOptions.map(locale=>({...locale,search:''}))];
 };
 const visible=()=>options().filter(option=>`${option.nativeName} ${option.englishName} ${option.id} ${option.search}`.toLowerCase().includes(query().trim().toLowerCase()));
 const choose=(id:string)=>{open.set(false);props.onChange(id);};
 return <><Action label={labels.settings.language} text={(options().find(option=>option.id===props.value)??options()[0]).nativeName+' ⌄'} onPress={()=>{query.set('');open.set(true);}}/>
  <If when={open()}><Dialog open onOpenChange={event=>open.set(event.open)} style={dialogStyle(440,480)} class="gap-3 rounded-xl border border-border bg-popover p-4" backdropClass="bg-black/30">
   <Input accessibilityLabel={labels.settings.languageSearchPlaceholder} placeholder={labels.settings.languageSearchPlaceholder} value={query()} onChange={event=>query.set(event.value)} onSubmit={()=>{const first=visible()[0];if(first)choose(first.id);}} class={`h-9 rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/>
   <Scroll class="min-h-0 flex-1"><View class="gap-1"><For each={visible()}>{option=><Button accessibilityLabel={option.nativeName} selected={props.value===option.id} onPress={()=>choose(option.id)} class="flex-row items-center gap-3 rounded-md px-3 py-2 hover:bg-secondary selected:bg-muted">
    <Text class="text-sm text-foreground">{option.nativeName}</Text><If when={option.englishName!==option.nativeName}><Text class="text-xs text-muted-foreground">{option.englishName}</Text></If>
   </Button>}</For><If when={!visible().length}><Text class="p-3 text-xs text-muted-foreground">{labels.settings.noResults}</Text></If></View></Scroll>
  </Dialog></If></>;
}
function ManagedContextWindow(props:{s:Store}) {
 let savedWindow=props.s.boot().settings.managedContextWindow??128000;
 const draft=signal(String(savedWindow)),busy=signal(false),error=signal('');
 effect(()=>{const value=props.s.boot().settings.managedContextWindow??128000;if(value!==savedWindow){savedWindow=value;draft.set(String(value));}});
 const valid=()=>draft().trim()!==''&&Number.isSafeInteger(Number(draft()))&&Number(draft())>0;
 const save=async()=>{if(!valid()||busy()||Number(draft())===(props.s.boot().settings.managedContextWindow??128000))return;busy.set(true);error.set('');try{await rpc('settings.set',{managedContextWindow:Number(draft())});await props.s.reload();}catch(cause){error.set(cause instanceof Error?cause.message:String(cause));}finally{busy.set(false);}};
 return <View class="rounded-2xl bg-muted px-4 py-3.5 gap-3"><Text class="text-base font-medium text-foreground">{labels.settings.contextWindow}</Text><View class="flex-row flex-wrap gap-2">{[['128k',128000],['256k',256000],['312k',312000],['500k',500000],['1M',1000000]].map(([label,value])=><Action label={String(label)} primary={Number(draft())===value} disabled={busy()} onPress={()=>{draft.set(String(value));error.set('');}}/>)}</View><View class="flex-row items-center gap-2"><Input accessibilityLabel={labels.settings.contextWindow} disabled={busy()} value={draft()} onChange={event=>{draft.set(event.value);error.set('');}} class={`h-9 w-[180px] rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/><Action label={busy()?'保存中…':'保存上下文窗口'} primary disabled={!valid()||busy()||Number(draft())===(props.s.boot().settings.managedContextWindow??128000)} onPress={()=>void save()}/></View><Text class="text-sm text-muted-foreground">{labels.settings.managedContextWindowHint}</Text><If when={!!error()}><Text class="text-xs text-destructive">{error()}</Text></If></View>;
}
export function Settings({s,tab,onQuit}:{s:Store;tab:string;onQuit:()=>void}) {
  const save=(patch:any)=>void s.run(async()=>{await rpc('settings.set',patch);await s.reload();s.notice.set('设置已保存');});
  const showProviderImport=signal(false);
  const systemFonts=signal<string[]>([]);void loadSystemFonts().then(systemFonts.set).catch(()=>{});
  const settings=()=>s.boot().settings;
  const pageTitle=()=>{const key=SETTINGS_NAV.find(entry=>entry.id===tab)?.titleKey.split('.').pop();return key?(labels.settings as any)[key]:'';};
  return <Scroll class="flex-1"><View class="w-full px-10 pt-14 pb-8 gap-2"><Text class="text-2xl font-semibold text-foreground pb-7">{pageTitle()}</Text>
    <If when={tab==='general'}><Section title={labels.settings.appearance}>
      <Row title={labels.settings.theme} description={labels.settings.themeDesc}><Choose label={labels.settings.theme} value={settings().theme??'system'} options={ [['system',labels.settings.themeSystem],['light',labels.settings.themeLight],['dark',labels.settings.themeDark]] } onChange={value=>{setColorScheme(value as 'system'|'light'|'dark');save({theme:value});}}/></Row>
      <Row title={labels.settings.language}><LanguagePicker value={settings().language??'zh-CN'} system={s.boot().systemLanguage} onChange={value=>void s.run(()=>s.setLanguage(value))}/></Row>
      <Row title={labels.settings.font}><Choose label={labels.settings.font} value={settings().fontFamily??''} options={buildFontOptions(systemFonts(),settings().fontFamily).map(font=>[font.value,font.label])} onChange={value=>save({fontFamily:value})}/></Row>
      <Row title={labels.settings.fontSize} description={labels.settings.fontSizeDesc}><View class="gap-2"><View class="flex-row rounded-full bg-secondary p-1 gap-1">{Object.entries(FONT_SCALE_PRESETS).map(([key,value])=><Action label={(labels.settings as any)[{small:'fontSizeSmall',default:'fontSizeDefault',large:'fontSizeLarge',xl:'fontSizeXl'}[key]!]} primary={resolveFontScale(settings())===value} onPress={()=>save({fontScale:value})}/>)}</View><View class="flex-row items-center gap-3"><Slider accessibilityLabel={labels.settings.fontSizeScale} value={resolveFontScale(settings())} min={MIN_FONT_SCALE} max={MAX_FONT_SCALE} step={FONT_SCALE_STEP} onChangeEnd={event=>save({fontScale:event.value})} class="w-[200px]" trackClass="h-5 justify-center" indicatorClass="h-1 rounded-full bg-border" rangeClass="bg-foreground" thumbClass="h-3 w-3 rounded-full bg-foreground"/><Text class="text-xs text-muted-foreground">{Math.round(resolveFontScale(settings())*100)}%</Text></View></View></Row>
    </Section><NetworkSettings s={s}/>
      <If when={platform.os!=='macos'}>
        <Section title={labels.settings.closeBehaviorTitle}>
          <Row title={labels.settings.closeBehaviorTitle} description={labels.settings.closeBehaviorDesc}>
            <Choose label={labels.settings.closeBehaviorTitle} value={settings().closeBehavior??'tray'} options={ [['tray',labels.settings.closeBehaviorTray],['quit',labels.settings.closeBehaviorQuit]] } onChange={value=>save({closeBehavior:value})}/>
          </Row>
        </Section>
      </If>
    </If>
    <If when={tab==='ai'}><Section title={labels.settings.speechTitle}>
      <For each={['transcribe','synthesize'] as const}>{role=>{
        const synthesize=role==='synthesize', title=synthesize?labels.settings.speechSynthesize:labels.settings.speechTranscribe;
        const binding=()=>settings().speech?.[role];
        return <Row title={title} description={binding()?.modelId||(synthesize?'使用服务商的语音模型朗读文字。':'将 Chat 中的音频附件转成草稿文字。')}>
          <Action label={'配置'+title} onPress={()=>s.edit('配置'+title,[
            {id:'providerId',label:'服务商',options:s.boot().providers.filter((provider:any)=>provider.enabled&&provider.baseUrl&&provider.type!=='managed').map((provider:any)=>[provider.id,provider.name]),value:binding()?.providerId??'',required:true},
            {id:'modelId',label:'模型 ID',value:binding()?.modelId??'',required:true},
            ...(synthesize?[
              {id:'protocol',label:'语音协议',options:[['openai_audio','OpenAI Audio'],['openai_chat_audio','OpenAI Chat Audio']] as [string,string][],value:binding()?.protocol??'openai_audio'},
              {id:'voice',label:'音色',value:binding()?.voice??''},
            ]:[]),
          ],async values=>{
            await rpc('settings.set',{speech:{...settings().speech,[role]:{...binding(),protocol:'openai_audio',...values}}});
            await s.reload();
          })}/>
          <If when={!!binding()}><Action label={'清除'+title+'配置'} onPress={()=>{const speech={...settings().speech};delete speech[role];save({speech});}}/></If>
          <If when={synthesize&&!!binding()&&!!s.sessionId()}><Action label="试听语音" onPress={()=>s.edit('试听语音',[{id:'text',label:'朗读文字',required:true}],async values=>{
            const sessionId=s.sessionId();
            const result=await request('/api/speech/synthesize',{sessionId,text:values.text});
            await request('/api/attachments/open',{sessionId,path:result.path});
          })}/></If>
        </Row>;
      }}</For>
    </Section><Section title={labels.settings.defaultsTitle}>
      <CommandShellSettings s={s}/>
      <Row title={labels.settings.linkOpenTarget}><Choose label={labels.settings.linkOpenTarget} value={settings().linkOpenTarget??'workpanel'} options={ [['workpanel',labels.settings.linkOpenTargetWorkpanel],['external',labels.settings.linkOpenTargetExternal]] } onChange={value=>save({linkOpenTarget:value})}/></Row>
      <Row title={labels.settings.enterToSend} description={labels.settings.enterToSendDesc}><Toggle label="回车发送消息" checked={settings().enterToSend!==false} onChange={value=>save({enterToSend:value})}/></Row>
      <Row title={labels.settings.largePasteThreshold} description={labels.settings.largePasteThresholdDesc}><Action label={String(Number.isInteger(settings().largePasteThreshold)&&settings().largePasteThreshold>=1&&settings().largePasteThreshold<=1000000?settings().largePasteThreshold:600)} onPress={()=>s.edit(labels.settings.largePasteThreshold,[{id:'threshold',label:labels.settings.largePasteThreshold,value:String(settings().largePasteThreshold??600),required:true}],async values=>{const value=Number(values.threshold);if(!Number.isInteger(value)||value<1||value>1000000)throw Error('请输入 1 到 1000000 之间的整数');await rpc('settings.set',{largePasteThreshold:value});await s.reload();})}/></Row>
      <Row title={labels.settings.thinkingDisplayMode} description={labels.settings.thinkingDisplayModeDesc}><Choose label={labels.settings.thinkingDisplayMode} value={settings().thinkingDisplayMode==='compact'?'compact':'detailed'} options={ [['detailed','详细'],['compact','精简']] } onChange={value=>save({thinkingDisplayMode:value})}/></Row>
      <Row title={labels.settings.contextUsageDisplay}><Choose label={labels.settings.contextUsageDisplay} value={settings().contextUsageDisplay==='used'?'used':'remaining'} options={ [['remaining',labels.settings.contextUsageDisplayRemaining],['used',labels.settings.contextUsageDisplayUsed]] } onChange={value=>save({contextUsageDisplay:value})}/></Row>
      <Row title="默认对话模式"><Choose label="默认对话模式" value={settings().defaultMode??'agent'} options={ [['agent','Agent'],['plan','Plan'],['goal','Goal'],['chat','只读对话']] } onChange={value=>save({defaultMode:value})}/></Row>
      <Row title="默认权限策略"><Choose label="默认权限策略" value={settings().defaultPermissionMode??'auto'} options={ [['auto','自动'],['ask','手动确认']] } onChange={value=>save({defaultPermissionMode:value})}/></Row>

      <Row title="上下文压缩"><Toggle label="上下文压缩" checked={settings().contextCompaction?.enabled!==false} onChange={value=>save({contextCompaction:{...settings().contextCompaction,enabled:value}})}/></Row>
      <Row title="保留最近上下文" description={String(settings().contextCompaction?.keepRecentTokens??20000)+' tokens'}><Action label="调整上下文" onPress={()=>s.edit('上下文压缩',[{id:'keepRecentTokens',label:'保留 Token 数',value:settings().contextCompaction?.keepRecentTokens??20000},{id:'reserveTokens',label:'预留 Token 数',value:settings().contextCompaction?.reserveTokens??16384}],async v=>{await rpc('settings.set',{contextCompaction:{...settings().contextCompaction,keepRecentTokens:Number(v.keepRecentTokens),reserveTokens:Number(v.reserveTokens)}});await s.reload();})}/></Row>
      <Row title="语音与图片" description="报价、生成结果和重试状态与具体课件绑定。"><Action label="打开教学面板" onPress={()=>s.go('teaching')}/></Row>
    </Section></If>
    <If when={tab==='shortcuts'}><ShortcutSettings s={s}/></If>
    <If when={tab==='agent'}><Section title="模型与服务商" description="密钥保存在独立业务内核，不返回给界面。">
      {[
        {key:'defaultSceneMasterModel',title:'场景主图模型',path:'master-models',fallback:'scene-master'},
        {key:'defaultSceneLayerModel',title:'图片分层模型',path:'layer-models',fallback:'scene-layers'},
      ].map(({key,title,path,fallback})=>{
        const current=()=>settings()[key]??fallback;
        const automatic='按 llm-ha 模型池权重分配';
        return <Row title={title} description={current()==='@pool'?automatic:current()}>
          <Action label={'更改'+title} onPress={()=>void s.run(async()=>{
            const models:{model:string;displayName?:string}[]=await request('/api/scene/'+path,{});
            if(!models.length)throw Error('LLM-HA 当前没有已发布的'+title);
            const options:[string,string][]=[['@pool',automatic],...models.map((item):[string,string]=>
              [item.model,item.displayName ? item.displayName+' · '+item.model : item.model])];
            s.edit(title,[{id:'model',label:title,required:true,value:options.some(([id])=>id===current())?current():'',options}],
              async ({model})=>{await rpc('settings.set',{[key]:model});await s.reload();});
          })}/>
        </Row>;
      })}
      <ProviderSettings s={s} managedContext={<ManagedContextWindow s={s}/>}/>

    </Section></If>
    <If when={tab==='import'}>
      <Section title={labels.settings.importTitle}><HistoryImport s={s}/></Section>
      <Section title={labels.settings.importModelsTitle}>
        <Row title="模型配置"><Action label="导入模型配置" onPress={()=>showProviderImport.set(true)}/></Row>
        <If when={showProviderImport()}><ProviderImport onClose={()=>showProviderImport.set(false)} onImported={s.reload}/></If>
      </Section>
<Section title="导入" description="导入到独立项目后，原始文件不会被编辑。"><Row title="PPTX 课件" description="使用任务导入已有课件，保留图片与教学信息。"><Action label="新建导入任务" onPress={()=>s.newTask(undefined,'import')}/></Row><Row title="其他 Agent 会话" description="导入已复制到 deckwise-next 的会话文件，历史工具调用只作为记录保留。"><Action label="导入历史对话" onPress={()=>s.edit('导入历史对话',[{id:'source',label:'来源',value:'pi',options:[['pi','Pi Agent'],['codex','Codex'],['claude-code','Claude Code'],['opencode','OpenCode']]},{id:'path',label:'会话文件路径',required:true},{id:'title',label:'对话标题'},{id:'projectPath',label:'导入到项目',value:s.boot().projects[0]?.path,options:s.boot().projects.map((project:any)=>[project.path,project.name])}],async value=>{const result=await request('/api/import/session',value);await s.reload();await s.select(result.sessionId);})}/></Row></Section>
    </If>
    <If when={tab==='projects'}><Projects s={s} inSettings/></If>
    <If when={tab==='account'}><Account s={s}/></If>
    <If when={tab==='about'}><AboutSettings s={s} onQuit={onQuit}/></If>
  </View></Scroll>;
}
function Account({s}:{s:Store}) {
  const auth = ():DesktopAuthState => s.boot().auth;
  const profile = () => {const current=auth();return current.status==='authenticated'?current.profile:undefined;};
  const busy = signal(false), error = signal(''), brokenAvatar = signal('');
  const copy = labels.settings;
  const logout = async () => {
    if (busy()) return;
    busy.set(true);
    error.set('');
    try {
      await s.logout();
    } catch (cause) {
      error.set(cause instanceof Error ? cause.message : String(cause));
    } finally {
      busy.set(false);
    }
  };
  const avatar = () => {
    try {
      const url=new URL(profile()?.avatarUrl??'');
      return url.protocol==='https:'&&!url.username&&!url.password&&url.hostname==='trainwise.oss-cn-beijing.aliyuncs.com'&&url.href!==brokenAvatar()?url.href:'';
    }catch{return '';}
  };
  const role = () => profile()?.role==='SUPER_ADMIN'?copy.accountRoleSuperAdmin:profile()?.role==='ADMIN'?copy.accountRoleAdmin:profile()?.role||copy.accountUnknown;
  const edition = () => profile()?.edition==='EDUCATION'?copy.accountEducationEdition:profile()?.edition||copy.accountUnknown;

  return <View class="gap-3">
    <If when={!!profile()}>
      <View class="flex-row items-center gap-4 rounded-2xl bg-muted px-4 py-4">
        <View class="h-12 w-12 rounded-full bg-secondary items-center justify-center overflow-hidden">
          <If when={!!avatar()}><Image src={avatar()} accessibilityLabel="账户头像" onError={()=>brokenAvatar.set(avatar())} class="h-12 w-12 rounded-full"/></If>
          <If when={!avatar()}><OriginalIcon name="IconUser" size={24}/></If>
        </View>
        <View class="flex-1 gap-1"><Text class="text-base font-semibold text-foreground">{profile()?.userName||copy.accountUnknown}</Text><Text class="text-sm text-muted-foreground">{profile()?.tenantName||copy.accountUnknown}</Text></View>
      </View>
      <Row title={copy.accountName}><Text class="text-sm text-foreground">{profile()?.userName||copy.accountUnknown}</Text></Row>
      <Row title={copy.accountSchool}><Text class="text-sm text-foreground">{profile()?.tenantName||copy.accountUnknown}</Text></Row>
      <Row title={copy.accountRole}><Text class="text-sm text-foreground">{role()}</Text></Row>
      <Row title={copy.accountEdition}><Text class="text-sm text-foreground">{edition()}</Text></Row>
      <Row title="积分余额">
        <View class="items-end gap-1">
          <Text class="text-sm text-foreground">{(()=>{
            const balance=s.billingBalance();
            if(balance)return new Intl.NumberFormat(undefined,{maximumFractionDigits:6}).format(balance.balancePoints)+' 积分';
            return s.billingBalanceUnavailable()?'暂时无法查询':'正在查询';
          })()}</Text>
          <If when={!!s.billingBalance()}><Text class="text-xs text-muted-foreground">{(()=>{
            const balance=s.billingBalance();
            if(!balance)return '';
            return (balance.stale?'查询失败 · 上次更新 ':'更新于 ')+new Date(balance.asOf).toLocaleTimeString();
          })()}</Text></If>
          <Action label="刷新余额" onPress={s.refreshBillingBalance}/>
        </View>
      </Row>
      <View class="items-start"><Action label={busy()?copy.accountLoggingOut:copy.accountLogout} disabled={busy()} onPress={()=>void logout()}/></View>
    </If>
    <If when={!!error()}><Text class="text-sm text-destructive" role="alert">{error()}</Text></If>
  </View>;
}
