# DeckWise 真实模型与新方案验证

2026-11-07，独立目录 `/home/jhz/code/train/deckwise-next/`。本轮接续此前模拟模型的 NSH/WiseOffice 验证，未修改或启动 DeckWise，未运行 Cargo/Rustup。

**已跑通 NSH 原生聊天 → DeckWise 托管真实模型 → Pi Durable 工具 → WiseOffice 编辑保存 → 再次读取。** 这证明所选组件在本机可以组成真实模型驱动的 PPT 编辑闭环；完整业务替代的判断见[迁移难点](deckwise-migration-hard-parts.md)。

## 模型来源与接入

最新业务工作树为 `deckwise-desktop-worktrees/courseware-par-A`，读取时 HEAD 为 `e46d2870e311d1106c6fe0afb600dfbe198dff92`，且有大量业务修改尚未提交，分析采用磁盘代码。

模型配置来自[共享默认值](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/packages/shared/src/provider-presets.ts:8)及[运行时 provider](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/runtime/provider-catalog.ts:80)：`deckwise-managed`、`deepseek-v4-1-flash`、`https://trainwise.efrobot.com/llm-ha/v1`，传输协议为 Responses API。只读核查最近五个本机会话也均使用该 provider/model；本轮模型列表请求返回成功，随后实际生成和工具调用成功。

[model.mjs](../model.mjs) 使用当前 Pi AI 1.5.0 的 Responses provider，供 Pi Durable 1.5.0 使用。凭据来自 DeckWise 已生成的本地运行环境专用托管块，仅读取 access token，不调用 refresh，不修改或复制登录文件。数据库只持久化会话、工具结果和模型标识，不存 provider 凭据。默认仍使用模拟模型；必须显式设置 `DECKWISE_NEXT_MODEL_MODE=managed` 才访问真实服务。

## 本次实际操作

在 Xvfb 上启动真实 NSH 0.4.0 GTK 窗口与 WebKitGTK 编辑器，执行 [RealModel.test.tsx](../RealModel.test.tsx)：

1. 输入“请看看当前打开的课件，总共有多少页？请先读取文件再回答。”模型调用 `ppt_get_text`，按实际文件回答 3 页。
2. 输入自然语言要求：当前页新建文本框，逐字内容为 `NSHRealModelIntegration`，保留已有内容并保存，再读取确认。
3. 模型选择 `ppt_add_text` 一次，再选择 `ppt_get_text`。Host 收到原生 SDK 的 verified 结果、保存 PPTX、发送保存确认，读取结果包含新增文字。
4. Python 解包实际导出文件，检查幻灯片 XML 中测试文字恰好出现一次。整个过程操作项目内独立副本。

两轮完整测试分别约 16.5 秒、24.4 秒通过，工具调用序列均为 `ppt_get_text → ppt_add_text → ppt_get_text`。模型沿用了前一问的读取结果作为编辑前上下文。通过判断来自工具轨迹、回读和文件 XML，未依赖助手自报成功。最新运行记录 input 852、output 377、cacheRead 3328 token；这不包含前一轮，也不是费用估算。

机器证据：[最新运行结果](../.tools/results/real-model-integration.json)、[JUnit](../.tools/results/real-model-junit.xml)、[实际窗口截图](../.tools/results/real-model-window.png)。结果记录模型名、token 用量、工具调用、保存哈希和对应运行目录；目录中保留独立 SQLite、PPTX、会话快照与运行日志。SDK 的零费率只是未知价格的占位，不能视为免费。

复现：

```sh
cd /home/jhz/code/train/deckwise-next
DECKWISE_NEXT_MODEL_MODE=managed DECKWISE_TEST_UNSANDBOXED_WEBKIT=1 npm run verify:native
```

使用当前有效的本机短期登录凭据；失效时原型明确报错，不自动刷新 DeckWise 登录。没有将 token 写进源码或测试配置。

本轮回归也通过 `npm test` 的两项持久化/中断恢复测试、`npm run check:host`、`npm run typecheck`、`npm run build:ui` 和 `npm run verify:office` 的真实 Office 保存/重启/中断检查。另对最新真实模型运行的数据库、会话快照、日志及报告检查了完整 token 字节，未发现凭据持久化。该检查未输出凭据。

## 能否承载 DeckWise

| 边界 | 本次结论 |
|---|---|
| 当前真实模型及 Responses 工具调用 | 已实际通过 |
| NSH 原生聊天、真实 WebView 与 PPT 读写保存 | Linux 本机测试已通过 |
| 不确定编辑不自动重放、保存后重启回读 | 此前模拟模型配合真实 Office 的故障测试已通过；本轮未对真实模型注入故障 |
| PPTX 与教学配对提交、单页重做保留对象映射 | 最新代码有独立领域协议可复用；原型尚未迁移和验证 |
| 收费媒体提交不确定、回执与费用对账 | 需领域账本与供应商幂等/查询协议；Durable 单独不能保证 |
| 人工批准、样页确认、8 页正文另加互动 | 可由独立业务服务执行；原型中的 fixture 不构成全流程证据 |
| 完整桌面分发和更低内存 | 尚无通过结论 |

工程判断是可以继续采用 NSH + Pi Durable，当前没有发现必须依赖 Electron 才能保留的核心业务能力。最难的课件一致性主要属于领域层，可保留协议并移到独立服务；它与 UI 框架、Agent 调度器没有固有绑定。此判断仍需用“单页重做保教学＋中途崩溃恢复”的独立验收来证实，不能把本轮小范围工具成功推成全功能迁移成功。

本机 WebKit 正常沙箱仍因用户命名空间策略启动失败。本次仅对本地测试进程显式关闭沙箱，没有改系统策略；其他系统、复杂课件、大文件、动画和内存对比均未因此获得验证。
