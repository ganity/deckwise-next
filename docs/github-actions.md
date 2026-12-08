# DeckWise Next 安装包与发布

在 GitHub 仓库启用 Actions。普通开发提交走 CI，需要检查下载包时，在 Actions 页选择对应的工作流并点击 **Run workflow**。

| 工作流 | 触发条件 | 得到的结果 |
| --- | --- | --- |
| [CI](../.github/workflows/ci.yml) | 推送 main、PR、手动运行或发布工作流调用 | Linux 上检查类型、Rust 内核和讲稿审核。Linux、Windows 和两种架构的 macOS 均构建桌面和 Host，验证会话与编辑。普通 CI 还检查 Windows 和 macOS 分发包。 |
| [Docs check](../.github/workflows/docs-check.yml) | README、docs 或检查脚本变更，也可手动运行 | 检查 Markdown 中指向仓库文件的相对链接。本地运行证据存于忽略的 .tools 目录。 |
| [Desktop package validation](../.github/workflows/linux-package.yml) | 手动运行并选择 runner | `macos-15` 构建 Apple Silicon 版，`macos-15-intel` 构建 Intel 版，`windows-latest` 构建 Windows x64 版，`ubuntu-24.04` 构建 Linux x64 版。运行安装或解包检查后上传构建产物和 SHA-256 文件。 |
| [Release](../.github/workflows/release.yml) | 推送版本标签或手动运行 | 先运行 CI，再构建 Windows x64 安装 EXE、Linux x64 归档和 macOS arm64、x64 两个 DMG。在分支上手动运行可以下载 Actions artifacts。版本标签会校验首次安装包和整包更新归档，发布到 OSS，并在 GitHub Releases 备份安装包和归档。 |

从 Actions 下载时，先打开外层 ZIP，再取出里面的安装包。GitHub Releases 的 Assets 提供单独的 DMG 和安装 EXE。

版本号取自 [nsh.json](../nsh.json)。例如应用为 `0.1.0` 时，发布标签为 `v0.1.0`。每份分发包包含原生界面、Bun、CPython 3.14.7、Rust Host Core、WiseOffice、PPTX worker 和 PPT Master。三个平台的入口都会一起启动 Host 和界面。

- macOS 打开对应架构的 DMG，把 `DeckWise Next.app` 拖入「应用程序」后启动。CI 挂载 DMG、复制应用并运行课件检查。应用使用临时签名（ad hoc），尚未配置 Developer ID 或公证。
- Windows 运行 `DeckWise-Next-<版本>-windows-x64-Setup.exe`，完成后从开始菜单启动。安装在当前用户的 `AppData\Local\Programs\DeckWise Next`，可以通过 Windows 设置卸载。CI 实际安装、运行课件检查并卸载。Windows 安装文件尚未配置代码签名。
- Linux 解压后运行顶层的 `DeckWise Next.sh`。桌面需要 GTK 4、WebKitGTK 6 和图形会话。

安装检查会导出一份 PPTX。Linux x64 通过 Host 导入并在编辑器中打开，macOS 和 Windows 直接验证包内的解析 worker。Host 的限额导入接口目前仍只支持 Linux x64。

## 本地打包

先按 [开发指南](development.md) 安装依赖，再按 [构建动作](../.github/actions/prepare-next/action.yml) 准备当前平台的原生界面、Host 和课件资源。打包前运行 `bash scripts/ci/build-ffprobe.sh`，需要 C 编译器和 GNU Make。Windows 在装有 `curl make mingw-w64-ucrt-x86_64-gcc xz` 的 MSYS2 UCRT64 环境中运行此脚本，生成安装器还需 NSIS。

运行 `npm run package:desktop` 后，在 `release/` 查看包和 SHA-256 文件。打包默认调用 `.courseware-inputs/desktop/apps/desktop/runtime/python/build-runtime.mjs` 组装对应平台的 Python。已有同平台、同架构的参考构建时，可将 `DECKWISE_PYTHON_RUNTIME_SOURCE` 指向其 `apps/desktop/dist/runtime/current`。

发行包的 `runtime/ffprobe` 目录附带对应的 FFmpeg 源码、构建脚本和 LGPL 2.1 许可证。

## 构建来源和权限

GitHub Actions 从 ganity/document 的 `main` 分支获取最新提交。发布工作流在开始时读取一次提交，后续验证和各平台打包都使用同一个版本。ganity/deckwise 的版本仍由仓库配置指定。安装包保存实际使用的两个提交。WiseOffice 从这两个版本生成，PPTX worker 在各平台构建并逐文件核对哈希。NSH 使用带 SHA-256 的指定版本。依赖目录、编译结果、安装包及用户会话均留在 Git 之外。 [构建动作](../.github/actions/prepare-next/action.yml) · [本地版本配置](../resources/wiseoffice-source.json)

- 公共上游仓库可使用 GitHub 自动提供的 token。私有上游需要设置仅有两个上游仓库内容读取权限的 `COURSEWARE_SOURCE_TOKEN`。PR 检查使用普通仓库 token。私有上游的完整构建可在受信任的分支手动运行。
- 正式发布需要仓库变量 `DECKWISE_NEXT_OSS_BUCKET` 和密钥 `OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET`。默认 OSS 区域为 `cn-beijing`，可用 `OSS_REGION`、`OSS_ENDPOINT` 覆盖。
- 项目如托管在内网 Git 服务，需将提交和版本标签同步到已启用 GitHub Actions 的仓库，才能使用 GitHub 托管的 runner。

## OSS 整包更新

1. 用项目固定版本的 NSH 执行 `nsh keygen update`。将 `update.pub` 文件内容设为仓库变量 `DECKWISE_NEXT_UPDATE_PUBLIC_KEY`，将 `update.secret` 文件内容设为仓库密钥 `NSH_UPDATE_KEY`。Mac 应用仍使用 ad hoc 签名。清单签名独立于应用代码签名。
2. 更新 URL 默认指向 `https://trainwise.oss-cn-beijing.aliyuncs.com/deckwise-next/latest.json`。用其他桶或域名时，设置 `DECKWISE_NEXT_UPDATE_BASE_URL` 为客户端可匿名读取的 HTTPS 目录，路径对应上传前缀 `deckwise-next/`。
3. 一次版本构建输出 macOS 两个完整 `.app` 归档、Windows 一份完整 `app/` ZIP、Linux 完整目录归档，以及现有 DMG 和 NSIS 安装器。CI 先上传带版本号的实体，再更新顶层的 `latest.json` 和 `latest.json.sig`。正式发布使用递增、未使用过的标签。
4. 用户先安装一次启用了更新的版本。后续在「关于 → 检查更新」中下载，正常退出时自动安装。Windows 仍从开始菜单重新打开，Linux 仍从顶层脚本打开。应用会替换整个安装目录，应用数据和课件项目需保存在安装目录之外。

正式发布还会根据 OSS 上已上传的安装包和校验文件生成并验证 `deckwise-next/downloads.json`。下载页源码位于 [web/downloads/](../web/downloads/index.html)，部署时将目录内容同步到 TrainWise OpenResty 的 `/home/app/deckwise-next-downloads/`，或 Compose 的 `DECKWISE_NEXT_DOWNLOADS_DIR` 指定的目录。 页面通过同源的 `/deckwise-next/downloads.json` 读取清单，安装包直接从 OSS 下载。

Windows 安装包和更新 ZIP 都将 x64 `WebView2Loader.dll` 放在 `desktop/DeckWise Next.exe` 旁。正式发布使用 [Runtime 固定版本](../scripts/ci/webview2-runtime.json) 将微软完整安装程序镜像到 OSS，验证公开地址的 SHA-256 后发布更新清单。更换安装程序时同时更新微软源地址、SHA-256 和 OSS 对象路径。启动时仅缺少 Runtime 的用户需要连接 OSS。下载或安装失败可重试，也可取消后继续使用桌面应用。

只需为 OSS 上当前版本补发网页清单时，在 Actions 的 **Release** 中选择 `main`，勾选 **repair-downloads** 后运行。工作流会读取现有安装包的大小和 SHA-256，并重新上传 `downloads.json`。

校验新版时，用实际安装的旧版从 OSS 检查并升级。确认本地服务与界面是同一版本，升级前的项目能打开，Windows 的快捷方式和卸载入口仍可用。用损坏的归档和只读安装目录验证拒绝安装后的旧版仍能打开。macOS 下载后的首次打开和升级适用于内测，应在 Intel 和 Apple Silicon 测试机上分别核验。
