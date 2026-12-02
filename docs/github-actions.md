# DeckWise Next 的 GitHub Actions

在 GitHub 仓库启用 Actions。普通开发提交走 CI，需要检查下载包时，在 Actions 页选择对应的工作流并点击 **Run workflow**。

| 工作流 | 触发条件 | 得到的结果 |
| --- | --- | --- |
| [CI](../.github/workflows/ci.yml) | 推送 main、PR、手动运行或发布工作流调用 | Linux 上检查类型、Rust 内核和讲稿审核。Linux、Windows 和两种架构的 macOS 均构建桌面和 Host，验证会话与编辑。普通 CI 还检查 Windows 和 macOS 分发包。 |
| [Docs check](../.github/workflows/docs-check.yml) | README、docs 或检查脚本变更，也可手动运行 | 检查 Markdown 中指向仓库文件的相对链接。本地运行证据存于忽略的 .tools 目录。 |
| [Desktop package validation](../.github/workflows/linux-package.yml) | 手动运行 | 构建 Linux x64 分发包，解压到临时目录，启动随包 Node Host 与 Rust 内核，检查编辑器资源和 PPTX 原生依赖，在虚拟显示器中打开 Linux 桌面窗口，上传压缩包和 SHA-256 文件。 |
| [Release](../.github/workflows/release.yml) | 推送版本标签或手动运行 | 先运行 CI，再构建 Windows x64、Linux x64、macOS arm64 和 macOS x64 四份包。在分支上手动运行可以下载 Actions artifacts。在版本标签上运行会校验四份包并发布 GitHub Release。 |

版本号取自 [nsh.json](../nsh.json)。例如应用为 `0.1.0` 时，发布标签为 `v0.1.0`。每份分发包包含原生界面、Node、Rust Host Core、WiseOffice、PPTX worker 和 PPT Master。解压后运行顶层的 `DeckWise Next.sh`、`DeckWise Next.cmd` 或 `DeckWise Next.command`，该入口一起启动 Host 和界面。Linux 桌面需要 GTK 4、WebKitGTK 6 和图形会话。依赖外部程序的功能仍需系统提供相应工具，例如 Python、LibreOffice 或 FFmpeg。当前交付格式为可解压归档，macOS 未做开发者签名或公证，更新需下载新版归档。

## 构建来源和权限

[构建动作](../.github/actions/prepare-next/action.yml) 按 [配对提交](../resources/wiseoffice-source.json) 获取 ganity/deckwise 和 ganity/document。WiseOffice 从这两个版本生成，PPTX worker 在各平台构建并逐文件核对哈希。NSH 使用带 SHA-256 的指定版本。依赖目录、编译结果、安装包及用户会话均留在 Git 之外。

- 公共上游仓库可使用 GitHub 自动提供的 token。私有上游需要设置仅有两个上游仓库内容读取权限的 `COURSEWARE_SOURCE_TOKEN`。PR 检查使用普通仓库 token。私有上游的完整构建可在受信任的分支手动运行。
- 启用 OSS 镜像时，设置仓库变量 `DECKWISE_NEXT_OSS_BUCKET`、`OSS_REGION`、`OSS_ENDPOINT`，以及密钥 `OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET`。上传目标是桶内的 `deckwise-next/<版本标签>/`。留空桶名即可只发布到 GitHub。
- 项目如托管在内网 Git 服务，需将提交和版本标签同步到已启用 GitHub Actions 的仓库，才能使用 GitHub 托管的 runner。
