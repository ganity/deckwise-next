import {cleanup,effect,platform,signal,View,type KeyEvent,type ViewRef} from 'nsh';
import {Button} from 'nsh/base';
import {Text,Input,fieldSurface} from './Typography';
import {Action,For} from './ui';
import {rpc} from './api';
import {labels} from './origin/labels';
import {desktopShortcuts,parseShortcut,shortcutBinding,shortcutIssue} from './shortcuts';
import {defaultKeybinding,keybindingFromEvent,keybindingDisplayParts,migrateKeybindingOverrides,type KeyboardShortcutId,type KeybindingOverrides,type ShortcutPlatform} from '../renderer/vendor/packages/shared/src/keyboard-shortcuts';
import type {Store} from './Desktop';

export const shortcutPlatform:ShortcutPlatform=platform.os==='macos'?'darwin':platform.os==='windows'?'win32':'linux';

export function ShortcutSettings(props:{s:Store}){
  const editing=signal<KeyboardShortcutId|null>(null),draft=signal(''),busy=signal(false),error=signal('');
  const overrides=()=>migrateKeybindingOverrides(props.s.boot().settings.keybindings);
  const copy=labels.settings;
  const buttons=new Map<KeyboardShortcutId,ViewRef>();
  let typing=false;
  effect(()=>props.s.shortcutRecording.set(editing()!==null));
  cleanup(()=>props.s.shortcutRecording.set(false));
  const display=(id:KeyboardShortcutId)=>keybindingDisplayParts(shortcutBinding(id,overrides(),shortcutPlatform),shortcutPlatform).join('+');
  const save=async(next:KeybindingOverrides)=>{
    if(busy())return;
    busy.set(true);error.set('');
    try{await rpc('settings.set',{keybindings:next});await props.s.reload();editing.set(null);}
    catch(cause){error.set(cause instanceof Error?cause.message:copy.shortcutSaveFailed);}
    finally{busy.set(false);}
  };
  const update=(id:KeyboardShortcutId,value:string|null|undefined)=>{
    const next={...overrides()};
    if(value===undefined)delete next[id];else next[id]=value;
    void save(next);
  };
  const record=(id:KeyboardShortcutId,binding=parseShortcut(draft(),shortcutPlatform))=>{
    const issue=shortcutIssue(id,binding,overrides(),shortcutPlatform);
    if(issue?.kind==='modifier'){error.set(copy.shortcutRequiresModifier);return;}
    if(issue?.kind==='reserved'){error.set(copy.shortcutReserved);return;}
    if(issue?.kind==='conflict'){error.set(copy.shortcutConflict.replace('{{action}}',copy.shortcutAction[issue.action]));return;}
    if(!binding)return;
    const definition=desktopShortcuts.find(item=>item.id===id)!;
    update(id,binding===defaultKeybinding(definition,shortcutPlatform)?undefined:binding);
  };
  const cancel=()=>{editing.set(null);error.set('');};
  const capture=(event:KeyEvent)=>{
    const id=editing();
    if(!id||busy()||event.repeat||event.modifiers.altGraph)return;
    if(event.key==='Escape'){cancel();return;}
    const {control,platform:command,alt,shift}=event.modifiers;
    if(typing||(event.key==='Tab'&&!control&&!command&&!alt))return;
    const binding=keybindingFromEvent({key:event.key,code:event.code,ctrlKey:control,metaKey:command,altKey:alt,shiftKey:shift},shortcutPlatform);
    if(binding)record(id,binding);
  };
  return <View class="gap-4" onKeyDown={capture}>
    <View class="flex-row items-center justify-between"><Text class="text-base font-medium text-foreground">{copy.keyboard}</Text><Action label={copy.shortcutResetAll} disabled={busy()||!desktopShortcuts.some(item=>Object.hasOwn(overrides()??{},item.id))} onPress={()=>{
      const next={...overrides()};for(const item of desktopShortcuts)delete next[item.id];void save(next);
    }}/></View>
    <If when={!!error()}><View role="alert"><Text class="text-sm text-destructive">{error()}</Text></View></If>
    <For each={['navigation','agent','window'] as const}>{group=><View class="rounded-2xl bg-muted p-4 gap-2">
      <Text class="text-xs text-muted-foreground">{copy.shortcutGroup[group]}</Text>
      <For each={desktopShortcuts.filter(item=>item.group===group)}>{({id})=><View class="border-b border-border py-2 gap-2">
        <View class="flex-row flex-wrap items-center gap-2"><Text class="flex-1 text-sm text-foreground">{copy.shortcutAction[id]}</Text>
          <Button ref={ref=>{if(ref)buttons.set(id,ref);else buttons.delete(id);}} focusable accessibilityLabel={copy.shortcutChange.replace('{{action}}',copy.shortcutAction[id])} selected={editing()===id} disabled={busy()} onPress={()=>{
            buttons.get(id)?.focus();
            if(editing()===id)return;
            editing.set(id);draft.set(shortcutBinding(id,overrides(),shortcutPlatform)??'');error.set('');typing=false;
          }} class="h-8 flex-row items-center justify-center rounded-[10px] bg-secondary px-3 hover:bg-muted selected:bg-muted disabled:opacity-40">
            <Text class="text-xs text-foreground">{editing()===id?copy.shortcutRecording:display(id)||copy.shortcutUnbound}</Text>
          </Button>
          <Action label={copy.shortcutDisable.replace('{{action}}',copy.shortcutAction[id])} text="禁用" disabled={busy()||overrides()?.[id]===null} onPress={()=>update(id,null)}/>
          <Action label={copy.shortcutReset.replace('{{action}}',copy.shortcutAction[id])} text="恢复默认" disabled={busy()||!Object.hasOwn(overrides()??{},id)} onPress={()=>update(id,undefined)}/>
        </View>
        <If when={editing()===id}><View class="flex-row items-center gap-2">
          <Input accessibilityLabel="快捷键组合" placeholder={shortcutPlatform==='darwin'?'Cmd+Shift+K':'Ctrl+Shift+K'} value={draft()} onFocus={()=>{typing=true;}} onBlur={()=>{typing=false;}} onChange={event=>draft.set(event.value)} onSubmit={()=>record(id)} class={`h-9 flex-1 rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/>
          <Action label="保存快捷键" primary disabled={busy()} onPress={()=>record(id)}/><Action label="取消" onPress={cancel}/>
        </View></If>
      </View>}</For>
    </View>}</For>
  </View>;
}
