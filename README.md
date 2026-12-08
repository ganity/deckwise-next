# DeckWise Next

DeckWise Next 是一款面向教师的 AI 课件桌面应用。你可以在聊天中生成普通 PPT 或场景课件，也可以导入已有 PPTX，在内嵌的 WiseOffice 中编辑。课件可添加讲稿、配音、测验和口头练习，并在本地预览课堂。连接培训平台后，可以同步和发布课件。

## 安装与使用

| 系统 | 安装方式 |
| --- | --- |
| macOS（Apple Silicon、Intel） | 打开对应架构的 DMG，将 DeckWise Next 拖入「应用程序」。 |
| Windows x64 | 运行安装 EXE，从开始菜单打开。缺少 WebView2 Runtime 时，首次启动会从 TrainWise OSS 下载并安装课件编辑组件。 |
| Linux x64 | 解压后运行 `DeckWise Next.sh`。需要 GTK 4、WebKitGTK 6 和图形会话。 |

安装包自带 Bun、Python、PPTX 转换工具和用于读取音视频信息的 `ffprobe`。下载位置、签名状态和更新方式见 [安装包与发布](docs/github-actions.md)。

打开应用后，用微信扫码登录，再跟着快速开始做第一份课件。PPTX 导入目前支持 Linux x64。在线模型和媒体生成可能消耗账户额度。 [快速开始](docs/quickstart.md)

## 从源码启动

在已准备好本机依赖和课件资源的仓库根目录运行：

```sh
npm run dev
```

这会启动原生桌面窗口、本地业务服务（8795）和开发界面服务（8792）。源码环境使用 Node.js 24.14+ 和 npm 安装依赖及构建，开发入口通过 npm 调用锁定的 Bun。首次检出时，按 [开发指南](docs/development.md) 准备 NSH、Rust Host Core、WiseOffice 和课件工具。

## 代码位置

| 路径 | 用途 |
| --- | --- |
| [App.tsx](App.tsx)、[native/](native/) | NSH 原生桌面工作区、聊天和设置。 |
| [backend/server.mjs](backend/server.mjs) | Bun 上运行的本地 HTTP 服务，连接 Pi Durable 会话、课件工具和 Rust Host Core。 |
| [backend/host-core/](backend/host-core/) | Rust 业务内核，处理项目、课件版本和保存。 |
| [office.mjs](office.mjs)、[office-host.js](office-host.js) | 内嵌 WiseOffice 的加载和编辑桥接。 |
| [renderer/](renderer/) | 原版 React 界面的参考快照。 |
| [fixtures/](fixtures/) | 示例课件和内置 Skills。 |

## 文档

- [快速开始](docs/quickstart.md) · 从扫码登录到导出第一份 PPTX。
- [课件使用指南](docs/user-guide.md) · 自由创作、自定义 Skill、导入 PPTX、教学与发布。
- [开发指南](docs/development.md) · 源码依赖、启动参数、数据目录和检查命令。
- [安装包与发布](docs/github-actions.md) · 多平台打包、下载、CI 和更新。
- [DeckWise 与 Bun 迁移记录](docs/deckwise-migration.md) · 课件工作流来源、原版对照和运行时变更。
