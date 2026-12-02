# 原生交互结构修正

2026-11-07，针对“点击入口和展示位置不符合 DeckWise”的反馈。仅修改 deckwise-next。

## 已复现的问题

先在 Chat 输入未发送内容，再点击课件规划，旧实现会卸载整个 Chat，把规划当作全屏页面。草稿丢失，切换工具也调用关闭编辑器。原生失败记录：`.tools/results/native-interaction-red.xml`。

共享 Select 没有提供 NSH 要求的 trigger，导致模式、服务商、设置等下拉框显示空白。选择值的失败记录：`.tools/results/native-select-red.xml`。

共享 Form 仅设置最大高度，内部 Scroll 使用 flex-1 而没有可分配高度，导致短表单输入区被压成零高度。重命名弹窗截图复现后，在共享组件设置随字段数量和窗口尺寸计算的高度，并居中显示；重命名测试实际修改文本后核对目标 ID 和新标题。

此前“45 个入口覆盖”只能说明目录映射，不能说明交互迁移完成。原有“页面可打开”测试无法检查上述问题。

## 按原代码重新划分的展示关系

参照源项目 `features/app/AppShell.tsx`、`components/ChatSurface.tsx`、`components/workpanel/WorkPanel.tsx`、`components/courseware/CoursewareWorkspaceEntry.tsx` 和 `features/settings/SettingsPage.tsx`，均为只读比对。

| 操作 | 当前展示与保留规则 |
|---|---|
| 点击左侧项目下的任务 | 中间切换到该任务 Chat；分别恢复草稿、材料与右侧工具标签 |
| 打开课件任务 | 右侧自动打开课件工作区；待审批故事优先展示，有源 PPTX 则打开唯一 Office 实例，否则展示规划 |
| Chat 标题栏“课件”按钮 | 在右侧打开课件工作区，保留当前 Chat 与未发送内容 |
| 规划、故事、PPT、教学、Quiz | 课件工作区内部切换，保留中间 Chat；规划读取实际工作流并定期更新 |
| 工作面板“＋” | 显示工具启动器，选择文件、审阅、团队或画布；工具使用右侧标签，不替换 Chat |
| 收起 / 关闭右侧面板 | 保存 Office 后关闭；Chat 草稿保留，再打开恢复该任务标签 |
| 最大化 / 还原 | 改变面板布局，不卸载 Chat，不丢草稿 |
| 设置 | 切换为独立设置导航；返回恢复当前 Chat 与工作面板上下文 |
| 搜索 | 弹窗展示；取消返回原位置，选择匹配对话才切换会话 |
| 文件未保存时离开 | 先确认保存；取消保留原文件和原标签 |
| 确认规划 | 校验返回的已审批 SHA 后，在当前会话继续生成封面，保留报价和样张确认步骤 |
| 确认故事 / 不使用故事 | 持久化对应决定，然后在当前会话继续所选路径 |
| 表单与搜索弹窗 | 根据窗口尺寸居中，短表单输入可见可编辑，长表单可滚动 |
| 任务右键菜单 | 对点击的任务执行重命名或删除，不把当前任务 ID 误作目标 |

主要实现：`native/Desktop.tsx` 管全局导航与会话上下文，`native/WorkPanel.tsx` 管右侧工具及工作流分流，`NativeChat.tsx` 只负责对话与输入，`native/ui.tsx` 提供能显示选中值的 Select。

## 验证入口

```sh
xvfb-run -a node scripts/nsh.mjs test NativeInteraction.test.tsx --target linux
xvfb-run -a npm run test:desktop -- --target linux
DECKWISE_TEST_UNSANDBOXED_WEBKIT=1 npm run verify:native-desktop
npm run typecheck
npm run build:ui
```

交互回归 `NativeInteraction.test.tsx`：7 项通过，覆盖面板与草稿、设置返回与搜索、会话隔离、选择框、规划确认顺序、文件离页保护、右键目标及真实重命名输入。报告：`.tools/results/native-interaction.xml`。页面回归 `NativeDesktop.test.tsx`：4 项通过，并新增表单输入值核对和设置返回后的页面就绪检查。业务内核回归：9 项通过。真实 GTK/WebKit/Office 保存与重开回归：`.tools/results/native-desktop-business-tQ0k04/report.json`；测试确认“PPT 编辑 / 课件概览”切换不关闭或重复打开编辑器。模型使用显式 faux，WebKit 沙箱仅在该测试进程关闭，限制与原验收记录一致。

截图：`.tools/results/native-interaction-workspace.png`、`.tools/results/native-interaction-settings-return.png`、`.tools/results/native-rename-dialog.png`。测试逐项验证展示关系、草稿、作用域、请求目标和保存顺序；不将这些结果解释为全部业务与原版完全等价。团队在线协作、完整播放器等原有缺口仍见 `native-migration-status.md`。
