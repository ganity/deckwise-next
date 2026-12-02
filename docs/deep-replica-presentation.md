# 普通 PPT 项目预览复刻

对照来源：`deckwise-desktop-worktrees/courseware-par-A`。本批只读使用原版源码与已打包资源，没有运行 Cargo/Rustup，也没有修改原版目录。

## 已接通

- 普通 `plain` 任务的课件概览显示原版 Presentation 状态与操作，未确认的故事仍优先显示故事方案。保留左侧 Chat 和输入草稿。
- 从已绑定课件路径、对话文字、工具参数或工具结果恢复 `.deckwise-ppt/projects/<name>`。复用原版 `ppt-master-project.ts`，检查 SVG、逐页讲解、设计规范、最终质量报告和 PPTX 的更新时间。
- SVG 已存在且未导出 PPTX 时自动打开页面预览；同一组件内同一项目只自动打开一次。导出后仍保留状态与预览操作。页面修改后显示重新导出，质量检查失败时禁用导出并提供原版修复提示词。
- 直接复用原版 `SvgEditorTab.tsx`、CSS 和设计变量，在原生工作区的 WebView 内显示图形编辑器。包括页面列表、元素选择、属性/文字编辑、移动、撤销、批注及保存。原版冻结 renderer 文件没有被修改；新增 HTTP 适配入口独立打包。
- 复用原版 `PptPreviewController` 与本地复制的 PPT Master Python 发行包，启动真实 SVG 预览服务。请求限定在当前工作区项目，沿用原版路由白名单，Host 拒绝只读会话编辑。
- SVG 修改与批注先暂存，保存后才写入项目。Host 按项目串行处理请求并跟踪脏状态；原生离页需确认保存，失败保留编辑。不同会话引用同一项目时共享这份保存状态。
- 普通任务没有 `importPath/generatedPath` 时，Office 打开入口从当前项目检查结果定位可用导出 PPTX；质量未通过或导出已过期时拒绝打开。无需改写任务类型为 import/scene。
- 读取与打开请求有代数及卸载检查，旧会话迟到响应不会覆盖新会话。

## 验证

- `node --test --test-timeout=45000 backend/presentation.test.mjs`：3 项通过。真实文件检查、质量门槛、过期导出、路径越界、真实 Python 服务启动/编辑/保存、只读写入拒绝、失败保存及排队状态。
- `npm run verify:presentation`：真实 Host + Python + Chromium。选择 SVG 文字、修改、添加批注、保存到磁盘、翻页、浅色/深色渲染；最后验证普通任务自动定位 PPTX 并打开 Office。
- `NativePresentation.test.tsx`：2 项 GTK 测试通过，覆盖自动预览、质量状态、导出/修复提示词、Chat 草稿及离页保存。
- `NativePresentationRace.test.tsx`：1 项 GTK 测试通过，覆盖旧会话迟到失败。
- `NativeInteraction.test.tsx --filter 'courseware tools'`：既有工作面板及 Chat 草稿回归通过。
- 本批全量 `test:business`：105 项通过；`npm test`：7 项通过；类型检查与原生构建通过。
- 运行时快照加入新预览资源和本地 PPT Master 发行包，共 13,507 个文件；记录前核对既有运行时文件无修改。`verify:runtime` 与 `verify:renderer-local` 通过，原版相对冻结快照的既有差异仍会列出。

证据位于 `.tools/results/presentation-*`，包括 `presentation-editor-light.png`、`presentation-editor-dark.png`、`presentation-workspace.png`、GTK JUnit 与业务测试日志。GTK 流程测试使用网络桩；SVG 内部交互另外通过真实服务的 Chromium 验证，尚未把两者合并为一次真实 GTK WebView 端到端测试。

## 构建与边界

`npm run build:presentation` 打包原版 SVG 编辑器并复制原版完整 PPT Master 发行包到 `.tools/ppt-master`；日常运行不读取原版目录。Python 服务使用已有系统 Python/Flask，当前环境实测为 Python 3 + Flask 3.1.3。复制目录的 Python `__pycache__` 不纳入运行时指纹。

本批当时仅打通已有或生成中项目的检查、预览、编辑及导出文件打开。后续已补内置技能、Host 脚本执行及 Chat 两阶段生成/导出，见 [普通 PPT 生成链路记录](deep-replica-ordinary-generation.md)。脚本化模型集成验证不等于真实远程模型的开放主题生成质量验收。

已核实当前 WiseOffice 包内已有课堂提问浮层、选择题回答校验、参考答案和教师继续，不重复添加。最新原版把这部分抽成共享组件、以及教学动画暂停/继续等变更，仍需后续独立迁移和播放验证。

仍未完成全应用同状态像素对照、真实远程模型的普通 PPT 生成质量验收、所有教学播放差异，以及上一批文档列出的模型 OAuth/连接测试/导入等缺口。不能据此宣称全应用已完全复刻。
