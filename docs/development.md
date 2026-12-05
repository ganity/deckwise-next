# DeckWise Next 开发指南

## 准备环境

从仓库根目录运行。需要 Node.js 24.14+、npm、可通过 `python` 调用的 Python 3.12 或更新版本，以及稳定版 Rust 工具链。根包的锁文件提供 Bun 1.4.5，`npm run dev` 会自动使用该版本。

```sh
npm ci
npm ci --prefix backend
npm run setup:nsh
npm run build:host-core
npm run build:domain
```

新检出的工作区还需要 WiseOffice、PPT Master、插件目录、课件解析 worker 和预览资源。本地构建按版本配置将两个上游仓库检出到 `.courseware-inputs/desktop` 和 `.courseware-inputs/document`，用 pnpm 安装它们的依赖。运行 **Prepare WiseOffice and courseware tools** 中的命令时，将 `GITHUB_WORKSPACE` 设为本地仓库根目录。已有对应发行目录时，可运行 `npm run stage:office -- <发行目录>` 准备 WiseOffice。原生依赖和二进制须与开发机的系统和架构匹配。 [CI 构建步骤](../.github/actions/prepare-next/action.yml) · [上游版本](../resources/wiseoffice-source.json)

- Windows 的内嵌编辑器和浏览器需要 WebView2 Runtime。
- Linux 的原生窗口需要 GTK 4、WebKitGTK 6 和图形会话，原生文件对话框需要 `zenity`。如果 AppArmor 拒绝启动 WebKit 沙箱，可运行 `node scripts/prepare-webview-apparmor.mjs` 为当前工作区生成规则，再参照 [AppArmor 配置记录](linux-webview-apparmor.md) 加载。容器内若 HTTP 正常而 HTTPS 出现证书错误，检查容器的系统 CA 信任库。
- 从源码运行时，媒体检查使用 PATH 中的 `ffprobe`。PDF 预览使用 Poppler，Office 文档预览还需要 LibreOffice。

本地发行打包所需的 Python 和 `ffprobe` 准备步骤见 [安装包与发布](github-actions.md#本地打包)。

## 启动与配置

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 使用 Bun 启动业务 Host 和当前平台的原生界面。 |
| `npm run dev:web` | 启动同一个业务 Host，并使用 NSH 的 Web 开发目标。 |
| `npm start` | 只启动本地业务 Host。 |

Host 默认使用 8795，开发界面默认使用 8792。UI 端口冲突时，在当前终端将 `DECKWISE_NEXT_UI_PORT` 设为空闲端口，再运行 `npm run dev`。需要确定性演示模型时，将 `DECKWISE_NEXT_MODEL_MODE` 设为 `faux`。对于托管模型，可用应用内登录，也可通过 `DECKWISE_NEXT_API_KEY` 提供密钥。测试课件可选 [3 页演示文件](../fixtures/demo.pptx) 或 [12 页课件](../fixtures/real-courseware/source.pptx)。

| 环境 | 默认数据目录 |
| --- | --- |
| macOS | `~/Library/Application Support/DeckWise Next` |
| Windows | `%LOCALAPPDATA%/DeckWise Next` |
| Linux 安装包 | `$XDG_DATA_HOME/deckwise-next`，未设置时为 `~/.local/share/deckwise-next` |
| Linux 源码开发 | 仓库内的 `data/native/` |

macOS 和 Windows 源码工作区已有 `data/native/` 时会继续使用该目录。可用 `DECKWISE_NEXT_DATA_DIR` 指定独立目录，例如为本地验收和日常课件分别保存项目及会话。

## 检查

```sh
python3 scripts/ci/check-docs.py
npm run typecheck
npm test
npm run test:bun-runtime
```

Bun 回归需要上面准备好的 Host 和课件资源，覆盖 SQLite、进程启动及课件相关流程。涉及具体功能时，可运行 `npm run test:business` 或 `npm run verify:skills`。Linux 原生桌面验收可用 `xvfb-run -a npm run test:desktop -- --target linux`。验证脚本生成的报告保存在 `.tools/results/`。

后台 WiseOffice 的 Bun 集成测试需要系统安装 Chrome 或 Chromium，会在保留浏览器沙箱的情况下加载真实编辑器。Linux 原生后台编辑则由 GTK 宿主探测它自己的 WebKit 沙箱，并把结果报告给 Bun Host。开发工作区变动后，按当前 NSH 可执行文件的路径核对 AppArmor 规则。[AppArmor 配置记录](linux-webview-apparmor.md)

`npm run verify:native-desktop` 使用真实 GTK、WebKit 和文件操作，并使用确定性测试模型。真实模型与 Office 联调时，设置 `DECKWISE_NEXT_VERIFY_REAL_MODEL=1` 后运行 `npm run verify:native-business`，会调用已配置的模型服务。

校验准备好的业务资源可用 `npm run verify:runtime`。校验参考界面副本可用 `npm run verify:renderer-local`，也可用 `npm run verify:renderer-copy` 对照固定上游提交。早期启动参数和截图见 [历史原型记录](legacy-spike.md)。
