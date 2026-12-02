# 原生退出修复与 Chat 补齐（2026-11-08）

**后续更新：经用户授权安装 NSH 专用 AppArmor 规则后，保持沙箱的内嵌 WiseOffice 已通过真实 12 页课件读取、保存、重开及三轮面板重建验收。下文浏览器降级是安装规则前的处理；最新结论见 [Linux 内嵌修复验收](linux-webview-apparmor.md)。**

## 桌面直接退出

确认是 Linux 原生宿主退出，不是前端白屏。内核在 2026-11-08 10:21:36 记录 `nsh-linux-host` 在 GLib 中触发 SIGTRAP；同一秒 AppArmor 拒绝 bubblewrap 的 user namespace / uid_map 操作。apport 指向本项目的 `.tools/nsh/runtime/linux/nsh-linux-host`，启动端口 8796。

已用只挂载一个原生 WebView 的最小程序重现：默认沙箱下，GTK 测试约 1.6 秒报 `the host left`；仅在隔离诊断中设置 WebKit 的沙箱关闭变量后，同一程序通过。证据在 `.tools/results/webview-sandbox-probe.log`、`webview-sandbox-control.log`，最小程序保存在 `.tools/results/webview-sandbox-repro/`。

此前真实课件 GTK 测试使用了显式测试用沙箱绕过，不能作为正常桌面启动的兼容性证明。此次增加的默认条件回归没有使用该绕过。

修复位于 `backend/webview-platform.mjs`、`backend/server.mjs`、`native/Desktop.tsx`、`native/Workbench.tsx`：启动业务 Host 时先探测 bubblewrap 能否创建沙箱，并随编辑器打开结果返回能力。Linux 不支持时不创建原生 WebView，显示系统浏览器编辑入口。系统浏览器连接原来的 WiseOffice URL，课件保存、Agent 工具和教学同步仍绑定同一会话。浏览器实际连接成功后 Agent 才能执行编辑工具。

没有关闭生产沙箱，没有修改 AppArmor、系统配置、Rust 工具链或原 DeckWise。当前机器的系统限制仍存在，内嵌编辑器以浏览器降级方式运行；系统允许沙箱的平台继续内嵌。右面板另加 NSH ErrorBoundary，脚本渲染出错可关闭/重试并保留 Chat 和草稿，这不能拦截操作系统级原生崩溃。

## 文档和拖放

- `backend/document-preview.mjs` 使用本机已有 LibreOffice 将 Office 文件转换为临时 PDF，再用 Poppler 逐页渲染。PDF 直接逐页渲染；界面显示原生图片，不额外常驻一个 Office WebView。
- PDF、DOCX、XLSX、PPTX 已使用真实文件验证。支持上一页/下一页、缩放，超过 256 MiB、非法页码、损坏文件有明确失败路径。每页最长边 1600 像素；这是只读分页预览，不包含文本选择和文档内全文检索。
- 只允许当前项目、当前会话 scratch 和附件目录，沿用原版 realpath 检查；符号链接越界拒绝。按路径和修改时间缓存转换，同页并发渲染合并。预览生成文件留在独立数据目录的 document-previews 下。
- NSH 原生文件拖放接入 Composer，首页和会话均可导入。文件走现有 importComposerFiles，保留草稿和附件信息；切换会话后的迟到导入写回对应会话草稿。文件面板里的 Office/PDF 也进入相同预览。
- 当前转换依赖本机 `libreoffice`、`pdfinfo`、`pdftoppm`。未新增 npm 或 Rust 依赖，也没有自动安装系统软件；缺少转换程序的平台会显示预览失败。

## 历史和修订

- Pi Durable watch 默认只返回最近 50 条。增加真实 entries 分页、全文历史查找、逐个匹配定位、加载更早消息和回到最新。查找不会过滤掉其余对话。修正 before 游标边界，避免分页丢掉一条消息。
- 轮询合并已加载记录，保留较早历史；定位会补齐到目标前的分页，再调用原生 List 的 scrollToIndex。全局搜索每条结果可定位到实际消息。
- 修订用户消息使用 Durable fork + ContextEdit，随后以 continue 生成新回答；原回答和后续对话保留在旧分支，可切换版本。重复 requestId 不重复执行，生成期间禁止切换。修订映射通过临时文件原子替换保存，重启后恢复激活版本。
- 修订继承附件和之前的上下文修订。它不会撤销已经执行的 PPT 修改，也不会自动重放旧分支的工具调用。编辑器使用普通多行文本框处理用户消息；JSON/源码表单继续使用代码编辑器。

## 验证入口

- `DECKWISE_TEST_PANEL_FALLBACK=1 node scripts/verify-native-desktop.mjs`：真实 Host、真实 PPTX，默认系统沙箱条件下反复打开/关闭，验证原生进程不退出、浏览器 URL 正确、聊天草稿保留。
- `DECKWISE_TEST_PANEL_STABILITY=1 DECKWISE_TEST_UNSANDBOXED_WEBKIT=1 node scripts/verify-native-desktop.mjs`：**仅隔离测试**内嵌 WiseOffice 的 12 页课件反复销毁/重建、最大化和视图切换；不表示当前系统默认支持内嵌。
- `node scripts/verify-chat-features.mjs`：独立临时真实 Host、SQLite 历史、真实拖入 PPTX、文档翻页及消息修订；模型为 faux，不调用付费模型。
- `NativeStability.test.tsx`：80 条消息时反复切换、关闭、最大化右栏，及单面板渲染故障隔离。
- `NativeAttachments.test.tsx`、`NativeHistory.test.tsx` 和 `backend/{document-preview,attachment-preview,chat-history,webview-platform}.test.mjs`：原生操作与路径/页码/游标/版本持久化边界。

未实测 macOS/Windows、真实中文 IME，未测量整机峰值内存。未将附件粘贴、目录上传、HTML 运行、消息删除、子 Agent 嵌套展示等其他条目冒充本轮成果。

## 本轮验证结果

- Linux GTK 原生用例使用 `xvfb-run -a` 隔离执行：附件 6、历史/修订 3、面板稳定性 2、消息 4、队列 4、输入区 12、桌面 4，共 35 项通过。报告在 `.tools/results/final-Native*.xml`。直接在当前有人操作的桌面执行曾出现导航点击未生效，改为独立显示后通过。
- 后端专项 21 项通过，日志 `.tools/results/chat-features-backend.log`。
- 默认沙箱下真实课件的浏览器降级回归、真实 Host 的拖放/Office 翻页/SQLite 定位/修订链路通过。截图检查确认真实页面可见，放大按页面比例计算，避免横向课件内容落到可视区下方。
- `npm run typecheck`、`npm run build:ui`、`npm run verify:runtime` 通过。运行时快照校验覆盖 516 个文件、82 个受限依赖链接和 2862 个 Office 资源。NSH 构建仍有原有的 props 解构响应性警告，未将本轮扩大为全项目改写。
- 已运行的旧 Host 需要与 NSH 窗口一起重新启动，才能取得新增的沙箱能力检测结果。
