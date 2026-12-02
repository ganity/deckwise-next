# 普通 PPT 生成执行链路补齐

继续对照只读 `deckwise-desktop-worktrees/courseware-par-A`，把前一批已有的项目检查和 SVG 编辑器接到 Agent 实际工具执行链路。

## 实现

- 导出并复用原版 `builtinSkills/loadBuiltinSkillBody`，加载官方 PPT Master、路由、生成流程和规划模板。运行时指向项目内已复制的发行包；Skill 工具、斜杠命令和输入补全使用同一目录。原版默认生成策略保留：完成页面预览后停止，用户明确请求才导出 PPTX。
- 原版 Electron Browser 操作适配为 `courseware_presentation_preview`，复用已有项目边界、质量检查和真实 Python 预览服务。工具完成后在原生工作面板打开课件，保留 Chat 草稿；同一个请求只处理一次，用户关闭面板后不会被轮询重新展开。
- Read 能读取工作区文本和官方 Skill 目录内的参考文件，验证真实路径；Write 支持项目内 SVG，继续使用原有路径验证和临时文件原子替换。
- Bash 复用已复制 Host Core 的 `tools.execute`，采用持久化会话工作区、Host 配置的 shell、权限策略、输出限制、超时和进程取消。未另造 shell 执行器。默认超时 60 秒，允许 1 秒至 6 小时，RPC 等待时间随命令超时延长。
- Host 的 Bash 审批通知进入已有原生权限队列，避免重复审批；拒绝、120 秒过期、停止、取消及关闭会清理对应审批。取消既监听工具上下文，也监听会话停止和队列立即发送。
- Office 打开期间禁止 Bash 覆盖课件；脚本运行期间禁止切入 Office。主 Agent 回合上限调整为 100，容纳参考读取、逐页写入和官方检查。

## 验证

`backend/ordinary-generation.test.mjs` 含三个真实 Host 集成用例：

1. 通过 Agent 工具读取内置指南、运行官方完整性检查、写入原版样例、校验规划及最终质量、启动 SVG 预览，再拆分讲解词、finalize、导出真实 PPTX 并打开 Office。质量报告缺失时不能通过预览工具，初次预览没有提前导出文件。
2. 审批前不写入文件；批准、拒绝、审批中取消、运行中停止、超时和只读会话限制均验证实际文件结果。
3. 使用脚本化模型响应驱动真实 Durable Chat：第一轮依次调用工具并打开页面预览；第二轮收到导出要求后继续官方导出，随后从会话记录自动定位 PPTX 并打开 Office。

样例复制自原版 `scripts/e2e/fixtures/ordinary-courseware`，位于 `fixtures/ordinary-courseware`；`origin.json` 记录来源及四个文件的 SHA256。

`NativePresentation.test.tsx` 三项 GTK 网络桩测试通过：原有项目/导出/质量交互、离页保存，以及新增的 Agent 请求自动展开、草稿保留和用户关闭后不重复展开。

最终全量业务测试 108 项、基础测试 7 项、GTK 课件测试 3 项均通过；类型检查、原生构建、13,507 个运行时文件指纹和冻结 renderer 本地校验均通过。证据位于 `.tools/results/ordinary-*`；专项集成为 `ordinary-generation.log`，GTK 为 `ordinary-native.xml`，全量业务为 `ordinary-business.log`。

## 验证范围与剩余差异

脚本化模型测试不使用账户额度，证明的是实际工具执行和会话编排；尚未用远程模型验证开放式主题的内容质量与自主规划成功率。GTK 测试使用网络桩，SVG 编辑器内部交互仍由上一批真实 Host + Chromium 验证，未合并成真实 GTK WebView 全流程。

Bash 的工作区是执行目录和权限判断依据，不是操作系统文件沙箱；使用原版 Host 的外部路径和审批策略。当前原生 Bash 只开放有工作区的 Agent 会话，尚未复制原版 Plan/Goal 的只读命令放行。

完整官方发行包保持不变。普通课件中的付费图片/配音不能绕过已有报价和确认工具；未接通的媒体能力应报告未完成。原版普通课件的全部追问控件、Office 原生编辑技能、教学播放差异及全应用像素对照仍需继续核对，本记录不代表全应用复刻完成。
