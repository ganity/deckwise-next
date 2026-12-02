# DeckWise 全量页面副本

源目录：`/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A`。只读复制工作目录中的实际文件，包括尚未提交的最新业务代码；不是从旧提交导出。源提交、文件清单、逐文件 SHA-256、依赖版本见 [origin.json](../renderer/origin.json)。本轮工作未编辑源工程或 Rust 工具链。

## 复制范围

`renderer/vendor/` 保留原相对路径，包含 1,119 个文件：

| 目录 | 内容 |
| --- | --- |
| `apps/desktop/src` | 全部 React 页面、组件、弹窗、Hooks、Store、CSS、图标、字体、图片及独立窗口入口 |
| `packages/shared/src` | 前端所用协议、模型、校验、课件规划和互动契约 |
| `packages/i18n/src` | 全部语言资源 |
| `packages/courseware-runtime/src` | 课件播放器、课堂预览、Quiz、互动页及其依赖源码 |
| `packages/courseware-runtime/assets` | 播放器使用的字体等资源及许可证 |
| `apps/desktop/index.html`、`courseware-player.html` | 原窗口与课件播放窗口 HTML 入口 |
| `apps/desktop/resources/plugins`、`resources/editor-host` | 内置浏览器、文件管理器插件资源，以及本地/在线 Office 宿主页面 |

另将原项目已经安装的 399 个前端依赖包复制到 `renderer/node_modules/`，809 个依赖链接均只指向本目录。没有共享原项目的 `node_modules`、运行 Electron、调用安装脚本或下载工具链。

## 可打开的原版页面

运行：

```sh
cd /home/jhz/code/train/deckwise-next
npm run ui:reference
```

打开 <http://127.0.0.1:8793/>，顶部下拉菜单提供 45 个入口；入口与挂载组件的完整对应关系在 [catalog.tsx](../renderer/catalog.tsx)。页面直接使用复制后的原组件和 CSS，适配代码全部位于 `vendor/` 外。

| 分组 | 入口 |
| --- | --- |
| 主界面 | 首页、对话和 Markdown、项目管理、Pull Requests、定时任务 |
| 设置 | 通用、AI 偏好与语音、快捷键、模型、导入、项目、账户、关于与更新 |
| 扩展 | 插件与市场、Skills、MCP、子 Agent、Skill 市场、MCP 市场 |
| 工作面板 | 文件浏览、课件规划审批、故事审批、变更审阅、团队课件、媒体画布、教学、课堂与 Quiz、PPT 编辑、SVG 编辑 |
| 弹窗 | 新建课件任务、新建项目、Provider 配置、Skill 编辑、MCP 编辑、子 Agent 编辑、搜索、项目编辑与删除、项目记忆与指令、对话重命名、版本说明、课件导入 |
| 独立窗口 | 微信扫码登录、插件启动器 |

规划样例保留“8 页正文＋单独的互动页”，故事样例展示审批界面；课堂样例包含一个 Quiz 和一个独立互动页，使用复制来的 MAIC schema 校验。样例与真实任务、账户及付费媒体完全隔离。

## 当前边界

**全部页面源码已复制；这不代表全部页面已经改写成 NSH 原生组件。** `npm run ui:linux` / `ui:web` 仍运行原来的 NSH Chat。`ui:reference` 是单独的 React 设计对照，不是新增的产品技术选型，也未替换 NSH 入口。

[bridge.ts](../renderer/bridge.ts) 提供本地隔离的页面样例数据。列表使用空数据；对话、规划、故事、课堂使用显式样例。会话配置只返回内存中的样例；Office 原生视图的几何通知在浏览器中返回 `ok: false, preview: true`，不冒充创建了编辑器。

未连接的业务请求返回 `PREVIEW_NOT_CONNECTED`：发送模型请求、实际扫码登录、磁盘访问、保存配置、扩展安装、媒体生成、审批提交、PPT/SVG 原生编辑和课件发布等仍需要后续迁移。PPT/SVG 页面会显示原组件的连接错误状态；教学下属面板需要真实课件上下文才可完整展开。NSH 原生版已经验证过的 WiseOffice / Pi Durable 链路不受这份对照预览影响。

内置插件 HTML、Office 宿主与独立播放器入口也已完整复制，但它们依赖专用宿主桥，未作为独立业务窗口接入这 45 个预览入口。WiseOffice 供应商的帮助站点、营销页等不属于 DeckWise 应用页面；已有 WiseOffice 集成继续使用先前独立暂存的 SDK。

## 验证与复现

```sh
npm run verify:renderer-copy  # 对比全部源文件与副本，并检查依赖链接边界
npm run build:reference      # 独立前端生产构建
npm run test:reference       # 用构建产物遍历 45 个入口、截图及状态切换检查
npm run typecheck           # 原 NSH 项目类型检查
npm test                    # 原 Host 与持久工作流测试
```

浏览器验证检查渲染异常、空页面、弹窗实际打开、对话与审批样例关键内容、跨页状态重置，并阻止外部网络请求。另验证模型请求、项目删除和配置写入均不能穿过预览桥。它验证页面挂载与隔离边界，不代表每个业务交互或所有视觉细节都完成了验收。

截图和接口缺口清单：[report.json](../.tools/results/renderer/report.json)。截图在同目录；例如 [首页](../.tools/results/renderer/home.png)、[规划审批](../.tools/results/renderer/workflow.png)、[课堂编辑](../.tools/results/renderer/classroom.png)、[设置](../.tools/results/renderer/settings-general.png)。生产构建日志在 `.tools/results/reference-build.log`。

本次结果：45 个入口全部通过，无外部网络请求；NSH 类型检查通过，原 Host / 工作流测试 7 项通过。测试没有调用真实模型或付费媒体。

原工程后续有更新时执行 `python3 scripts/copy-renderer.py --refresh`；若副本被修改，脚本会拒绝覆盖。刷新后需要重新构建、验证。首次复制使用 `npm run copy:renderer`，已有副本时默认拒绝再次覆盖。


2026-11-08 后续对齐：依据工作区最新未提交源码刷新副本，1119 个文件通过 SHA-256 比对并完成生产构建。此副本仍是参考预览，产品页面和业务桥尚未完整切换。WiseOffice 最新资源包 3016 个文件已复制到 `.tools/wiseoffice-current` 并成为实际入口；真实 12 页课件读取、保存、重开和结构校验通过，记录 `.tools/results/office-current-roundtrip.log`。旧包保留在 `.tools/wiseoffice`。

2026-11-08 再次比较编辑器握手：`office.mjs` 的打开参数原先将所有 PPT 命名为 `deckwise-next-demo.pptx`，也未传原版默认的 `teachingOpen: true`；现改为实际源文件名和原版默认配置。真实 12 页课件读取、保存、重开及内容保留验证通过，日志 `.tools/results/office-original-open-params.log`。原版工具栏的教学流程开关、检查侧栏、故事侧栏及外观同步仍需逐项接入，此次不代表全部编辑器交互已对齐。

2026-11-08 PPT 工具栏续查：原版“教学流程”按钮依赖 `document:teaching-enable` 和 `createNativeTeachingHandler` 的双向教学桥，处理保存、课堂、TTS、媒体和上下文校验；现有宿主尚未接入整条桥，因此该按钮仍未迁移。原版处理器文件与当前源一致，但复制文件本身不等于已连接。已对齐保存状态：只有编辑器连接并就绪、可写且未保存中时可点保存；显示保存中和未保存状态。真实 12 页课件读取、保存、重开及内容保持通过（`.tools/results/office-save-state-parity.log`），类型检查通过。

教学桥后续：复用原版 `CoursewareTeachingCoordinator`、`createNativeTeachingHandler`、`CoursewareNativeMedia` 和 `CoursewarePortableMedia` 的导出已加入业务包；宿主接入带原会话绑定、32 个并发上限及重复请求保护的教学消息往返。当前没有配置完整业务处理器，因此不会发送 teaching-enable，界面功能仍未启用。消息隔离和错误返回测试 2 项通过；真实课件打开、保存、重开及内容校验回归通过（`.tools/results/teaching-transport-regression.log`）。仍需对接原版快照、会话、媒体与课堂依赖并完成全链路验收。

教学桥的保存快照适配层已实现（`backend/teaching-snapshot.mjs`）：准备时确认源文件和编辑器哈希一致并生成原版 revision，每次读取检查工作区、连接、未保存状态与源/版本哈希；创建期间切换连接时拒绝发布。`office.mjs` 暴露受限绑定、源哈希和等待保存方法。隔离测试覆盖源文件改变、脏状态、会话切换及创建期间切换；真实 12 页课件原有保存回归通过（`.tools/results/teaching-snapshot-regression.log`）。适配层尚未连接原版协调器，课堂、媒体、TTS 和教学 UI 仍需接通与验收。

2026-11-08 候选预览续接：对照原版候选审阅实现，新增候选编号审阅、拒绝和独立只读 WiseOffice 预览。预览复用原版审阅的会话/版本检查，加载时再次检查候选 SHA-256；拒绝、关闭面板或切换编辑器会关闭对应预览。当前预览通过系统浏览器打开，尚未迁移原版子窗口、候选采纳、效果对象绑定和样式审阅。`verify-native-checkpoint.mjs` 验证候选被修改后拒绝加载、恢复后只读打开和拒绝后关闭；真实 12 页课件原生回归验证入口及保存重开。候选测试文件是隔离夹具，不具备原版生成器的血缘证明。

2026-11-08 单页渐隐续接：复用原版候选生成器和 Host 血缘证据校验，Pi Durable 新增 `ppt_propose_page_fade`，生成过程固定当前编辑器、页面与教学版本，结果需用户审阅，不直接改源文件。真实 12 页课件第 2 页的 Chat 工具生成、血缘验证与拒绝通过，候选阶段源文件哈希不变；生成中取消的隔离测试通过。第一页没有可提取正文，原版页面文本接口返回 `COURSEWARE_INVALID`，该情况仍不支持。测试使用 faux 模型调度，未调用真实模型；候选采纳、对象绑定和事务恢复仍未迁移。

2026-11-08 候选采纳续接：普通项目新增原版候选采纳事务、对象效果绑定确认、编辑器冻结与重开。真实 12 页课件渐隐候选采纳、教学提交、重开与后续保存通过；另以实际 Host 和 PPTX 模拟采纳登记后及候选安装后中断，重开分别取消或提交事务，校验文件哈希。当前 Host 在采纳事务期间禁止便携项目附加，因此便携项目候选采纳明确禁用；效果对象绑定界面已接，但尚无带效果目标的真实候选端到端验收。中断测试模拟事务状态，并非进程强杀。

2026-11-08 Chat 候选入口续接：成功的 PPTX 工具回执可直接打开对应的 PPT 候选审阅；拒绝或采纳后本次应用运行中移除入口。回执只决定导航，审阅、预览和采纳仍由 Host 校验。原生窗口模拟测试覆盖入口跳转与拒绝，真实 12 页课件的 Pi Durable 生成、审阅、采纳和重开回归通过（faux 模型）。便携项目采纳仍受 Host 恢复绑定限制，暂未处理；应用重启后已处理回执可能重新显示，Host 会拒绝重复审阅。

2026-11-08 候选状态恢复：Chat 恢复历史时向真实 Host 查询候选状态，已拒绝或采纳的入口自动隐藏；超过 100 条时分批查询，Host 暂时不可用时重试。原生窗口测试覆盖恢复、101 条分批及失败重试；真实 Host 回归覆盖待审、拒绝、采纳状态。查询尚未返回时入口可能短暂显示，实际审阅和采纳仍由 Host 校验。便携项目采纳仍未接通。

便携项目差异核对：原版恢复过程先执行 `courseware.project.attach`，再提交或取消采纳；当前宿主中便携项目附加会触发未完成采纳事务的锁，不能安全照搬后直接取消限制。候选审阅界面现明确提示并禁用便携项目的采纳按钮，预览和拒绝保持可用。完整支持仍需要 Host 事务恢复绑定及真实便携课件的中断恢复验收。

2026-11-08 当前页讲解词：复用原版 `CoursewareCandidateCoordinator`，Pi Durable 增加 `ppt_propose_page_narration`，按当前编辑器页及保存版本生成并写入讲解词；原版版本、页面锁、模型变化和取消检查保留。操作会替换本页讲解词并清除旧语音，不生成新语音。真实 12 页课件的 Chat 工具调用、Host 写入、重开及课件保存通过（`.tools/results/page-narration-integration.log`）；模型调度和讲解词输出均使用测试夹具，未进行真实模型验收。页面切换后教学侧栏尚在打开期间请求会返回忙碌错误，需稍后重试。

讲解侧栏同步差异：实测 Chat 保存后原生教学侧栏不会自动更新，点击侧栏“刷新”可读取新讲解词（`.tools/results/page-narration-refresh.log`，真实 12 页课件、模型夹具）。工具回执提示检查草稿后刷新。原版桌面面板在没有未保存草稿等条件下自动刷新；当前内嵌 Office 桥尚无等效通知，不能视为完成对齐。

后续修正：原生教学面板现在识别 Chat 中成功保存的讲解回执并重新读取；编辑对话框打开时延后刷新。GTK 夹具验证保存回执、草稿窗口关闭后的刷新和教学操作（`.tools/results/teaching-auto-refresh.log`）。这是 Chat 回执驱动的同步；Office 内其他来源的修改和真实课件端到端自动刷新仍需验收。

再次验证：`DECKWISE_TEST_PAGE_NARRATION=1` 的对话调度仍使用当前配置的托管模型，只有讲解文本生成被替换成夹具。模型将真实课件第 2 页识别为 Quiz 并拒绝生成讲解，因而没有产生工具回执；这次没有证明真实回执驱动的自动刷新（`.tools/results/page-narration-receipt-current.log`）。该脚本包含真实模型调用，不应当作为无费用的确定性回归运行。

脚本现已强制此验证使用 faux 对话模型，显式指定其他模式会在启动服务器前报错。重新运行后，真实 12 页课件上的 Pi Durable 工具保存回执通过原生刷新回执解析，讲解写入、手动刷新 WiseOffice 侧栏及重开均通过（`.tools/results/page-narration-receipt-faux.log`）。这仍不证明 WiseOffice 内置侧栏自动刷新：该验证仍需点击其刷新按钮。

刷新并发修正：用并发本地 HTTP 夹具和 NSH 窗口复现了旧请求晚返回后覆盖新讲解（`.tools/results/teaching-race-before.log`）。面板现在只应用最新请求的结果，修复后的相同场景通过（`.tools/results/teaching-race-after.log`）。Office 快照没有公开单独刷新教学侧栏的桥接命令，重新初始化侧栏可能影响未保存草稿，尚不能据此实现自动刷新。

原生教学保存后刷新：讲解词或教学动作已保存但后续读取失败时，关闭编辑弹窗并明确提示需要刷新，避免把读取失败当作保存失败而重复提交；页面级编辑在刷新完成前不可用。GTK 回归覆盖失败后重试读取且只保存一次（`.tools/results/teaching-save-refresh.log`）。

原版 PPT 工具执行：补齐异步读取编辑器上下文后的取消和归属检查，防止已取消或切换会话的操作继续发送。隔离测试覆盖读取上下文期间取消；NSH + 沙箱 WebKit 用原版读取上下文、添加文字工具完成演示课件修改，并检查保存后的 PPTX 文本（`.tools/results/original-ppt-tool.log`）。真实 12 页课件候选生成、拒绝、采纳和重开回归通过（`.tools/results/ppt-dispatch-regression.log`）；模型调度为 faux，不能据此推断所有原版工具均已验收。

原版 PPT 工具的保存语义：移除新宿主给每次原版工具调用额外添加的直接保存，工具返回原版 `saved:false`。原版和新宿主的教学侧栏在读取教学时都可能调用 `ensureSaved`，因此侧栏活动仍可能独立触发保存。NSH 沙箱 WebKit 测试核对工具回执、手动保存和 PPTX 内容（`.tools/results/original-ppt-unsaved.log`）；旧的 `ppt_add_text` 兼容工具仍会直接保存。

直接渐隐续接：复用原版 `CoursewareNativeFadeCoordinator` 和 WiseOffice 的审查/执行协议，对当前保存源、页面映射、教学状态及编辑代次进行检查，取得一次性授权后才允许原生渐隐；普通编辑命令不能绕过此路径。真实 12 页课件通过 Pi Durable 读取上下文、直接设置第二页渐隐、保存并检查 PPTX XML（`.tools/results/direct-fade.log`），模型调度为 faux、编辑器为 Chromium 验证入口。NSH 沙箱 WebKit 的普通原版文字工具回归通过；直接渐隐尚未在 NSH 窗口和真实模型下单独验收。
