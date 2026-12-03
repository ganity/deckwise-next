# DeckWise Next

独立的 **NSH 原生桌面界面 + Pi Durable Agent + WiseOffice** 集成项目。业务源码、工具和数据位于本目录，Host Core 和课件编译器可以在本地重新构建。

已迁移原页面目录的 45 个页面/弹窗入口，并接入真实业务内核。已跑通真实模型读取真实课件、原生 Chat 操作 Office、PPTX/教学数据配对保存、Quiz 编译、TTS 归档绑定、Skills/MCP/子 Agent 和会话恢复。已接入本地课堂播放及培训平台同步和发布。逐页状态和证据见 [迁移验收记录](docs/native-migration-status.md)。

## 课件分支迁移

本次使用 DeckWise 的 `feat/courseware-stage-aware-scene` 提交 `4cd3d2978`。从 Next 的复制基线 `e46d2870e` 比较共有 923 个文件变更，含文档、发布脚本和测试。与该分支的 v0.20.6 基线 `666f29371` 相比，74 个文件变更集中在视觉设定库、按页和 Quiz 选项引用图片，以及编辑器的 AI 图片生成。

| 功能 | Next 中的入口和接入方式 |
| --- | --- |
| 新建任务 | 顶部、项目侧栏、快捷键、全局搜索和首页示例共用任务表单。选择普通 PPT、场景、导入或故事优先后，需求留在当前任务的聊天草稿中。 |
| 视觉设定 | 在聊天输入框预览并插入设定库图片。正文页、封面和 Quiz 选项可按用途引用不同的会话图片。审批后保存请求和引用，重启后可继续。 |
| 课件与教学 | 幼儿园、小学共用可编辑 PPTX，按学段规划正文、Quiz 和口头互动。普通 PPT 支持从审阅后的 PPT Master 页面进入教学。编译后可补齐讲稿、音频、同步效果和要求的音乐或视频。 |
| 用户讲稿与教案 | PPTX 导入后在聊天中确认教学对象、区分教案与已有讲稿、查看已保存讲稿并开始完善课件。按原页码逐字绑定讲稿，保留明确要求的静默页。教案可预览映射并显示未匹配条目，已接受的 Quiz 或口头练习可插入独立页面。 |
| 内置 Skills | 普通课件启用 PPT Master，场景课件加载学段、学科、首图和分层流程，导入走原稿保留流程，已保存 PPTX 接续共用教学指南。每批最多续写五页讲稿。测验可按明确要求保存纯文字选项并保留题目语音。 |
| 成品审阅与续跑 | 可在聊天中确认普通 PPT 的 SVG 预览并导出，或按最新教学检查的页码、段落继续处理。动作会核对当前保存状态。已授权的流程可以恢复旧任务，继续查询原生成订单。 |
| 编辑器 AI | 在 PPT 编辑中用当前选中的图片生成、换图，或者制作和细调艺术字。逐页重做先核对原页与去文字预览，多页换风格从代表页候选选择范围。复合修改在教学侧栏按步显示回执。 |
| 课堂与交付 | 在 PPT 编辑器的教学流程中编辑题目和预览课堂。平台同步和发布分别执行，断线重试复用原操作。 |

Next 使用 NSH、Pi Durable 和应用内的新版 WiseOffice。业务逻辑通过本地 API 接入。Host Core、课件编译器及播放器从对应业务源码在 Next 中构建。逐字讲稿、教案证据和活动绑定随 Next 工作区保存。单独复制 PPTX 到新工作区时，这一套本地记录尚无完整的恢复路径。

### Skill 变更与加载

场景 Skill 的改动最大。相对 Next 的复制基线，`scene-courseware` 增加 135 行、删除 33 行，`ppt-edit` 增加 42 行、删除 7 行，`ppt-import` 增加 13 行、删除 4 行。主要变更已在 v0.20.6 的基线之前进入分支。

| Skill | Chat 使用时机 | Next 接入的规则 |
| --- | --- | --- |
| `scene-courseware` | 新场景课件 | 按学段和学科规划，首张母图审批后再逐页生成，保留源文字、可编辑图层和公式，Quiz 与口头练习独立成页。 |
| `ppt-import` | 新导入任务 | 保留原稿页序、版式及文字，读取已保存页面进入讲稿、教案和活动流程。 |
| `ppt-edit` | 已保存课件及导入教学 | 讲稿分批写入，每批最多五页；检查保存后的讲稿、语音、效果和测验；已有讲稿后限制助教插入或替换已审阅素材。 |
| `ppt-master` | 新普通课件 | 使用官方脚本和模板检查并预览可编辑页面，在用户要求后导出和采用 PPTX。 |

内置目录与 Chat 的 `Skill` 工具读取相同的本地资源。仅修复对象语义的流程使用当前原生教学页的视觉证据，保留已有讲解词、音频和效果。前三份指南的来源和本地哈希见 [来源清单](fixtures/skills/origin.json)。

入口与原版的剩余差异见 [桌面入口复查](docs/native-source-parity.md#桌面入口复查)。

本轮直接复用原设置搜索、三栏尺寸算法、字体规则、中文文案、95 个原图标和原主题色，并按原版重建任务弹窗、设置与扩展列表。实际原生截图、复制来源和测试见 [源码对齐记录](docs/native-source-parity.md)。

输入区纠错：加号选择附件，取消不建会话，发送支持附件和草稿保留，Sparkles 独立优化提示词并可撤销；不再把它们绑定为新任务或上下文压缩。候选 UI 调查见 [NSH Chat 复用调查](docs/nsh-chat-reuse.md)，继续以已复制的 DeckWise 为基准，Noop 仅作局部参考。

此前入口覆盖不代表交互一致。已根据实际点击反馈修正 Chat 与右侧工作面板的关系、会话草稿、设置返回、搜索弹窗及下拉框显示，规则和回归测试见 [交互结构修正](docs/native-interaction-corrections.md)。

深入对照补齐了原生模型双栏配置、真实服务商目录、Google 请求协议、文件树与 Markdown 预览，以及带风险/队列/超时的权限卡，见 [模型、文件与权限记录](docs/deep-replica-settings-files-permissions.md)。后续已接通普通 PPT 项目检查、原版 SVG 图形编辑器、离页保存保护及导出文件打开，见 [普通 PPT 预览复刻记录](docs/deep-replica-presentation.md)。普通 PPT 的内置技能、Host 脚本执行、审批取消及 Chat 两阶段生成/导出已继续接通，见 [普通 PPT 生成链路记录](docs/deep-replica-ordinary-generation.md)；真实远程模型内容质量、完整教学播放及全应用像素对照仍待验证。

构建、下载和发布桌面包见 [GitHub Actions 使用说明](docs/github-actions.md)。

## 启动

发行包内置 Bun 1.4.5、CPython 3.14.7 和 PPT Master 的 SVG 转 PPTX 依赖，生成普通 PPT 无需安装 Node.js、npm 或 Python。配音和视频检查使用随包分发的 `ffprobe`。macOS 打开对应架构的 DMG 后将应用拖入「应用程序」，Windows 运行安装 EXE 后从开始菜单启动，Linux 解压后运行 `DeckWise Next.sh`。各平台的产物和下载方式见 [GitHub Actions](docs/github-actions.md)。

运行 `npm run package:desktop` 时，默认使用 CI 检出的 `.courseware-inputs/desktop/apps/desktop/runtime/python/build-runtime.mjs` 为当前平台组装 Python。已有同平台参考构建的本地开发者，可将 `DECKWISE_PYTHON_RUNTIME_SOURCE` 设为该构建的 `apps/desktop/dist/runtime/current` 目录。打包会从解压后的发行包实际导出并导入一份 PPTX。

本地打包前运行 `bash scripts/ci/build-ffprobe.sh`，需要 C 编译器和 GNU Make。Windows 使用装有 `curl make mingw-w64-ucrt-x86_64-gcc xz` 的 MSYS2 UCRT64 环境。发行包的 `runtime/ffprobe` 目录附带对应的 FFmpeg 源码、构建脚本和 LGPL 2.1 许可证。

从源码开发和打包时使用 Node.js 24.14+ 安装依赖和生成构建产物。在 macOS 或 Windows 上准备开发环境时，运行 `npm ci`、`npm ci --prefix backend`、`npm run setup:nsh` 和 `npm run build:host-core`，安装与本机系统和架构匹配的依赖。编译 Host Core 需要 Rust，课件功能还需要随工作区准备的 WiseOffice 和业务资源。

Windows 内嵌编辑需要 WebView2 Runtime，Linux 内嵌编辑需要 GTK4 和 WebKitGTK。文件选择使用各系统的原生对话框，Linux 需要 zenity。从源码启动时，媒体检查使用 PATH 中的 `ffprobe`。PDF 文档预览需要 PATH 中的 Poppler，Office 文档预览还需要安装 LibreOffice。

```sh
cd /home/jhz/code/train/deckwise-next
npm run dev
```

启动本项目 Host（8795）与原生 UI（8792），退出时关闭自己启动的进程。也可分别运行 `npm start` 与 `npm run ui:linux`。开发入口使用根包锁定的 Bun。默认使用实际模型配置；确定性演示须显式设置 `DECKWISE_NEXT_MODEL_MODE=faux`。

桌面窗口首次打开为 **1200×800**，之后恢复上次保存的尺寸和位置。关闭主窗口会隐藏到后台，可从托盘重新打开。从菜单退出时会先处理编辑器中待保存的修改。模型弹层及对话区剩余差异见 [逐项核对](docs/chat-deep-parity.md)。

如果 8792 已被占用，可使用 `DECKWISE_NEXT_UI_PORT=8796 npm run dev` 启动到指定 UI 端口。

首次使用：创建项目 → 新建任务 → 选择模型。PPT 导入可使用独立复制的 `fixtures/real-courseware/source.pptx`（12 页）或 `fixtures/demo.pptx`（3 页）。任务中“8 页正文”不会扣除额外 Quiz 和互动页。

macOS 新环境默认使用 `~/Library/Application Support/DeckWise Next`，Windows 使用 `%LOCALAPPDATA%\DeckWise Next`。已有 `data/native/` 的工作区继续使用原目录，Linux 也默认使用该目录。可通过 `DECKWISE_NEXT_DATA_DIR` 指定数据目录。登录与模型密钥独立保存，托管模型可只读使用旧 DeckWise 的短期令牌。令牌失效时，在此应用扫码登录或提供 `DECKWISE_NEXT_API_KEY`。模型、媒体和线上业务可能使用账户额度。

启用 AppArmor 用户命名空间限制的 Linux 环境需要为当前 NSH 宿主路径安装专用规则。升级 NSH 后，按 [Linux 内嵌修复验收](docs/linux-webview-apparmor.md) 重新生成并加载规则，WiseOffice 才能继续使用内嵌 WebKit。

## 检查

```sh
npm run build:domain
npm run typecheck
npm test
npm run test:business
npm run verify:skills
xvfb-run -a npm run test:desktop -- --target linux
npm run verify:runtime
npm run verify:renderer-local
DECKWISE_TEST_UNSANDBOXED_WEBKIT=1 npm run verify:native-desktop
```

`test:business` 使用真实业务二进制/文件/SQLite；模型和付费媒体响应在相应测试中明确替换，不产生账户扣费。`verify:native-desktop` 使用真实 GTK/WebKit 和实际工具写入，但模型为确定性测试模型。真实模型与 Office 验证使用：

```sh
DECKWISE_NEXT_VERIFY_REAL_MODEL=1 npm run verify:native-business
```

结果保存在 `.tools/results/` 的每次独立运行目录。详细测试边界见验收记录。

WiseOffice 使用 DeckWise `4cd3d2978` 声明的发行版本 Document `57f7fbd4`。从配对源码构建、验证得到发行目录后，执行 `npm run stage:office -- <发行目录>` 将资源装入本应用。版本约束在 `resources/wiseoffice-source.json`。

## 目录

| 路径 | 用途 |
|---|---|
| `App.tsx`、`native/`、`NativeChat.tsx` | NSH 原生工作区、页面、弹窗与聊天 |
| `backend/server.mjs`、`agents.mjs` | 本地 HTTP 业务入口、独立 Pi Durable 会话与工具 |
| `backend/vendor/`、`domain-entry.ts` | 复制的原业务模块及明确适配；domain.mjs 为本地构建产物 |
| `office.mjs`、`office-host.js`、`backend/native-save.mjs` | WiseOffice 窄桥接、上下文绑定、配对提交 |
| `.tools/business/`、`.tools/nsh-v0.8.0/` | 当前机器已准备的预编译运行时 |
| `resources/wiseoffice/` | 应用内的 WiseOffice 静态资源和 MAIC 编辑器，启动时从本地目录加载 |
| `renderer/` | 原版 React 页面冻结快照，仅用于比对；不是应用界面 |
| `fixtures/` | 复制的课件与 Skills |
| `data/native/` | 独立项目、配置、会话、业务记录 |

`npm ci` 只安装根包依赖，不能替代当前本地业务运行时快照。桌面打包流程按目标系统归档运行时、原生二进制和业务资源。`npm run verify:runtime` 校验复制运行时、受限依赖链接和 Office 资源；不会更新来源。

`npm run verify:renderer-copy` 同时校验固定提交和 1171 个参考源码文件的副本。`npm run verify:renderer-local` 可单独校验副本。

原型阶段旧命令与旧截图说明保存在 [历史原型记录](docs/legacy-spike.md)，其中 8791 端口与旧模型开关不适用于当前业务入口。
