# MXAPI 公开接口覆盖清单

2026-12-05 核对。主测试台可见且未标下线的 79 张非示例卡片，按「HTTP 方法 + 完整路径」去重后为 **74 条**。其中 V2 为 49 条、OpenAI 兼容路径为 3 条、V1 为 22 条。Nano 与 GPT 共享兼容路径，三个视频入口共享查单路径。5 个示例复用已有绘图接口。独立的商品套图页、公共价目和官方指南还列有其他接口，见下文。这里的状态描述官方公开资料，商户权限和实际服务状态以联调为准。[官方测试台](https://open.mxapi.org/api-test) · [本次测试台目录版本](https://open.mxapi.org/_nuxt/BUuqujV4.js)

## 主测试台公开操作

下表每条路径保留版本、方法。商户余额和记录导出有账号级数据，llm-ha 接入时仅向有相应权限的调用方提供。[官方操作与参数](https://open.mxapi.org/api-test)

| 版本与能力 | 方法 | 完整路径 |
| --- | --- | --- |
| V2 Gemini 视频 | GET | `/api/v2/veo/task` |
| V2 Gemini 视频 | POST | `/api/v2/veo/generate` |
| V2 Suno | POST | `/api/v2/music/aligned-lyrics`、`/api/v2/music/crop`、`/api/v2/music/download-m4a`、`/api/v2/music/download-mp3`、`/api/v2/music/download-wav`、`/api/v2/music/generate`、`/api/v2/music/sound`、`/api/v2/music/speed`、`/api/v2/music/upload`、`/api/v2/music/upload-image`、`/api/v2/music/upload-video`、`/api/v2/music/upsample`、`/api/v2/music/video`、`/api/v2/music/whole-song` |
| V2 Suno | GET | `/api/v2/music/task`、`/api/v2/music/tasks` |
| V2 系统通用 | GET | `/api/v2/points/balance` |
| V2 系统通用 | POST | `/api/v2/upload/temp-image` |
| V2 绘图 | POST | `/api/v2/draw-4-5`、`/api/v2/draw-5-0`、`/api/v2/draw-5-0-pro`、`/api/v2/draw-5-5`、`/api/v2/draw-pro`、`/api/v2/gpt-image-2`、`/api/v2/gpt-image-2.5-flare`、`/api/v2/gpt-image-2.5-sunburst`、`/api/v2/gpt-image-2.6-flare`、`/api/v2/gpt-image-2.6-sunburst`、`/api/v2/nano`、`/api/v2/nano-pro`、`/api/v2/nano2`、`/api/v2/nano2-1`、`/api/v2/nano2-lite` |
| V2 绘图 | GET | `/api/v2/draw/task`、`/api/v2/gpt-image/task`、`/api/v2/nano/task` |
| V2 视频 | POST | `/api/v2/video/generate`、`/api/v2/video/grok`、`/api/v2/video/grok/extend`、`/api/v2/video/minimax-h3`、`/api/v2/video/seedance2`、`/api/v2/video/seedance2-5`、`/api/v2/video/seedance2-5-flash`、`/api/v2/video/seedance2-fast`、`/api/v2/video/seedance2-mini` |
| V2 视频 | GET | `/api/v2/video/grok/task`、`/api/v2/video/task` |
| OpenAI 兼容 | POST | `/v1/chat/completions`、`/v1/images/edits`、`/v1/images/generations` |
| V1 Gemini 视频 | POST | `/api/v1/veo/generate` |
| V1 Gemini 视频 | GET | `/api/v1/veo/task` |
| V1 Suno | POST | `/api/v1/music/aligned-lyrics`、`/api/v1/music/crop`、`/api/v1/music/download-m4a`、`/api/v1/music/download-mp3`、`/api/v1/music/download-wav`、`/api/v1/music/generate`、`/api/v1/music/speed`、`/api/v1/music/upload`、`/api/v1/music/upsample`、`/api/v1/music/video`、`/api/v1/music/whole-song` |
| V1 Suno | GET | `/api/v1/music/task`、`/api/v1/music/tasks` |
| V1 系统通用 | GET | `/api/v1/task-records/export` |
| V1 绘图 | POST | `/api/v1/draw`、`/api/v1/draw-4-5`、`/api/v1/draw-pro`、`/api/v1/images/gemini3pro/v2` |
| V1 视频 | POST | `/api/v1/video/generate` |
| V1 视频 | GET | `/api/v1/video/task` |

### 模型与操作参数

- Nano 的 OpenAI 模型别名为 `nano-banana`、`nano-banana-pro`、`nano-banana-2`、`nano-banana-2-lite`、`nano-banana-2.1`。GPT 兼容路径接受 GPT Image 2、2.5 与 2.6，其中后两代各有 Sunburst、Flare。即梦单列 4.0、4.5、5.0、5.0 Pro、5.5。覆盖测试要包含模型、通道、参考图、分层模式及同步/异步返回。[绘图目录、参数与示例](https://open.mxapi.org/_nuxt/BUuqujV4.js)
- 即梦通用视频表单提供 Seedance 1.0 Pro Fast、1.5 Pro。Seedance 2.0、2.0 Fast、2.0 Mini、2.5、2.5 Flash 各有自己路径。MiniMax H3 有独立提交，共用视频查单。Grok 支持 `grok-imagine-video`、`grok-imagine-video-1.5` 及单独的视频延长操作。Gemini 视频入口有 `veo-3.1-fast`、`veo-3.1-quality`、`veo-3.1-lite`、`omni-flash`。参考图、原视频/音频、时长与分辨率按各模型的文档传递。[视频模型目录](https://open.mxapi.org/api-test)
- Suno V2 的 16 个操作涵盖音乐生成、音效、单查/批查、三种格式下载、音频/图片/视频上传、整曲合成、歌词时间戳、Remaster、MV、裁剪、变速。生成的 `mv` 可选 `chirp-hawk`、`chirp-hawk-wild`、`chirp-goose`。同一路径还支持 `extend`、`upload_extend`、`cover`，需要传对应原曲引用。音效操作另列 `chirp-crow`、`chirp-fenix`，Remaster 另列 `chirp-carp`、`chirp-bass`、`chirp-up`。[Suno 参数与示例](https://open.mxapi.org/_nuxt/BUuqujV4.js)

## 主测试台之外的公开操作

| 来源 | 接口或待核实事项 |
| --- | --- |
| 商品套图独立文档 | `POST /api/v2/ai/generate-selling-points`、`POST /api/v2/product-showcase/generate-plan`、`POST /api/v2/product-showcase/generate-images`、`GET /api/v2/product-showcase/task`。页面另外调用 `GET /api/v2/product-showcase/modules` 取可选模块。卖点分析支持同步、流式、异步模式。[商品套图](https://open.mxapi.org/product-showcase) · [页面接口定义](https://open.mxapi.org/_nuxt/BDifidzF.js) |
| 价目及绘图别名 | 指南公开 `GET /api/v2/gemini3pro/v2/channel-points`、`GET /api/v2/points/logs`，后者也出现在隐藏目录。另列 `POST /api/v2/draw` 和 `POST /api/v2/images/gemini3pro`。与主测试台同功能的其他路径分别做协议测试。[公开价目](https://open.mxapi.org/api/v2/gemini3pro/v2/channel-points) · [官方指南](https://open.mxapi.org/api-guide) |
| 测试台前端使用的辅助地址 | 可观察到 `GET /api/v1/gemini3pro/v2/channel-points`、`GET /api/v2/api-channels/{identifier}`、`GET /api/v2/stats/success-rate`、`POST /api/v1/upload/temp-image`、`POST /api/v1/upload/delete-temp-image`。签名下载链接可能指向 `/api/v2/proxy/resource`，应使用供应商返回的完整链接。网页还读取公告 `GET /api/v1/announcements`。这些页面依赖的对外支持级别以供应商确认或商户联调为准。[页面数据源](https://open.mxapi.org/_nuxt/BUuqujV4.js) |
| Sora | 首页介绍 Sora 2 / 2 Pro，价目有 `ai.sora.query`、`ai.sora.query.character`。此次公开测试台未给出可核对的提交路径、参数和鉴权契约，保留为待补证的覆盖项。[首页](https://open.mxapi.org/) · [公开价目](https://open.mxapi.org/api/v2/gemini3pro/v2/channel-points) |

## 隐藏与已下线

按方法与完整路径去重后，主测试台配置另有以下 4 项仅隐藏和 12 项明确标记下线。隐藏的 V2 余额卡片另有公开的同一路径，已计入上表。指南还展示即梦 4.5 四图模式，采用测试台较明确的下线标记。[测试台发布配置](https://open.mxapi.org/_nuxt/BUuqujV4.js) · [官方指南](https://open.mxapi.org/api-guide)

| 测试台状态 | 方法 | 完整路径 |
| --- | --- | --- |
| 仅隐藏，商户可用性待核实 | DELETE | `/api/v2/video/task` |
| 仅隐藏，商户可用性待核实 | GET | `/api/v2/points/logs`、`/api/v2/video/tasks` |
| 仅隐藏，商户可用性待核实 | POST | `/api/v1/images/gemini3pro` |
| 明确已下线 | DELETE | `/api/v2/seedance/assets/groups/{group_id}`、`/api/v2/seedance/assets/{asset_id}` |
| 明确已下线 | GET | `/api/v2/seedance/assets`、`/api/v2/seedance/assets/groups`、`/api/v2/seedance/assets/groups/{group_id}`、`/api/v2/seedance/assets/task`、`/api/v2/seedance/assets/{asset_id}` |
| 明确已下线 | PATCH | `/api/v2/seedance/assets/groups/{group_id}` |
| 明确已下线 | POST | `/api/v1/draw-4-5-four-images`、`/api/v2/draw-4-5-four-images`、`/api/v2/seedance/assets`、`/api/v2/seedance/assets/groups` |

## 音乐下载价格和结果形态

`ai.music.download_mp3`、`ai.music.download_wav`、`ai.music.download_m4a` 的公开 `point_cost` 均为 5。MXAPI 按 100 积分兑 1 元计算，即每次每个格式 0.05 元。单查和批查的公开价格均为 0。此价格属于供应商账户，用户侧扣多少 DeckWise 积分取 Platform 有效费率。[MXAPI 实时价目](https://open.mxapi.org/api/v2/gemini3pro/v2/channel-points) · [积分换算](https://open.mxapi.org/api-guide)

提交下载携带 `suno_id`，值为原歌曲的 `custom_id`。三种 V2 下载的文档示例均先返回 `data.task_id` 与 pending。按原下载任务调用 `GET /api/v2/music/task?id=…`，完成后优先取 `data.result.proxy_url`。原始 URL 也可位于 `data.result.extend` 的 JSON 字符串中，WAV 对应 `wav_file_url`、MP3 对应 `download_url`、M4A 对应 `audio_url`。llm-ha 原样返回 URL，DeckWise 读取该文件。若实际接口返回音频字节，按实施方案原样流式转发，单独检验这条兼容分支。[官方三种下载的请求与结果](https://open.mxapi.org/_nuxt/BUuqujV4.js)

本次采用公开只读资料。官方文档页加载绘图、视频、V2 文档所用的后台请求在核对时返回 HTTP 502，商户专有项和未公开的模型仍需供应商清单补证。上线前重新比较版本、方法、路径、模型、通道与上下线状态；每个已确认操作应有一条请求/回包契约验证，付费端点另核对实际订单与账单。[官方文档页](https://open.mxapi.org/api-docs) · [文档数据源](https://open.mxapi.org/api/docs?type=all)
