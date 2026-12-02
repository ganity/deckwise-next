import { Image, signal, View } from 'nsh';
import { Action, Choose } from './ui';
import { Input, Text, fieldSurface } from './Typography';
import { request } from './api';
import type { Store } from './Desktop';
import { artStyles, type ArtStyle } from '../backend/vendor/main/courseware-art-text-styles';

type Model = { model: string; supportsReferenceImage?: boolean };
type Quote = { id: string; maxPoints: number; expiresAt: string };
type Job = { state: string; image?: string; errorCode?: string };

export function EditorImageGenerator(props: { s: Store; id: string }) {
  const models = signal<Model[]>([]), model = signal(''), prompt = signal('');
  const mode = signal('image'), wording = signal(''), style = signal<ArtStyle>('kg-story');
  const reference = signal<{ name: string; path: string } | null>(null);
  const quote = signal<Quote | null>(null), job = signal<Job | null>(null), busy = signal(false);
  const useSelection = signal(false), refinement = signal(''), previousId = signal('');
  const candidates = signal<Array<{ id: string; image: string }>>([]);
  const call = (action: string, args: object = {}) => request('/api/editor/ai-image', { sessionId: props.id, action, args });
  const run = (perform: () => Promise<void>) => void props.s.run(async () => {
    if (busy()) return;
    busy.set(true);
    try { await perform(); } finally { busy.set(false); }
  });
  const reset = () => { quote.set(null); job.set(null); };
  const disabled = () => busy() || !props.s.editorStatus().canSave || !!props.s.runningSessions()[props.id];
  const art = () => mode() === 'art' || mode() === 'art-edit';
  const replace = () => mode() === 'redraw' || mode() === 'art-edit';
  const needsPage = () => art() && style() === 'course';
  const eligibleModels = () => models().filter(item => !(needsPage() || useSelection() || refinement().trim()) || item.supportsReferenceImage);
  const updateJob = async (action: string) => {
    const id = quote()?.id;
    if (!id) return;
    const result = await call(action, { id }) as Job;
    job.set(result);
    if (art() && result.image) {
      candidates.set([{ id, image: result.image }, ...candidates().filter(item => item.id !== id)].slice(0, 6));
      previousId.set(id);
      refinement.set('');
    }
  };

  return <View class="gap-2 border-t border-border pt-3">
    <Text class="text-sm font-medium text-foreground">AI 生成图片</Text>
    <Choose label="生成方式" value={mode()} disabled={disabled()} options={[['image','插入图片'],['redraw','重绘选中图片'],['art','插入艺术字'],['art-edit','替换为艺术字']]}
      onChange={value => { reset(); prompt.set(''); mode.set(value); useSelection.set(value === 'redraw'); candidates.set([]); refinement.set(''); previousId.set(''); }}/>
    <Action label="编辑选中的 AI 艺术字" disabled={disabled()} onPress={() => run(async () => {
      const art = await call('selected-art') as { text: string; instruction: string; style: ArtStyle; model: string };
      reset();
      mode.set('art-edit'); wording.set(art.text); prompt.set(art.instruction); style.set(art.style);
      reference.set(null); useSelection.set(false); candidates.set([]); previousId.set(''); refinement.set('');
      const available = await call('models') as Model[];
      models.set(available);
      model.set(eligibleModels().find(item => item.model === art.model)?.model ?? eligibleModels()[0]?.model ?? '');
    })}/>
    <If when={art()}>
      <Input accessibilityLabel="艺术字文案" placeholder="输入要显示的文字" value={wording()} readonly={disabled()} multiline maxLength={160}
        onChange={event => { reset(); wording.set(event.value); }} class={`h-14 rounded-md p-2 text-sm text-foreground ${fieldSurface}`}/>
      <Choose label="艺术字风格" value={style()} disabled={disabled()} options={Object.entries(artStyles).map(([key,item]) => [key,item.name])}
        onChange={value => { reset(); style.set(value as ArtStyle); if (needsPage() && !eligibleModels().some(item => item.model === model())) model.set(eligibleModels()[0]?.model ?? ''); }}/>
      <Text class="text-xs text-muted-foreground">{artStyles[style()].description}</Text>
    </If>
    <If when={replace() && !needsPage()}>
      <Action label={useSelection() ? '参考选中图片 · 已开启' : '参考选中图片 · 已关闭'} disabled={disabled()} onPress={() => {
        reset(); useSelection.set(!useSelection()); if (!eligibleModels().some(item => item.model === model())) model.set(eligibleModels()[0]?.model ?? '');
      }}/>
    </If>
    <Action label="读取图片模型" disabled={disabled()} onPress={() => run(async () => {
      const available = await call('models') as Model[];
      models.set(available);
      if (!eligibleModels().some(item => item.model === model())) { reset(); model.set(eligibleModels()[0]?.model ?? ''); }
    })}/>
    <Choose label="图片模型" disabled={disabled() || !eligibleModels().length} value={model()} options={eligibleModels().map(item => [item.model, item.model])}
      onChange={value => { reset(); model.set(value); if (!models().find(item => item.model === value)?.supportsReferenceImage) reference.set(null); }}/>
    <Input accessibilityLabel="画面描述" placeholder={art() ? '补充字形、配色或材质要求' : '描述要生成的图片'} value={prompt()} readonly={disabled()} multiline maxLength={art() ? 600 : 4000}
      onChange={event => { reset(); prompt.set(event.value); }} class={`h-20 rounded-md p-2 text-sm text-foreground ${fieldSurface}`}/>
    <If when={!needsPage() && !useSelection() && !!models().find(item => item.model === model())?.supportsReferenceImage}>
      <Action label="选择 PNG 或 JPEG 参考图" disabled={disabled()} onPress={() => run(async () => {
        const selected = await request('/api/composer/pick', {});
        if (selected.canceled) return;
        const { files } = await request('/api/composer/import', { sessionId: props.id, token: selected.token });
        if (files.length !== 1 || !/\.(png|jpe?g)$/i.test(files[0].name)) throw Error('请选择一张 PNG 或 JPEG 图片');
        reset(); reference.set(files[0]);
      })}/>
      <If when={!!reference()}><Action label={'移除参考图 ' + reference()?.name} disabled={disabled()} onPress={() => { reset(); reference.set(null); }}/></If>
    </If>
    <If when={art() && candidates().length > 0}>
      <Choose label="艺术字版本" value={previousId()} disabled={disabled() || (!!quote() && !job()?.image)}
        options={candidates().map((item, index) => [item.id, `版本 ${candidates().length - index}`])}
        onChange={id => { const selected = candidates().find(item => item.id === id); if (selected) { previousId.set(id); job.set({ state: 'ready', image: selected.image }); } }}/>
      <Input accessibilityLabel="基于当前版本继续修改" placeholder="说明希望修改的颜色、材质或装饰" value={refinement()} readonly={disabled()} maxLength={600}
        onChange={event => refinement.set(event.value)} class={`rounded-md p-2 text-sm text-foreground ${fieldSurface}`}/>
    </If>
    <Action label="获取生成报价" disabled={disabled() || !eligibleModels().some(item => item.model === model()) ||
      (art() ? !wording().trim() || style() === 'custom' && !prompt().trim() : !prompt().trim())} onPress={() => run(async () => {
      reset();
      quote.set(await call('quote', { mode: mode(), model: model(), prompt: prompt().trim(), text: wording(), style: style(),
        useSelection: useSelection(), referencePath: needsPage() || useSelection() ? undefined : reference()?.path,
        ...(art() && refinement().trim() ? { previousId: previousId(), refinement: refinement() } : {}) }));
    })}/>
    <If when={!!quote() && !job()}>
      <Text class="text-xs text-muted-foreground">最多 {quote()?.maxPoints} 点 · {new Date(quote()?.expiresAt ?? 0).toLocaleTimeString()} 到期</Text>
      <Action label="确认生成图片" primary disabled={disabled()} onPress={() => run(() => updateJob('submit'))}/>
    </If>
    <If when={!!job()}><Text class="text-xs text-muted-foreground">{job()?.errorCode || job()?.state}</Text></If>
    <If when={!!job() && !job()?.image && job()?.state !== 'inserted'}>
      <Action label="刷新生成进度" disabled={disabled()} onPress={() => run(() => updateJob('status'))}/>
    </If>
    <If when={!!job()?.image}>
      <Image src={job()?.image ?? ''} class="w-full h-40" style={{objectFit:'contain'}}/>
      <Action label={replace() ? '替换选中图片' : '插入当前幻灯片'} primary disabled={disabled()} onPress={() => run(async () => {
        await call('insert', { id: art() ? previousId() : quote()?.id });
        job.set({ state: 'inserted' });
        candidates.set([]); previousId.set(''); refinement.set('');
        props.s.notice.set(replace() ? '图片已替换，可以保存课件' : '图片已插入，可以保存课件');
      })}/>
    </If>
  </View>;
}
