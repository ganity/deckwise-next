import {Text,Input,fieldSurface} from './Typography';
import {labels} from './origin/labels';
import { View, Scroll, signal, windowSize, platform } from 'nsh';
import { Button, Select, Switch, Dialog, Editor, type DialogProps } from 'nsh/base';
import { Window, currentWindow, isAvailable, titleBar } from 'nsh/desktop';

export function For<T>(props: { each: readonly T[]; children: (item: T, index: number) => any }) {
  return <Each of={props.each}>{(item,index)=>props.children(item(),index())}</Each>;
}
export function Toggle(props:{label:string;checked:boolean;disabled?:boolean;onChange:(checked:boolean)=>void}) {
  return <Switch accessibilityLabel={props.label} checked={props.checked} disabled={props.disabled} onChange={event=>props.onChange(event.checked)} class="h-7 w-10 items-center justify-center" trackClass="h-5 w-9 rounded-full bg-muted checked:bg-foreground px-0.5 justify-center" thumbClass="w-4 h-4 rounded-full bg-background checked:translate-x-4"/>;
}

export function Action(props: { label: string; text?:string; onPress: () => void; primary?: boolean; disabled?: boolean; danger?: boolean; selected?: boolean }) {
  return <Button accessibilityLabel={props.label} disabled={props.disabled} selected={props.selected} onPress={()=>props.onPress()} class={props.primary ? 'h-8 flex-row items-center justify-center rounded-[10px] bg-foreground px-3 text-background disabled:opacity-40' : (props.selected===undefined?'h-8 flex-row items-center justify-center rounded-[10px] bg-secondary px-3 hover:bg-accent disabled:opacity-40':'h-8 flex-row items-center justify-center rounded-[10px] px-3 hover:bg-secondary selected:bg-secondary disabled:opacity-40')}><Text class={props.primary ? 'text-xs text-background' : props.danger ? 'text-xs text-destructive' : 'text-xs text-foreground'}>{props.text??props.label}</Text></Button>;
}
export function Section(props: { title: string; description?: string; children?: any }) {
  return <View class="gap-3 pt-5 pb-3"><Text class="text-base font-medium text-foreground">{props.title}</Text><If when={!!props.description}><Text class="text-xs text-muted-foreground">{props.description}</Text></If>{props.children}</View>;
}
export function Row(props: { title: string; description?: string; children?: any }) {
  return <View class="min-h-[56px] flex-row flex-wrap items-center gap-3 border-b border-border py-3"><View class="flex-1 min-w-0 gap-1"><Text class="text-sm text-foreground">{props.title}</Text><If when={!!props.description}><Text class="text-xs text-muted-foreground">{props.description}</Text></If></View>{props.children}</View>;
}
export function Empty(props: { title: string; description?: string; children?: any }) {
  return <View class="items-center justify-center gap-3 py-16 px-8"><Text class="text-base text-foreground">{props.title}</Text><Text class="text-xs text-center text-muted-foreground">{props.description ?? ''}</Text>{props.children}</View>;
}
export const selectItemClass = 'h-8 px-3 rounded-md text-foreground focus:bg-secondary selected:bg-secondary';

export function Choose(props: { label: string; value: string; options: [string,string][]; onChange: (value: string) => void; field?:boolean; disabled?:boolean }) {
  return <Select accessibilityLabel={props.label} disabled={props.disabled} value={props.value} items={props.options.map(([value,title])=>({value,title}))} onChange={event=>{if(event.value!==null)props.onChange(event.value);}} trigger={<View class={`${props.field?"h-9 w-full rounded-xl":"h-8 min-w-[90px] rounded-full"} px-3 flex-row items-center gap-3 ${fieldSurface}`}><Text class="flex-1 text-xs text-foreground">{props.options.find(([value])=>value===props.value)?.[1]??props.label}</Text><Text class="text-xs text-muted-foreground">⌄</Text></View>} popupClass="rounded-md border border-border bg-background p-1" itemClass={selectItemClass} />;
}
export function dialogStyle(width:number,height:number) {
  const viewport=windowSize(),top=Math.max(24,titleBar().height);
  const w=Math.min(width,Math.max(0,viewport.width-48)),h=Math.min(height,Math.max(0,viewport.height-top-24));
  return {position:'absolute' as const,width:w,height:h,left:(viewport.width-w)/2,top:top+(viewport.height-top-24-h)/2};
}

export function DesktopDialog(props:Pick<DialogProps,'class'|'backdropClass'|'closeOnBackdropPress'|'children'> & {
  id:string; title:string; width:number; height:number; busy?:boolean; onDismiss:()=>void;
}) {
  // WebView2 is a native child and paints above overlays within its own window.
  if(isAvailable&&platform.os==='windows'){
    const parent=currentWindow(),screen=parent.state()?.display?.visibleBounds.size;
    const width=Math.min(props.width,Math.max(1,(screen?.width??windowSize().width)-48));
    const height=Math.min(props.height,Math.max(1,(screen?.height??windowSize().height)-72));
    return <Window id={props.id} title={props.title} kind="dialog" parent={parent} modal defaultPosition="parentCenter"
      defaultSize={{width,height}} closeOnPress={false} onClosePress={()=>{if(!props.busy)props.onDismiss();}}
      closeOnEscape={!props.busy} onOpenChange={event=>{if(!event.open)props.onDismiss();}}>
      <View class={`flex-1 min-h-0 ${props.class??''}`}>{props.children}</View>
    </Window>;
  }
  return <Dialog open accessibilityLabel={props.title} closeOnBackdropPress={props.closeOnBackdropPress}
    onOpenChange={event=>{if(!event.open&&!props.busy)props.onDismiss();}} style={dialogStyle(props.width,props.height)}
    class={props.class} backdropClass={props.backdropClass}>{props.children}</Dialog>;
}
export type Field = { id: string; label: string; value?: any; multiline?: boolean; plainText?:boolean; options?: [string,string][]; secret?: boolean; required?: boolean; detail?: (values: Record<string, string>) => string };
export function Form(props: { title: string; description?: string; fields: Field[]; summary?: () => any; submit?: string; onClose: () => void; onSave?: (value: Record<string,any>) => Promise<void> }) {
  const values=signal<Record<string,any>>(Object.fromEntries(props.fields.map(field=>[field.id,String(field.value??'')])));
  const error=signal(''),busy=signal(false);
  const save=async()=>{if(busy()||!props.onSave)return;error.set('');busy.set(true);try{for(const field of props.fields)if(field.required&&!String(values()[field.id]).trim())throw new Error(`请填写${field.label}`);await props.onSave(values());props.onClose();}catch(cause){error.set(String(cause instanceof Error?cause.message:cause));}finally{busy.set(false);}};
  return <DesktopDialog id="edit-form" title={props.title} busy={busy()} onDismiss={props.onClose} closeOnBackdropPress={false} width={600} height={props.summary?680:Math.min(720,176+props.fields.reduce((height,field)=>height+(field.multiline?268:68),0))} class="rounded-xl border border-border bg-popover p-6 gap-4" backdropClass="bg-black/40"><Text class="text-lg font-semibold text-foreground">{props.title}</Text><If when={!props.summary||!!props.description}><Text class="text-xs text-muted-foreground">{props.description??''}</Text></If><Scroll class="min-h-0 flex-1"><View class="gap-4 pb-2">{props.summary?.()}{props.fields.map(field=><View class="gap-2"><Text class="text-xs font-medium text-foreground">{field.label}</Text><If when={!!field.options}><Choose label={field.label} value={values()[field.id]} options={field.options!} onChange={value=>values.set({...values(),[field.id]:value})}/></If><If when={!field.options&&!field.multiline}><Input accessibilityLabel={field.label} masked={field.secret} value={values()[field.id]} onChange={event=>values.set({...values(),[field.id]:event.value})} class={`h-9 rounded-md px-3 text-sm text-foreground ${fieldSurface}`}/></If><If when={!!field.multiline&&field.plainText===true}><Input accessibilityLabel={field.label} value={values()[field.id]} onChange={event=>values.set({...values(),[field.id]:event.value})} multiline submitBehavior="newline" class={`h-[220px] rounded-md px-3 py-2 text-sm text-foreground ${fieldSurface}`}/></If><If when={!!field.multiline&&!field.plainText}><Editor accessibilityLabel={field.label} testID={'field-'+field.id} value={values()[field.id]} onChange={event=>values.set({...values(),[field.id]:event.value})} language={field.id==='body'?'markdown':'text'} softWrap lineNumbers={false} class={`h-[220px] rounded-md ${fieldSurface}`}/></If>{field.detail?<Text class="text-xs text-muted-foreground">{field.detail(values())}</Text>:null}</View>)}</View></Scroll><If when={!!error()}><Text class="text-xs text-destructive">{error()}</Text></If><View class="flex-row justify-end gap-2"><Action label={props.onSave?labels.common.cancel:"关闭"} disabled={busy()} onPress={props.onClose}/><If when={!!props.onSave}><Action label={busy()?labels.common.saving:props.submit??labels.common.save} primary disabled={busy()} onPress={()=>void save()}/></If></View></DesktopDialog>;
}
