import { cleanup, effect, Image, Scroll, signal, View, windowSize, type ViewRef } from 'nsh';
import { Button } from 'nsh/base';
import type { JSX } from 'nsh/jsx-runtime';
import { Text } from './Typography';
import { Action, Choose, For, DesktopDialog } from './ui';
import { request } from './api';
import { OriginalIcon } from '../DeckWiseIcon';
import type { Attachment, PasteSelection } from './Composer';

type Library = { id: number; name: string; revision: number };
type Pick = { itemId: number; imageId: number };
type Item = { id: number; name: string; description?: string; images: { id: number; name: string }[] };
const key = (pick: Pick) => `${pick.itemId}/${pick.imageId}`;

export function createVisualSettingPicker(props: {
  sessionId?: string;
  createSession?: () => Promise<string>;
  disabled?: boolean;
  maxSelection?: number;
  renderTrigger?: (open: () => void, disabled: boolean) => JSX.Element;
  shortcut: PasteSelection | null;
  shortcutWidth: number;
  onShortcutClose: () => void;
  captureSelection: () => PasteSelection;
  onAttach: (files: Attachment[], sessionId: string, selection: PasteSelection) => void | Promise<void>;
  onBusy: (busy: boolean) => void;
}) {
  const open = signal(false), loading = signal(false), attaching = signal(false), error = signal('');
  const libraries = signal<Library[]>([]), items = signal<Item[]>([]), libraryId = signal('');
  const previews = signal<Record<string, string | null>>({}), selected = signal<Pick[]>([]);
  let generation = 0, mounted = true, preferredId = '', loadedKey = '', captured: PasteSelection;
  cleanup(() => { generation++; mounted = false; });
  const call = (action: string, args: object = {}) => request('/api/composer/visual-settings', { action, ...args });
  const active = () => libraries().find(library => String(library.id) === libraryId());
  const scope = (library: Library) => ({libraryId: library.id, revision: library.revision});
  const disabled = () => attaching() || props.disabled;

  const setPreview = async (library: Library, pick: Pick, current: number) => {
    let value: string | null = null;
    try {
      const {preview} = await call('preview', {...scope(library), ...pick});
      if (typeof preview === 'string' && preview.startsWith('data:image/')) value = preview;
    } catch { /* The card offers a retry. */ }
    if (current === generation) previews.set({...previews(),[key(pick)]:value});
  };
  const loadImages = async (library: Library, current: number) => {
    const nextKey = `${library.id}/${library.revision}`;
    libraryId.set(String(library.id));
    if (nextKey !== loadedKey) {
      loadedKey = '';
      items.set([]);
      previews.set({});
      const rows: Item[] = await call('images', {libraryId: library.id});
      if (current !== generation) return;
      loadedKey = nextKey;
      items.set(rows);
    }
    const queue = items().flatMap(item => item.images.map(image => ({itemId:item.id,imageId:image.id})))
      .filter(pick => previews()[key(pick)] === undefined);
    loading.set(false);
    const worker = async () => {
      while (current === generation && queue.length) await setPreview(library,queue.shift()!,current);
    };
    await Promise.all([worker(),worker(),worker(),worker()]);
  };
  const load = async (quick: boolean, id?: string) => {
    const current = ++generation;
    loading.set(true);
    error.set('');
    selected.set([]);
    if (!id) libraryId.set('');
    try {
      if (!id) {
        const rows: Library[] = await call('libraries');
        if (current !== generation) return;
        libraries.set(rows);
        if (preferredId && !rows.some(library => String(library.id) === preferredId)) preferredId = '';
        if (!rows.some(library => `${library.id}/${library.revision}` === loadedKey)) {
          loadedKey = '';
          items.set([]);
          previews.set({});
        }
      }
      const library = libraries().find(library => String(library.id) === (id ?? preferredId)) ?? (quick ? undefined : libraries()[0]);
      if (library) await loadImages(library,current);
    } catch (cause) {
      if (current === generation) error.set(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (current === generation) loading.set(false);
    }
  };
  effect(() => {
    const shortcut = props.shortcut;
    if (shortcut) { captured = shortcut; void load(true); }
  });
  const chooseLibrary = (id: string, quick: boolean) => {
    preferredId = id;
    void load(quick,id);
  };
  const close = (quick: boolean) => {
    if (attaching()) return;
    generation++;
    if (quick) props.onShortcutClose();
    else open.set(false);
  };
  const showSeries = () => {
    generation++;
    libraryId.set('');
    loading.set(false);
    error.set('');
  };
  const attach = async (picks: Pick[], quick: boolean) => {
    const library = active();
    if (!library || !picks.length || disabled()) return;
    const target = captured;
    attaching.set(true);
    props.onBusy(true);
    error.set('');
    try {
      const sessionId = props.sessionId ?? await props.createSession?.();
      if (!sessionId) throw Error('请先选择项目');
      const {files} = await call('attach', {...scope(library),sessionId,selections:picks});
      preferredId = String(library.id);
      await props.onAttach(files,sessionId,target);
      if (mounted) {
        attaching.set(false);
        close(quick);
      }
    } catch (cause) {
      if (mounted) error.set(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (mounted) {
        attaching.set(false);
        props.onBusy(false);
      }
    }
  };
  const toggle = (pick: Pick) => {
    const maxSelection = props.maxSelection ?? 20;
    const picks = selected();
    const other = picks.filter(row => key(row) !== key(pick));
    if (other.length !== picks.length) selected.set(other);
    else if (picks.length < maxSelection) selected.set([...picks,pick]);
    else { error.set(`每次最多添加 ${maxSelection} 张设定图`); return; }
    error.set('');
  };
  const retry = (pick: Pick) => {
    const library = active();
    if (!library) return;
    const next = {...previews()};
    delete next[key(pick)];
    previews.set(next);
    void setPreview(library,pick,generation);
  };
  const focusFirst = (ref: ViewRef | undefined, first: boolean) => {
    if (ref && first) setTimeout(() => { if (mounted && props.shortcut) ref.focus(); },0);
  };
  const body = (quick: boolean) => <>
    <If when={loading()||attaching()}><Text class="text-xs text-muted-foreground">{attaching()?'正在添加设定图…':'正在读取视觉设定库…'}</Text></If>
    <If when={!!error()}><Text class="text-xs text-destructive">{error()}</Text></If>
    <If when={!loading()&&!error()&&!libraries().length}><Text class="text-sm text-muted-foreground">暂无可用的视觉设定系列</Text></If>
    <If when={!loading()&&!error()&&!!active()&&!items().some(item=>item.images.length)}><Text class="text-sm text-muted-foreground">此系列暂无图片</Text></If>
    <Scroll class={quick?'min-h-0':'flex-1 min-h-0'} style={quick?{maxHeight:Math.max(1,Math.min(315,windowSize().height-200))}:undefined}>
      <If when={quick&&!libraryId()} else={<View class="gap-3">
        <For each={libraryId()?items():[]}>{(item,itemIndex)=><View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">{item.name}</Text>
          <If when={!quick&&!!item.description}><Text class="text-xs text-muted-foreground">{item.description}</Text></If>
          <View class="flex-row flex-wrap gap-2">
            <For each={item.images}>{(image,imageIndex)=>{
              const pick = {itemId:item.id,imageId:image.id};
              const preview = () => previews()[key(pick)];
              const checked = () => selected().some(row => key(row) === key(pick));
              return <View class="w-[118px] rounded-lg border border-border">
                <Button ref={ref=>focusFirst(ref,quick&&itemIndex===0&&imageIndex===0)}
                  accessibilityLabel={(quick?'添加设定图 ':'选择设定图 ')+image.name} disabled={disabled()} selected={!quick&&checked()}
                  onPress={()=>quick?void attach([pick],true):toggle(pick)}
                  class="w-full gap-1 rounded-md p-2 hover:bg-secondary focus-visible:bg-secondary selected:bg-secondary">
                  <View class="h-16 w-full items-center justify-center rounded-md bg-muted">
                    <If when={!!preview()} else={<Text class="px-1 text-center text-xs text-muted-foreground">{preview()===null?'预览加载失败':'加载中…'}</Text>}>
                      <Image testID="visual-setting-preview" src={preview()??''} style={{objectFit:'contain'}} class="h-full w-full"/>
                    </If>
                  </View>
                  <View class="flex-row items-center gap-1"><Text style={{numberOfLines:1}} class="min-w-0 flex-1 text-xs text-foreground">{image.name}</Text>
                    <If when={checked()}><OriginalIcon name="IconCheck" size={13}/></If>
                  </View>
                </Button>
                <If when={preview()===null}><Button accessibilityLabel={'重试预览 '+image.name} disabled={disabled()} onPress={()=>retry(pick)} class="mx-2 mb-2 rounded px-1 py-1 hover:bg-secondary">
                  <Text class="text-xs text-foreground">重试预览</Text>
                </Button></If>
              </View>;
            }}</For>
          </View>
        </View>}</For>
      </View>}>
        <View>
          <For each={loading()?[]:libraries()}>{(library,index)=><Button ref={ref=>focusFirst(ref,index===0)}
            accessibilityLabel={'打开系列 '+library.name} onPress={()=>chooseLibrary(String(library.id),true)}
            class="min-h-9 flex-row items-center gap-2 rounded-md px-2 hover:bg-secondary focus-visible:bg-secondary">
            <Text class="flex-1 text-sm text-foreground">{library.name}</Text><OriginalIcon name="IconChevronRight" size={14}/>
          </Button>}</For>
        </View>
      </If>
    </Scroll>
  </>;

  const showDialog = () => { props.onShortcutClose(); captured=props.captureSelection(); open.set(true); void load(false); };
  const dialog = () => <>
    <If when={props.renderTrigger} else={<Button tooltip={<Text class="rounded-md bg-foreground text-background px-2 py-1 text-xs">视觉设定库</Text>}
      accessibilityLabel="视觉设定库" disabled={disabled()} onPress={showDialog}
      class="h-7 w-7 items-center justify-center rounded-full hover:bg-secondary"><OriginalIcon name="IconImage" size={16}/></Button>}>
      {props.renderTrigger?.(showDialog, Boolean(disabled()))}
    </If>
    <If when={open()}><DesktopDialog id="visual-settings" title="视觉设定库" busy={attaching()} onDismiss={()=>close(false)} width={620} height={580} class="rounded-xl border border-border bg-popover p-4 gap-3" backdropClass="bg-black/40">
      <View class="flex-row items-center justify-between"><Text class="text-base font-semibold text-foreground">视觉设定库</Text>
        <Action label="关闭" disabled={attaching()} onPress={()=>close(false)}/></View>
      <If when={libraries().length>0}><Choose label="设定库" disabled={disabled()} value={libraryId()}
        options={libraries().map(library => [String(library.id),library.name])} onChange={value=>chooseLibrary(value,false)}/></If>
      {body(false)}
      <View class="flex-row items-center justify-between border-t border-border pt-3">
        <Text class="text-xs text-muted-foreground">{selected().length?`已选 ${selected().length} 张`:'点选图片添加到草稿'}</Text>
        <Action label={selected().length?`添加 ${selected().length} 张`:'添加图片'} primary disabled={disabled()||!selected().length} onPress={()=>void attach(selected(),false)}/>
      </View>
    </DesktopDialog></If>
  </>;
  const shortcut = () => <View testID="composer-visual-settings" style={{width:Math.max(1,Math.min(460,props.shortcutWidth,windowSize().width-24))}}
    class="gap-2 rounded-xl border border-border bg-popover p-2">
    <View class="flex-row items-center justify-between gap-2 px-1">
      <Text class="min-w-0 flex-1 text-sm font-semibold text-foreground">{active()?.name??'选择视觉设定系列'}</Text>
      <If when={!!libraryId()}><Action label="切换系列" disabled={attaching()} onPress={showSeries}/></If>
    </View>
    {body(true)}
  </View>;
  return {dialog,shortcut,closeShortcut:()=>close(true)};
}
