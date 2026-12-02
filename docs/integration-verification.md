# NSH、WiseOffice、Pi Durable 集成验证

基础验证日期：2026-11-06；2026-11-07 已补充[真实模型原生验证](real-model-verification.md)。工作目录：`/home/jhz/code/train/deckwise-next/`。以下基础测试使用模拟模型，真实模型结果以补充报告为准。

## 结论

这套组合已经完成一个真实的原生桌面闭环：打开三页 PPT，在 NSH 聊天界面发送消息，由 Pi Durable 调用工具，通过 WiseOffice 的原生 API 添加文字，导出 PPTX，写入磁盘并确认保存。测试检查了实际 PPTX 的 XML，不只检查界面提示。

它足以支持继续推进一个受控的迁移试验，目前还不是完整 DeckWise 替代实现。补充测试已使用 DeckWise 托管真实模型跑通同一原生闭环；Linux 默认沙箱启动、其他操作系统、完整业务能力和内存改善均未建立通过结论。

## 实际结构

```mermaid
flowchart LR
  subgraph NSH[NSH 原生窗口]
    Chat[原生聊天界面]
    Web[WebKitGTK WebView\nWiseOffice 与原生 SDK]
  end
  Chat -->|HTTP 发送与状态| Agent[Node + Pi Durable]
  Agent --> DB[(SQLite 会话与任务)]
  Agent -->|受控工具| Bridge[Office Host 适配器]
  Bridge <-->|本机命令与事件| Web
  Bridge -->|导出、原子替换、确认| PPT[项目内 edited.pptx]
```

Office 使用已有模块的 `deckwiseEditorHost.onCommand/sendEvent` 接口。适配器在 HTTP 响应中加载本项目的桥接脚本，没有引入 Electron。聊天界面负责显示；Pi Durable 和编辑器通信的执行状态由本机服务持有。

NSH WebView 按需打开；纯聊天状态下不加载 Office。编辑工具依赖打开的编辑器，关闭界面并不意味着编辑操作能自动转到后台执行。

## 环境和固定版本

| 项目 | 本次实际值 |
|---|---|
| 操作系统 | Ubuntu 24.04.4，x86_64 |
| Node | 24.14.1，内置 SQLite |
| NSH CLI | 0.4.0，提交 `e626a8d`，项目内预编译包 |
| NSH 发布包 SHA256 | `8806121aebf40bb51f8fb6aa703722fbb01253f9a435759c18d53beece1ec976` |
| Pi Durable / Pi AI / Chord | npm 固定 1.5.0 |
| GTK | 4.14.5 |
| WebKitGTK | 2.52.6 |
| Office 独立快照的源提交 | `285f04c8df2336edd6ca6fc067d00a9627ac1b2a` |
| Office 快照清单 SHA256 | `0c8217d351b3ae2a610de6c06da469cb6b3822b7f03d5e7d48fc38a61f67dcd2` |
| 演示源 PPT SHA256 | `c5f9392ea1a93f6616e30d23f0be421d58c6e30337670433b0d27baee4ee4cc0` |

来源工程的构建在本轮过程中有更新，本项目继续固定使用复制时的独立快照。这里的结论仅覆盖该快照；没有同步修改或覆盖来源目录。

## 通过的验证

| 验证 | 实际证据 |
|---|---|
| NSH 类型和构建 | 使用真实 CLI 生成声明，类型检查、TSX 编译和字节码构建通过 |
| 原生 UI | `nsh test --target linux` 在真实 GTK 窗口中点击、输入、打开 WebView，通过 1 项完整交互测试 |
| 原生编辑和保存 | 原生文本框添加返回 `verified`，Host 保存导出字节后发送 `document:commit-save`；XML 中测试文字恰好出现一次 |
| 会话恢复 | 正常重启后历史保留，重复 `requestId` 返回相同提交，不增加消息 |
| 生成中断恢复 | 回复中途 `SIGKILL` 后续跑，已经完成的只读工具结果不重复 |
| Office 文件重开 | 服务重启、编辑器重新打开后，从已保存 PPT 读回新增文字 |
| 不确定编辑 | 在编辑已发生、导出尚未提交时 `SIGKILL`；恢复后工具结果为 `interrupted`，不自动重新编辑，磁盘上的上次保存文件未变 |
| 来源保护 | 演示源 PPT 哈希不变，验证生成文件均在本项目数据或结果目录 |

Office 的 `document:opened` 事件早于部分原生 API 就绪；适配器会等待安全的上下文查询通过后才公开“就绪”。读取结果允许协议规定的 `sent/verified`，修改结果要求 `verified`，并核对会话绑定、请求 ID、工具名称和编辑代数。

最新机器结果和截图：

- [原生集成结果](../.tools/results/native-integration.json)
- [原生窗口截图](../.tools/results/native-window.png)
- [浏览器中的 Office 和恢复结果](../.tools/results/office-integration.json)
- [原生 JUnit 报告](../.tools/results/native-junit.xml)

浏览器验证使用项目自己的 Chrome 进程，原生验证使用 NSH 的 GTK/WebKitGTK 进程；两者是独立的证据。

## 已确认的限制

### Linux 沙箱

本机正常运行时出现 `bwrap: setting up uid map: Permission denied`，WebKit 在显示网页前退出。本次成功的原生验证仅在该测试进程中显式关闭 WebKit 沙箱，且只加载本项目可信的演示文件；应用正常启动脚本没有默认关闭它。

因此本轮证明了功能链路，不代表正常沙箱下的 Linux 分发已经解决。交付前需要在目标机器和打包方式下重新验证。

### WebView 能力差异

本次原生 WebKit 页面的实测为 `crossOriginIsolated: true`、`SharedArrayBuffer` 不可用，但所测试的 Office 打开、读取、编辑、转换保存均通过。浏览器验证中的 Chromium 两项能力都可用。

这修正了“Office 一定需要 SharedArrayBuffer”的过宽判断：它不是本次快照中这些已测功能的硬依赖。没有据此推断大文件、并行转换、音视频或所有 Wasm 功能的表现。

NSH 的 Web 目标以受限 iframe 承载 WebView，能力和消息接口也与原生不同。本轮没有运行同一套 NSH Web UI 集成测试；Windows WebView2 和 macOS WKWebView 也需各自验证。

### 模型、业务和运行保障

本页基础测试中的 `读取PPT`、`添加文字：内容` 由确定性模拟模型选择工具。2026-11-07 的补充测试已验证真实模型用自然语言选择同一组工具；未覆盖更广的编辑指令。

没有迁移 `courseware-chat-workflow.ts` 的规划审批、样页确认、正文与互动页额度、Quiz、教学、媒体生成等业务。现有三个组件连通不等于这些领域规则已经获得支持。

编辑器会话、待响应命令仍是本机服务中的单编辑器状态。Pi Durable 持久化了工具执行边界；复杂跨进程故障仍需要任务 ID、产物核对和显式恢复方案。测试中的不重放结果不等于任意外部写操作都能恰好执行一次。

Office 快照还会请求两个缺失的英文拼写字典文件，返回 404；没有影响本次 PPT 读写，拼写检查未通过验证。

### 资源占用

没有与现有 Electron 版本进行相同负载下的内存或 CPU 对比。Xvfb、NSH 开发 CLI、模拟模型与生产部署存在差异，当前测试结果不用于证明资源节省。

## 后续推进顺序

1. 真实模型有限工具闭环已通过；下一步按[迁移难点报告](deckwise-migration-hard-parts.md)优先验证配对提交、收费任务恢复和正文额度。
2. 在正常沙箱和实际打包条件下验证 Linux；按交付优先级再验证 Windows、macOS。
3. 用真实课件样本检查字体、图片、动画、保存回读和大型 PPT；再迁移课件工作流与教学数据约束。
4. 在相同课件、相同 Agent 和相同编辑操作下比较整组进程的资源占用，再决定是否扩大迁移。

参考：[NSH 0.4.0](https://github.com/longbridge/nsh/releases/tag/v0.4.0)、[NSH WebView 源码和说明](https://github.com/longbridge/nsh/blob/e626a8d/website/modules/nsh-webview.md)、[Pi Durable](https://github.com/earendil-works/pi/tree/main/packages/durable)。
