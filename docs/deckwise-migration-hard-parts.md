# DeckWise 最难的迁移边界

2026-11-07。以 `courseware-par-A` 当前磁盘代码为准；DeckWise 全部只读。本次没有启动其服务、运行 Rust 工具链或重跑其测试。

**结论：NSH + Pi Durable 没有显露阻断这些业务的架构限制，值得继续验证；目前证明的是组件连通，完整替代仍缺领域一致性验证。** 最难的不是让模型调用 WiseOffice，而是编辑、教学、计费任务和人工批准经过异步执行与重启后仍指向同一份课件。下面“已核实”指直接检查源码或已有测试证据；“可迁移”是工程判断。

| 优先级 | 最难的业务边界 | 当前实现已经承担什么 | 新方案判断与缺口 |
|---|---|---|---|
| 1 | PPTX、教学与页/对象身份一起更新 | 项目提交绑定 PPTX/teaching 双哈希、预期 revision、项目身份；journal 恢复先检查整对文件。单页重做还要保留其他页的动作、锁和逻辑 ID，只重建目标页对象 ID。 | NSH、Pi Durable 均不能提供这些语义。原型仅保存单个 PPTX，尚无教学配对提交、身份映射与候选采纳账本；优先复用现有领域协议。 |
| 2 | 收费图像/TTS 的不确定提交 | 先记 `submission-unknown`，再带幂等键提交；核对请求哈希、任务回执、费用结算。明确失败才允许创建稳定的重试后继。 | Durable 适合持久调度，但进程恢复不能推断供应商是否已接单、收费。仍需查询原任务、对账和产物归档；不能盲目重新生成。 |
| 3 | 长工作流与人工决定保持一致 | 故事/计划按哈希批准，首张正文样页由人确认；异步回调检查计划、选图和所属会话，旧结果不能覆盖新选择。正文额度独立保存。 | 可移到独立业务服务，再由 Durable 工具驱动。原型尚未迁移这些规则，聊天记录持久化不足以替代它们。 |
| 4 | 完整课件的编辑器兼容性 | 实际业务含 Quiz、讲稿、互动和媒体绑定，修改后的 Office 文件还要重新解析、与教学数据关联。 | 已有三页读写证据不能覆盖字体、动画、大文件和跨平台 WebView。须用真实复杂课件做保存回读与视觉比较。 |
| 5 | 模型工具的授权与取消 | 工具通过 Host 执行，带所属 session/turn/toolCallId；模型没有批准入口，编辑与后台任务受取消和版本约束。 | 原型已有编辑会话、能力、编辑代数与结果核对，但未覆盖完整权限/审计和多项目调度。接真实模型时仍须保留这些边界。 |

第 1 项有直接代码证据：[项目配对提交与 CAS](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/crates/host-core/src/courseware/project_commit.rs:429)、[崩溃恢复核对](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/crates/host-core/src/courseware/project_commit.rs:539)。现成的[单页重做验收脚本](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/scripts/e2e-courseware-redo-adoption.mjs:101)检查重启、幂等提交、教学不串页和目标对象更新；本次只读了脚本，没有运行。它明确使用生成器夹具，不能视为生产 Chat 已全部验证。

第 2 项的[提交顺序](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/courseware-scene-images.ts:358)和[重试资格](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/courseware-retry.ts:11)已经比“失败再试一次”严格。当前安装的 Pi Durable 1.5.0 在执行前保存 intent；重启时仅在新旧策略均为 `safe` 时重放，`unsafe` 返回“可能部分执行”的 interrupted，见[实际实现](/home/jhz/code/train/deckwise-next/node_modules/@earendil-works/pi-durable/dist/harness/tool.js:107)。**这避免自动重复写入，却不保证外部操作恰好执行一次，也不负责查明最终业务状态。**

`courseware-chat-workflow.ts` 可以拆出 Electron，但其中有必须保留的代码职责：它通过小型 `Host.call` 接口协调持久业务状态，校验所属任务、人工批准和旧结果覆盖。见[统一工作流入口](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/courseware-chat-workflow.ts:29)、[样页和计划约束](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/courseware-chat-workflow.ts:130)。Skill 可以描述教学策略、规划步骤和提问方式；批准权、费用提交、版本比较和文件提交必须由程序执行。当前工具也[不暴露 approve/select/publish](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/packages/agent-runtime/src/courseware-workflow-tools.test.ts:17)，[Office 操作经过 Host 权限路径](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/packages/agent-runtime/src/ppt-editor-host.ts:7)。

“8 页正文”尤其适合当迁移回归：现在 [Main 读取草稿](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/courseware-scene-draft.ts:47)与 [Host 批准](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/crates/host-core/src/rpc/courseware_projects/scene_plan.rs:244)都要求计划匹配已保存额度；Quiz/checkpoint 额外计页。[Host 计数规则](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/crates/host-core/src/rpc/courseware_projects/scene_plan.rs:157)是正文上限，不代表自动补足精确页数。把要求只写进提示词，依然可能再次丢失。

原型已经核实的边界是 [Office 命令会话/代数/回执校验](/home/jhz/code/train/deckwise-next/office.mjs:53)，以及[已有原生、保存、重启和中断证据](integration-verification.md)。随后补充的[真实模型原生测试](real-model-verification.md)也已通过自然语言读取、单次编辑、保存和回读；这未覆盖上述领域一致性场景。正常 Linux 沙箱、其他系统、复杂课件和整组进程内存收益仍未建立通过结论；更换 UI 不会消除 WiseOffice 自身的 WebView 成本。

建议接下来只做三项有否决力的探针：

1. **单页重做保教学**：在新方案独立副本中迁移上述验收场景；在“编辑完成、教学提交前”强制退出，重启后要求 PPTX/教学配对一致、其他页不变、旧 revision 拒绝覆盖。
2. **收费任务断点**：先用可控服务模拟“供应商接单后响应丢失”，恢复只能查原任务；重复请求不重复扣费，费用未 settled 不归档，不确定状态不自动重试。
3. **八页正文全流程**：保存要求后更新教学设置、重启、批准 8 正文加独立 Quiz/checkpoint；随后改计划/取消，旧批准和迟到图片均不得继续提交。

这三项通过后，再扩大真实 PPT 样本和平台矩阵。它们验证的是新方案能否保住 DeckWise 最昂贵的业务约束，比继续增加聊天展示功能更能决定是否值得迁移。
