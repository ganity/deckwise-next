# NSH 原生迁移验收记录

更新：2026-11-07。所有修改位于 `/home/jhz/code/train/deckwise-next`，原 DeckWise 和 Rust 工具链未参与本轮写入或构建。

## 结论与范围

原版页面目录已建立 45 个页面/弹窗入口的对应实现。**这只是目录覆盖，不能作为交互迁移完成的依据。** 用户反馈和原生测试已证实旧版把会话工具错误地做成全屏页面，丢失 Chat 草稿，并遗漏下拉框显示。现已重建中间 Chat / 右侧工作面板、独立设置导航和搜索弹窗；逐项规则及失败证据见 [交互结构修正](native-interaction-corrections.md)。

应用主入口为 `App.tsx → native/Desktop.tsx`。WiseOffice 保留为工作面板内的 WebView 编辑模块。

已验证 Linux 原生页面与主要本地业务闭环。跨平台实机、完整课堂播放器和插件能力的验收范围见最后一节。

直接源码复用与最新原生截图见 [源码对齐记录](native-source-parity.md)，包含原字体/图标/配色、独立任务弹窗、设置与扩展页面、原版三栏宽度规则。

## 页面对应表

“本地业务”指实际 Host Core / Pi Durable / 文件系统，并非页面样例。需要外部账户的服务注明为“已接接口、未完成线上验收”。

| 原版入口 | NSH 实现与入口 | 业务接入及验收边界 |
|---|---|---|
| home | Desktop 首页 | 真实项目/任务入口、原版图片资源 |
| conversation | NativeChat + Composer | Pi Durable 流式对话、工具、权限、停止、模型切换、独立提示词优化、附件导入与搜索；通用选择器当前仅 Linux |
| projects | Desktop 项目页 | 本地多文件夹、Git 克隆、空项目、项目搜索/置顶/归档恢复和任务管理 |
| plugins | Extensions 插件 | 原插件 Node IPC 运行、启停和权限。预览编辑使用本机 Chromium 提供 CDP 工具 |
| skills | Extensions Skills | 全局和项目文档的导入、启停、编辑和移动。Agent 按有效作用域读取 |
| mcp | Extensions MCP | 全局/项目 stdio/HTTP 配置、环境变量、请求头、连接、真实工具 |
| subagents | Extensions 子 Agent | 配置与 Task 委托、工具白名单、durable 子会话和独立模型 |
| skill-market | Extensions Skill 市场 | 原版七个默认来源、来源管理、在线搜索、文档读取和安装 |
| mcp-market | Extensions MCP 市场 | 原精选目录、在线搜索、模板参数解析与安装 |
| pulls | Workbench Pull Requests | 项目中实际 `gh pr list`；需要已安装并登录 gh |
| scheduled | Workbench 定时任务 | 原 Host 计划、手动/定时执行、运行记录、Pi Durable 恢复 |
| settings-general | Settings 通用 | 外观、字体、字号、网络代理和窗口关闭行为；语言切换尚未完成界面翻译 |
| settings-ai | Settings AI 偏好 | 命令 Shell、链接打开方式、语音、发送方式、默认模式/权限和上下文配置 |
| settings-shortcuts | Settings 快捷键 | 可直接按组合键录制，也支持文本录入、禁用、恢复默认和冲突校验 |
| settings-agent | Settings 模型 | 真实 Provider、独立密钥、默认模型、上下文/输出上限、图片能力 |
| settings-import | Settings 导入 | PPTX、Pi/Codex/Claude Code/OpenCode 历史文件；历史工具只保留为数据 |
| settings-projects | Settings 项目设置 | 真实项目管理入口与存储位置 |
| settings-account | Settings 账户 | 显示头像、姓名、学校、角色及版本；支持二维码登录和退出 |
| settings-about | Settings 关于 | 当前版本、日志目录、更新检查和业务内核诊断 |
| files | Workbench 文件 | 实际项目浏览、文本/图片、新建与保存、内容哈希冲突检查、离页保存保护 |
| workflow | Workbench 课件规划 + SceneAssets | 原工作流、正文额度、规划 SHA 审批、样张/页面图片生命周期 |
| story | Workbench 故事方案 | 原方案与 revision/SHA 审批 |
| review | Workbench 变更审阅 | 实际 Git diff；项目须为 Git 仓库 |
| team-directory | 左栏教学团队 / 团队管理 | 课件按团队分组，支持创建、邀请预览与加入、成员角色、所有权移交和归档 |
| team | Workbench 团队课件 | 平台项目、独立协作者权限、共享与正式发布的固定课堂播放；归属前显示授权和将被撤销的协作者 |
| team-online | 在线课件 | 以平台授予的编辑或只读权限打开 WiseOffice。可从左栏独立打开，无需新建本地任务 |
| canvas | Canvas 媒体画布 | 原生网格/节点/拖动、草稿 CAS、图片/音乐报价/订单/归档、音乐采用教学页 |
| teaching | Teaching 教学 | 讲解生成/审阅/历史、动作写入、锁定、确认、TTS 归档绑定；音乐/视频槽通过 Chat 原工作流 |
| ppt | 右侧课件工作区的唯一 PPT 编辑实例 | 真实 WiseOffice、有限 SDK 工具、PPTX 与教学数据配对提交、离页保存 |
| svg | Workbench SVG 编辑 | 原生源码编辑器与已保存 SVG 图片预览 |
| new-task | Desktop 新建任务弹窗 | 实际会话/任务创建；正文 8 页独立于互动/Quiz |
| new-project | Desktop 新建项目弹窗 | 创建独立目录与 Host 项目 |
| provider-setup | Settings 服务商弹窗 | 真实 Provider 配置与密钥写入 |
| skill-editor | Extensions Skill 弹窗 | 真实 Skill 文档读写 |
| mcp-editor | Extensions MCP 弹窗 | 真实 MCP 配置读写 |
| subagent-editor | Extensions 子 Agent 弹窗 | 真实子 Agent 指令和工具白名单 |
| search | Search 原生全局搜索 | Host 全文索引、分页、打开匹配对话；Pi Durable 最终消息幂等同步索引 |
| project-edit | Desktop 编辑项目弹窗 | 原 project.group.update，支持通过系统选择器授权的外部项目目录 |
| project-delete | 原生确认弹窗 | 移除项目记录，未实施递归删除项目目录 |
| memory | Desktop 项目记忆弹窗 | 原记忆条目读写，后续 Agent 输入读取 |
| instructions | Desktop 项目指令弹窗 | 原项目指令读写，后续 Agent 输入读取 |
| rename | Desktop 重命名弹窗 | 原 session.rename |
| releases | Settings 版本说明弹窗 | 当前开发版本说明；无自动更新通道 |
| courseware-import | Workbench / Settings 导入弹窗 | 复制原文件、真实 PPTX worker 解析、不可变 revision 与项目绑定 |
| auth | Settings 原生账户区 | 原二维码认证业务；未复用 Electron 窗口 |
| launcher | PluginLauncher 原生启动器 | 真实插件命令；文件管理面板转原生文件页；其他 HTML 面板需适配 |

### 团队课件

从任务菜单或课件编辑区发起归属时，先保存 PPT 和讲解词。确认后，主进程先同步整课，再按已核对的名单授权，最后绑定本地任务。重试沿用同一远程项目。

在线课件读取与桌面版发行配置相同的 WiseOffice 服务地址，也可通过 `DECKWISE_DOCS_ONLINE_ENTRY_URL`、`DECKWISE_DOCS_API_URL` 和可选的 `DECKWISE_DOCS_PLUGIN_CONFIG_URL` 配置测试部署。Linux 内嵌浏览器沙箱不可用时可从课件弹窗打开系统浏览器。

当前迁移沿用 Next 的本机课件大小限制和固定课堂传输。原版大文件分片、在线源文件逐页审阅、所有者发布暂停恢复面板仍待迁移。

## 已验证的关键闭环

1. **真实模型与真实课件**：托管模型 deepseek-v4-1-flash 调用 PPT 工具读取复制的 12 页真实课件，识别 Quiz/互动；Office 导出重新打开，保留 69 个媒体文件及原文字、图片数量、动画结构。报告：`.tools/results/native-end-to-end-zDlp5D/report.json`。这是浏览器驱动的 Office 集成验证，不能替代原生平台验收。
2. **Linux 原生链路**：真实 NSH GTK 窗口 → WebKit WiseOffice → Pi Durable 工具 → 添加文字 → 原配对提交服务；保持 3 页课件及 8 页正文额度。为稳定验证使用显式 faux 模型，不将其计作真实模型测试。报告由 `verify:native-desktop` 生成。
3. **课堂编译**：真实 PPTX 导入、初始化、Quiz 编辑、重新编译源课件、教学写入、版本冲突拒绝、只读模式拒绝、课堂 ZIP 导出，均使用真实 Host Core。
4. **TTS 教学绑定**：真实业务服务与 Host 日志、真实 WAV 解码/归档/教学采用；网络付费响应被测试替身替换。无报价、过期报价均拒绝，同一确认请求只提交一次；旧教学版本拒绝。此测试不证明当前线上媒体服务可用。
5. **Agent 能力**：独立会话持久化/重启去重、实际 Host 工作流、MCP 子进程与撤销、手动权限/取消、子 Agent 持久任务委托、Node 插件工具装载、历史会话被动导入、实际全文搜索。
6. **资源快照**：1118 个原始页面/共享代码文件与冻结 manifest 一致。本轮已刷新教学时间轴预览与翻译共 10 个来源变化，严格源同步检查和本地完整性检查均通过。业务运行时和 Office 资源另有哈希校验。

上一轮页面接入检查：`test:business` 9 项、旧集成测试 7 项、NSH GTK 页面测试 4 项、GTK + WebKit + Office 集成 1 项全部通过；类型检查与 UI 字节码构建通过。原生集成结果：`.tools/results/native-desktop-business-HSnPi5/`，页面测试：`.tools/results/native-desktop-linux.xml`。新建任务另覆盖默认 Provider、明确选择托管模型、不同 Provider 之间不串用默认模型，以及 storyFirst 的持久化。

交互修正本轮：`NativeInteraction.test.tsx` 7 项、`NativeDesktop.test.tsx` 4 项、业务内核 9 项通过；新增检查真实 GTK/WebKit 下“课件概览 / PPT 编辑”不重复打开 Office，以及保存后关闭/重开面板。报告：`.tools/results/native-desktop-business-tQ0k04/report.json`，交互断言：`.tools/results/native-interaction.xml`。短表单零高度问题通过实际修改标题并核对重命名请求验证。详细规则见 [交互结构修正](native-interaction-corrections.md)。

直接源码对齐本轮：新增 `NativeParity.test.tsx` 4 项、原交互回归 7 项、页面回归 4 项、业务内核 9 项通过。类型检查、NSH UI 构建、原版对照构建与 45 个页面验证通过。最新原生 GTK/WebKit/Office 保存闭环通过：`.tools/results/native-desktop-business-SboggR/report.json`。原生对比截图见 [源码对齐记录](native-source-parity.md)。

启动器实际验收：`.tools/results/dev-smoke-NxkQAJ/report.json`。验证 Host 与 NSH Linux 启动、备用 UI 端口、SIGTERM 退出后两个监听端口均释放；没有停止原有 8792 实例。

## 尚未通过完整迁移验收的部分

- **团队在线编辑、租约、原生编辑屏障、云端发布恢复**尚未接完。当前可使用本地课堂 ZIP 导出。
  原版 `ipc/courseware-playback-ipc.ts` 的固定包分享流程会明确拒绝 canonical MAIC 课堂包，要求使用 MAIC ZIP 导出。不能简单连接 `uploadAndPublishFixedBuild` 就宣称当前课堂可以云端发布。
- **课堂播放**在编辑页支持已保存课堂和固定版本。两者共用播放窗口、随包字体和中英文控件。Linux 浏览器已验证固定版本、窗口缩放及 Quiz 答对和答错。原版全套课堂视觉和动画尚待逐项验收。
- **插件兼容**已接通独立 HTML 面板、工作面板视图、剪贴板和外观事件。浏览器插件依赖本机 Chrome 或 Chromium。文件拖入后通过临时副本授权。Linux WebKit 未提供文件时会弹出选择入口，这条流程已通过隔离的 GTK/WebKit 回归。
- **输入与预览**已接入图片与 PDF 材料、附件转写、系统文件选择、PDF 翻页、SQL 文本和 SVG 对象编辑。三套桌面选择器需补 macOS 和 Windows 实机验收。
- **模型/平台**已接入 Provider OAuth、独立子 Agent 模型、本机模型配置导入和连接测试。已选模型可按目录显示名搜索，并保存 PDF 支持声明。Chat 继续把 PDF 解析为文本。系统级窗口呼出、整窗缩放、真实账户授权、全部页面翻译及 Windows/macOS 安装更新尚待验收。
- **本机 WebKit**：Ubuntu AppArmor 拒绝 bwrap 创建用户命名空间。GTK+Office 测试在隔离测试进程显式关闭 WebKit 沙箱后通过；默认沙箱启动仍需解决。未改系统策略，也未把关闭沙箱写成应用默认值。
- **线上能力**：新的 UI 媒体流程、扫码登录、团队管理、外部市场安装需要账户与真实服务验收；不能从契约测试推断线上成功。历史验证曾生成实际图片/TTS，详见旧业务报告，但不等于本轮新增全部按钮均完成付费测试。

## 运行与复核

```sh
npm run dev                  # 当前独立工作区：Host 8795 + NSH Linux 8792
# 若 8792 被已有实例占用：DECKWISE_NEXT_UI_PORT=8796 npm run dev
npm run build:domain
npm run typecheck
npm test
npm run test:business
xvfb-run -a npm run test:desktop -- --target linux
npm run verify:runtime
npm run verify:renderer-local
```

只运行确定性的原生集成：

```sh
DECKWISE_TEST_UNSANDBOXED_WEBKIT=1 npm run verify:native-desktop
```

真实模型测试会调用账户模型服务：

```sh
DECKWISE_NEXT_VERIFY_REAL_MODEL=1 npm run verify:native-business
```

所有测试创建自己的数据目录并关闭自己启动的进程；不会停止旧 DeckWise 服务。Host 和 UI 端口如被占用会报告错误，不会接管该进程。
