import { cleanup, colorScheme, Image, List, mount, signal, Text, View, WebView, windowSize } from "nsh";
import { Button, Input } from "nsh/base";
import { ChatMessage, type ChatEntry } from "./ChatMessage";
import { DeckWiseIcon } from "./DeckWiseIcon";
import logoLight from "./assets/deckwise-mark-light.png";
import logoDark from "./assets/deckwise-mark-dark.png";
import mascotLight from "./assets/home-mascot-light.png";
import mascotDark from "./assets/home-mascot-dark.png";

type HostState = {
  entries: ChatEntry[]; busy: boolean; failure: unknown;
  model: { mode: string; modelId: string };
  editor: { ready: boolean; connected: boolean; failure: string };
};

function App() {
  const entries = signal<ChatEntry[]>([]);
  const draft = signal("");
  const busy = signal(false);
  const sending = signal(false);
  const error = signal("");
  const failure = signal(false);
  const connected = signal(false);
  const status = signal("连接中");
  const officeVisible = signal(false);
  const officeStatus = signal("编辑器未打开");
  const modelLabel = signal("正在连接模型");
  const sidebarOverride = signal<boolean | null>(null);
  const sidebarVisible = () => sidebarOverride() ?? windowSize().width >= 1000;
  const editorOnly = () => officeVisible() && windowSize().width < 1000;
  const sessionTitle = () => entries().find((entry) => entry.role === "user")?.text.slice(0, 20) || "新建任务";
  let pending: { text: string; requestId: string } | undefined;
  let stopped = false;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout>;
  const controller = new AbortController();

  const refresh = async () => {
    const startedAt = revision;
    try {
      const response = await fetch("http://127.0.0.1:8791/api/state", { signal: controller.signal });
      if (!response.ok) throw new Error(`Host returned ${response.status}`);
      const state = (await response.json()) as HostState;
      if (stopped || startedAt !== revision) return;
      entries.set(state.entries.filter((entry) => entry.text));
      modelLabel.set(state.model.mode === "managed" ? `DeckWise AI · ${state.model.modelId}` : "模拟模型");
      connected.set(true);
      busy.set(state.busy);
      failure.set(Boolean(state.failure));
      status.set(state.busy ? "处理中" : state.failure ? "任务中断" : "就绪");
      officeStatus.set(state.editor.failure || (state.editor.ready && state.editor.connected ? "编辑器就绪" : "等待编辑器就绪"));
    } catch {
      if (!stopped) {
        connected.set(false);
        status.set("连接已断开，正在重连");
      }
    } finally {
      if (!stopped) timer = setTimeout(() => void refresh(), 400);
    }
  };

  const submit = async () => {
    const text = draft().trim();
    if (!text || busy() || sending() || !connected()) return;
    if (pending?.text !== text) pending = { text, requestId: crypto.randomUUID() };
    revision++;
    sending.set(true);
    error.set("");
    try {
      const response = await fetch("http://127.0.0.1:8791/api/input", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(pending),
        signal: controller.signal,
      });
      const result = (await response.json()) as { error?: string };
      if (stopped) return;
      if (!response.ok) throw new Error(result.error ?? `Host returned ${response.status}`);
      pending = undefined;
      if (draft().trim() === text) draft.set("");
      busy.set(true);
      status.set("处理中");
    } catch (cause) {
      if (!stopped) error.set(cause instanceof Error ? cause.message : "发送失败，请重试");
    } finally {
      if (!stopped) sending.set(false);
    }
  };

  void refresh();
  cleanup(() => {
    stopped = true;
    clearTimeout(timer);
    controller.abort();
  });

  return (
    <View class="flex-1 flex-row bg-[#ffffff] dark:bg-[#181818]">
      <If when={sidebarVisible()}>
        <View class="w-[275px] shrink-0 bg-[#f3f3f3] px-2 dark:bg-[#000000]">
          <View class="h-[46px] flex-row items-center gap-2 px-2">
            <View class="flex-1 min-w-0 flex-row items-center gap-2">
              <Image src={colorScheme() === "dark" ? logoDark : logoLight} class="h-5 w-5" accessibilityLabel="DeckWise" />
              <Text class="text-base font-semibold text-foreground">DeckWise</Text>
            </View>
            <Button accessibilityLabel="切换导航" onPress={() => sidebarOverride.set(false)} class="h-7 w-7 items-center justify-center rounded-md hover:bg-secondary focus:ring-2 focus:ring-ring">
              <DeckWiseIcon name="sidebar" size={15} />
            </Button>
          </View>
          <View class="gap-2 px-1 pt-3">
            <View class="gap-1">
              <Text class="px-2 pb-1 text-xs font-medium text-muted-foreground">项目</Text>
              <Button accessibilityLabel="当前项目会话" selected onPress={() => {}} class="h-9 flex-row items-center gap-2 rounded-md px-2 selected:bg-secondary hover:bg-secondary focus:ring-2 focus:ring-ring">
                <DeckWiseIcon name="chat" size={15} />
                <Text class="flex-1 truncate text-left text-sm text-foreground">{sessionTitle()}</Text>
              </Button>
            </View>
          </View>
        </View>
      </If>
      <View class="flex-1 min-w-0">
        <View class="h-[46px] flex-row items-center justify-between px-3 gap-3">
          <View class="flex-1 min-w-0 flex-row items-center gap-3">
            <If when={!sidebarVisible()}>
              <Button accessibilityLabel="切换导航" onPress={() => sidebarOverride.set(true)} class="h-7 w-7 items-center justify-center rounded-md hover:bg-muted focus:ring-2 focus:ring-ring">
                <DeckWiseIcon name="sidebar" size={15} />
              </Button>
            </If>
            <If when={windowSize().width >= 600}><Text class="truncate text-sm font-medium text-foreground">{sessionTitle()}</Text></If>
          </View>
          <Button accessibilityLabel={officeVisible() ? "关闭课件编辑器" : "打开课件编辑器"} onPress={() => officeVisible.set(!officeVisible())} class="h-7 w-7 items-center justify-center rounded-md hover:bg-muted focus:ring-2 focus:ring-ring">
            <DeckWiseIcon name="panel" size={15} />
          </Button>
        </View>
        <View class="flex-1 min-h-0 flex-row">
          <If when={!editorOnly()}>
            <View class="flex-1 min-w-0">
                <View class="flex-1 min-h-0">
                  <If when={!entries().length}>
                    <View class="flex-1 items-center justify-center px-6">
                      <View class="w-full max-w-[768px] items-center gap-3">
                        <Image src={colorScheme() === "dark" ? mascotDark : mascotLight} class="h-[100px] w-[100px]" style={{ objectFit: "contain" }} accessibilityLabel="DeckWise" />
                        <Text class="text-2xl font-normal text-foreground">今天想生成什么课件？</Text>
                        <View class="flex-row items-center gap-2">
                          <View class="h-[6px] w-[6px] rounded-full bg-[#40b878]" />
                          <Text class="text-xs text-muted-foreground">AI 课件生成与编辑</Text>
                        </View>
                        <View class="w-full gap-3 pt-2">
                          <View class="flex-row items-center justify-between gap-3">
                            <View class="gap-1">
                              <Text class="text-sm font-medium text-foreground">从一个主题开始</Text>
                              <Text class="text-xs text-muted-foreground">分析材料、生成页面、应用内编辑，一条流程完成</Text>
                            </View>
                            <Text class="rounded-full bg-muted px-2 py-1 text-[10px] font-medium text-muted-foreground">PPTX</Text>
                          </View>
                          <View class={windowSize().width < 720 ? "w-full flex-col gap-2" : "w-full flex-row gap-2"}>
                            {[
                              ["课堂讲解", "为小学三年级数学制作《认识分数》课件，约 15 页，清新插画风，包含概念讲解、例题、课堂练习和总结，讲解词详细。"],
                              ["材料转课件", "根据上传的教案制作小学五年级语文课件，约 20 页，国风水墨风格，突出课堂互动与课后练习。"],
                              ["知识总结", "为小学六年级科学制作《太阳系》知识总结课件，约 12 页，深色科技风，突出核心概念、对比图示和复习问题。"],
                            ].map(([label, prompt]) => (
                              <Button onPress={() => draft.set(prompt)} class="min-h-[64px] flex-1 items-start justify-center gap-1 rounded-md border border-border bg-muted px-2.5 py-2 hover:bg-secondary focus:ring-2 focus:ring-ring">
                                <Text class="text-sm font-medium text-foreground">{label}</Text>
                                <Text class="w-full truncate text-[10px] text-muted-foreground">{prompt}</Text>
                              </Button>
                            ))}
                          </View>
                        </View>
                      </View>
                    </View>
                  </If>
                  <If when={entries().length > 0}>
                    <List each={entries()} keyExtractor={(entry) => entry.id} estimatedItemSize={100} maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 60 }} class="flex-1 min-h-0 py-4">
                      {(entry) => <ChatMessage entry={entry} />}
                    </List>
                  </If>
                  <View class="w-full max-w-[816px] self-center px-6 pb-3 pt-2 gap-2">
                    <If when={busy() || sending()}><Text class="text-xs text-muted-foreground">{sending() ? "正在发送…" : "DeckWise 正在处理…"}</Text></If>
                    <If when={failure()}><Text class="text-sm text-destructive">本次任务已中断，请查看最后的工具结果后再继续。</Text></If>
                    <If when={error()}><Text class="text-sm text-destructive">{error()}</Text></If>
                    <If when={!connected()}><Text class="text-xs text-muted-foreground">{status()}</Text></If>
                    <View class="rounded-2xl bg-[#ffffff] px-3 pt-2 pb-2 gap-1 dark:bg-[#212121]" style={{ boxShadow: colorScheme() === "dark" ? "0 3px 8px #0000000a, 0 0 20px #0000000d" : "0 3px 8px #00000012, 0 0 20px #00000008" }}>
                      <Input value={draft()} onChange={({ value }) => draft.set(value)} onSubmit={submit} multiline submitBehavior="submit" maxLength={8000} placeholder="输入课件主题、年级、学科和风格，或上传教案" accessibilityLabel="消息" class="h-[72px] border-0 bg-transparent text-base text-foreground focus:ring-0" />
                      <View class="flex-row items-center justify-end gap-2">
                        <Text class="truncate text-xs text-muted-foreground">{modelLabel()}</Text>
                        <Button accessibilityLabel={busy() || sending() ? "处理中" : "发送"} onPress={submit} disabled={busy() || sending() || !connected() || !draft().trim()} class="h-7 w-7 items-center justify-center rounded-full bg-primary disabled:opacity-40 focus:ring-2 focus:ring-ring">
                          <DeckWiseIcon name="send" size={14} inverse />
                        </Button>
                      </View>
                    </View>
                  </View>
                </View>
            </View>
          </If>
          <If when={officeVisible()}>
            <View class="min-w-0 border-l border-border bg-[#fafafa] dark:bg-[#212121]" style={{ flex: editorOnly() ? 1 : 1.2 }}>
              <View class="h-[46px] flex-row items-center justify-between px-4">
                <Text class="text-sm font-medium text-foreground">课件编辑器</Text>
                <Text class="text-xs text-muted-foreground">{officeStatus()}</Text>
              </View>
              <WebView src="http://127.0.0.1:8791/module.html?deckwise=1" class="flex-1" onError={(event) => officeStatus.set(event.message)} />
            </View>
          </If>
        </View>
      </View>
    </View>
  );
}

mount(App);
