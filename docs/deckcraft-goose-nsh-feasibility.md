# DeckCraft + Goose + NSH 可行性评估

调研日期：2026-11-07。Goose 指原 Block Goose，仓库目前为 `aaif-goose/goose`。

源码快照：DeckCraft `159ed07eb3f0522a5dc97d7cf1858242a6638659`；Goose `4facf56cbab049142809d9afa4648ebe6823ba80`。以下结论来自官方文档和源码检查，未下载、安装、编译或运行这两个项目，也未实测三者组合的性能、兼容性或故障恢复。

## 结论

接口层面可行，适合做对照原型。Goose 可承担模型会话和工具调用；DeckCraft 可承担课件文档、编辑、渲染和导出；NSH 承担原生聊天与业务界面。它们不能直接拼成一个已经可交付的单窗口课件产品。

当前 `deckwise-next` 的 chat 布局可以继续使用。更换 Host 后端不要求重画界面；但当前 `/api/state`、`/api/input` 是本项目协议，不会自动兼容 Goose ACP，需要映射会话、消息增量、工具状态、审批、取消和失败。

## 接口与职责

| 层 | 已核实能力 | 接入方式及限制 |
|---|---|---|
| NSH | 本项目已使用原生 View、Input、List、Image、WebView 和 loopback HTTP | 保留 chat 与审批界面，由本机 Host 管理进程和协议；NSH TSX 沙箱不直接启动 Goose/DeckCraft 子进程 |
| Goose | CLI 有 `acp` 和 `serve`；后者提供 HTTP/WebSocket ACP 服务。服务代码包含新建、加载、列表、消息、工具调用、权限请求、取消等类型与处理 | 最少变动的方案是沿用本机 Host，对接 Goose 的 ACP；使用 Rust CLI/服务，不需要运行 Goose Electron 桌面 |
| DeckCraft | headless MCP、连接运行中桌面的 MCP、JSON 控制通道、PPTX 导入导出、逐页渲染 | Goose 通过 stdio MCP 调用；先用 headless MCP 做文件和命令验证，或通过 `--connect` 驱动独立桌面窗口 |
| 教学业务 | Quiz、页面身份、媒体引用和计费不是上述通用框架自动提供的领域语义 | 保留领域校验、计划/样页确认、版本冲突处理、PPTX 与教学数据配对提交 |

来源：[Goose CLI](https://github.com/aaif-goose/goose/blob/4facf56cbab049142809d9afa4648ebe6823ba80/crates/goose-cli/src/cli.rs)、[ACP 服务](https://github.com/aaif-goose/goose/blob/4facf56cbab049142809d9afa4648ebe6823ba80/crates/goose/src/acp/server.rs)、[远程服务文档](https://github.com/aaif-goose/goose/blob/4facf56cbab049142809d9afa4648ebe6823ba80/documentation/docs/guides/remote-goose-server.md)、[DeckCraft MCP](https://github.com/storytold/deckcraft/blob/159ed07eb3f0522a5dc97d7cf1858242a6638659/docs/mcp.md)、[控制协议](https://github.com/storytold/deckcraft/blob/159ed07eb3f0522a5dc97d7cf1858242a6638659/docs/control-protocol.md)。

## 单窗口集成有两条不同路径

### 原生引擎路径

```text
NSH chat / 业务界面
        ↓ 本机 Host → ACP → Goose
                              ↓ MCP
                      DeckCraft 原生引擎
                              ↓
                   PPTX / 页面结构 / 渲染图片
```

第一版可以让 NSH 显示 DeckCraft 渲染的图片，AI 通过工具修改，然后刷新预览。这样可以验证聊天驱动课件，且课件区域不必使用 WebView。但图片预览不等于可交互编辑画布；文本光标、对象选中、拖动、缩放和编辑反馈仍需实现或接入。

DeckCraft 自带桌面是 egui/eframe，不能当成 NSH TSX 组件直接导入。要把完整编辑器做成同一原生窗口，需要适配渲染表面、事件、焦点、输入法和生命周期；这次没有找到现成 NSH 集成，也没有验证可嵌入的稳定 SDK。

来源：[workspace 依赖](https://github.com/storytold/deckcraft/blob/159ed07eb3f0522a5dc97d7cf1858242a6638659/Cargo.toml)。

### WebView 路径

DeckCraft 有 WASM Web 版，可以考虑放入 NSH WebView。它支持同源 iframe 的 `postMessage`，也支持页面 canvas 上的 `CustomEvent`；源码提供 `ready/open/save/dirty/failed` 文件桥接。

**Web 版明确没有桌面的 TCP 控制通道。** 已检查的 host bridge 主要接收打开文件并回传保存文件，不能据此认定 stdio MCP 可以直接控制 WebView 内的同一个文档。若选此路径，还要补命令和状态桥接，避免 AI 操作 headless 文档而用户编辑另一份文档。

它也会保留 WebView 和 WASM 的内存、启动及 GPU 兼容性成本，不能仅凭“纯 Rust”得出内存更低的结论。

来源：[Web 入口与限制](https://github.com/storytold/deckcraft/blob/159ed07eb3f0522a5dc97d7cf1858242a6638659/apps/deckcraft-web/src/main.rs)、[host bridge](https://github.com/storytold/deckcraft/blob/159ed07eb3f0522a5dc97d7cf1858242a6638659/apps/deckcraft-web/src/host.rs)、[Web 构建依赖](https://github.com/storytold/deckcraft/blob/159ed07eb3f0522a5dc97d7cf1858242a6638659/apps/deckcraft-web/Cargo.toml)。

## 替换现有方案前需要回答的问题

1. **PPTX 和教学扩展能否保留？** DeckCraft 导入入口说明未知 part 会被跳过；官方 gaps 列有媒体播放选项丢失、SVG 绘制不足，以及主要依靠自建 PPTX 测试集等问题。这不是已经证明本项目教学扩展会丢失，但也无法保证保留。应使用已有 12 页、69 张嵌入图片的真实夹具，比较打开、保存、重开后的图片字节、文字、动画、custom XML、关系和教学数据，而不是只检查页数。
2. **恢复是否达到已有业务要求？** Goose 用 SQLite 保存会话，ACP 加载会话会重放消息和工具记录；这证明具备会话持久化。它不足以单独证明“付费服务已经接单但响应丢失后，不会重复扣费”。本次未完整审计 Goose 的执行恢复状态机，不能声称它没有恢复能力，也不能声称可无条件替代当前已验证的付费任务恢复策略。应用层仍须验证请求去重、外部任务查询、取消、版本绑定和不确定结果处理。
3. **性能是否真的改善？** 官方硬件文档说明幻灯片使用 `vello_cpu` 光栅化，窗口合成使用 GPU，视频目前走软件解码；也明确缺少完整的打开时间、逐页渲染、播放帧率和内存基准。需要同机同文件实测冷启动、首屏、总 RSS、连续编辑和媒体播放。Rust 语言本身不是性能数据。
4. **同一个文档由谁拥有？** headless MCP 有自己的引擎；`mcp --connect` 驱动运行中的桌面。WebView 又是另一实例。必须选定唯一文档所有者，不能让几个实例各自打开同路径再互相覆盖保存。

来源：[PPTX 导入导出入口](https://github.com/storytold/deckcraft/blob/159ed07eb3f0522a5dc97d7cf1858242a6638659/crates/pptx/src/lib.rs)、[已知缺口](https://github.com/storytold/deckcraft/blob/159ed07eb3f0522a5dc97d7cf1858242a6638659/docs/gaps.md)、[硬件和性能](https://github.com/storytold/deckcraft/blob/159ed07eb3f0522a5dc97d7cf1858242a6638659/docs/hardware-parity.md)、[Goose SQLite 会话存储](https://github.com/aaif-goose/goose/blob/4facf56cbab049142809d9afa4648ebe6823ba80/crates/goose/src/session/session_manager.rs)、[ACP 加载和重放](https://github.com/aaif-goose/goose/blob/4facf56cbab049142809d9afa4648ebe6823ba80/crates/goose/src/acp/server/load_session.rs)。

## 推荐的最小验证顺序

先保持 NSH chat 和已验证的 WiseOffice 链路，单独验证 Goose：消息增量、工具执行、权限确认、取消和重连。再独立验证 DeckCraft CLI 对真实课件的导入、一次修改、导出和重开。两项都通过后，串起 Goose → DeckCraft MCP；最后再决定使用渲染预览、独立编辑器窗口，还是投入同窗口集成。

不要一开始同时更换 Agent、PPTX 引擎和画布，出了兼容性问题难以判断来源。

## 许可

DeckCraft 为 MIT 或 Apache-2.0 双许可，Goose 为 Apache-2.0。DeckCraft 字体、图标等资源有独立署名和许可记录，ArtCraft 品牌标识不包括在代码许可中。若最终分发修改版，需要按官方说明处理资源许可和品牌。

来源：[DeckCraft README 的许可说明](https://github.com/storytold/deckcraft/blob/159ed07eb3f0522a5dc97d7cf1858242a6638659/README.md#license-and-credits)、[Goose README](https://github.com/aaif-goose/goose/blob/4facf56cbab049142809d9afa4648ebe6823ba80/README.md)。
