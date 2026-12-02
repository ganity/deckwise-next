# Linux 内嵌 WiseOffice 的修复方案

## 原因与修复

本机 Ubuntu 24.04.4 的 `kernel.apparmor_restrict_unprivileged_userns=1`，NSH 原生宿主没有应用专用 AppArmor 配置。WebKit 的 bubblewrap 因 uid_map 权限失败，触发宿主退出。浏览器降级只能防崩溃，不能视为内嵌集成验收通过。

Ubuntu 官方建议为需要自行构建沙箱的应用提供带 `userns,` 的 AppArmor 配置，而不是关闭 WebKit 沙箱或全局 userns 限制。见 [Ubuntu 24.04 发布说明](https://documentation.ubuntu.com/release-notes/24.04/#unprivileged-user-namespace-restrictions)。本机 `/etc/apparmor.d/epiphany` 等也使用此模式。

项目已生成与当前 NSH 可执行文件绝对路径绑定的专用规则，并通过 `apparmor_parser --skip-kernel-load --skip-cache` 语法检查。用户授权后，已通过系统认证将规则安装到 `/etc/apparmor.d/deckwise-next-nsh` 并加载。系统全局 userns 限制仍为 1，没有使用 WebKit 沙箱关闭变量。

## 项目内改动

- `scripts/prepare-webview-apparmor.mjs` 生成 `.tools/apparmor/deckwise-next-nsh` 并只做语法检查，默认不加载，不修改系统。
- `native/webview-sandbox.ts` 在真正的 GTK 宿主上下文执行 bubblewrap 探测。Node Host 与 GTK 宿主可能处于不同 AppArmor 域，不能用 Node 失败来认定 GTK 失败。
- `native/Workbench.tsx` 仅在原生探测成功后创建 WebView；失败保留防崩降级。非 Linux 保持原行为；原有显式测试沙箱绕过仍仅供隔离测试。
- `nsh.json` 仅增 `/usr/bin/bwrap` 执行能力及进程所需的应用自身数据目录写权限，不授予任意 shell 或其他进程执行能力。

## 已授权执行的系统操作

只新增一个 AppArmor 文件并加载，不修改已有规则、sysctl、Rust、原 DeckWise 或系统 bubblewrap 权限：

```sh
cd /home/jhz/code/train/deckwise-next
node scripts/prepare-webview-apparmor.mjs
sudo install -o root -g root -m 0644 .tools/apparmor/deckwise-next-nsh /etc/apparmor.d/deckwise-next-nsh
sudo apparmor_parser -r /etc/apparmor.d/deckwise-next-nsh
```

当前规则仅匹配 `/home/jhz/code/train/deckwise-next/.tools/nsh/runtime/linux/nsh-linux-host`。目录移动需重新生成。正式发布应使用固定的、安装程序管理的可执行路径，将权限规则作为 Linux 安装包的一部分，而不是要求用户手改系统。

加载后必须启动新的 NSH 进程。Node 的旧预检可以仍为失败；原生宿主探测应为成功。

## 加载后的验收

1. `xvfb-run -a node scripts/nsh.mjs test NativeWebviewSandbox.test.tsx --target linux`：原生探测显示“原生沙箱可用”，535 ms 通过。加载规则前相同用例得到 uid_map Permission denied，已完成从失败到通过的验证。
2. 运行 `DECKWISE_TEST_PANEL_STABILITY=1 node scripts/verify-native-desktop.mjs`、`node scripts/verify-native-desktop.mjs` 及 `DECKWISE_TEST_REAL_COURSEWARE=1 DECKWISE_TEST_REAL_ROUNDTRIP=1 node scripts/verify-native-desktop.mjs`。验收脚本默认要求内嵌通过，不再用 Node 的预检结果自动转为浏览器降级用例。不设 `DECKWISE_TEST_UNSANDBOXED_WEBKIT` 或 `WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS`，启动真实业务 Host 和 NSH，打开真实 12 页课件、关闭/重开右栏、读取内容、修改、保存并核对结果。
3. 保持系统 userns 限制为 1，确认无新的 WebKit/AppArmor 拒绝与宿主退出。

真实 12 页课件三轮原生 WebView 重建、最大化和视图切换通过（68 秒）；演示课件经 Chat 调用真实 `ppt_add_text`、保存和重新打开通过（24.9 秒）。对应日志 `.tools/results/apparmor-real-stability.log`、`apparmor-demo-edit-save.log`。进程检查确认宿主使用 `deckwise-next-nsh` 域，WebKitWebProcess 在 bubblewrap 内执行。

额外发现：真实课件第一页无可用留白，`add_slide_text` 返回 `No free text area`；未破坏课件，也非宿主退出。本轮不将它冒充为任意真实课件文字编辑成功；该课件另走读取、保存、重开和内容完整性验收。模型为 faux，Office、文件与保存业务链路均为真实。

## 撤销

```sh
sudo apparmor_parser -R /etc/apparmor.d/deckwise-next-nsh
sudo rm /etc/apparmor.d/deckwise-next-nsh
```

关闭旧 NSH 后，新启动进程恢复原来的系统限制与浏览器降级。只删除本次创建的规则；若目标文件已存在，安装前必须核对内容，不能覆盖未知配置。

## 最终验收结果

- 真实 12 页课件读取、保存、重开通过（40.4 秒）；逐项核对 12 页、69 个媒体资源、原文字、图片数量和动画结构均保留。日志 `.tools/results/apparmor-real-roundtrip.log`，截图 `.tools/results/apparmor-real-office-roundtrip.png`。
- 原生沙箱探测、真实 12 页反复开关、演示课件修改保存、真实课件读取保存重开，共 4 项集成用例通过；真实课件第一页插字失败记录保留在 `apparmor-real-edit-save.log`，不作为通过项。
- 规则安装、加载均经用户明确授权及系统认证完成；没有修改全局 sysctl 或原 DeckWise。已运行的旧窗口需退出后重新启动才能进入新 AppArmor 域。
- 结论限定于本机 Linux；其他平台与内存占用未在本轮验收。正式发行需要把固定安装路径的专用规则纳入安装包。
