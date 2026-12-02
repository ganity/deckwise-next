import { cleanup, Image, Scroll, signal, View } from 'nsh';
import { Button } from 'nsh/base';
import { Text } from './Typography';
import { Action, Choose, For, DesktopDialog } from './ui';
import { request } from './api';
import { OriginalIcon } from '../DeckWiseIcon';
import type { Attachment, PasteSelection } from './Composer';

type Library = { id: number; name: string; revision: number };
type Item = { id: number; name: string; description?: string; images: { id: number; name: string }[] };

export function VisualSettingPicker(props: {
  sessionId?: string;
  createSession?: () => Promise<string>;
  disabled?: boolean;
  captureSelection: () => PasteSelection;
  onAttach: (files: Attachment[], sessionId: string, selection: PasteSelection) => void | Promise<void>;
  onBusy: (busy: boolean) => void;
}) {
  const open = signal(false), loading = signal(false), attaching = signal(false), error = signal('');
  const libraries = signal<Library[]>([]), items = signal<Item[]>([]), libraryId = signal('');
  const previews = signal<Record<string, string>>({});
  let generation = 0, mounted = true, captured: PasteSelection;
  cleanup(() => { generation++; mounted = false; });
  const call = (action: string, args: object = {}) => request('/api/composer/visual-settings', { action, ...args });
  const key = (item: number, image: number) => item + '/' + image;
  const selection = (library: Library, itemId: number, imageId: number) => ({libraryId: library.id, revision: library.revision, itemId, imageId});
  const close = () => {
    if (attaching()) return;
    generation++;
    open.set(false);
  };
  const loadImages = async (library: Library, current: number) => {
    libraryId.set(String(library.id));
    const rows: Item[] = await call('images', { libraryId: library.id });
    if (current !== generation) return;
    items.set(rows);
    loading.set(false);
    const queue = rows.flatMap(item => item.images.map(image => ({item, image})));
    const worker = async () => {
      while (current === generation && queue.length) {
        const {item,image} = queue.shift()!;
        try {
          const {preview} = await call('preview',selection(library,item.id,image.id));
          if (current === generation) previews.set({...previews(),[key(item.id,image.id)]:preview});
        } catch { /* Images without previews can still be selected by name. */ }
      }
    };
    await Promise.all([worker(),worker(),worker(),worker()]);
  };
  const load = async (libraryId?: string) => {
    const current = ++generation;
    loading.set(true);
    error.set('');
    items.set([]);
    previews.set({});
    try {
      if (!libraryId) {
        const rows: Library[] = await call('libraries');
        if (current !== generation) return;
        libraries.set(rows);
      }
      const library = libraryId ? libraries().find(item => String(item.id) === libraryId) : libraries()[0];
      if (library) await loadImages(library, current);
    } catch (cause) {
      if (current === generation) error.set(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (current === generation) loading.set(false);
    }
  };
  const attach = async (itemId: number, imageId: number) => {
    const library = libraries().find(item => String(item.id) === libraryId());
    if (!library || attaching() || props.disabled) return;
    attaching.set(true);
    error.set('');
    try {
      const sessionId = props.sessionId ?? await props.createSession?.();
      if (!sessionId) throw Error('请先选择项目');
      props.onBusy(true);
      const {files} = await call('attach', {...selection(library,itemId,imageId),sessionId});
      await props.onAttach(files,sessionId,captured);
      if (mounted) {
        attaching.set(false);
        close();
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
  return <>
    <Button tooltip={<Text class="rounded-md bg-foreground text-background px-2 py-1 text-xs">视觉设定库</Text>}
      accessibilityLabel="视觉设定库" disabled={props.disabled} onPress={() => { captured=props.captureSelection(); open.set(true); libraries.set([]); libraryId.set(''); void load(); }}
      class="h-7 w-7 items-center justify-center rounded-full hover:bg-secondary"><OriginalIcon name="IconImage" size={16}/></Button>
    <If when={open()}><DesktopDialog id="visual-settings" title="视觉设定库" busy={attaching()} onDismiss={close} width={620} height={580} class="rounded-xl border border-border bg-popover p-4 gap-3" backdropClass="bg-black/40">
      <View class="flex-row items-center justify-between"><Text class="text-base font-semibold text-foreground">视觉设定库</Text>
        <Action label="关闭" disabled={attaching()} onPress={close}/></View>
      <If when={libraries().length>0}><Choose label="设定库" disabled={attaching()} value={libraryId()}
        options={libraries().map(library => [String(library.id),library.name])} onChange={value => void load(value)}/></If>
      <If when={loading()||attaching()}><Text class="text-xs text-muted-foreground">{attaching()?'正在添加设定图…':'正在读取设定图…'}</Text></If>
      <If when={!!error()}><Text class="text-xs text-destructive">{error()}</Text></If>
      <If when={!loading()&&!error()&&!items().some(item=>item.images.length)}><Text class="text-sm text-muted-foreground">此设定库暂无图片</Text></If>
      <Scroll class="flex-1 min-h-0"><View class="gap-4">
        <For each={items()}>{item=><View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">{item.name}</Text>
          <If when={!!item.description}><Text class="text-xs text-muted-foreground">{item.description}</Text></If>
          <View class="flex-row flex-wrap gap-2">
            <For each={item.images}>{image=><Button accessibilityLabel={'添加设定图 '+image.name} disabled={attaching()||props.disabled}
              onPress={()=>void attach(item.id,image.id)} class="w-[118px] min-h-[92px] rounded-lg border border-border p-2 gap-1 hover:bg-secondary">
              <If when={!!previews()[key(item.id,image.id)]}><Image src={previews()[key(item.id,image.id)]} style={{objectFit:'contain'}} class="w-full h-16"/></If>
              <Text class="text-xs text-foreground">{image.name}</Text>
            </Button>}</For>
          </View>
        </View>}</For>
      </View></Scroll>
    </DesktopDialog></If>
  </>;
}
