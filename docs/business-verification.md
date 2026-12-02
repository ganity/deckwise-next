# 真实课件、媒体、Skill 与关键流程验证

2026-11-07，所有新增文件、运行数据和复制品均在 `deckwise-next`。DeckWise 代码、数据和凭据只读；没有运行 Cargo/Rustup。结论是：**真实课件与真实图片/TTS 服务均可在这套组合中运行，关键调度与约束也已有可执行证据；完整 DeckWise 业务迁移尚未完成。**

## 真实课件与 WiseOffice

复制时选择了本机最新稳定的真实课件 revision：`3cedc49…/r0006/document.pptx`，源文件修改时间为 2026-11-07 00:43:45。独立副本是 [source.pptx](../fixtures/real-courseware/source.pptx)，来源与每个媒体文件哈希见 [origin.json](../fixtures/real-courseware/origin.json)。快照大小 23,976,777 字节、12 页，包含 **8 页正文、3 页 Quiz、1 页 interaction_checkpoint，以及 69 张 PNG**。

由 DeckWise 当前真实模型 `deepseek-v4-1-flash` 驱动，在真实 NSH GTK/WebKitGTK 窗口中读取整份课件，识别第 2、5、8 页 Quiz 和第 12 页互动，然后调用保存工具、再次读取。原生测试约 26.2 秒通过。解包保存后的实际 PPTX，逐页比较确认：

- 12 页均保留；所有原有文字保留，各页图片数量不变。
- 69 张嵌入图片的字节哈希多重集合完全一致。
- 原有动画树仍存在；没有据此声称动画时序和播放效果完全一致。

随后使用另一进程重新打开保存文件，通过 WiseOffice 原生预览 API 渲染全部 12 页。12 张 PNG 均可解码且非空白；正文图像、三个 Quiz 和最后的互动页均可见。预览核对了保存文件的 sourceSha256 与页 token。

证据：[原生报告](../.tools/results/real-courseware-integration.json)、[重开与逐页预览](../.tools/results/real-courseware-reopen.json)、[12 页总览](../.tools/results/real-courseware-contact-sheet.jpg)、[实际原生窗口](../.tools/results/real-courseware-window.png)。完整逐页 PNG 位于重开报告列出的目录。

**发现了一个真实限制，未计作通过：** 首轮尝试在当前页添加文本框，SDK 返回 `No free text area`。读取全部页后停留在末页，该页已被互动文字占据；真实模型如实报告失败，没有声称成功或再次写入。失败证据单独保留在 [add-text-failure.json](../.tools/results/real-courseware-add-text-failure.json)。因此本轮大课件通过的是打开、读取、原样保存、重开和预览；任意页的自然语言布局编辑仍需页定位、对象选择及空间策略。此前三页夹具上的文字添加仍通过回归。

为完成真实预览，在原型补充了只读打开时的 `trackPageLineage`，以及 PNG 通过 HTTP 桥传输时的 base64 编码和有界接收。没有改 WiseOffice 源码或覆盖其快照。逐页渲染结果来自 Chromium；NSH/WebKitGTK 实测覆盖打开、读写桥、原样保存与回读，尚未在其上逐页导出预览。没有与原 Electron 截图做像素差异比较。

## 真实图片与 TTS

[media-probe.mjs](../media-probe.mjs) 对接当前 DeckWise 的真实协议：图片走托管网关的 confirmed task，TTS 走平台 local relay；凭据仍仅从现有短期 access token 只读获取。请求哈希采用当前 `courseware-media.ts` 的规范化方式。由 [workflow-probe.mjs](../workflow-probe.mjs) 的真实 Pi Durable `defineTask` 执行，使用独立 SQLite、持久 checkpoint 和提交前 memo。

本轮各生成一次，报价预留上限合计 18 积分，返回回执中的实际结算合计 **3 积分**：

| 类型 | 实际服务 | 真实产物 | 验证 |
|---|---|---|---|
| 图片 | `scene-master` | 1536 × 1536 PNG，3,919,045 字节 | ready + settled，下载字节长度与服务哈希匹配，ffprobe 解码成功 |
| TTS | `doubao-tts`，英语教学音色 | MP3，3.24 秒，25,965 字节 | relay 回执结算，规范 base64，归档哈希，ffprobe 解码与时长有效 |

相同请求再次提交返回同一个持久任务 ID。完整产物路径、费用与解码结果见 [媒体报告](../.tools/results/media-integration.json)。这验证了 **Pi Durable 调度真实媒体服务**，没有把新产物写入原 DeckWise，也没有完成“Chat 生成 → 绑定当前课件教学动作 → 播放”的整条迁移。

真实媒体运行完成后，又补充了计划内容 SHA256 校验和样页确认门槛；这些后续约束通过离线流程测试验证，没有为重测约束再次调用付费生成服务。媒体报告保留当时的原始状态，不重写为后续版本的状态。

其他媒体只执行了无生成费用的模型目录查询，见 [能力发现记录](../.tools/results/media-capabilities.json)：image-layers 的 `scene-layers`、music 的 `mxapi-music`、music-export 的 `mxapi-music-export` 均可发现，尚未生成验证；video 返回业务码 `46001`，未取得可用模型。这个返回不能归因于 Pi Durable，也不能作为视频已支持的证据。

## Skill 与流程约束

将最新业务工作树的 `scene-courseware/SKILL.md` 完整复制到 [fixtures/skills](../fixtures/skills/scene-courseware/SKILL.md)，记录来源哈希。新增 [skills.mjs](../skills.mjs) 扩展：系统提示仅放 Skill 目录，`Skill{id}` 按白名单读取正文；不是把全文预先注入，也不让模型任意读取路径。

真实模型确实调用一次 `Skill`，随后按正文解释“8 正文 + 1 Quiz + 1 checkpoint = 10 物理页”，正文额度保持 8，计划和样页由用户确认。未知 ID 和路径穿越被拒绝。[Skill 实测报告](../.tools/results/skills-integration.json)保留回答和独立会话目录。原型 Host 可用 `DECKWISE_NEXT_SKILLS=1` 对新会话启用同一扩展。Skill 所要求的完整生成工具链仍需另行接入，不能从加载成功推出执行全套 Skill 已通过。

新增 5 项流程探针，加上原有 2 项 Host 测试，`npm test` 共 **7 项通过**，记录在 [workflow-tests.log](../.tools/results/workflow-tests.log)：

| 关键步骤 | 已执行的验收 |
|---|---|
| 正文额度与重启 | 8 正文加独立 Quiz/checkpoint 合法，正文减为 6 被拒绝；重开 SQLite 后仍保持 8 |
| 人工批准 | 未批准不生成；批准绑定应用计算的内容 SHA256，伪造哈希与旧计划批准被拒绝 |
| 样页确认 | 首张样页完成后，仍需 Host 确认风格，后续批量阶段才能开始 |
| 版本与迟到结果 | revision 不匹配拒绝写入；计划已变时，旧图片完成也标记 stale，不采纳 |
| 取消 | 任务 abort 后终止；重开数据库仍记录 cancelled。未证明供应商取消或退款 |
| 图片提交结果丢失 | 可控服务先接单，父进程立即 SIGKILL worker；恢复查原 key，付费 POST 总计一次，产物最终归档 |
| TTS 提交结果丢失 | 同样注入真实进程退出；恢复调用 relay recover，POST 总计一次 |
| 费用与完整性 | 报价超上限拒绝；未 settled 不归档；错误产物不成为 adopted；同 key 不同内容拒绝 |

故障服务是可控夹具，Pi Durable、SQLite、HTTP 和 SIGKILL 为真实执行；没有在付费生产服务上故意制造丢响应。领域探针仅选取这些约束，并非移植全部 Host 规则。例如它特意要求恰好 8 页正文，而生产 `bodyPageLimit` 是上限；它也没有完整的账号、项目、审批 UI、场景分层、候选优先级和审计。不得用这个简化状态模型直接替换生产实现。

## 最难的一层：PPTX 与教学一致性

额外把当前已有的 Host 测试可执行文件复制到 `.tools/business-core-tests/`，只运行 `courseware::project_commit::tests`，**26 项全部通过**：配对提交、10 个真实进程退出断点、CAS、外部保存竞争、项目身份、媒体引用、复制与恢复等。测试临时目录都指向本项目；它从编译时路径只读读取原始夹具。

[结果与二进制来源](../.tools/results/business-core-integration.json)记录了 SHA256 和来源时间。本轮没有编译；已有二进制不能证明所有当前未提交修改已被编入，也没有接到新的 Pi Durable 工具上。这证明成熟领域内核可以独立执行，提供复用基础；尚未证明“真实 Chat 单页重做 → Office → PPTX/教学一起提交 → 强制退出后恢复”全部连通。

## 判断和下一道验收

当前没有发现 NSH + Pi Durable 的选型阻断：UI/Office、真实模型、真实媒体、Skill、持久调度和关键状态约束都各有通过证据。Pi Durable 能承担调度与恢复，Skill 能承担策略表达；课程身份、批准、费用和文件配对提交仍需要领域代码。

下一道最有价值的验收，是把现有领域提交协议接到新 Agent 的单页重做操作，使用匹配的 PPTX/teaching/identity 整组副本，在 Office 保存与教学提交之间强制退出，证明其他页教学不变、目标对象映射正确、旧 revision 无法覆盖。当前真实 PPT 的 Quiz/互动作为页面已通过显示与保存；答题评分、讲稿/TTS 绑定、教学播放、场景分层、音乐/视频生成、发布/分享仍未端到端迁移。

Linux 正常 WebKit 沙箱仍有本机用户命名空间限制，原生测试显式使用测试进程沙箱开关；其他系统、正式打包和内存收益尚未验证。接口与源码对照见[Skill/流程研究](skills-workflows-research.md)和[迁移难点](deckwise-migration-hard-parts.md)。

最终检查：Host 检查、NSH 类型检查、17 个 JavaScript 文件语法检查通过；当前 access token 未出现在项目源码、数据库、夹具和结果中。Rustup 可执行文件、Rustup 配置及原始演示 PPT 的哈希与本轮基线一致。
