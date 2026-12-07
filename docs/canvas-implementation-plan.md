# DeckWise 素材画布实施方案

2026-12-05 · DeckWise 的 MXAPI 接口和模型统一由 llm-ha 直接转发。Platform 消费计费消息、维护积分账本，按用户和费用来源提供查询。MAIC 不参与画布调用。交互示意见 [入口说明](canvas-entry-guide.html)，选区和会话设计见 [画布 Chat 调研](canvas-chat-research.md)。

## 1. 用户最终得到什么

老师在左侧「课件」展开项目，点项目下的任务，置顶任务也可以从项目上方打开。标题栏「新建任务」和项目名右侧的新建按钮都可以创建普通 PPT、场景式课件、已有 PPT 导入或自由创作任务。建议在每个可编辑任务的标题栏增加「打开画布」。它与现有「工作面板 → ＋ → 媒体画布」打开同一份内容。窄窗口沿用工作面板的单栏切换，返回后恢复原课件输入草稿。

每个任务默认一张画布、一段独立画布对话。画布里可以空白起步，老师选素材时，输入框显示缩略图、名称和版本。老师可以连续修改、从旧版分叉、放大比较和试听。新版本放在来源旁，初始可看见；结果较多时可平移、缩放和「查看全部」。画布重开恢复视口、选区、草稿、消息和在途任务。课件已经建立时可以直接采用；还没有课件时也能完整创作，之后在同一任务进入既有制作流程。

| 老师的动作 | 实际发生的事 | 完成标准 |
| --- | --- | --- |
| 问“这张图适合二年级吗” | 在画布回答，可带选中版本作参考 | 媒体提交次数为零 |
| 选图 V1，说“只把太阳放低”，再说“影子再长一点” | 第一次用 V1 原图生成 V2，第二次用 V2 生成 V3。点回 V1 可产生另一分支 | 可见版本来源，旧图可继续使用 |
| 点「放进课件对话」 | 把选定版本作为真实附件加到当前任务的课件输入草稿 | 原有文字和附件保留，由老师发送 |
| 点「用于课件」 | 显示页缩略图、标题和操作。图片可插入或替换选区，视频可插入目标页，音乐可设为该页配乐 | 采用记录注明页、素材版本及保存状态；撤销采用后课件恢复 |
| 用插图生成视频，再说“把镜头移近，另做一版” | 继承选定版本的提示词及已有参考图，按新要求重新生成；如果老师明确要求编辑或延长原视频，说明该操作依赖网关支持 | 每笔有独立订单、预览和归档，重新生成前明确显示所用素材 |
| 选中一首音乐，说“歌词留下，把风格改得轻快一点” | 从该版取歌词、标题和风格，画布 Chat 拟好修改，用现有音乐生成接口另作一版 | 新旧版均可试听，老师可以导出和采用任一版。要求续写时按所选版本的歌曲 ID 调用 MXAPI 的 extend，并验收原段与续段 |

《影子为什么会变长》的整条验收路径从「自由创作」开始。老师在主 Chat 点名自己的科学课 Skill 写三页讲稿，在画布另试三版图，把选中的 V2 放回主 Chat，然后说「用刚才的讲稿和这张原图做场景课件，把图放第 2 页」。沿用同一任务、原讲稿和选中的图片，仅询问所选制作路径还缺的资料。老师也可以直接采用 Skill 输出的故事或 PPTX，进入已有制作或导入流程。单独验证「直接用原图作背景」与「参考这张图重画」两个动作，前者用归档原件且媒体生成次数为零，后者创建可审核的新候选。只改第 2 页时保留其他页和讲解音轨，改讲解词时才按现有规则解除改动段落的旧配音。[自由创作与既有编辑行为](user-guide.md)

## 2. 工程起点和分工

| 组件及核对基线 | 已有基础 | 本次负责 |
| --- | --- | --- |
| DeckWise，bun-runtime，`d92cb9c` | 原生 NSH、Bun 本地服务、Rust Host Core。已有四种新建入口、任务级画布文档、图片和音乐订单、媒体归档、编辑器审核、教学媒体采用 | 任务准入、画布 UI、独立会话和工具、素材版本、独立视频草稿、附件/课件写入、重启恢复 |
| llm-ha，courseware-par-A，`03ba331` 加工作区改动 | 已有 MXAPI 图片适配、方舟媒体任务、用量事件与 SQLite 待发队列 | 复用供应商配置和转发入口，覆盖 MXAPI 官方开发者接口及其模型，传递上游回执、URL 或文件，发布带用户与费用来源的计费事件 |
| TrainWise Platform，education-main，`35e1af2` | 已有 Redis 消费、租户积分账本、用户 ID、用量明细、课件订单预留与结算 | 为新媒体操作接入计费，增加费用来源字段、查询筛选与汇总，将用量和实际流水关联到发起人 |

桌面为 Host+本地会话架构，画布消息、坐标、草稿放在项目侧。本次按单设备恢复设计；团队使用仍需每笔校验权限，跨设备同步和实时协作不作为这次交付的前置条件。

## 3. 调用链和数据归属

~~~text
DeckWise 任务 → 主 Chat / 独立画布 Chat → Bun + Host → llm-ha
                                                     ├─ MXAPI 各接口和模型（图、视频、音乐等）
                                                     └─ 火山方舟对应模型
音乐结果     MXAPI → llm-ha → DeckWise（原 URL 或原文件字节）
                       若为 URL，DeckWise 直接从该地址获取文件
~~~

模型目录、生成、修改、查单、取回音乐结果或刷新链接，业务请求均发往 llm-ha。网关使用服务端配置的供应商地址与密钥，桌面沿用用户与团队鉴权。音乐结果为 URL 时，下载文件是一次独立的资源读取。调用 MXAPI 的 API 和随返回链接取文件分别验收。方舟视频沿用 5.1 的资产策略。平台登录、余额和账单沿用各自的接口。

~~~text
llm-ha → SQLite billing_outbox → Redis Stream billing:usage:events
       → Platform 按 eventId 去重入库并 ACK → 按原订单及价目结算 → 用户费用明细与积分流水
~~~

上图为新画布的目标。源码中已有通用事件发布和消费。当前课件图、视频的专用订单还通过 Platform 内部报价、预留和原 chargeId 结算，接入与迁移见 6.3。新音乐订单由 llm-ha 持有 MXAPI 回执，经 Redis 通知 Platform 结算。Platform 的账单记录供应商、模型、用户及费用来源，媒体文件和供应商任务交给 llm-ha 与 DeckWise 处理。[网关事件](../../../llm-ha-worktrees/courseware-par-A/src/usage/billing.rs) · [课件专用计费](../../../evo-trainwise-platform/docs/gateway-image-billing.md)

本地工作树的课件目录分派目前列有 image、image-layers、video，桌面音乐 transport 还使用旧地址。接入时先核对部署中的 llm-ha 路由，复用已配置的 MXAPI 转发能力，在桌面目录中映射可用模型、操作与报价。缺少的操作补在 llm-ha → MXAPI 这一跳。音乐、旧任务恢复和教学面板统一注入 llm-ha 地址，移除媒体客户端回落到普通 Platform base URL 的行为。[网关目录](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_gateway.rs) · [客户端装配](../backend/vendor/main/auth-session.ts) · [共享 transport](../backend/vendor/main/courseware-media-transport.ts)

## 4. DeckWise 客户端与本地服务

### 4.1 先解决自由创作准入

「自由创作」已调用 conversationOnly 建会话。Host 的画布读写、图片 prepare/begin、音乐 prepare/export.prepare/begin 目前各自检查 taskType 属于 plain、scene、import。这解释了为何只加一个入口仍无法让自由创作用起来。

将这三处以及新增的视频入口集中到同一条资格判断：绑定有效项目的用户可编辑任务可以拥有画布，包括既有项目内自由对话；继续校验工作区真实路径、所属会话、账号、Agent 写权限及团队权限。普通只读视图按既有规则读取，提交和采用要求写权限。项目内旧 conversationOnly 没有 free 字段，按实际会话和工作区识别；排除系统、临时无项目、不可访问及内部画布子会话。切换任务前后复查身份与目标。测试必须通过正式新建入口创建自由创作任务。[新建任务](../native/TaskDialog.tsx) · [Host 画布](../backend/host-core/crates/host-core/src/rpc/courseware_projects/media_canvas.rs) · [图片](../backend/host-core/crates/host-core/src/rpc/courseware_projects/media_canvas/tasks.rs) · [音乐](../backend/host-core/crates/host-core/src/rpc/courseware_projects/media_canvas/music.rs)

### 4.2 会话、选区和上下文

- **身份有两个用途。** 课件任务的 sessionId 继续用来定位画布、鉴权和查订单，现有 projectId 形如 canvas:<sessionId>。给画布绑定单独的持久化 conversation/thread ID，用它标识消息、模型历史、压缩摘要、队列、停止信号和草稿。服务端持久化所有者映射并校验；不要把子会话 ID 当成个人/团队项目 ID。子会话对普通任务列表隐藏，同一个任务重复打开幂等。
- **两侧独立组装模型请求。** 画布取自己的历史、选中版本、老师已确认的课题/年级/画风，按需取该版本原件。主 Chat 默认只取自己的消息、已发送的附件和已采用的课件状态。主 Chat 的自动检索、历史压缩、工具回传、会话恢复、后台续跑都遵守同一边界。对现有主 Chat 的 canvas_get/媒体上下文工具收窄默认可见范围，用户明确引用时只解析该版本。画布工具允许读写本画布、准备媒体订单；写课件统一走采用动作。
- **一条消息固定一次选择。** 点击发送时持久化来源版本、操作与 messageId。普通问题只回答；修改意图清楚才准备订单；“再改一点”而有两个候选目标时只问要改哪一版。结果按原任务和原父版本归位；用户仍停在该版本可跟随新结果，否则只提示完成。关闭面板或取消等待只影响界面，供应商任务状态按原单查询。
- **复用交互组件。** 原生标题栏复用 openPanel('canvas')，原入口保留。复用 Composer、预览器和附件导入，分别绑定两边的草稿与提交函数。已有 Web 画布内的指针缩放、坐标换算可移植到原生视口；持久化世界坐标和视口。键盘可选择卡片和缩放，多媒体只在可见且用户要求时解码/播放。第一版采用现有组件，开源选区和摘要实现作为参考。[桌面布局](../native/Desktop.tsx) · [媒体画布](../native/Canvas.tsx) · [聊天输入框](../native/Composer.tsx) · [Web 画布](../renderer/vendor/apps/desktop/src/components/workpanel/CoursewareMediaCanvas.tsx) · [Agent 工具注册](../backend/agents.mjs)

### 4.3 素材版本与采用

| 对象 | 在哪里记录 | 最少需要保存什么 |
| --- | --- | --- |
| 画布文档 | 现有 Host 项目存储 | 所属任务、视口、节点布局、选中的版本、文档 revision |
| 对话 | 现有持久会话机制，单独命名空间 | 所属画布、消息和摘要、消息中的源版本引用；原始媒体用引用按需加载 |
| 生成意图与候选版本 | 扩展现有 intent/journal 和候选记录 | 稳定版本 ID、来源版本、发起消息、操作、媒体种类、taskRef、候选 ID、归档引用及 SHA-256。一个音乐订单可有多个候选 |
| 课件采用 | 现有编辑器写入/教学动作和版本历史 | 项目、稳定 pageId、插入或替换对象、源文档 revision、采用的准确素材版本、可撤销的编辑记录 |

版本标号 V1/V2 仅用于显示。素材 ID、候选 ID 和哈希用于查证，不用显示序号或元素位置寻找原件。生成新候选不会更新课件引用。删除草稿或分支只清理失去引用的文件；聊天附件、课件历史和已采用版本均计入引用。沿用旧文档读取器及迁移模式：优先旁存新会话和来源关系；已有归档可以无父版本展示，未知来源留空；滚动升级期间旧客户端只能更新其了解的数据，若共用文档会丢字段则以版本检查拒绝覆盖。文件先暂存、校验再原子归档，最后更新引用。

「放进课件对话」复用真实附件通道，把归档版本放入输入框，不代发消息。「用于课件」先读取最新编辑器上下文，按稳定页 ID 确认插入位置或所选对象，再调用现有编辑命令和保存机制。目标被移动、替换、删除或文件被外部修改时，刷新目标而保留候选。采用操作携带幂等 ID，失败重试避免插两份。编辑器已应用但还没保存，要分别显示状态。导入 PPTX 复用现有工作副本/另存策略。教学页视频或音乐沿用宿主已有的媒体动作与持久化。普通 PPTX 的视频交付需要把 MP4、封面、媒体关系和播放设置写入演示文件，保存再打开并离线播放；若当前宿主仅能写教学动作，就独立排入导出工作项，平台专属播放与 PPTX 嵌入分别标明。[图片审核](../native/ImageReview.tsx) · [教学采用入口](../backend/native-teaching-handler.mjs) · [视频采用回归](../backend/native-video.test.mjs)

## 5. DeckWise 媒体调用清单

原生画布继续通过 Bun 的 `/api/canvas` 读写画布、通过 `/api/canvas/media` 调用画布媒体协调器。现有分发支持 image、music；本期补 DeckWise 本地 video 分发，复用视频客户端。画布 Chat 与按钮调用同一组业务方法，避免在两个入口各拼一套供应商请求。[本地路由](../backend/server.mjs) · [现有原生调用](../native/Canvas.tsx)

| 能力 | 桌面调用顺序 | 本期要做的连接 |
| --- | --- | --- |
| 生成图片 / 基于选图修改 | `models → prepare → quote → submitConfirmed → status → archive` | 修改时将选中的归档图作为新草稿的 reference，锁定其字节哈希、文档和草稿 revision。归档后可预览、添加到主 Chat 草稿、插入或替换指定页。[图片协调器](../backend/vendor/main/courseware-canvas-images.ts) |
| 文字或参考图生成视频 | 通过 `CoursewareVideoMediaClient.models → quote → submit → get/find → download`；归档后再选择教学页 | 新增任务级视频意图，生成时无需已保存的教学页。仅对支持参考图的模型发送 referenceImage。另做一版时沿用文字或已有参考图并明确显示来源。[视频客户端](../backend/vendor/main/courseware-video-media.ts) |
| 生成音乐 / 修改要求后另作一版 | `models → prepare → quote → submitConfirmed → status → preview` | 读取所选版的标题、歌词、风格和纯音乐选项，合并老师的新要求，创建新的 music 意图。选择来源、父子版本关系留在本地；向现有接口发送它接受的生成参数。[音乐请求](../backend/vendor/main/courseware-music-request.ts) |
| 下载音乐 / 采用 | 先按所选候选和格式查本地归档。需要向 MXAPI 取得该格式时，复用导出订单的 prepare、quote、submitConfirmed、status、archive 流程 | 请求摘要绑定歌曲、供应商账户和 MP3/WAV/M4A 格式。旧 MP3 订单沿原摘要恢复。实际下载字节按格式归档，已有归档直接采用。[音乐协调器](../backend/vendor/main/courseware-canvas-music.ts) |

### 5.1 面向 llm-ha 的图片与视频请求

使用已配置的托管媒体网关和用户凭证。目录为 `GET /v1/courseware/media/models?kind=image|video`，报价为对应模型的 quote 入口。图片提交到 `/v1/courseware/media/tasks/confirmed`，视频提交到 `/v1/courseware/media/video/tasks/confirmed`，团队任务由现有客户端选择对应团队路径。提交沿用现有请求摘要算法、Idempotency-Key 及报价凭证。视频当前客户端按输出时长报价，确认时传相同的 durationSeconds；当前工作树对应 720p、4–30 秒，最终以部署版本及有效报价为准。

收到回执保存 taskRef。查询走既有任务 ID 或幂等键及请求哈希。视频下载改用 llm-ha 资产端点，由网关在服务端处理供应商签名地址，Host 验证返回内容并归档，交给编辑器可长久引用的本地文件。对同一版本再次插入或预览时读取本地归档。

**基于原片编辑、延长**是已有需求中需要单独对接的一项。当前视频请求接受文字、可选参考图和 parameters，网关负责构造供应商 content。待 llm-ha 提供可授权的原视频引用、操作类型及相应报价后，桌面再开放对应操作，发送已选原片引用并检验旧片、新片和订单归属。老师明确要求保留原镜头时，先说明当前可做「按新描述另生成一版」，由老师选择后才提交。供应商文档中的能力不直接作为桌面开关。[网关请求实现](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_gateway.rs)

llm-ha 的 Seedance 底层转发测试已有传入原视频、原音频和编辑参数的样例。可复用该适配器，由已鉴权的课件订单解析老师选中的视频版本、校验归属，将该引用纳入报价与幂等摘要。以「保留这段影子实验的开头，再延长两秒」验收，检查上游请求确实引用原片，再检查成片与账单。音乐续写使用 5.2 中的 MXAPI 原曲引用与对应报价。这两项都列为完整需求，只有按原素材完成的分支才能验收为原片或原曲编辑。[Seedance 转发测试](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_media.rs) · [桌面音乐请求](../backend/vendor/main/courseware-music-request.ts)

### 5.2 通过 llm-ha 调用 MXAPI 音乐接口

DeckWise 向 llm-ha 查询音乐模型、生成或修改所选版本、查候选、试听和下载。llm-ha 直接调用 MXAPI，保存供应商任务 ID、候选 ID、状态和错误。原曲续写和翻唱可分别映射到 generate 的 extend 和 cover，引用老师选中的歌曲 ID，按模型能力展示。所有付费动作在首次请求前绑定用户、费用来源、团队、报价、幂等键和请求摘要。[MXAPI 官方指南](https://open.mxapi.org/api-guide)

| MXAPI 返回的音乐结果 | llm-ha 如何响应 | DeckWise 如何消费 |
| --- | --- | --- |
| 下载或试听 URL，包括结果 JSON 里的 URL 或重定向的 Location | 把原 URL 连同完整签名参数交给 DeckWise；遇到下载重定向时保留 Location，网关不代取音频 | 按该 HTTPS 地址直接试听或下载，使用独立的文件请求，不向资源域发送用户或供应商凭据。付费下载链接过期时经 llm-ha 查询同一下载任务刷新 |
| 音频文件字节 | 按原字节流转发，保留适用的状态码、Content-Type 和范围响应头，不转码、不包成 Base64/JSON | 读取字节，按实际格式校验并保存。采用时使用本地归档，课件引用与临时链接的有效期无关 |

老师选择「下载 MP3 / WAV / M4A」时先查同一候选、格式的归档。确需上游下载时，经 llm-ha 向 `POST /api/v2/music/download-mp3`、`download-wav` 或 `download-m4a` 提交该歌曲的 `suno_id`（生成结果中的 `custom_id`）。官方示例先返回下载任务的 `data.task_id`，用它调用 `GET /api/v2/music/task?id=…` 取结果。完成后优先取 `data.result.proxy_url`，需要时解析 `data.result.extend`，分别读取 MP3 的 `download_url`、WAV 的 `wav_file_url` 或 M4A 的 `audio_url`。如上游直接返回文件，按上表转发。官方提示 Suno 下载链接有效期为一小时，按原任务重新查询最新地址。桌面分别记录上游接单、文件归档和课件采用状态。[官方接口测试台](https://open.mxapi.org/api-test) · [MXAPI 音乐接口说明](https://open.mxapi.org/api-guide)

当前桌面导出请求和采用校验以 MP3 为主。实施时把格式纳入下载意图、幂等摘要、缓存键、MIME 和文件校验。三种格式均可下载及保存；对课件宿主不支持的格式，保留原文件并提示可用格式。目标格式需要再次调用供应商时展示该次报价。旧 MP3 归档继续按原规则读取。上游错误正文不能保存为音乐。[音乐请求与校验](../backend/vendor/main/courseware-music-request.ts) · [桌面音乐协调器](../backend/vendor/main/courseware-canvas-music.ts)

### 5.3 MXAPI 全量接口与模型

接入范围覆盖官方公布的全部可用开发者接口、操作模式和模型。llm-ha 维护方法、路由、版本、允许的模型或通道、请求编码、响应类型、计费标识和权限范围的映射，复用已有供应商传输层。相同路径上的模型、模式或版本仍需分别验证。DeckWise 的画布 Chat 和媒体工具共享这份能力目录，教师可从高级操作中调用已接入的创作能力。商户余额、流水和价目也纳入网关覆盖，按账户权限用于报价、管理或对账。教师查看自己的 Platform 账单。共用供应商账户时，查单、取消、批查及导出先按已验证的租户、用户或团队项目限定范围，使用网关登记的上游任务 ID。[全量接口与模型核对表](mxapi-api-inventory.md)

交付按官方清单逐项勾验「网关可调用、DeckWise 对应入口或管理调用、回执与计费正确」。分别覆盖 multipart 上传、GET 查询、JSON、流式响应、异步任务/批查、文件与签名 URL，保留供应商模型参数、分页、状态码和限流信息。对标为已下线或官方页面相互矛盾的条目保留记录，展示实际可用状态。价格按操作、模型和通道匹配，价格表中按时长或其他用量另计的项目需使用相应计价规则。接入方按发布时的目录差异更新覆盖表，避免模型共用 URL 时误判为全部支持。

## 6. 计费需求与实现调整

### 6.1 用量、费率和收费时点

老师在画布试三版图，就是三次有生成成本的操作。回看三张图并把其中一张放入聊天或课件，不产生新的媒体生成订单。画布问答的文本模型用量和媒体生成费用分别记录。租户积分账户、余额、价目优先级和最终流水沿用 Platform，llm-ha 关联任务和计费回执，DeckWise 展示服务端返回值。[既有计费调研](deckwise-next-billing-research.md)

| 操作 | 计价与结算 | 桌面表现 |
| --- | --- | --- |
| 文生图、参考图重绘、按报价拆层 | 按模型与产出张数。普通图预留一张，已有拆层报价路径按最多 17 张预留，按实际产出结算并释放差额。冻结价目保留小数积分精度 | 同一素材每次主动生成新版本是一笔新单。仓库迁移示例为 GPT 图片 1.7 积分/张、Seedream 1.5 积分/张。展示时读取租户实际报价 |
| 文字/参考图生视频 | 按报价确定的模型、规格和输出秒数预留，成功按冻结费率结算，确定失败释放。现有 720p 迁移样例为 8 积分/秒，5 秒对应 40 积分 | 输入时长和提交时长一致。编辑/延长开放前明确账单按新增秒数还是完整输出秒数，并验证有效报价 |
| 音乐生成、按描述重做 | 建议延续每单固定价与供应商有效接单的计费时点。llm-ha 保存 MXAPI 接单回执并发布一条计费用量，Platform 异步按该单的报价结算 | 分别显示已接单、待结算、实际费用和候选进度。一单多首候选按一笔生成计费 |
| 音乐下载（MP3、WAV、M4A） | 每次 MXAPI 实际计费的下载调用独立计量。三种格式当前均为 5 个 MXAPI 积分，即人民币 5 分。llm-ha 上报下载操作及格式，Platform 依订单报价结算 | 同一有效下载任务的轮询、取回已有链接及本地复用无新增下载单。再次发起上游付费下载时显示新报价，另记一笔 |
| 纯画布问答、移动卡片、比较、插入、撤销 | 纯问答按所选文本模型现有权益或 BYOK 政策记录 Token。其余本地操作无模型用量。当前托管聊天计量和媒体扣费分开 | 切换到自带文本 Key 后，托管媒体仍采用 Platform 媒体报价。界面按实际使用方标明来源 |

**下载计费的落点。** 以 `ai.music.download_mp3`、`ai.music.download_wav`、`ai.music.download_m4a` 标识真实上游操作，每个计费调用数量为 1。llm-ha 将租户、用户、`usageSource`、原生成订单、候选、格式、下载订单、供应商任务及冻结价关联，沿用 outbox → Redis → Platform。Platform 为该动作增加按次计价分支，核对供应商成本（整数人民币分）和客户侧费率（Platform 积分，可为小数）。供应商的 5 个积分折合人民币 0.05 元。Platform 按有效租户费率核算老师的钱包，涉及小数积分时沿用现有微积分扣费及账户余量，避免每次下载向上取整。自动操作沿用已有授权和报价，下载订单已接单但结果未知时显示待核对。上游确认退款后，按原下载单处理相应的预留释放或冲正，退款重投幂等。[MXAPI 当前通道价目](https://open.mxapi.org/api/v2/gemini3pro/v2/channel-points) · [MXAPI 计价单位](https://open.mxapi.org/api-guide) · [Platform 计价实现](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/PricingService.java)

| 同一首歌的下载动作 | 新增上游下载任务 | 按当前价目的新增供应商成本 |
| --- | ---: | ---: |
| 首次获取 MP3，获有效下载回执 | 1 | 0.05 元 |
| 双击，或重开后继续轮询原下载任务，用已有链接取回、试听、插入多页 | 0 | 0 元 |
| 同一首另取 WAV，或原单无法恢复后用户明确重新发起付费下载 | 1 | 0.05 元 |
| 请求超时且接单结果未知 | 先查原单及供应商流水，避免盲目重发 | 待对账，保留原订单 |

表中图片和视频的预留、冻结价和释放专指已有课件订单。余额不足或缺价时在供应商提交前返回。整数预留和精确结算的差额通过积分流水及账户小数余量核对。价格取租户有效报价，供应商花费与向老师收取的积分分别记录。在通用事件链上，托管文本当前记录 Token，结算器对 `LLM_CHAT`、`LLM_STREAM` 计零费；按量租户进入托管模型还有余额准入。聊天切换自带 Key 后，其文本费用归对应端点，随后另发的托管媒体单仍按该单报价。[图片价格迁移](../../../evo-trainwise-platform/src/main/resources/db/migration-20261026-gateway-image-prices.sql) · [视频价格迁移](../../../evo-trainwise-platform/src/main/resources/db/migration-20261113-seedance-video-720p-price.sql) · [课件图片/视频结算](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/GatewayImageBillingService.java)

场景里的 MagicLayers 拆层还存在独立的直转入口。所查处理器校验权限并转发任务，未见上述报价或最终结算。画布若复用这个入口，要单独核对它的收费口径；17 张预留只适用于已报价的拆层订单。[桌面拆层客户端](../backend/vendor/main/courseware-magic-layers-media.ts) · [网关直转实现](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_media/magiclayers.rs)

### 6.2 从画布消息到可核对的账单

1. **生成前。** 固定登录身份、真实团队项目、taskSessionId、画布消息、来源版本、操作、模型、计费数量和幂等键。桌面向 llm-ha 取得限额、priceVersion、quoteToken、有效期。沿用当前画布的报价确认行为，并保留现有自动生成流程的既有授权方式。协议中的 confirmed 表示提交绑定有效报价；已有自动流程无需统一增加付款弹窗。过期或更换影响价格的参数要重新报价。
2. **生成中。** 每个付费意图只允许一个提交，网关按身份、团队和原 key/hash 关联上游与 Platform 回执。无论用户从按钮还是画布 Chat 发起、双击、刷新或重启，都先读原单；同键换内容报冲突。生成任务和账务状态独立保存，切走页面后回原任务更新。
3. **展示。** 素材生成记录中显示操作、所用模型、张数/秒数、报价上限、预留、实际扣款或释放和可核对的订单号。按已确认流水汇总任务消费；待结算单单列。缺少最终结果时显示待核对。团队、个人按实际付款账户读取已有余额和明细。桌面缓存和本地 Token 估算不会更新钱包。
4. **恢复。** 图片/视频按原 taskId 或 key/hash 查单。音乐由 llm-ha 在首次提交前记录幂等键，确认 MXAPI 回执后持久化供应商任务及候选。掉线时依据原单查询。缺少可证实的回执时保留结果未知，按原键与账务记录核对。供应商已成功但归档失败，凭原下载任务重取文件，采用失败只重试课件保存。
5. **上线对账。** 用 intentId 贯穿画布消息、素材版本、网关任务和 billingReceipt/chargeId，按权限查看账务；日志不写密钥、签名 URL 或歌词。针对同一报价重复提交、过期、余额不足、确定失败、接单后丢回执、跨团队访问分别建 fixture。同时断言供应商提交次数和 Platform 实际流水笔数，避免“前端只显示一条、后端扣了两次”。[网关图片计费说明](../../../llm-ha-worktrees/courseware-par-A/docs/courseware-images.md)

### 6.3 Redis 用量如何落账，以及专用订单如何接入

**已经存在的通用路径。** 开启 `usage.billing_enabled` 后，llm-ha 为通用聊天或生图请求构造 `llm-ha:{request_id}` 事件，包含调用身份、资源类型、模型及用量。先写本地 SQLite 的 `billing_outbox`，后台向默认 Redis Stream `billing:usage:events` 执行 `XADD`，发布成功才删除待发记录。Platform 消费组默认是 `trainwise-settler`，有效事件按 `eventId` 唯一键写入 `billing_usage_event`，然后 ACK。独立的 `UsageEventSettler` 默认每 30 秒扫描，匹配价格并记录结果。按量租户有实际扣点时核对积分流水；套餐租户按现行通用规则记用量。Redis ACK 供服务端排查投递。桌面凭订单和账本公开的结果显示「待结算」、实扣、零费或异常，无须订阅 Redis。[发布与 outbox](../../../llm-ha-worktrees/courseware-par-A/src/usage/billing.rs) · [消费与 ACK](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/listener/UsageEventStreamListener.java) · [幂等入库](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/UsageEventIngestionService.java) · [结算器](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/UsageEventSettler.java)

| 接入新画布订单时要处理什么 | 当前约束与落地动作 |
| --- | --- |
| 跨轮次、断线和重投 | 一次付费操作固定订单与结算事件 ID，重新投递沿用原 ID。「再做一版」另建订单。用任务 ID 关联一次对话里的多个独立付费动作。沿用租户和用户身份、业务 ID、模型及用量字段，服务端绑定原始报价或预留。供应商每次轮询、每次消息投递都不能变成新的付费操作。 |
| 图片的实际张数、小数点数和失败 | 通用 `IMAGE` 当前优先记录请求张数，通用计价按 `imageCount` 计算。已有课件计费支持实际产出、预留释放及冻结的小数费率。新路径须用确定的产出数并按原报价结算，测试「要三张只出一张」「失败零张」「单张 1.7 积分」。只传 `success=false` 不足以表达释放原预留。 |
| 视频、音乐与导出 | Platform 消费 DTO 能接收 `videoSeconds`，通用计价白名单目前未包含 `VIDEO` 和 `MUSIC`。为新画布事件按模型、操作和报价版本接入视频秒数、音乐生成和按格式下载的计价，生产者补齐对应计量字段。沿用现有价目配置并限定业务范围，避免历史监控事件被追扣。 |
| 现有图、视频订单切换 | 可继续复用报价与预留。切换后的新单由 llm-ha 把终态和待发事件可靠关联，携带原订单、原预留、报价版本和实际产量。Platform 按唯一订单和动作确认或释放原预留，网关查回最终回执。现有客户端要求已结算才接受 ready，需联调等待状态与重开。 |
| 发布与回滚 | Platform 先兼容接收新来源字段并支持对应计价，再启用 llm-ha 新订单和桌面入口。按订单创建时绑定的路径完成结算，防止同一订单在两套机制扣费。关闭新提交后仍支持查原订单、取原文件和核对费用。 |

Redis 重投可由同一事件 ID 去重。还要验证「不同事件 ID 意外指向同一笔原单」、业务终态已保存但 outbox 写入失败、Redis 宕机恢复、消费者入库后 ACK 前重启、ACK 成功但账本延迟。结算器默认只扫描近 24 小时的事件，超窗积压需显式补结算和对账。验收同时检查真实扣款笔数、微积分、释放金额和未处理订单。原单结果未知时保留预留和待核对状态。[Platform 通用计价](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/service/PricingService.java) · [事件查询与计费结果](../../../evo-trainwise-platform/src/main/resources/mapper/BillingUsageEventMapper.xml) · [待确认消息恢复](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/job/UsageEventReclaimJob.java)

### 6.4 Platform 按用户和费用来源记账

账单需要能回答「王老师自己在 DeckWise 画布上花了多少积分，后端 Agent 为她执行任务又花了多少」。每笔新用量复用现有 `tenantId`、`userId`、`resourceType`，增加一个独立字段 `usageSource`（数据库列 `billing_usage_event.usage_source`）。付款账户仍取原订单，用户列记录该次操作归属的人，来源列标明谁发起了这次模型或媒体调用。

| 同一用户的两笔用量 | 来源值 | 用户归属 |
| --- | --- | --- |
| 王老师在画布说「给这页生成一段音乐」，桌面 Chat 调用工具，llm-ha 提交 MXAPI | `DECKWISE_CLIENT`（DeckWise 客户端） | 王老师的已验证 userId。网关查单、异步回执、断线恢复均沿用该订单归属 |
| 后端 Agent 执行王老师委托的备课任务，自行调用同一个 MXAPI 模型 | `BACKEND_AGENT`（后端 Agent） | 从已持久化的受托任务取得王老师的 userId。即使老师从桌面启动了该工作流，Agent 自行发起的模型调用仍归此类 |

1. **在付费操作创建时记下归属。** llm-ha 从已验证的 DeckWise 客户端身份或受信后端服务身份取来源；用户信息取登录上下文或服务端保存的任务委托。登录用户、模型名、producer 和裸请求头都不足以单独区分两个来源。后台服务执行桌面原订单的重试时继承其来源。真正无人发起的后端任务显示「系统任务」，保留空 userId。
2. **从订单传到用量再到流水。** llm-ha 在订单、outbox 和 Redis 事件中带上同一组 `tenantId / userId / usageSource` 与稳定订单号。Platform 自身发起的后端 Agent 用量在其可信任务入口也标记来源。Platform 将字段接入 `UsageEventStreamPayload`、入库映射和 `BillingUsageEvent`。仍走原专用结算的课件订单在预留时保存归属，让确认或释放流水也能追溯。使用现有 `txnId` 或流水的 `refType/refId` 关联用量或原订单，流水的操作员字段保留其原有含义。[llm-ha 事件](../../../llm-ha-worktrees/courseware-par-A/src/usage/billing.rs) · [Platform 入库映射](../../../evo-trainwise-platform/src/main/resources/mapper/BillingUsageEventMapper.xml) · [积分流水](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/domain/BillingPointsTxn.java)
3. **在账单看得到。** 用量及关联消费流水明细展示用户、来源、模型、动作、订单号和实扣积分。允许在原有租户权限内按用户和来源同时筛选，汇总沿用相同条件和时间范围。报表区分实扣、套餐计量、预留及释放。同一笔订单重投或补结算后，新增扣款笔数应为零。[Platform 用量查询](../../../evo-trainwise-platform/src/main/java/com/evo/trainwise/billing/controller/BillingUsageController.java)
4. **兼容与验收。** 来源列允许为空，旧数据和旧生产者缺少可信证据时显示「来源未知」，计入历史总账。新接入的两类付费调用要求有可信来源。用同租户两名老师、同一模型、两种来源验证筛选和合计，再以另一租户验证隔离。用同一订单重投、换来源重放及尝试伪造用户的请求验证归属固定且不产生第二笔扣款。发布先落数据库及兼容消费者，再启用带来源的生产者。

## 7. 桌面开发批次与验收

| 批次 | 开发内容 | 通过条件 |
| --- | --- | --- |
| A · 入口与会话 | 四种任务准入，标题栏打开画布，隔离画布/课件的队列、草稿和摘要，重开恢复视口 | 在画布试“夜景”，主 Chat 继续生成第 3 页。截取主模型实际请求及工具结果，夜景试稿仅出现在画布上下文 |
| B · 图片闭环 | 连接参考图、版本分叉、主 Chat 附件、指定页插入/替换和撤销 | 从 V1 改到 V3，再从 V1 改一版；采用 V2 后关闭重开仍是 V2。切走后完成的任务只归入原画布 |
| C · 视频 | 新增本地视频分发和任务级草稿，连接生成、恢复、归档、教学页采用及 PPTX 嵌入。原片编辑/延长按网关实际支持独立验收 | 无 PPT 时能文字生视频和图生视频，建课件后可采用。教学页和导出 PPTX 分别验证播放。旧服务遇到原片编辑意图时没有误下单 |
| D · 音乐 | 联调生成、修改、正式下载三种格式、URL 与原字节两种交付及采用 | 校验原签名或字节 SHA-256。相同订单断线重取、重新采用不多扣；同一候选先取 MP3 再另取 WAV，供应商计两笔共 0.10 元。验证退款与结果未知两种情况 |
| E · 集成验收 | 本地 Host 回归、Bun 协调器测试、原生 UI 测试；用个人和团队测试账号验证媒体域名及账本 | 双击、超时、重启、离开任务时下单最多一次。余额不足、无权、文件损坏、旧数据均有可理解反馈。课件应用与保存状态准确 |

计费联调先记录部署版本、有效价目、用量发布开关和消费组。新音乐单用模拟 MXAPI 接单回执验证 outbox → Redis → Platform 用量 → 适用的扣款流水。一单多候选、超时和重复投递均只结一次。现有图/视频订单按原 chargeId 核对预留、确认和释放，切换后的订单验证 Redis 事件引用同一份预留。

网络验收分别记录供应商业务请求与文件下载。MXAPI 的目录、生成、修改、查单、试听/导出接口都经过 llm-ha 直达 MXAPI；对新画布断言 Platform 媒体接口和 MAIC 收到的调用均为零。用两个测试结果分别返回带签名 URL 与文件字节，前者仅 DeckWise 文件客户端访问返回的地址，后者仅通过 llm-ha 取得音频；重开和付费下载 URL 过期均先查询原下载任务。

兼容验证覆盖普通 PPT、场景课件和导入 PPTX，另以历史自由创作任务验证旧记录读取。先用桌面端模拟回包覆盖成功、拒绝和结果未知，再在测试环境验证实际账号的模型目录、报价、媒体回放和目标 PowerPoint/WPS 版本。上线时可以逐项开放桌面入口；停用新提交后仍可查看和采用已归档版本。
