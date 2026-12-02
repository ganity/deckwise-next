# Skill 与关键工作流：Pi Durable 接入边界

2026-11-07。只读检查最新 `courseware-par-A` 与原型已安装的 Pi Durable 1.5.0；本文提供可执行探针设计，没有运行 DeckWise，也不把 API 存在视为业务验收通过。真实课件、图片/TTS 服务的实测另行记录。

**可以支持，但 Skill 加载和 DeckWise 领域约束需要应用实现；Pi Durable 提供的是提示、工具、持久任务及取消机制。**

DeckWise 的常规路径是：仅把 Skill 的 ID、名称、说明放进系统提示，模型调用 `Skill{id}` 后才读正文。[目录格式](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/packages/agent-runtime/src/plugin-skills-prompt.ts:14)与[工具注册](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/packages/agent-runtime/src/runtime.ts:3980)可直接参照；[Main 加载器](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/runtime/sidecar.ts:538)依次查内置、用户和插件 Skill。[插件读取](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/plugin-runtime.ts:1387)还检查已加载、正文大小并写审计。另一条[场景规划入口](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/ipc/agent-ipc.ts:79)会直接预载内置正文，因此不能概括成“所有 Skill 都由模型自行选择”。

Pi Durable 的公开接口没有替应用承诺扫描这些 DeckWise Skill 目录。可以用 `defineExtension` 的 `sections` 公布目录、`defineTool` 实现受控读取；保留 ID 白名单、大小限制、项目作用域和审计。见[实际扩展接口](/home/jhz/code/train/deckwise-next/node_modules/@earendil-works/pi-durable/dist/harness/define.d.ts:4)。Skill 文本指导模型，不能自行生成有效批准或越过 Host 校验。

| 能力 | Pi Durable 1.5 原生切入点 | 必须保留的应用职责 |
|---|---|---|
| 动态 Skill 提示 | `section(key, render)` 每次准备请求渲染；`input.read` 可读已提交状态 | 目录、正文读取、信任和内容更新策略 |
| 模型工具 | `defineTool` 参数校验，`executionMode:sequential`；`deferred/modelTools` 控制展示 | 展示范围不等于权限；`callers:["tools"]` 的工具仍能被其他工具调用 |
| 执行拦截 | `hook(ToolTask,{beforeTool})` 可返回 `block` | 提交前重读批准、项目和版本；调用过程中仍需复核 |
| 持久任务 | `defineTask` 的 phase/checkpoint、`runtime.commit`、`sleepUntil`；`inspect/getTask` 查询 | 图片/TTS 原任务 ID、幂等键、计费回执和产物核对 |
| 人工批准后继续 | 保存待批状态，工具返回 `control.terminate:true`；UI 批准后 `conversation.submit` | 批准者身份、批准哈希、过期判定和 CAS。`terminate` 结束本轮，不是审批原语 |
| 停止与恢复 | `abortTask`、`runtime.signal`；工具 `replay:safe/unsafe` | 外部请求取消、禁止后续提交、迟到结果核对；unsafe 中断不是操作回滚 |

接口来源：[工具/section/展示过滤](/home/jhz/code/train/deckwise-next/node_modules/@earendil-works/pi-durable/dist/harness/types.d.ts:283)、[终止控制](/home/jhz/code/train/deckwise-next/node_modules/@earendil-works/pi-durable/dist/harness/types.d.ts:120)、[持久阶段](/home/jhz/code/train/deckwise-next/node_modules/@earendil-works/pi-durable/dist/types.d.ts:308)、[取消](/home/jhz/code/train/deckwise-next/node_modules/@earendil-works/pi-durable/dist/harness/types.d.ts:840)。一轮多个工具必须全部要求 terminate 才会无下一次模型请求地结束，审批入口宜顺序、单工具执行。

不要在工具里挂一个等待点击的普通 Promise 并把它当作持久暂停：重启会丢失等待者。[`waiting.on`](/home/jhz/code/train/deckwise-next/node_modules/@earendil-works/pi-durable/dist/types.d.ts:603)等待的是持久任务终止；[`beforeTool.block`](/home/jhz/code/train/deckwise-next/node_modules/@earendil-works/pi-durable/dist/harness/types.d.ts:953)产生拒绝结果，也不等于审批页面。先持久记录待批状态、结束本轮，批准事件核验后新提交恢复，是当前最小的可验收方案。若以后需要保持一个长任务等待批准，再实现独立的持久审批任务及其取消、过期协议。

现有业务约束已分布在 Skill 与代码两层：[场景 Skill](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/resources/skills/scene-courseware/SKILL.md:10)要求先保存正文额度、计划和样页由人确认；[工作流](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/courseware-chat-workflow.ts:15)绑定会话与活动 turn，[归档/选择](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/electron/main/courseware-chat-workflow.ts:140)核对批准计划、费用结算和最新候选。迁移时应让 Durable 驱动这些领域操作，不能只复制 Skill 后删除约束代码。

下面是可直接落到原型测试的矩阵；均是待执行建议，不代表本次已通过。

| 探针 | 执行方式与验收结果 |
|---|---|
| Skill 真正进入模型上下文 | extension 只放目录；模型先调 `Skill`，其结果带唯一标记，后续回答必须使用标记；未知 ID、路径穿越与超长文档拒绝。再单测预载正文模式。 |
| 工具可用性与权限分开 | `deferred` 工具加载前不在模型请求中；`control.addTools` 后出现；伪造未批准写操作即使工具可见也被 Host 拒绝。 |
| 审批跨重启 | 保存 `{planSha,awaitingApproval}` 后 terminate；重启不得生成。UI 批准匹配哈希后 submit 才推进；改计划后旧批准拒绝。 |
| 8 正文与 Quiz/checkpoint | 保存 `bodyPageLimit:8`，更新其他教学字段并重启；8 正文加 2 互动合法，额度改 6 被拒绝。此值是正文上限，精确满足 8 页另需产品规则。 |
| Quiz 不依赖虚构 PPTX | 纯 Quiz 走 canonical classroom；不得为访问教学或媒体工具伪造 generatedPath。 |
| 取消与迟到结果 | 在查询中 abort；不得归档或继续提交。随后返回旧图片回执，若已有更新候选，不得替换新选择。 |
| 图片/TTS 持久恢复 | 提交原任务后杀进程；重启查相同 ID，费用 settled 且产物校验后才归档；响应丢失不得自动重新扣费。 |

最后四项已有可移植断言：[正文预算 Host 检查](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/crates/host-core/src/rpc/courseware_projects/scene_plan.rs:244)、[Quiz-only 用例](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/test/courseware-chat-workflow.test.mjs:122)、[停止及计划变化](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/test/courseware-chat-workflow.test.mjs:272)、[迟到结果](/home/jhz/code/train/deckwise-desktop-worktrees/courseware-par-A/apps/desktop/test/courseware-chat-workflow.test.mjs:385)。这些源码测试提供验收标准，本次没有重跑。
