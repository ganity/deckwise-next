# DeckWise Next：NSH + WiseOffice + Pi Durable

独立集成验证项目，位置为 `/home/jhz/code/train/deckwise-next/`。本项目运行时不导入、修改或启动现有 DeckWise 工程；WiseOffice 资源和演示 PPT 均使用复制到本目录的独立快照。

**已验证原生 Linux 链路：NSH 聊天界面 → DeckWise 真实模型 → Pi Durable 工具 → WiseOffice 原生 SDK → 导出并保存 PPTX。** 使用 DeckWise 托管网关的 `deepseek-v4-1-flash` / Responses API，自然语言查页数、添加文字、保存后再次读取均已通过；XML 确认只添加一次。

最新一轮已复制并验证真实 12 页课件、生成真实图片和 TTS、加载原有 Skill，并验证审批、样页、版本、取消与中断恢复。见 [业务验证报告](docs/business-verification.md)和 [12 页预览总览](.tools/results/real-courseware-contact-sheet.jpg)。此前结果见 [真实模型验证](docs/real-model-verification.md)、[业务迁移难点](docs/deckwise-migration-hard-parts.md)和[基础集成报告](docs/integration-verification.md)。

Chat 原生界面按 DeckWise 的首页、会话侧栏、对话流和底部输入区结构复刻。见[首页](.tools/results/chat-pages-home.png)、[对话](.tools/results/chat-pages-conversation.png)和[手机宽度暗色模式](.tools/results/chat-pages-mobile-dark.png)。

## 全量原版页面副本

`renderer/vendor/` 保存 `courseware-par-A` 的完整前端源码、CSS、字体、图标、翻译及课件播放器资源，逐文件 SHA-256 记录在 [origin.json](renderer/origin.json)。复制目录与依赖均独立保存在本项目，不链接回原工程。

运行 `npm run ui:reference`，打开 <http://127.0.0.1:8793/>。顶部下拉菜单可切换全部主页面、设置子页、扩展、工作面板和主要弹窗，使用原版组件直接渲染。详见[复制范围和验证记录](docs/renderer-copy.md)。

这是用于核对原版设计的 **React 页面预览**；当前 NSH 原生聊天入口仍使用 `npm run ui:linux`。完整源码复制已完成，全量 NSH 原生改写及业务接口迁移尚未完成。预览桥仅提供隔离样例，不读取真实账户、API Key、项目文件，不执行模型、付费媒体、删除或发布操作；未连接的操作返回明确错误。

```sh
npm run verify:renderer-copy
npm run build:reference
npm run test:reference
```

## Chat 页面

当前 UI 沿用 DeckWise 的会话侧栏、居中消息流、底部多行输入框和右侧课件编辑器布局。对话仍连接现有本机 Host，支持流式回复、工具结果摘要和展开详情；断开发送后重试复用同一个请求 ID。窄窗口下可切换导航，打开编辑器后显示独立编辑区，关闭后回到对话。

首页文案、吉祥物、快速开始卡片、项目侧栏、46px 对话顶栏、工具回执和输入区根据 `courseware-par-A` 的组件与样式映射到 NSH。暂未接多会话管理、附件和完整工作流审批后端。

可查看[首页](.tools/results/chat-pages-home.png)、[对话界面](.tools/results/chat-pages-conversation.png)、[窄窗口深色界面](.tools/results/chat-pages-mobile-dark.png)和[真实 PPT 编辑界面](.tools/results/native-window.png)。

原生交互测试使用网络桩，不调用付费模型；需 Linux 图形会话，服务器上可使用 Xvfb：

```sh
npm run test:chat
# 无显示器时
xvfb-run -a npm run test:chat
```

DeckCraft + Goose + NSH 的替代路线见[可行性评估](docs/deckcraft-goose-nsh-feasibility.md)。该组合目前只做过源码调研，未替换当前引擎。

## 运行

需要 Node.js 24.14+。原生 Linux 还需要 GTK 4.14+、WebKitGTK 6.0 运行库；本次机器已具备，无需安装开发包。

依赖和 NSH CLI 在本项目内安装，纯 TSX 应用不需要安装或切换 Rust 工具链：

```sh
cd /home/jhz/code/train/deckwise-next
npm ci --ignore-scripts --no-audit --no-fund
npm run setup:nsh
```

NSH 下载脚本固定 0.4.0，校验官方 SHA256 后解压到 `.tools/nsh/`；不会执行上游安装脚本、Cargo 或 Rustup。当前工作区已准备好 CLI 和 Office 资源，可直接启动。

首次准备 Office 快照时，指定现有的已构建资源和演示夹具，只读取来源：

```sh
npm run stage:office -- \
  /home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/resources/wiseoffice \
  /home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/packages/courseware-runtime/tests/fixtures/office-lineage-b7/source.pptx
```

已有独立 Office 快照时会保留它，来源的新构建不会自动覆盖当前验证版本。快照信息记录在 `.tools/office-origin.json`。

为界面预览使用隔离的本地会话库启动服务，再在另一个终端启动原生界面：

```sh
DECKWISE_SPIKE_DB=data/chat-preview/conversation.sqlite npm start
```

```sh
npm run ui:linux
```

点击“打开演示PPT”，等待“编辑器就绪”。目前的集成演示支持两个明确命令：

- `读取PPT`
- `添加文字：你要添加的内容`

第二个命令在当前页添加原生文本框，并导出保存为本项目 `data/edited.pptx`。原始 `fixtures/demo.pptx` 不修改。服务重启后重新打开编辑器，会加载已保存的副本；聊天历史存于 `data/conversation.sqlite`。

`npm start` 默认使用模拟模型，以便不调用收费服务。此前的“8 页正文”模拟工作流仍用于持久化回归检查；真实 PPT 集成样例是独立的三页测试文件。

## 使用 DeckWise 真实模型

```sh
DECKWISE_NEXT_MODEL_MODE=managed npm start
```

界面仍用 `npm run ui:linux` 启动，顶部显示真实模型名。可以自然语言请求“请读取课件并告诉我有几页”“请在当前页添加文字……并保存”。当前工具提供读取、添加文本框和保存，不代表支持任意编辑命令。

默认只读使用 DeckWise 已发布在 `~/.ppt-master/.env` 专用托管块中的短期 access token；聊天模型和协议与最新业务代码、最近会话保持一致，不使用该文件的图像模型。原型不会刷新登录、修改凭据文件或复制 token 到数据库、文档和日志。token 过期时需要在 DeckWise 中重新登录，或通过进程环境提供 `DECKWISE_NEXT_API_KEY`。

真实模型会调用托管网关，可能产生实际费用；代码中的零费率仅为 SDK 占位，费用未知。单轮最多 6 个模型回合、单次输出最多 2048 token，生成失败最多重试一次，SDK 内层不重试。服务默认使用独立的 `data/managed/conversation.sqlite` 与 `data/managed/edited.pptx`。通过 `DECKWISE_NEXT_MODEL_ID` 改模型时，也应使用 `DECKWISE_SPIKE_DB` 指定另一数据库；已有会话不自动换模型。

## 真实课件与关键流程

使用复制好的真实课件和 Skill 启动独立会话：

```sh
DECKWISE_NEXT_MODEL_MODE=managed DECKWISE_NEXT_SKILLS=1 \
DECKWISE_NEXT_PPTX=fixtures/real-courseware/source.pptx \
DECKWISE_SPIKE_DB=data/real-courseware/conversation.sqlite npm start
```

已有数据库会保留创建时的 extension 选择；启用 Skill 时请使用新的独立数据库。真实课件支持读取和原样保存；当前页满版时，自动添加文本框会被 SDK 拒绝。保存工具为 `ppt_save`。

```sh
DECKWISE_NEXT_PPTX=fixtures/real-courseware/source.pptx \
DECKWISE_NEXT_MODEL_MODE=managed DECKWISE_TEST_UNSANDBOXED_WEBKIT=1 npm run verify:native
npm run verify:courseware-reopen
node scripts/verify-skills.mjs
npm run verify:media
npm run verify:business-core
```

`verify:courseware-reopen` 使用上一步原生报告中的独立导出文件，重新打开并渲染 12 页。`verify:media` 会各生成一次真实图片和 TTS，报价预留上限合计 18 积分；本次回执结算合计 3 积分，重复运行会产生新的请求。`scripts/verify-skills.mjs` 使用真实聊天模型读取原型的 Skill；`verify:business-core` 仅运行已经复制的测试二进制，不执行编译或安装命令。

`npm test` 包含 7 项离线流程/恢复检查，不调用真实付费服务。真实媒体产物目前只归档到项目内，没有绑定真实课件的教学动作；完整业务仍需按报告逐步接通。

## 本机 WebKit 沙箱限制

本机 Ubuntu 默认策略拒绝 WebKit 创建用户命名空间，正常沙箱启动会失败。本轮原生集成验证仅在隔离的本地测试进程中使用 `WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1`，未更改系统配置或应用默认值。

自动验证可显式使用：

```sh
DECKWISE_TEST_UNSANDBOXED_WEBKIT=1 npm run verify:native
DECKWISE_NEXT_MODEL_MODE=managed DECKWISE_TEST_UNSANDBOXED_WEBKIT=1 npm run verify:native
```

若只试运行本项目的可信演示文件，同一开关也可显式传给界面进程：

```sh
WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 npm run ui:linux
```

这不是生产配置。交付 Linux 应用前需要解决正常沙箱下的打包和启动问题。

## 验证命令

```sh
npm test
npm run check:host
npm run typecheck
npm run build:ui
npm run verify:office
DECKWISE_TEST_UNSANDBOXED_WEBKIT=1 npm run verify:native
```

- `verify:office` 使用本机 Chrome 验证真实 Office SDK、PPTX 保存、重启回读、重复请求和中断编辑。默认 Chrome 路径为 `/usr/bin/google-chrome`，可用 `CHROME_BIN` 指定。
- `verify:native` 使用本机 Xvfb 和真实 NSH GTK 窗口，操作聊天输入和按钮，再检查导出 PPTX 的 XML。运行前须释放 `8791` 端口；脚本不会停止其他进程。
- `managed` 模式默认选择 `RealModel.test.tsx`，使用自然语言和真实模型，额外检查模型确实选择工具、只调用一次写入、保存后再读取。结果为 `.tools/results/real-model-integration.json`。指定真实课件夹具时选择 `RealCourseware.test.tsx`，结果为 `.tools/results/real-courseware-integration.json`。
- 两种集成验证均使用 `.tools/results/` 下各自独立的数据库和导出文件，结束时关闭自己启动的进程。
- 结果分别为 `.tools/results/office-integration.json`、`.tools/results/native-integration.json`；日志和生成文件保留在各次运行目录。

`npm run ui:web` 保留为 Web 目标试运行入口。本轮正式 UI 集成结果来自原生 Linux 窗口；没有据此宣称 NSH Web、Windows 或 macOS 已通过同等验证。

## 文件和边界

| 文件 | 职责 |
|---|---|
| `App.tsx` | NSH 聊天、导航与按需加载的 Office WebView |
| `ChatMessage.tsx` | 用户消息、Markdown 回复和可展开的工具结果 |
| `host.mjs` | Pi Durable、SQLite、工具注册和回环 HTTP 服务 |
| `model.mjs` | 真实 Responses 模型、只读凭据解析和默认模拟模型 |
| `office.mjs` | 编辑器会话绑定、上下文核对、命令收发、原子保存及保存确认 |
| `office-host.js` | 将 Office 模块的窄 Host 接口接到本机服务，无 Electron IPC |
| `Native.test.tsx` | 在真实 NSH 窗口中完成聊天读写操作 |
| `RealModel.test.tsx` | 在原生窗口用自然语言驱动真实模型读写与回读 |
| `ChatPages.test.tsx` | 离线检查首页、聊天、重试和手机宽度导航 |
| `scripts/` | 项目内工具下载、Office 快照复制和可重复验证 |
| `fixtures/` | 只读演示 PPT 和来源说明 |

编辑操作使用 Pi Durable 的 `replay: "unsafe"`；未知结果的中断编辑不会自动重放。编辑器关闭或断线后，编辑工具会拒绝执行，需要重新打开并核对文件。这不等同于已经解决所有外部操作的恰好一次执行。

尚未完整迁移课件工作流、Quiz 答题与教学播放、媒体与教学动作的绑定、手机遥控和桌面打包；尚未进行资源占用对比。不能从功能验证推出内存更省。

## 工具链记录

前一轮误触发 Rustup 更新后，stable 恢复可用为 1.99.1，修改前的 stable 版本未知；1.95.0 和原有目录覆盖配置保留。本轮仅运行项目内预编译 NSH CLI，没有再执行 Cargo/Rustup 或调整用户级 Rust 配置。
