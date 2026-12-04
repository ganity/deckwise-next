# DeckWise Next 的浏览器和课件渲染依赖

团队课件和 WiseOffice 继续使用 NSH 的系统 WebView。课件生成中的静态 SVG 已有 `sharp` 渲染路径。用户运行时依赖独立 Chrome 的入口是通用 `pi.browser` 插件，另有部分开发验证和 PPT Master 脚本调用 Chromium。当前最小改动是让课件流程始终走专用工具，并把媒体与整页渲染依赖纳入安装包验收。

## 截图中的错误

| 操作 | 触发条件 | 恢复方式 |
| --- | --- | --- |
| `Browser.navigate(path=…/svg_final/01.svg)` | 插件的本地路径通过 `previewHtml`，仅 HTML 会得到预览地址。 | 导出前使用 `courseware_presentation_preview`，参数为课件项目目录。采用已保存 PPTX 后使用 `courseware_content_review` 读取当前版整页证据。 |
| `Browser.screenshot(path=…/svg_final/01.svg)` | SVG 分支仍创建 Playwright Chromium 页面，启动器只探测各平台的固定 Chrome 路径。 | 内置课件预览可继续使用。若保留独立 SVG 截图功能，复用项目现有 `sharp` 和 XML 解析能力，保留工作区路径、外部资源、像素、文件大小和数量限制。 |
| `courseware_question_audio_prepare` 提示找不到 `ffprobe` | Bun 通过继承的 `PATH` 找 `ffprobe`，已归档题干语音会在计算时长时失败。 | 确认应用进程可执行 `ffprobe -version` 后重启应用，从当前已保存课件续做。工具按原幂等键查询已有订单，修复路径后可继续下载并采用原音频。 |
| `courseware_media_prepare` 提示第 2 页缺整页预览 | 正文 TTS 在提交前读取保存版的整页 PNG。当前以 `libreoffice` 生成 PDF，再用 `pdftoppm` 渲染；工具缺失、转换失败、超时或图片无效最终会显示同一摘要。 | 从同一启动环境确认 `libreoffice --version`、`pdftoppm -v`，再用原 PPTX 单独转换第二页。通过后从原任务续审、续配音。错误应向上保留渲染阶段和具体原因。 |

代码入口见 [本地预览路由](../backend/server.mjs#L455)、[浏览器插件](../backend/plugin-browser.mjs#L22)、[媒体探针](../backend/media-codec.mjs#L5)、[题干音频订单恢复](../backend/vendor/main/courseware-question-audio.ts#L43)、[正文配音门槛](../backend/vendor/main/courseware-chat-workflow.ts#L303)、[整页渲染](../backend/vendor/main/courseware-narration-visuals.ts#L27)。截图中的 `Glob` 只显示状态，缺少错误正文，暂不能确定原因。

在 Ubuntu 或 Debian 上，可用 `sudo apt install ffmpeg libreoffice-impress poppler-utils` 补齐上述三项。Windows 宜从启动应用的同一 PowerShell 用 `Get-Command ffprobe, libreoffice, pdftoppm` 检查；审阅代码实际调用的是 `libreoffice`，只安装能运行 `soffice.com` 的 Office 预览路径可能仍需适配。仓库已有跨平台 LibreOffice 查找逻辑，可让后台审阅复用它。CI 安装了这些工具，当前发行打包清单和健康检查没有保证目标机器能够执行它们。可在媒体提交前检查可用性，并在发布验收中用一个真实 PPTX 和一段本地音频跑通。[CI 依赖](../.github/actions/prepare-next/action.yml#L52)、[文档预览转换器](../backend/document-preview.mjs#L9)、[打包清单](../scripts/ci/package-desktop.mjs#L33)、[打包验收](../scripts/ci/start-packaged.mjs#L51)

## Chromium 出现在哪里

- **桌面和编辑器。** NSH 承载原生界面，WiseOffice 和普通浏览器页签已使用系统 WebView。Linux 用 WebKitGTK，macOS 用 WKWebView，Windows 用基于 Edge 的 WebView2 Runtime。移除独立 Chrome 可执行文件的依赖后，Windows 仍需 WebView2。[原生浏览器页签](../native/BrowserPanel.tsx#L9)、[DeckWise 系统需求](../README.md#L57)、[WebView2 发布说明](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)
- **通用浏览器插件。** 用户看到的插件面板由 NSH 显示，但网页实际在后台 Chrome 中加载。面板再通过 CDP 截图和转发鼠标、键盘事件。`snapshot` 还需要可访问性树。仅更改浏览器二进制路径不能保留这份接口。[浏览器面板](../backend/plugin-browser-view.mjs#L18)、[CDP 方法](../backend/vendor/main/browser-cdp.ts#L13)
- **测试和上游脚本。** 上一轮用 Chromium 验证的是在线编辑桥接的模拟网页握手。团队 UI 定向测试独立通过 NSH。仓库的裸网页测试和 PPT Master 上游 `visual_review.py` 仍有 Playwright 路径。可用 NSH 真机 WebView 检验桌面交互，用 HTTP 和协议测试检验握手；课件导出使用专用审核入口。[NSH 导航用例](../BrowserNavigation.test.tsx#L3)、[课件工具指引](../backend/courseware-skill.mjs#L11)

## 无头方案

| 方案 | 项目中的适用范围 |
| --- | --- |
| `sharp` / resvg | 静态 SVG 转 PNG。项目已经安装 `sharp`，且课件审核在用它，因此先验证字体、滤镜、渐变、文字路径及项目内图片等真实样例。resvg 是 Rust 静态 SVG 渲染器，可在已发现画质或分发问题时对比。无 HTML 或 JS 执行需求。 [现有渲染](../backend/vendor/main/courseware-presentation-review.ts#L53)、[resvg 范围](https://github.com/linebender/resvg#limitations) |
| NSH 系统 WebView | 桌面中需要交互的网页。当前 NSH `WebViewRef` 支持导航与 JS 求值，可信输入注入公开接口目前仅 macOS 可用，且未暴露单 WebView 截图。平台均有原生截图 API，通用 Agent 插件若走此方案，需要补跨平台截图、输入和会话隔离。 [WebKitGTK](https://webkitgtk.org/reference/webkit2gtk/stable/method.WebView.get_snapshot.html)、[WKWebView](https://developer.apple.com/documentation/webkit/wkwebview/takesnapshot(with:completionhandler:))、[WebView2](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2.capturepreviewasync) |
| Moli | 可选的后台网页自动化候选。独立 Rust 浏览器，用 V8 执行 JS，提供布局、截图、CDP 和 WebDriver，官方发布覆盖三桌面平台。现有直接使用 `chromium.launch` 的插件需要改连接方式。先验证完整截图、中文字体及表单、历史、Console、可访问性树和会话隔离，再决定能否承担通用网页任务。 [CLI 截图](https://github.com/lexmount/moli/blob/v1.1.29/README.md#L143-L165)、[自动化](https://github.com/lexmount/moli/blob/v1.1.29/README.md#L170-L198)、[发行](https://github.com/lexmount/moli/releases/tag/v1.1.29) |
| Lightpanda / Servo | Lightpanda 的官方 PNG/PDF 是文字渲染，适合网页读取类场景。Servo 有 Rust 引擎、WebDriver 和无头截图测试，若要接入现有插件需验证实际网页和工具接口。两者均无需为修复当前课件报错而引入。 [Lightpanda](https://github.com/lightpanda-io/browser#dump-a-url)、[Servo WebDriver](https://book.servo.org/print.html#servos-webdriver-implementation)、[Servo 截图测试](https://book.servo.org/print.html#diagnosing-a-reftest-failure) |

整页的 PPTX 审阅是 Office 文件渲染。另一个可验证的方向是复用后端已有的 WiseOffice `renderSavedPagePair`，让审阅取编辑器同源画面。要先验证关闭窗口、后台任务、各平台沙箱及图像与源文件版本的一致性。[现有只读渲染调用](../backend/server.mjs#L215)

## 本轮验证

- 通过真实预览路由复现 SVG 被 HTML 入口拒绝；模拟浏览器启动器不可用，确认 SVG 截图调用启动器。
- 使用同一段 1 秒测试音频。空 `PATH` 复现 `ffprobe` 不可执行，恢复后得到 1000 毫秒。
- 用同一份 `fixtures/demo.pptx` 调用保存版审阅。只保留 `pdftoppm` 时复现第 2 页整页预览错误，恢复 LibreOffice 与 Poppler 后得到整页 PNG。`node --test --test-timeout=30000 backend/saved-review-repair.test.mjs` 的 4 条测试通过。
- 用仓库现有 `sharp` 渲染普通课件 SVG 样例得到 1280 × 720 PNG。本轮未运行 Chromium、Moli 或 Servo，也未读取截图对应的用户课件或原始应用进程日志。
