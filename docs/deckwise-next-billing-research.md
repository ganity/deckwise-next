# DeckWise Next 计费调研

## 同类产品如何计费

| 产品 | 用户付费方式 | 账单和余额从哪里来 |
| --- | --- | --- |
| WorkBuddy 个人版与 Buddy One | 套餐额度和加量包。WorkBuddy 优先扣最早到期的积分。官网个人中心可查余额和用量明细。 | Buddy One 官方明确 WorkBuddy、腾讯文档、ima 和腾讯网盘可共享同一份额度，一处使用后其他产品同步减余额。这支持服务端持有账户余额的判断。 [个人 FAQ](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/FAQ) · [Buddy One 积分](https://www.workbuddy.cn/docs/workbuddy/Buddy-One/Credits) |
| WorkBuddy 企业版 | 月额度和加量包。模型的 Token 单价、任务实际使用的 Token 影响积分消耗。 | 管理员可在企业控制台查看成员逐请求用量明细和调整额度。 [企业积分说明](https://cloud.tencent.com/document/product/1831/134339) · [订阅与用量管理](https://cloud.tencent.com/document/product/1831/139899) |
| WorkBuddy 自带 API Key | 自定义模型的费用由用户向模型供应商支付，个人版将 Key 保存在本地。 | 供应商是该模型费用的账单来源。一个任务仍可能额外调用内置模型，例如企业版的联网搜索汇总，并扣少量平台积分。 [个人模型配置](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Model) · [企业模型配置](https://cloud.tencent.com/document/product/1831/134445) |
| Claude Code | 账户订阅内含额度，可开启额外按量付费。API Key 模式按 API 账户结算，云供应商模式按云账户结算。 | `/usage` 的会话金额由本地按 Token 和价表估算。Anthropic 指定 Claude Console 或相应云账单作为权威来源。 [Claude Code 成本说明](https://code.claude.com/docs/en/costs#using-the-usage-command) · [订阅额外用量](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans) |

WorkBuddy 的内部计量接口、冻结和结算顺序未见公开说明。可验证的是网页能查账户余额，多个产品能消费同一笔额度，企业端能管理配额。Claude Code 则明确展示了客户端估算和权威账单各自的来源。

计费单位可以按业务区分。文本模型适合用输入、输出和缓存 Token 记录实际用量。媒体服务可以各自保留时长、字数或生成数量等用量单位。若这些服务从同一个钱包扣费，用户侧的余额、最终扣款和明细应能通过同一套记录核对。自带 Key 的供应商模型账单属于供应商账户。

## DeckWise Next 当前的计费路径

检查了正在开发的 `bun-runtime` 工作树、DeckWise Next 的 `main`、本地 `llm-ha` 工作树和 TrainWise 平台的 `education-main`。以下是源码行为，线上实际部署版本、网关计量开关和租户价目未核对。

| 路径 | 谁记录用量或发起计费 | 谁计算金额和改余额 |
| --- | --- | --- |
| 托管聊天和模型调用 | 桌面发请求并显示会话 Token。llm-ha 检查 TrainWise 返回的使用权限，在启用用量上报时记录供应商返回的输入和输出 Token，可以经 SQLite 待发队列和 Redis 上报 `LLM_CHAT` 或 `LLM_STREAM`。 | 当前平台通用结算把这两类事件归为零费用。按量租户进入托管模型仍要求余额大于零，套餐租户可通过准入。 [模型入口](../backend/models.mjs#L40) · [网关用量事件](../../../llm-ha-worktrees/courseware-par-A/src/api/openai.rs#L1090) · [平台价目白名单](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/PricingService.java#L42) · [平台用量结算](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/UsageEventSettler.java#L82) · [托管模型准入](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/TenantBillingModeService.java#L45) |
| 自带 Key、第三方 OAuth 或本地模型 | 桌面用所配置的供应商地址和凭据发模型请求。 | 该请求的费用或额度以配置的端点及其供应商账户为准。课件媒体拥有独立的 TrainWise 调用和凭据，因此切换聊天模型仍可能产生媒体积分。 [模型路由](../backend/models.mjs#L52) · [媒体客户端](../backend/vendor/main/auth-session.ts#L159) |
| 生图、走报价任务的图层生成和视频 | llm-ha 编排供应商任务，在服务端请求 TrainWise 报价、预留和结算。 | TrainWise 按产出图片数或报价时绑定的视频秒数使用冻结价目，确认失败时释放预留。 [网关调用](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_gateway.rs#L87) · [平台媒体结算](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/GatewayImageBillingService.java#L46) |
| 课件配音、音乐和音乐导出 | 桌面向 TrainWise 提交确认过的报价，平台负责转发并保存回执。 | 配音使用平台价目时按文本长度计费，代码也支持固定价配置。音乐使用配置的固定积分。收到有效的音乐供应商接单回执时即结算，生成成功与否由后续查询返回。 [配音报价](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/courseware/MaicTtsMediaProvider.java#L41) · [音乐固定价](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/courseware/MxapiMusicProvider.java#L12) · [媒体转发、预留和结算](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/courseware/MediaRelayService.java#L128) |
| 充值 | TrainWise 向 pay-core 建单，接收或同步支付状态。 | 订单确认支付后，由 TrainWise 把购得的积分记入租户账户。 [充值服务](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/RechargeService.java#L196) |

桌面的 Bun Host 和本地数据库会保存预留状态、任务 ID 和平台回执，供重启后查回原任务。平台 `PointsAccountService` 负责真正变更同一个租户积分账户。桌面媒体界面可显示单笔报价，完整余额和流水接口在 TrainWise，管理 Web 已接入。另有一条直接转发的 MagicLayers 路由，所查网关处理器有准入校验，未见后续积分结算调用。它与表中的报价图层任务属于不同入口。 [桌面台账](../backend/vendor/main/courseware-local-media.ts#L56) · [租户积分账户](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/PointsAccountService.java#L274) · [TrainWise 管理端账单 API](../../../cloud-web-trainwise/lib/api-client/trainwise-billing.ts#L50) · [MagicLayers 网关](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_media/magiclayers.rs#L37)

## 分散的影响和收敛顺序

1. 先确认托管文本的产品政策。现有代码把余额用作通行条件，将文本用量结算为零。如果产品承诺托管文本按 Token 扣费，这条路径与承诺不符。如果文本属于套餐权益或赠送使用，则需要在桌面把权益、媒体余额和本次扣费分别说清楚。
2. 先统一用户看到的账单。复用 TrainWise 的账户和流水，展示当前付款账户、待结算预留、最终扣费和释放。给一轮 Agent 任务与其多个供应商调用加同一个关联 ID，让用户可以从任务查到每笔费用。涉及团队时仍由平台按权限返回对应明细。
3. 在服务端集中管理价格版本和结算规则。为不同媒体明确约定何时收费，例如供应商接单或产物成功，并记录供应商支出和用户积分两种数值。复用现有积分账户及幂等约束，保留文本异步上报和媒体报价预留两种生命周期。
