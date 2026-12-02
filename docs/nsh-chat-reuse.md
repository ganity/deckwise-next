# NSH Chat 复用调查

核查时间：2026-11-07。只修改 deckwise-next，不修改原 DeckWise 或 Rust 工具链。检查了官方应用目录、候选仓库的界面源码、配置、测试、许可证和公开截图。本文的“适合”是源码与截图判断，不代表已在本机跑通候选应用。

## 结论

**继续以已经复制的 DeckWise 原版为基准，不采用 Noop 替换当前界面。** 按我们的课件功能覆盖和既有页面迁移量，Noop 没有足够优势来抵消切换和重新接业务的成本。Noop、官方 Gallery 仅供具体控件和状态处理参考，保留当前 Pi Durable、DeckWise 业务 Host 和 WiseOffice。

这不意味着直接替换全部 DeckWise 页面。普通 Chat 外壳可以复用；课件规划、图片候选、教学配音、页级确认和编辑器保存仍须按 DeckWise 的业务行为接入。现有错误首先是按钮含义、会话和提交状态没有对齐，换一套外观不能自动修复。

## 候选比较

| 来源 | 实际技术与许可 | 可以复用什么 | 必须补齐什么 | 判断 |
|---|---|---|---|---|
| [Noop](https://github.com/huacnlee/noop) | NSH TSX；根目录 MIT；有原生 UI 测试和桌面/手机客户端 | 消息排版、侧栏、浮动输入栏、选择引用、图片预览、发送失败重试、确认卡、暗色主题与移动导航 | Hub 数据协议换成我们的 Host；图片附件扩展为文档；裁去机器管理和团队任务；适配课件工作面板 | 局部参考，不替换现有版本 |
| [官方 Gallery](https://github.com/longbridge/nsh/tree/main/examples/gallery) / [在线示例](https://nsh.dev/) | NSH 官方示例；仓库 Apache-2.0（复制时保留许可及适用声明） | 基础 Chat 布局、原生组件组合、滚动、输入和主题；适合按当前发行版本取代码 | 完整业务、文档附件、审批与持久化 | 最可靠的组件/API 基线；不是完整课件产品 |
| [nsh-longbridge-ai](https://github.com/longbridge/nsh-longbridge-ai) | 真正的 NSH AI 工作台；检查时根目录未见 LICENSE，Cargo.toml 无 license 字段 | 可参考会话恢复、流式工具状态、Markdown、人工确认及宽窄窗口组织 | 授权确认；旧 API 与现有 0.4.0 兼容；替换长桥认证/金融后端；移除金融专属内容 | 功能参考价值高，目前不能按 MIT 整包复制 |
| [assistant-ui](https://github.com/assistant-ui/assistant-ui) | React/浏览器组件；MIT | Chat 输入、附件、工具卡、重试等交互规范和视觉细节 | React hooks、DOM、浏览器事件与组件库需要改写成 NSH | 不比直接采用 NSH 项目省事 |
| [pi-pocket](https://github.com/TannerMidd/pi-pocket) | Pi Durable Web/PWA；MIT | Durable 会话/恢复、多客户端协议组织 | Web 界面重写为 NSH；仍需接课件业务 | Agent 与同步参考，UI 不是直接复制来源 |
| [Mado](https://github.com/longbridge/nsh-showcases/blob/main/apps/mado/manifest.json) | NSH Markdown 产品；官方目录 source 为 null | 可看排版、阅读和工作区设计 | 无可直接复用的公开源码；也不是 Chat 应用 | 仅视觉参考 |

[官方 App Stories](https://nsh.dev/apps/) 还有文件传输、音乐、磁盘、API 客户端等；不能因名字带 AI 或支持 SSE 就当作现成 Chat。另一个 `fluffypony/nsh` 是终端 Shell 助手，与 longbridge 的 NSH UI 框架不是同一项目。

## Noop：仅作局部参考，覆盖度不足以替代现有版本

已读取 `app/App.tsx`、`app/nsh.json`、`app/App.test.tsx`、`app/ui` 文件目录以及根目录 LICENSE，查看官方应用目录的桌面截图。截图中的留白、消息正文、用户气泡、输入框与导航层级一致，可供具体控件参考，但不能证明比已复制的 DeckWise 界面更完整或更适合我们的产品。这是视觉判断，不能从截图推断内存或平台稳定性。

可以从以下实际符号定位提取范围：

- `Chat`、`OwnerBubble`、`Message`、`Rich`：会话、消息与富文本。
- `ToolButton`、`SendButton`、`composerGlass`、`app/ui`：控件、尺寸、主题及图标。
- `QuotePreview`、`ProposalList`：引用预览和需用户回答的卡片。
- `attach`、`unattach`、`attachUris`、`pickImages`：图片选择和移除。`pickImages` 调用 `Picker.pickImages`；文件拖入也过滤图片，不能据此宣称已支持 PDF/PPT。
- `createHub`：HTTP/WebSocket、事件合并、上传和发送。这里与 Noop Hub 强绑定，应替换为现有 DeckWise Host 的会话、输入、停止和审批接口。
- `App.test.tsx`：已有登录、发送、决定等行为测试，可参考验收方式；不能把其通过结果当作 DeckWise 已通过。

该应用把不少功能集中在一个很大的 App.tsx 中，不宜整文件复制后逐处删改。提取确定需要的视图和其实际依赖，保留 MIT 声明；先做与 Pi Durable 的最小数据适配，再接 DeckWise 工作面板。无需引入 Noop 的 Cloudflare、Codex/Claude 调度、邮箱登录或机器管理。

Noop 发布了桌面和移动客户端下载，README 对 iOS 明确说明是未签名包；平台声明和发布物说明不等于我们的集成已通过各平台验收。当前 deckwise-next 二进制为 `nsh 0.4.0 (e626a8d)`，应以这个版本核对候选 main 分支新增 API，不自动升级 Rust 或运行时。

## Web/React 能否直接转成 NSH

TSX 只是语法相似。NSH 的 signal、原生 View/Input/TextView、生命周期和权限，与 React hooks、DOM/ref、Radix/shadcn、浏览器文件输入不等价。未找到可以把完整 React Chat 自动转换为可验收 NSH 应用的官方工具。

保留 Web 界面放进 WebView 可以运行部分现有代码，但这会让 Chat 继续依赖浏览器渲染，与本次原生 Chat 目标不同。既然已经找到 NSH 项目，没有必要再选一套 React Chat 来重写。

## 继续原版对齐的顺序

1. 固定功能合同：加号选择附件；取消不创建会话；新会话保留草稿；附件属于各自会话；发送失败不清空；生成中可停止；确认操作只提交一次。
2. 对照原版源码逐项核对当前消息区和输入栏，修正错误绑定和状态流。仅在原生实现遇到具体缺口时参考 Noop 或官方示例，不再重建一套 Chat 外壳。
3. 保留 DeckWise 的项目/课件导航和 Chat + WiseOffice 布局。把课件规划、样张、图片、TTS、Quiz 等作为明确的业务卡和工作面板接回。
4. 用真实行为测试及同分辨率截图逐项验收，然后才扩大到其他页面。

本次没有替换界面为 Noop，也没有安装、运行它的后端。调查只读取公开源码与截图；不把候选成熟度、跨平台支持或性能提升视为已验证结论。
