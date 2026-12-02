# 对话区深入核对：原版与 NSH

更新至 2026-11-08。原版 `deckwise-desktop-worktrees/courseware-par-A` 只读，本轮仅修改 deckwise-next。核对了原版模型弹层、输入 hooks、消息投影、滚动、权限和 CSS；下列十个主要参考文件与当前复制目录逐字节一致：ChatSurface、MessageRow、AssistantTurn、useTranscriptScroll、ComposerStatus、ComposerModelPicker、useComposerAttachments、messages.css、composer.css、composer-menus.css。

**目前仍有明显差异，不能称为完整复制。** 上轮只修正模型菜单里的数据规则，两个 Select 的结构仍与原版不同。本轮把这一点改成原版的单按钮、根菜单和子页，并明确剩余缺口。

## 窗口和首页

原版 `main/bootstrap/window.ts` 未保存窗口状态时默认 1200×800。当前 `scripts/nsh.mjs` 之前没有传 `--window-size`，因而由 NSH host 决定大小；不是我们主动选择了手机平台，但没有保证电脑尺寸。现在所有通过该入口启动的 Linux/macOS/Windows/GPUI 窗口默认传 `--window-size 1200x800`。调用方显式指定尺寸时保留，Web/iOS/Android 不附加这个桌面选项。`npm run dev` 和 `npm run ui:linux` 均经过这个入口。

这不是限制窗口只能为 1200×800。用户仍可调整窗口；浏览器窗口由浏览器管理。现阶段没有迁移 Electron 的完整窗口位置、最小尺寸和尺寸恢复策略。NSH 测试若没有传 width/height，默认也是手机大小；因此不能用无尺寸参数的测试预览作为桌面布局证据。

## 逐项差异

| 区域 | 原版具体行为 | 当前 NSH 与结论 |
|---|---|---|
| 模型入口 | 一个机器人图标按钮，模型名，非 off 时追加思考级别 | **本轮修正**；撤去并排两个 Select |
| 弹层位置 | 按钮上方，右对齐，约 300px 宽；点击外部/Escape 关闭 | **本轮修正**为 300px 原生 Popover，优先向上右对齐，平台处理外点/Escape |
| 弹层层级 | 根页含模型、思考两行；进入子页可返回 | **本轮修正**；切模型/思考成功后关闭；重新打开回根页 |
| 模型搜索 | 按模型 ID、显示名、供应商、模型家族过滤 | **已补齐数据规则**；直接复用原查询函数，搜索配置 ID、别名、家族、厂商和账户标签；目录仅丰富已配置行 |
| 服务商分组 | 账户标签作为分组标题 | **本轮修正**分组，不再把所有模型堆成一张普通选项表 |
| 选中状态 | 当前模型/思考级别带勾选 | **已补齐**；通过原版 modelIdsMatch 判断模型 ID 等价，避免命名空间/地域前缀导致勾选错误 |
| 候选过滤 | enabled，且具备 API key/OAuth 或免鉴权 | 上轮已修正，继续沿用 |
| 名称 | 模型别名、OAuth 账户标签 | 上轮复用原帮助函数；本轮按钮只显示模型名，账户名放到组标题 |
| 模型能力标记 | 推理/视觉标记、上下文窗口信息 | **已补齐数据展示**；直接复用原 composerModelBadges、formatTokenCount，按目录/绑定展示推理、视觉和已发布的上下文大小；没有数据时不编造 |
| 打开时刷新模型 | 对每个可用服务商加载发现目录，丰富已配置模型的元数据 | **已接入** providers.listModels；首次打开时读取可用账户的目录，组件内合并并发请求、缓存成功结果，配置变化后重新读取。未迁移原全局 store 的跨组件缓存和远程发现刷新策略 |
| 切模型默认思考 | 首页采用目标 binding 默认级别；已有会话保留/夹紧当前级别，清理旧能力快照 | **已修正**；复用 initialThinkingLevelForBinding / thinkingLevelForProvider / applyOptimisticSessionConfiguration，采用 Host 返回的 session；UI 思考子页沿用原 canonical level 文案，不额外添加 omit 选项 |
| 弹层键盘 | 搜索聚焦，方向键高亮、Enter 选择、子页返回和焦点恢复 | **部分**：搜索自动聚焦、Popover 关闭由原生处理；尚无原版完整方向键选择协议 |
| 输入提示 | 首页、会话各有对应提示，并轮换 | **本轮修正**首页/会话基础提示；轮换仍未迁移 |
| 输入框高度 | 至少三行，随内容增长到七行 | **已接入**原生 onContentSizeChange，按字体缩放夹紧到三至七行；换行和自然折行由原生测量，不按字符数猜高度 |
| 按钮图标和提示 | 原版 SVG 箭头、Tooltip 与按状态变化的快捷键说明 | **本轮修正**发送按钮使用原 SVG，并根据按钮底色选择反色资源；补齐附件/搜索/模型/优化/撤销/发送/停止的原生悬浮提示，忙碌发送和 Alt+Enter 现已接入真实队列 |
| 输入快捷方式 | IME 确认不发送；Enter/Shift+Enter；Alt+Enter steering；自动补全时先确认选项 | **部分**：原生输入和回车设置已接，增加 composition 状态防止确认候选时提交；Alt+Enter steering 已接入；自动补全未迁移，中文 IME 须实机验收 |
| 富文本附件 | 图片/文件原子 chip，粘贴、拖拽、目录拖入选择 | **部分**：加号/移除/发送已接，草稿与历史图片有原生缩略图，图片/文本附件可在右侧只读预览；拖拽/剪贴板和目录选择分支未迁移 |
| 生成期间输入 | 有新草稿时按钮切为发送，提交 steering/排队；空草稿才显示停止 | **已接入**：已有会话忙碌时，有草稿显示发送、空草稿显示停止；普通发送 followUp，Alt+Enter steer，后端原子检查对应 run，失败保留草稿 |
| 待发队列 | 可移动、编辑、立即发送/删除，存在忙碌状态限制 | **部分**：真实 Durable 队列卡片、上移/下移/编辑/移除已接入，编辑恢复附件及联网标记；独立的“立即发送”优先调度尚未迁移 |
| 上下文用量 | 剩余/已用比例，阈值颜色，检查器、压缩信息 | **未对齐**；当前只是累计输入/输出 token 文本，语义和原版上下文占用不同 |
| 用户气泡 | 收缩包裹，最大 82%/600px；附件可点开 | **部分修正**：气泡上限 82%/600px，附件先于正文、图片最长边 220px，失败退回文件标签；点击打开右侧预览。PDF/Office 已接只读逐页预览和缩放，HTML 运行视图未迁移（详见第六轮） |
| 消息操作 | 复制、编辑重试、删除、修订翻页 | **部分修正**：用户/已完成助手消息可复制原始文本（保留 Markdown），复制成功勾选 1.5 秒，操作条随悬浮/聚焦显示，失败可见；用户消息编辑重生、Durable 分叉及版本切换已接，删除未迁移（详见第六轮） |
| 助手消息 | 一轮回复按过程、回答分组，含思考、耗时、用量和操作条 | **已接入基础分组**：复用原 buildTranscriptEntries / projectTurnProcess；一轮只显示一个过程折叠区及末尾回答，中间说明进入过程，汇总用量/耗时及整轮复制。修订和分叉已接，子 Agent 未迁移（详见第六轮） |
| 工具过程 | 活动组、进行中/失败、子 Agent 详情、折叠过程 | **部分**：保留 live thinking/toolCall/工具运行状态及进度输出；调用与结果合并到过程区，折叠状态跨轮询和流式结算保存。子 Agent、嵌套调用、专用工具卡仍未迁移 |
| Markdown | 原版 Markdown 组件、代码块交互和链接/文件引用 | **部分**：NSH TextView 支持基础 Markdown；代码操作、引用跳转等未逐项还原 |
| 来源与搜索 | 模型搜索来源、引用、可重放数据，消息内定位 | **未完整对齐**；当前模型 hosted tool 开关不等于来源展示完成 |
| 历史和滚动 | 向上加载旧历史、阅读时固定位置、回到最新、披露锚点、搜索定位 | **未对齐**；当前 List 仅配置底部邻近自动跟随，搜索是筛选，非原版定位 |
| 权限卡 | 风险等级、参数预览、有效期倒计时和自动拒绝 | **部分**：本次/会话允许/拒绝可执行，卡片样式、风险信息和倒计时展示未对齐 |
| 工作面板关系 | Chat 保留，右侧工具和编辑器切换 | 之前已有回归；不表示课件规划/图片/TTS 每种业务卡已经还原 |

## 为什么仍然差这么多

当前主要保留的是业务调用能力和原页面入口，Chat 用的是新的轻量投影：`backend/chat-projection.mjs` 保留 Durable entries 的正文、思考、工具生命周期和队列，再由 `NativeChat/ChatMessage` 渲染。原版消费的是 UiMessage、assistant turns、activity、revision、queue、compaction 和 permission 等更丰富的数据。只搬颜色、图标或 JSX，无法恢复这些状态。NSH 能绘制菜单和卡片；更大的工作在于对齐数据和状态转换。

后续仍需对齐：待发队列立即发送优先调度；消息编辑/删除/修订、子 Agent/嵌套过程和滚动定位。图片/TTS/课件确认卡逐种核对，避免把普通通用表单视作原版卡片的完成实现。

本轮没有为未接入的消息编辑、队列或业务操作添加空按钮。未调用付费生成服务，也没有改原项目或 Rust 工具链。

## 验证及边界

- `NativeComposer.test.tsx`：8/8，通过真实 GTK 点击验证附件、发送、失败草稿保留、提示词优化，以及新模型根菜单/子页、搜索无结果/ID 命中、可用账户过滤和思考级别选择。报告 `.tools/results/chat-deep-composer.xml`。
- `NativeDesktop.test.tsx`：4/4 页面回归通过，报告 `.tools/results/chat-deep-pages.xml`。
- `npm run typecheck`、`npm run build:ui` 通过。构建仍提示已有组件解构 props 后不跟随更新的告警，本轮未统一修复。
- **实际启动**：在独立 Xvfb 中不传窗口尺寸运行 `node scripts/nsh.mjs run --target linux --port 18996`，通过 `xwininfo` 检测真实窗口为 **1200×800**，随后关闭本次启动的进程。记录 `.tools/results/chat-desktop-window.txt`。
- 1200×800 原生截图：`.tools/results/chat-home-desktop.png`、`.tools/results/chat-model-menu-desktop.png`，已目视检查。

这些测试验证当前实现的行为，不表示表中所有缺口都已修复。本轮未进行原版与 NSH 同状态逐像素截图比较，未实测 macOS/Windows、中文 IME 和真实付费模型。


## 第二轮深化（2026-11-07）

本轮进一步核对原版 `useComposerModelMenu.ts`、`composer-models.ts`、`thinking-levels.ts`、`model.ts`、`Markdown.useCopy` 和输入/消息 CSS，落实上表的新状态。原模型帮助模块现在 10576 字节，来源依赖 SHA256 已更新至 `native/origin/composer-source.json`。

额外修正模型请求语义：binding 默认值允许 `omit`。Durable 内部只接受 canonical level，因此内部按 off 记账；请求适配层显式删除 Responses 的 reasoning、Completions 的 reasoning_effort/enable_thinking/thinking、Anthropic 的 thinking/output_config.effort。关闭思考与不发送参数保持区别，不把字符串 omit 发给供应商；原 Composer 子页没有 omit 选项，这里也不自行新增。

剪贴板使用 NSH Clipboard.writeText，并在本项目 nsh.json 授予 clipboard 能力。失败不会伪装成复制成功。没有加入尚未接通的消息编辑、删除或队列空按钮。


第二轮验证：

- 原生 GTK 输入区 **12/12**（`.tools/results/deep-replica-composer.xml`）；包含目录只丰富已配置模型、账户/厂商/家族搜索、能力及 200K 展示、新草稿默认级别、已有会话夹紧级别、真实剪贴板原文复制、长草稿和清空。
- 原生页面回归 **4/4**（`.tools/results/deep-replica-pages.xml`）。
- Host/附件/请求参数测试 **5/5**（`.tools/results/deep-replica-host.log`），思考参数测试通过本地 HTTP 抓包，覆盖三种 API，不调用付费模型。
- 类型检查、原生构建通过；原有解构 props 告警仍存在。
- 截图 `.tools/results/deep-replica-model-metadata.png`、`deep-replica-messages.png`、`deep-replica-input-empty.png` 已目视核对；输入行高进一步采用原生空行测量，避免 GTK 默认行高与固定估算不一致。

第二轮结束时仍未完成（队列的后续进展见第三轮）：原模型菜单完整方向键导航、跨页面目录缓存/远程刷新；生成中 steering/队列；消息编辑/删除/修订；助手一轮回复与过程分组；附件图片预览与拖放；搜索定位/历史滚动。输入的 composition 防误发送已有保护，中文输入法还需真实输入法验收。当前不是整套 Chat 的完成替代。

输入框最后补验：NSH GTK 多行字段的文本测量不包含上下 8px 的绘制内距；Linux 窗口增加这 16px 的高度补偿，避免第七行被裁剪，其他平台不添加。采用显式 14px 字号避免 Tailwind 默认 text-base=16px 与原版 token=14px 不一致。最终长草稿截图完整显示七行，清空后恢复最小高度；针对该行为重跑 1/1 通过（`deep-replica-input.xml`），随后类型检查和构建通过。此补偿已在 Linux GTK 验证，其他平台尚未实测。


## 第三轮深化（2026-11-08）

本轮对照原版 `queue-slice.ts`、`ComposerStatus.tsx`、`useComposerSubmit` 和 `agent-host-bridge.ts`，实现以下真实交互：

- 生成期间可继续输入并普通发送；待发卡片直接投影 Pi Durable 的 `pi.inbox`，不另建前端假队列。上移、下移、移除、退回编辑均在会话事务中执行；已开始执行及其他会话的消息不能被改动。
- Alt+Enter 发送 steering，只能转向用户看到的运行。采用跨工具轮次稳定的 `run.first` 校验，结束后不误开下一轮；同 requestId 在运行结束后重试仍返回原回执，不重复执行。
- 编辑待发消息恢复原文、附件及联网标记；非空草稿先拒绝覆盖。请求期间新增输入会合并保留。停止沿用 Durable abort 语义，撤回待发输入。
- 联网开关归属于已进入 transcript 的用户输入；每轮请求从持久化历史读取，后续排队消息不会提前改变当前运行的联网行为。模拟模型明确不宣称具备原生搜索能力。
- 助手只有思考、没有正文时也可显示；工具调用可查看参数、运行状态及进度，显示耗时和 token 用量。排除 redacted 思考和 opaque signature；不自行生成推理内容。轮询保留展开状态，队列重排后操作绑定当前行。

验证：`NativeQueue.test.tsx` 原生 GTK **4/4**，原输入区回归 **12/12**、原页面回归 **4/4**；后端队列/附件/模型请求 **8/8**。队列后端采用实际 Harness、SQLite 和 Host，覆盖数据库重开、排序、编辑、移除、跨会话隔离、重复发送、转向、停止；模型使用 faux。搜索 hook 同时验证已放置历史、翻页查找和保留原工具定义。类型检查和原生构建通过。原有 props 解构告警仍存在。

报告：`.tools/results/native-queue.xml`、`queue-composer-regression.xml`、`queue-pages-regression.xml`、`queue-backend.log`。原生截图 `native-queue-busy.png`、`native-chat-process.png` 已目视检查。

**边界**：队列卡片的“立即发送”是原版独立的优先调度能力，不等于 steering，本轮未实现，也未放置空按钮。尚无完整 assistant turn 分组、子 Agent/嵌套工具详情、消息编辑/删除/修订、历史滚动定位或附件图片预览。GTK 点击测试使用模拟 HTTP；未调用真实付费模型，未验收 macOS/Windows 和中文 IME。本轮仅修改 deckwise-next，未改原版或 Rust 工具链。


## 第四轮深化（2026-11-08）

本轮复用原版 `assistant-turns.ts`、`turn-process.ts`、`tool-display.ts` 的分组、过程/回答判定、步骤统计、用量/耗时汇总和时长格式。`scripts/copy-transcript-foundation.mjs` 只读构建这些原模块，输出 `native/origin/transcript.js`（10800 字节），来源 SHA256 记在 `transcript-source.json`。NSH 绘制层对照 `AssistantTurn.tsx`、`TurnProcess.tsx`、`messages.css`，没有另写一套“什么算最终回答”的判断。

- 普通用户/转向/系统消息作为分组边界；每轮思考、工具前说明、工具执行统一置于处理过程。只有末尾正文作为回答，错误保持在折叠区外。
- 工具调用和对应结果合为一行，展开可看参数与真实输出，避免调用、结果分成两条重复消息。空结果仍用于结算状态，后续重用同一 call ID 不会覆盖之前的结果。
- 历史过程默认折叠；进行中详细模式自动展开。用户手动展开/折叠后保留选择，工具及思考详情保存自己的状态。Durable generation task ID 连接 live 与已提交消息，结算不会清掉已打开的思考块。
- “详细/精简”沿用原版显示规则，并在 AI 设置增加真实设置入口。精简历史不展示思考正文，工具失败仍可检查；未把隐藏内容伪装成不存在的过程。
- 用量和模型响应耗时按整轮去重汇总，结算后显示；过程头按已有消息时间戳计算时长。缺时间戳时只用已记录响应耗时，不编造历史时间。
- 整轮复制沿用原版 `assistantTurnContent`，包含过程中可见的助手文字，保持 Markdown；工具输出和思考不混进答案复制。搜索仍是筛选，但按整轮筛选，保留匹配消息上下文，不把工具说明错当成最终答复。

验证：分组/投影 **8/8**，原后端队列/附件/请求 **8/8**（合计 **16/16**，`turn-backend.log`）；原生回复分组 **4/4**、队列 **4/4**、原输入区 **12/12**、原页面 **4/4**；类型检查和构建通过。原生验证覆盖历史默认折叠、过程/思考/工具详情、整轮复制、流式到结算、手动折叠保持、精简模式及失败可见性。GTK 测试采用模拟 HTTP，后端队列仍使用实际 Harness/SQLite/faux。

截图 `native-turn-expanded.png`、`native-turn-collapsed.png`、`native-turn-failed.png` 已目视检查，报告为 `.tools/results/native-turns.xml`、`turn-queue.xml`、`turn-composer.xml`、`turn-pages.xml`。原生构建仍有既有解构 props 告警。

未完成：子 Agent/嵌套调用投影与专用工具卡；消息编辑/删除/修订/分叉；待发卡片立即发送优先调度；历史分页、搜索定位及展开时的滚动锚定；附件图片预览和拖放。没有原版与 NSH 同状态逐像素比较，未调用付费模型，未实测 macOS/Windows 和中文输入法。本轮仅修改 deckwise-next，原 DeckWise 和 Rust 工具链保持只读。


## 第五轮深化（2026-11-08）

本轮核对原版 `MessageAttachmentImage`、`FileRefChip`、`useOpenChatFileRef`、消息附件 CSS 与 `fs-panel.ts`。附件从“纯文件名”接到真实读取和右侧工作面板，没有改变附件发送给模型的内容。

- 历史图片按原版最长边 220px 展示缩略图，文件标签与图片均可点击；附件在正文上方。草稿图片也有缩略图，预览、删除不会发送消息或清空草稿。原生解码失败、文件丢失或超限时退回可点击文件标签。
- 点击打开当前会话右侧文件预览标签，Chat 保持可见。图片使用原生 Image，文本使用只读 Editor；有加载、错误与重试状态。文件目标按会话保存，导航和旧响应不能把另一会话的内容盖到当前文件上。
- `/api/attachments/preview` 复用原 `fs-panel.ts` 的 realpath 路径约束、图片读取与大小上限。只开放当前工作区、当前会话 scratch，以及原版共享的内容寻址 attachments 池；后者按原版哈希引用解析，不宣称各会话拥有独立 blob 池。原 `fs/read` 和文本保存语义未改变。
- 引用与 MIME 不变时，输入文字和轮询不重新读取缩略图；组件离开时取消请求。没有为了附件预览新增浏览器组件或依赖。
- 修复待发附件回填缺少 path 的实际问题：Durable 保存的是消息 ref，退回 Composer 时转换为输入 path，保留 MIME 和其他元数据。真实 Host 验证文本与图片同时排队、退回编辑、预览、再次发送可完成；不是只验证附件名称恢复。
- PDF/Office 暂只显示文件信息和“尚未接入预览”，不为显示元信息把整份大文档读成 base64。大图沿用 5 MiB、文本沿用 512 KiB 的原预览限制；未知二进制和超限文件明确提示。此行为不等于 PDF/Office 已完整迁移。

验证：原生附件 **4/4**，覆盖历史缩略图与右侧预览、失败重试、跨会话迟到响应、草稿保留及删除后行绑定，并检查编辑文字不重复请求图片。输入区 **12/12**、队列 **4/4**、回复分组 **4/4**、页面 **4/4** 回归通过（原生合计 **28/28**）；后端/投影 **18/18**，包括真实 Host 文件选择与导入、原始文件内容读取、存储图片哈希引用、预览大小上限与会话 scratch 隔离。类型检查、业务模块构建和原生 UI 构建通过。

报告：`.tools/results/native-attachments.xml`、`attachment-composer.xml`、`attachment-queue.xml`、`attachment-turns.xml`、`attachment-pages.xml`、`attachment-backend.log`。原生截图 `native-attachment-image.png`、`native-attachment-text.png` 已目视检查。混排布局另以 `attachment-layout.xml` 1/1 复验，文件标签不再被同排图片撑高。GTK 的 HTTP 用模拟响应；后端测试读取真实隔离文件并运行已有业务内核，没有调用付费服务。原有组件 props 解构告警仍存在。

仍缺：PDF/Office 专用查看器、HTML 运行预览、附件粘贴/拖放/目录分支、引用链接解析，以及前几轮记录的消息修订、子 Agent 和历史定位。本轮只修改 deckwise-next；没有改原 DeckWise、Rust 工具链或用户课件数据，也未实测 macOS/Windows。


## 第六轮：原生退出与指定缺口

已确认 Linux WebKit 沙箱创建被 AppArmor 拒绝会触发原生宿主 SIGTRAP。增加沙箱预检和系统浏览器降级，不再在此条件下创建致崩的 WebView；没有关闭生产沙箱。已补 PDF/Office 分页预览和缩放、原生文件拖放、真实 Durable 消息修订与历史分页/定位。实现边界、复现证据和验证入口见 [原生退出修复与 Chat 补齐](native-crash-and-chat-completion.md)。第五轮及更早的“未迁移”描述为当时状态，以本轮为准。

### 附件粘贴对照补充

原版将剪贴板文件保存到会话临时目录，并在正文和自动生成的图片同时存在时优先保留可编辑正文。NSH 输入框现接收粘贴事件：截图等文件字节经 Host 保存为该会话附件；文件管理器复制的本地文件复用既有导入流程；粘贴期间禁止发送。现有草稿保持不变，会话切换后异步结果写回原会话草稿。GTK 自动化分别覆盖截图、文件 URI 和正文加图片；Host 测试核对实际文件字节。尚未覆盖操作系统剪贴板人工操作、大段文本转附件、目录粘贴及所有平台；粘贴内容在原生文本输入框中的定位方式也尚未实现原版内联 chip。

原版大段文本规则已接入：默认超过 600 个 Unicode 字符保存为会话文本附件，设置页可修改为 1–1000000；较短文本按当前选区插入并统一换行。附件保存失败时保留原草稿。GTK 附件回归 12 项通过，Host 设置读写与附件保存通过。当前附件以输入框上方的独立 chip 表示；首页粘贴时建会话会切换视图，带选区的替换语义仍需与原版内联 chip 对齐；系统真实剪贴板和其他平台尚未人工验收。

首页粘贴选区补充：文件保存成功后，在草稿进入新会话前替换原选区；保存期间用户修改草稿时保留新文字。会话内粘贴也将选区归属于发起粘贴的会话，切换会话后异步返回不影响当前会话。GTK 自动化覆盖首页新建会话、延迟保存期间编辑和会话切换；附件仍是输入框上方 chip，尚未实现原版行内定位。

文件夹拖放补充：按原版提供“作为项目打开 / 仅引用路径 / 关闭”，混合拖放时文件照常导入，文件夹选择在首页建立会话后保留。引用路径按原版使用 `@目录/`，含空格时加引号；作为项目打开只允许 deckwise-next 内的目录副本。GTK 自动化覆盖文件夹、混合拖放和项目切换后的新会话路径；真实 Host 测试覆盖文件分类、重复打开和拒绝项目外路径。目录剪贴板粘贴、跨平台实际拖放和原版行内 chip 仍待对齐。

文件夹剪贴板与会话归属补充：本地文件 URI 粘贴先分类，文件夹与拖放一样提供选择，文件与文件夹混合时只导入文件。待选文件夹按会话隔离；首页混合操作创建会话后转交新会话。GTK 测试覆盖上述路径和会话切换；真实 Host + GTK 回归再次通过 PPTX 拖放导入、文档预览、历史定位与修订。真实操作系统剪贴板和其他平台仍需实测。

`@` 文件补全补充：直接复制原版触发、路径格式与模糊匹配代码，并导出原版项目文件索引；菜单支持鼠标、方向键、Tab/Enter 和 Escape，目录可继续补全。Host 限定独立项目路径并核对会话归属。GTK 与真实 Host 测试覆盖项目索引、模糊命中、路径插入、目录续选及确认不发送。当前以原版 `@路径` 文本交给 Agent，尚未验证真实模型一定读取引用文件；原版文件引用 chip、`/` 命令和 Skill 补全仍未对齐，中文输入法及其他平台未实测。

`/` Skill 补全补充：从 Host 获取当前项目启用的 Skill，复用原版触发、模糊匹配与插入格式；支持中间文本中的 Skill 引用、键盘确认和 Escape。Host 校验会话与项目一致。GTK 测试覆盖选取和菜单关闭；真实 Host 测试覆盖项目隔离、Durable 收到 `/skill-id` 原文及 Skill 工具读取。模型为 faux，未验证真实模型是否按提示调用工具。原版内置命令、模板、插件和扩展命令及内联 chip 尚未接入此菜单。

内置 `/compact` 命令补充：首个 token 的菜单提供压缩命令，提交时调用当前会话的 Durable 压缩接口而不发送聊天消息；无会话、运行中及请求失败保留草稿。GTK 测试覆盖这些交互。后续已根据任务 ID 跟踪成功、无需压缩或失败，也覆盖切换会话时的迟到回执；尚未用真实模型验证压缩结果。其他原版内置、模板及插件命令尚未迁移。

后续输入栏窄宽度验证：按原版输入栏容器断点收起模型名称、思考级别和用量百分比，保留可操作的图标；较宽时恢复文字。GTK 测试在同一窗口内实际拖宽、拖窄及关闭工作面板，确认百分比随宽度变化、模型菜单仍可打开。固定宽度截图为 `.tools/results/context-narrow.png`；未覆盖其他平台和真实窗口手动操作。

队列补充：Durable steering 以“转向中”区分于原版被提升的“即将发送”，避免误称已执行优先调度。“立即发送”仍未接入：原版先提升队列，等待当前助手及工具轮次结束后停止并发送；Durable 的 `Conversation.abort()` 会撤回队列，不能直接替代。需先实现保留队列的轮次边界停止，再接入提升和重启恢复。

后续状态核对：上述“立即发送未接入”是旧状态。当前队列卡片已提供该操作，后端提升选中消息并在停止当前生成后保留其他排队消息。真实 Host、SQLite 和 faux 模型的专项测试验证了工具执行期间提升及发送顺序；这不代表真实模型、重启恢复和所有并发场景均已完成验收。
