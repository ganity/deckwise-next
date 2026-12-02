# 直接对照 DeckWise 的原生迁移

2026-11-07。本轮只写入 `/home/jhz/code/train/deckwise-next`。来源为只读的 `deckwise-desktop-worktrees/courseware-par-A`；未运行或调整 Rust/Cargo/rustup，使用已有 NSH 二进制。

## 已复制并用于实际原生界面

| 原版来源 | 当前用途 |
|---|---|
| `settings-search.ts` | 原设置分组、标题、关键词搜索；设置导航直接调用原搜索函数 |
| `work-panel-resize.ts` | 原版 360px 初始右栏、450px Chat 底线、自动收起左栏、重新展开左栏时的宽度让步；最大化保留左栏 |
| `fonts.ts`、`font-size.ts` | 原字体目录、系统字体合并、字号预设与缩放边界；字体和字号实际作用于 NSH Text/Input/TextView |
| 中文语言目录、ChatSurface 示例 | 原文案与首页三个示例；任务弹窗和设置标题引用原目录 |
| 原版四个 WOFF2、OFL 许可、两个 mascot GIF | 原生字体注册、主题对应的首页形象资源 |
| 原版 `icons.tsx` 的 95 个 Lucide 定义 | 用同版 Lucide 生成明暗两套 SVG，原生 Image 绘制；保留 1.75 描边和字号缩放 |
| 原版 tokens.css | 通过浏览器求值解析 color-mix 与透明叠色，生成 NSH 主题；文字大小从原 token 提取 |
| AgentCapabilityLayout 的纯函数 | 原项目显示名、忽略大小写的多字段搜索 |

复制入口：`scripts/copy-native-foundation.mjs`。`native/origin/manifest.json` 记录 27 个来源的 SHA256，以及 220 个本地输出的 SHA256。`--verify` 只读检查来源与复制结果；重新复制须去掉该参数。`native/origin/api.ts` 是本地系统字体适配器，调用新的 `/api/fonts`，没有修改原字体帮助函数。

另外刷新了 `renderer/vendor` 中 10 个已变化的来源文件（教学时间轴预览及翻译）；1118 个文件现在与来源匹配。该目录只作为原版对照，不属于实际原生界面。

## 已按原版结构移植的交互

- **主页与导航**：275px 左栏、课件分组、排序、新项目、项目内新任务、任务列表“显示更多”、顶部新任务/搜索；首页改回原形象、标题、状态点和三张主题卡片。保留当前项目管理、定时任务等业务入口。
- **新建课件任务**：独立弹窗替代通用长表单；普通 PPT 为默认类型，场景和导入为独立选项；创作方式、需求草稿、学段/年级/学科、自定义学科、幼儿英语条件下的全英文教学、更多教学信息、场景画风，以及项目与模型设置。创建后把需求留在 Chat 草稿，用户确认后发送。普通 PPT 也支持故事优先；修正了后端仅允许场景任务故事优先的错误。
- **正文额度**：显式 8 页正文独立存储；Quiz 和互动另外增加。保留原需求文本，不因创建任务自动提交模型。
- **设置**：按原版偏好/智能体/工作区/系统分组；搜索支持原关键词。常规页改为外观、语言、字体和字号；发送方式、默认模式和权限归入 AI。行卡片、间距、标题与原字号一致。
- **扩展**：Skills/MCP 改为原版全部/全局/项目分段筛选、计数、搜索、项目选择、分组行、作用域徽标、开关与更多菜单；搜索包含描述。读取、编辑、启停、删除、连接测试和移动带具体行的作用域，避免同 ID 的全局/项目扩展混淆。列表刷新保留已显示内容。
- **工作面板**：实际调用原版三栏布局函数；拖动连续调整宽度；最大化保留项目栏；再展开左栏时右栏让位。保留已有草稿、保存保护与唯一 Office 实例约束。

React DOM/CSS 不能直接由 NSH 原生控件执行。纯函数、文案和资源直接复制；结构、条件与事件依原代码移植。CSS 原文件保存在 `native/origin/styles/` 用于核对，实际绘制使用 NSH 布局与从原版生成的主题。

## 截图与验证

以下图片左侧为复制的原版 React 页面，右侧为实际 Linux NSH GTK 窗口。两侧为隔离夹具，项目名/扩展内容可能不同；原版对照工具栏已从图片移除，没有缩放掩盖尺寸差异。

- [首页对照](../.tools/results/parity-compare-home.png)
- [常规设置对照](../.tools/results/parity-compare-settings.png)
- [Skills 对照](../.tools/results/parity-compare-skills.png)
- [实际原生新建任务](../.tools/results/parity-native-task-dark.png)

`NativeParity.test.tsx` 4 项通过：原示例到任务草稿且无模型提交；条件教学字段和正文额度；设置搜索与实际原生字大小；扩展描述搜索与同 ID 的作用域隔离。报告：`.tools/results/native-parity.xml`。

`NativeInteraction.test.tsx` 7 项通过，包括草稿/面板独立、设置返回、搜索、模式切换、规划确认后继续、离页保存保护、右键目标，以及新增的最大化保留左栏和拖宽后重新展开左栏。报告：`.tools/results/parity-interaction.xml`。

`NativeDesktop.test.tsx` 4 项通过；业务内核 9 项通过（含普通 PPT 故事优先）；原版对照 45 项通过且无外网请求；类型检查通过。原生 GTK/WebKit/Office 保存集成 1 项通过：`.tools/results/native-desktop-business-SboggR/report.json`。NSH UI 构建通过（198 资源）。

复核：

```sh
node scripts/copy-native-foundation.mjs --verify
python3 scripts/copy-renderer.py --verify
npm run typecheck
xvfb-run -a -s '-screen 0 1600x1100x24' node scripts/nsh.mjs test NativeParity.test.tsx --target linux
xvfb-run -a -s '-screen 0 1600x1100x24' node scripts/nsh.mjs test NativeInteraction.test.tsx --target linux
python3 scripts/compare-native-screenshots.py
```

GTK 测试和 NSH 构建应顺序运行，避免共享生成目录冲突。截图合成需要本机已有 Pillow；不参与应用运行。

## 仍与原版有差异

页面目录已迁移并不代表整个应用完全一致。原版完整的 Chat 消息类型/卡片、逐页教学与课堂编排 UI、媒体画布所有操作、专业文件预览、插件编辑面板与市场详情、代理/关闭窗口行为仍要逐项验证。下面输入区的历史记录只描述 2026-11-07 状态，当前复核及余项以文档末尾的 2026-11-24 表格为准。

系统字体枚举已在 Linux 接入，其他平台使用内置字体目录。任务宽度与排序已保存到 Host，部分窗口状态仍随本次运行结束。课堂播放和固定版本的本地验收见下文，团队云端与跨平台安装按 [迁移验收记录](native-migration-status.md) 跟踪。

后续补充：任务排序已保存到独立 Host 数据目录；Host 重启后实际 NSH 窗口按保存的名称顺序显示任务，验证使用与最近更新相反的创建顺序（`.tools/results/sort-restart-native.log`）。宽度及其他 UI 状态的持久化仍需对齐；该验证通过接口设置排序，未覆盖系统菜单选择操作。

工作面板宽度现于拖动结束以及重新展开导航调整宽度时保存，Host 重启后通过启动数据恢复。原生窗口测试覆盖拖动触发保存，Host 测试覆盖重启读取和非法值拒绝（`.tools/results/width-persist-interaction.log`）。隔离 Host 和 NSH 窗口重启后截图测量通过：保存宽度 560 像素，重启前后分隔条位置一致（`.tools/results/width-restart-native.log`）；该验证覆盖 Linux 当前显示环境。

本轮模型/付费媒体服务未再次线上调用。原生 Office 验收在隔离测试进程显式关闭 WebKit 沙箱；默认沙箱受本机 AppArmor 限制，未修改系统策略或应用默认值。

## 输入区纠错（2026-11-07）

之前的首页加号被错误接到“新建任务”；Sparkles 也被误接到上下文压缩。本轮依据原 `ComposerToolbar`、附件/提交 hooks 和 session-coordination 修正：

- 首页和会话共用 `native/Composer.tsx`：加号选择附件；取消不创建会话；选中文件后才创建普通会话并复制附件；不自动发送、不打开课件需求弹窗。
- 移除输入栏自行添加的导入课件、目录管理及模式按钮，恢复联网搜索、模型、提示词优化和发送/停止职责。显式新建课件任务入口仍使用 TaskDialog。
- 发送支持只有附件，失败保留草稿；附件具有会话归属与一次性选择令牌，沿用原导入与路径校验模块。PDF/DOC/PPT 走现有文档解析，视觉模型接收图片块。
- 提示词优化独立完成调用，可撤销；不会执行 compact 或提交聊天，编辑后不会被旧优化结果覆盖。
- 网络搜索只给支持的 wire API 添加 hosted tool，不删除 PPT 工具。当前未迁移原版针对部分官方 chat_completions 端点自动改路由的全部行为，也未验收真实服务商搜索结果/引用展示。

系统通用文件选择器已接 Linux 已安装的 zenity。当前 Chat 包含粘贴/拖拽附件、模型/思考菜单、附件预览、视觉设定和搜索开关。macOS/Windows 文件选择器以及跨平台安装仍未验收。

本轮验证结果：

- `NativeComposer.test.tsx` 7 项通过（包含发送期间继续输入的草稿保留）；报告 `.tools/results/composer-native.xml`。修改前取消附件的回归确实失败，证据 `.tools/results/composer-before.xml`。
- `NativeInteraction.test.tsx` 7 项、`NativeDesktop.test.tsx` 4 项通过；报告分别为 `.tools/results/composer-interaction.xml`、`composer-desktop.xml`。
- `npm run test:business` 13 项通过；新增 4 项附件/模型传输测试，覆盖令牌、路径边界、图片与文档输入、空文本附件发送、重复提交及真实 HTTP payload 的搜索工具开关。
- 真实 GTK 系统文件选择：`.tools/results/composer-picker-final.log`。在隔离 Xvfb/DBus 中实际选择一个文件，返回路径与所选文件一致。
- 原生 GTK + WebKit WiseOffice + Pi Durable 工具执行、修改、保存与重开通过：`.tools/results/native-desktop-business-rkD3GE/report.json`。模型为显式 faux，实际 Office/文件/业务内核均运行；WebKit 沙箱仅在这个测试进程中关闭。
- 真实 12 页 PPTX 的解析、Office 打开与配对保存、Pi Durable 调用实际 PPT 读取工具通过：`.tools/results/native-end-to-end-v469bY/report.json`。没有调用付费图片/TTS/真实 LLM。
- 最终 `npm run typecheck` 和 `npm run build:ui` 通过。NSH 仍提示其他既有组件的 props 解构警告，本轮没有将这些警告当作已经解决。

候选界面调查见 `nsh-chat-reuse.md`。根据功能覆盖和用户反馈，不用 Noop 替换已经复制的 DeckWise；仅保留局部组件参考。当前修复和测试不构成全页面、全平台等价迁移验收。

## 桌面入口复查

对照 `deckwise-desktop` 的 `feat/courseware-stage-aware-scene`（`4cd3d2978`），从顶部、侧栏、搜索、首页和聊天实际走到下一步。

| 原版入口或流程 | Next 复查结果 |
| --- | --- |
| `CoursewareTaskDialog`、顶部、侧栏、快捷键、首页模板 | 统一打开课件任务表单。只有确认才创建任务，需求仍需在聊天发送。没有活动工作区时显式选择项目，首次创建项目后接着打开表单。 |
| 项目行的 `…`、`SearchDialog` | 项目行有可见菜单。全局搜索支持最近任务按日期分组、标题和消息内容、页面、设置、内置与项目插件命令，以及方向键选择。设置结果打开相应页签。 |
| `CoursewareImportStart` | 聊天选择 PPTX 后进入教学起步卡。可选教学对象和材料用途、查看已保存讲解、编辑 PPT、确认完善。导入失败后可以在同一任务换文件，解析与配套教学保存成功后才切换课件。 |
| `CoursewareChatContinue` | 导出前检查 SVG 预览和未保存修改，继续修复前核对源文件和教学版本。最新一轮模型中断或工具参数错误提供对应的继续动作。 |
| `CoursewareDeliveryActions`、课堂语音与选项配图 | PPT 编辑工作区提供同步与发布。转换警告需确认，云端版本变化时重新确认。 |
| `ProjectCreateDialog`、首次使用清单 | 支持空项目、现有文件夹、多文件夹及主文件夹、Git 克隆。首次使用清单从 Host 读取，可打开项目并聚焦输入区，关闭状态持久化。 |
| `PptEditorTab`、`CoursewareTeachingPanel` | 支持核对当前页的原图和去文字预览、图片锁、整页候选、代表页和批量范围审阅。Chat 可登记逐页复合修改清单并显示逐项结果。原生对象语义修复保留已有教学动作。 |

固定版本和互动课堂在实际浏览器中打开，互动课堂检查了正确和错误答案。团队分享和平台断线恢复使用测试服务。真实 12 页 PPTX 验证了导入、WiseOffice 渲染、教学侧栏和保存，也验证了代表页与两页批量候选和复合修改回执。Linux 原生入口测试通过 11 项，Skills 检查通过 12 项。设置结果目前打开相应页签，macOS 系统菜单、其他桌面平台和真实云端交付仍需独立验收。

## Chat、Skills 和课堂页复查

核对基准为 `feat/courseware-stage-aware-scene` 的 `4cd3d2978`。相对 `v0.20.6`，这一分支的主要业务增量是视觉设定库、Chat 参考图及其在普通 PPT、Scene、Quiz 配图和 WiseOffice 生图中的使用。三个教学 Skill 属于累计迁移范围，正文差异已和工具入口一起复查。

| 功能 | Next 当前行为 |
| --- | --- |
| Chat 输入区和新建任务 | 首页和会话内可以添加附件、从视觉设定库点击缩略图加入草稿、选择模型和思考等级、查看上下文、优化和撤销、发送或停止。联网搜索按当轮设置请求模型。首页模板和侧栏按钮打开任务表单。 |
| Plan、Goal 和澄清问题 | 规划和目标可以提交、退回、修订及批准执行。支持选项、自定义回答和跳过。用 `Read`、`Glob`、`Grep` 查阅项目。声明了安全动作的插件仍按动作和 Host 权限校验。Next 只在 Agent 模式启用 Bash。 |
| 内置 Skills | `ppt-edit`、`ppt-import`、`scene-courseware` 已同步分阶段操作。保留 Next 的工具参数、逐批讲解和失败恢复。保存后的整页重做、批量换风格、复合修改清单、增补讲解均接现有工具和审批入口。 |
| 视觉设定和 WiseOffice | 场景计划显示参考图名称。普通课件插图、场景原图和 Quiz 选项图按所选附件 ID 读取参考图。内嵌 WiseOffice 的 AI 图片操作绑定当前幻灯片和原订单。 |
| 课件内的 Quiz 与互动 | 可在 PPT 编辑器的教学流程中编辑和预览。 |

Linux 原生窗口通过 70 项回归，后端 Chat 与真实 PPTX 课堂改页通过 17 项回归，Skill 路径通过 13 项。同一套检查使用真实 Host 和本地 PPTX，模型与外部媒体用测试服务。

普通课件的 SVG 画布支持选中对象、编辑、批注、保存和翻页。项目文件树可直达相应幻灯片。PDF 和 Office 文件支持实际逐页渲染和页码跳转，SQL 文件可在工作面板查看文本。

## 创作方式与教学故事复查

2026-11-25 同时核对了提交 `4cd3d2978` 和 `deckwise-desktop-worktrees/courseware-stage-aware-scene` 的本地改动。两种创作方式的卡片和故事预览分页来自源工作树的本地改动。Next 已在原生窗口使用卡片，故事工作区和内嵌 WiseOffice 共用「故事内容」「教学设计」预览。教学对象或内容要求有变化时，需要更新故事再审批。正文页数和画风仍按 Host 规则在课件创作阶段处理。

已配置模型与当前选择的模型各有状态。模型不可用时，发送按钮提供原因提示，模型菜单仍可切换模型。扫码登录从设置的账户页进入。完成登录会从 Host 重新获取首页的模型可用状态。

源工作树还新增了教研组、成员搜索、团队课件命名、批量共享前的权限预览，以及在线编辑权限撤销时关闭窗口的流程。Next 的团队接口目前覆盖基础建项目、成员授权与撤销和固定版本播放，这些本地新增流程仍待移植。

## 本地功能补齐

- Chat 的音频附件可以转写到草稿。「设置 → 模型」可配置转写和语音合成，打开任务后可试听。真实 Host 和模拟服务验证了输入、返回和音频保存，Linux 窗口验证了转写结果保留在草稿中。
- 插件可使用独立面板与工作面板页签。测试验证了 HTML 和资源加载、Host 请求、项目归属、外观事件以及停用后面板关闭。`BrowserPreview` 可从当前会话打开项目内的 HTML 并在文件修改后刷新。`pi.browser` 的 Chromium CDP 工具与插件面板的系统拖放仍有差距。
- Linux、macOS 和 Windows 都有文件及目录选择器实现。macOS 增加应用菜单。Linux 已做原生回归，macOS 和 Windows 仅验证适配逻辑。
- 内嵌 WiseOffice 的 Quiz 保存使用与课堂一致的版本。真实 PPTX 验证了改题、上传配图、再次保存、重开及答错重试、答对后继续教学。出图与配音订单使用模拟服务验证。

## 入口、出现条件与工作区复验

基准为 `feat/courseware-stage-aware-scene` 的 `4cd3d2978` 和同一工作树未提交的故事预览、任务弹窗样式。原版截图由本地源码在隔离浏览器夹具中渲染，Next 使用实际 Linux GTK 测试窗口。

| 页面 | 源码复查后修正 |
| --- | --- |
| 首页和 Chat | 模型不可用的提示移至发送按钮。视觉设定库在尚未选择项目时也能浏览，选图加入会话时才需要项目。首页标题可选择已有项目，也可进入打开文件夹或克隆 Git 流程。快速开始样例显示在 Chat 输入区，创建后带入新任务。取消时 Next 保留原首页草稿。 |
| 新建任务 | 场景画风支持多行描述。自定义内容对应「按需求 / 自定义」预设。 |
| 教学故事 | 「故事内容」「教学设计」使用原生页签，只有故事正文滚动。确认和恢复动作留在底部。已确认的场景故事可从规划工作区展开查看。 |
| WiseOffice | 「检查」内提供图片素材、PPTX 候选和成功保存的讲解页回执。工具栏从当前已保存文档的教学响应读取音频和教学审核进度。普通课件通过检查并生成有效 PPTX 后，从概览自动打开编辑器。 |

任务表单的正文页数、项目选择和折叠的模型设置延续 Next 现有流程。参考原版使用浏览器，原生窗使用 GTK，两套截图采用独立样例。
