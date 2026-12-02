# PI-Desktop 页面改动同步评估

检查时间为 2026-11-30。比较对象是 PI-Desktop 上游 `main` 的 `62532ce`、原版 DeckWise 本地 `main` 的 `16aa3af0d`，以及当前 DeckWise-next 工作目录。Next 中的 React 参考界面来自 DeckWise 的 `4cd3d2978`。本评估以 `App.tsx` 挂载的 NSH 原生界面为实际入口，按对课件用户的收益和所需改动排序。上游发布页当时列出的最高稳定版为 v0.23.0，最高预发布版为 v0.24.0-beta.7。 [上游快照](https://github.com/vastsa/PI-Desktop/commit/62532ce130a3b03329965ad72e01064b00031062) · [版本记录](https://github.com/vastsa/PI-Desktop/releases) · [Next 原生入口](../App.tsx) · [参考快照来源](../renderer/origin.json)

共同祖先是 2026-10-14 的 `4f6890ec`。与原版 DeckWise 本地 `main` 分开后，双方分别有 1,833 个上游独有提交和 143 个原版 DeckWise 独有提交。上游其中 547 个提交触及桌面渲染源码，这里面也有协议接入、测试导向的调整和针对 Electron 的修复。本清单以用户能看到的改动及其对 Next 的适用性为筛选条件。 [上游提交范围](https://github.com/vastsa/PI-Desktop/compare/4f6890ecd4fd75683168333d433d93720fe9a215...62532ce130a3b03329965ad72e01064b00031062)

## 优先移植

| 页面与改动 | DeckWise-next 现状 | 移植范围与验收 | 上游 |
|---|---|---|---|
| 聊天长消息折叠 | 用户气泡直接显示完整正文。现有复制、消息修订和查找已处理完整消息。 | **小至中。** 原版超过六个实际显示行才折叠，软换行也计入。Next 需要在 NSH 中测量或使用截断能力，搜索命中自动展开，复制及修订仍取全文。验收窄窗口、长教学需求、附件消息和搜索跳转。 | [#2606](https://github.com/vastsa/PI-Desktop/pull/2606) |
| 聊天历史阅读位置 | Next 已修复同一个打开会话里，生成时历史行抖动及轻微上滚后被拉回底部。切换会话时，聊天列表按会话重新挂载。 | **中。** 复用上游按会话保存跟随意图的规则。离开前记录消息 ID 和相对位置，重新进入时恢复。目标在更早的分页里时先补齐历史。验收 A 会话读旧消息、切到 B 再切回 A，以及恢复过程中再次滚动的优先级。 | [#1916](https://github.com/vastsa/PI-Desktop/pull/1916) · [#1952](https://github.com/vastsa/PI-Desktop/pull/1952) |
| 工作面板标签页右键菜单 | 文件、浏览器、编辑器等标签已有各自的关闭路径，标签栏缺少上游的批量操作。 | **小至中。** 增加关闭其它、关闭右侧和全部关闭。全关后保留面板展开，保存失败时按现有规则中止关闭，浏览器和编辑器走原有资源清理。 | [#1904](https://github.com/vastsa/PI-Desktop/pull/1904) |
| 同项目保留文件管理器入口 | 文件面板和选中标签按会话记录。同项目的新会话当前不会继承文件管理器标签。 | **中。** 仅为同项目的目标会话补一个文件管理器标签，尊重目标面板的展开、选中和手动关闭状态。上游同步的是入口，文件位置和编辑状态各自维护。验收同项目、跨项目、手动关闭和未保存文件。 | [#2608](https://github.com/vastsa/PI-Desktop/pull/2608) |
| 查看上下文压缩摘要 | Next 已显示压缩标记和摘要 token 数。Host 已能从压缩条目读取摘要来估算 token，聊天数据投影目前只返回标记和统计。 | **小至中。** 给现有压缩标记增加只读展开，优先显示已保存的摘要，旧记录缺摘要时保留现有标记。验收重开会话、多次压缩和折叠时的滚动位置。 | [#2655](https://github.com/vastsa/PI-Desktop/pull/2655) |

Next 入口与状态证据见 [ChatMessage](../ChatMessage.tsx)、[NativeChat](../NativeChat.tsx)、[Desktop](../native/Desktop.tsx)、[WorkPanel](../native/WorkPanel.tsx)、[Files](../native/Files.tsx) 和 [聊天数据投影](../backend/chat-projection.mjs)。

## 第二批

| 页面与改动 | DeckWise-next 现状和适配重点 | 上游 |
|---|---|---|
| 设置弹窗 | 现在进入设置会走离开当前页的流程。可先把高频设置放入弹窗，让聊天和 WiseOffice 在原处继续工作。设置控件可复用，焦点、退出、草稿及编辑器保存需要一起验收。侧栏新导航、首次引导和版本公告可以各自评估。 | [#2432](https://github.com/vastsa/PI-Desktop/pull/2432) |
| 文件管理器拖入 Composer | Composer 已有附件和文件引用。移植时让文件管理器输出已有引用格式，目录和文件身份仍交给现有 Host 检查。行号范围可作为独立增量。 | [#2580](https://github.com/vastsa/PI-Desktop/pull/2580) |
| 工作面板打开第二个浏览器 | 当前浏览器标签 ID 固定，URL 按会话存。外链可先支持每个标签独立的 URL、前进后退和销毁流程。本地 HTML 预览还受每会话一份 Host 预览的约束。 | [#2490](https://github.com/vastsa/PI-Desktop/pull/2490) · [本地预览](../backend/server.mjs#L374) |
| 聊天过程折叠 | Next 已有工具过程分组、简洁和详细模式，以及手动展开状态。可以移植上游「当前步骤结束后折叠已完成组」的交互，保留用户手动展开，让失败和待审内容仍然可见。 | [#2585](https://github.com/vastsa/PI-Desktop/pull/2585) · [#2587](https://github.com/vastsa/PI-Desktop/pull/2587) |
| 会话标题与项目面包屑 | Next 标题和改名入口分开。上游的项目面包屑和内联标题编辑可以接到现有命名操作，尤其适合从全局搜索进入会话后快速确认所属课件项目。 | [上游标题改动](https://github.com/vastsa/PI-Desktop/commit/e0f713707) |
| 侧栏最近任务和分组显示 | Next 已有时间分组、排序、置顶和运行提示。可按需要引入可配置的侧栏模块和更紧凑的最近列表。若显示「最后回复时间」，应取回复时间，当前排序用的 `updatedAt` 也会随其它会话操作改变。 | [最近列表](https://github.com/vastsa/PI-Desktop/commit/50d202da5) · [侧栏设置](https://github.com/vastsa/PI-Desktop/commit/ac3578bf1) |
| 模型菜单与插件市场 | Next 模型菜单已有搜索、服务商分组和思考强度选择。先补直达模型设置，再看是否需要双栏。插件市场已有文本筛选，服务端分类、排序和分页需要核对市场协议。 | [模型设置入口](https://github.com/vastsa/PI-Desktop/commit/b96de8d99) · [模型菜单](https://github.com/vastsa/PI-Desktop/commit/2fa78dea4) · [插件市场](https://github.com/vastsa/PI-Desktop/pull/2397) |

相应 Next 入口见 [Composer](../native/Composer.tsx)、[AssistantTurn](../native/AssistantTurn.tsx)、[Desktop](../native/Desktop.tsx) 和 [浏览器面板](../native/BrowserPanel.tsx)。

## 需要 Host 配合

- **待审核时直接提交修改意见。** 上游允许用户在等待审批时继续输入，点「发送修改意见」才结束所见版本，发起同一会话的新一轮规划。每个新版本仍需明确审核。Next 聊天和 Host 已有待审拦截及带版本的审批接口，缺少专门的修订提交。应让 Host 校验所见版本、去重并保留草稿重试路径。普通规划和课件业务审核分别接到各自的状态。 [上游修订流程](https://github.com/vastsa/PI-Desktop/pull/2581) · [Next 聊天](../NativeChat.tsx) · [Host 审批](../backend/agents.mjs#L826)
- **任务状态与会话上下文卡。** 上游 Tasks 徽标统计当前会话的后台任务，Next 当前可以从 Host 取会话运行、权限、结束状态，另有定时任务页。课件会话已经显示已归档图片、已保存的讲稿草稿和暂停原因。上下文卡可集中展示这些业务状态和待审版本，数据沿用工作流和审阅接口。上游会话上下文卡包含 Git、文件变更、Task 日志和插件分组，完整适配涉及新的 Host 数据。 [任务徽标](https://github.com/vastsa/PI-Desktop/pull/2634) · [会话上下文](https://github.com/vastsa/PI-Desktop/pull/2648) · [侧栏状态](../native/Desktop.tsx) · [现有课件状态](../native/Workbench.tsx#L118)
- **LAN 手机伴侣、会话协作工作线程、插件卡片。** 这些功能依赖上游的服务、会话路由或插件协议，移植范围超过原生页面。Next 现有客户端连接本机 Host，工作面板和聊天的会话切换也需要按自身生命周期适配。可另立需求评估。 [LAN WebUI](https://github.com/vastsa/PI-Desktop/pull/2623) · [协作分组](https://github.com/vastsa/PI-Desktop/pull/2647) · [Next 客户端入口](../native/api.ts)

## 避免重复移植

- 保留已经修好的单会话滚动跟随逻辑。后续差距是切换会话和页面后的阅读位置恢复。
- Next 已有历史查找、修订、分支和逐会话工作面板。上游相关 PR 可用于核对具体边界，例如从窗口外的历史回复分支和侧栏导航，不必重新实现整个功能。 [历史分支修正](https://github.com/vastsa/PI-Desktop/pull/2430) · [Next 历史测试](../NativeHistory.test.tsx) · [分支测试](../NativeTurns.test.tsx)
- Next 的服务商配置已经有保存期间的表单和关闭保护。后续按单个缺失行为补齐。 [服务商设置](../native/ProviderSettings.tsx)

建议第一批先做长消息折叠、历史阅读位置恢复、标签页右键菜单。同项目文件管理器和压缩摘要各自有独立的验收路径，可随后落地。这里的成本是按本地源码估算，特别是 NSH 文本实际行数和跨平台滚动还需在实现时用原生桌面验证。
