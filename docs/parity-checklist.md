# 原版逐项核对记录

2026-11-07。原版只读：`deckwise-desktop-worktrees/courseware-par-A`。本轮仅修改 deckwise-next，未执行 Cargo/rustup。

| 项目 | 原版依据 | 本轮结果 |
|---|---|---|
| 模型菜单服务商过滤 | useComposerModelMenu：enabled 且 hasSecret/hasOauth/authKind=none | 已修正，排除禁用及缺凭据服务商 |
| 模型可选范围 | composerModelsForProvider | 直接复用，仅列已配置模型、去重并兼容 defaultModelId |
| 账户标签和模型别名 | composerProviderDisplayName / composerModelDisplayName | 直接复用；显示 OAuth 账户标签和 binding.alias |
| 模型身份匹配 | composerModelBinding | 直接复用，支持原版大小写及等价模型身份匹配 |
| 思考级别 | session-thinking.ts、model.ts 的按模型能力选择规则 | 复制原 providerThinkingLevels/resolveComposerThinkingProvider，结合模型 binding 限制；包含 minimal/xhigh/max；无推理能力只提供 off |
| 侧栏日期排序 | Sidebar compareSessions/compareOptionalDate | 增加创建日期降序；修正字符串日期比较为真实时间比较、缺失/非法日期放末尾、同值按 id 稳定排序；名称比较忽略大小写 |
| 生成期间发送 | ComposerToolbar runActive + hasDraftContent、useComposerSubmit | 已接通真实 followUp/Alt+Enter steering；忙碌草稿显示发送、空草稿显示停止。真实队列支持移动/编辑/移除，独立立即发送优先调度仍未迁移 |
| 完整模型搜索和分组菜单 | ComposerModelPicker | 已改为单按钮、根菜单/子页、搜索、服务商分组和选中标记；已接入目录数据、能力徽标、上下文信息和模型家族搜索；完整方向键焦点协议仍未对齐 |
| 侧栏归档、置顶及排序偏好持久化 | Sidebar sessionMeta / sessionView | 尚未完整迁移；本轮日期排序不表示这些功能已完成 |

原模型帮助函数通过 `scripts/copy-composer-foundation.mjs` 从原版只读构建。只导出需要的函数，避免引入 shared 整体初始化；生成模块 10576 字节。`native/origin/composer-source.json` 记录原文件及实际依赖的 SHA256；`session-thinking.ts` 为原文件直接复制。手写声明描述原生输入区使用的原版函数导出。

验证：`NativeComposer.test.tsx` 8 项原生 GTK 点击回归通过，包含不可用服务商过滤、账户/别名展示及按模型选择最高思考级别。报告 `.tools/results/model-parity.xml`。`node --test native-session-order.test.mjs` 通过，覆盖时区差异、非法日期、升降序、同名及日期相同的稳定次序。类型检查、原生界面构建通过。

本轮未调用真实付费模型，未修改原版、业务数据或 Rust 工具链。其他页面仍需继续按具体行为核对；不以入口数量作为完成证明。

更深入的对话区逐项核对、桌面窗口修正与最新验证见 [对话区深入核对](chat-deep-parity.md)。


2026-11-08 续验：真实 Durable 队列及助手思考/工具过程已接入，展开状态跨轮询保存。新增 GTK 4/4、原输入区 12/12、原页面 4/4、后端 8/8，类型检查及构建通过。数据重开、队列事务、运行绑定转向、重复提交和停止均有验证。具体文件、证据及剩余缺口见上述对话区文档第三轮；不表示完整 Chat 已迁移。


2026-11-08 第四轮：原版 turn/过程投影函数已直接复用。一轮内说明、思考与工具进入同一过程，最终回答及错误单独展示；调用与结果合并，整轮复制及统计已接，详细/精简设置可保存。流式结算保留披露状态。验证与具体缺口见对话区文档第四轮；子 Agent、修订/分叉、历史锚点仍未迁移。


2026-11-08 第五轮：草稿/历史图片缩略图、图片/文本附件右侧只读预览、失败回退与重试已接入，使用原路径解析与大小限制。跨会话迟到请求、草稿保留及移除后的绑定有原生回归。PDF/Office 只显示元信息，专用查看器仍未迁移；详细证据和边界见对话区文档第五轮。


2026-11-08 第六轮：Linux 桌面退出已复现为 WebKit 沙箱/AppArmor 不兼容，增加创建前检查与浏览器编辑降级，保持正式沙箱开启。PDF/Office 只读分页查看、原生文件拖放、Durable 修订分支和历史搜索定位已接；见 [实现、边界与验证](native-crash-and-chat-completion.md)。
