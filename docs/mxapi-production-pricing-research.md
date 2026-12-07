# MXAPI 画布接口与供应商价格

2026-12-07 核对。MXAPI 的积分与人民币按 100:1 换算。全站公开价目列出各接口的默认积分，模型级通道接口能进一步显示计价方式和分项费率。DeckWise 的客户售价由 Platform 单独管理，现行口径为 ¥1 = 5 DeckWise 积分。[MXAPI 价目接口](https://open.mxapi.org/api/v2/gemini3pro/v2/channel-points) · [MXAPI 使用指南](https://open.mxapi.org/api-guide) · [DeckWise 计费方案](managed-ai-billing-implementation-plan.md)

## GPT Image

每个型号使用 `POST /api/v2/{型号}`，统一用 `GET /api/v2/gpt-image/task` 查询。模型级通道数据的 `channel_billing_modes` 对当前全部可见通道均为 `token`。图片分辨率、质量、参考图和实际用量会改变一单成本。[MXAPI 在线测试](https://open.mxapi.org/api-test) · [当前测试台接口定义与公式](https://open.mxapi.org/_nuxt/D2H5nAXU.js)

| 上游型号 | 默认或官转通道 | 文字输入／图片输入／图片输出（MXAPI 积分／百万 Token） | 最低扣费（MXAPI 积分） | 依据 |
| --- | --- | --- | ---: | --- |
| `gpt-image-2` | 默认、备用 | 1470／2350／8820 | 5 | [通道价目](https://open.mxapi.org/api/v2/api-channels/ai.gptimage2) |
| `gpt-image-2.5-sunburst` | 官转 | 2275／3640／13650 | 1 | [通道价目](https://open.mxapi.org/api/v2/api-channels/ai.gptimage25.sunburst) |
| `gpt-image-2.5-flare` | 官转 | 2275／3640／13650 | 1 | [通道价目](https://open.mxapi.org/api/v2/api-channels/ai.gptimage25.flare) |
| `gpt-image-2.6-sunburst` | 官转 | 2275／3640／13650 | 3 | [通道价目](https://open.mxapi.org/api/v2/api-channels/ai.gptimage26.sunburst) |
| `gpt-image-2.6-flare` | 官转 | 2275／3640／13650 | 3 | [通道价目](https://open.mxapi.org/api/v2/api-channels/ai.gptimage26.flare) |

GPT Image 2 官转与 2.5、2.6 官转同一分项费率，最低 5 分。五个型号的企业通道分项均为 3650／5840／21900，最低积分与各型号上表相同。供应商把实际分项费用相加后向上取整并应用最低积分。全站价目表的 10 分或 1 分不能用来计算此类订单的实际成本。[GPT 2 通道价目](https://open.mxapi.org/api/v2/api-channels/ai.gptimage2) · [计费说明](https://open.mxapi.org/_nuxt/D2H5nAXU.js)

## 即梦

可用绘图用 `POST /api/v2/{型号}` 提交，用 `GET /api/v2/draw/task` 查询。最新测试台对即梦 4.5、4.5 四图、5.0 普通版和旧 `v2-video-generate`（Seedance 1.0 Pro Fast、1.5 Pro）显示下架。全站价目里仍能查到部分旧接口。[当前测试台下架提示](https://open.mxapi.org/_nuxt/D2H5nAXU.js) · [MXAPI 价目接口](https://open.mxapi.org/api/v2/gemini3pro/v2/channel-points)

| 上游型号 | MXAPI 供应商价格 | 依据 |
| --- | --- | --- |
| `draw-pro`，4.0 | ¥0.16／张，参考图和 1K／2K／4K 同价 | [通道价目](https://open.mxapi.org/api/v2/api-channels/ai.drawpro) · [官方指南](https://open.mxapi.org/api-guide) |
| `draw-5-0-flash` | 输出 9.6 分／张，普通单张合计后取整为 ¥0.10。拆层按产物计 | [通道价目](https://open.mxapi.org/api/v2/api-channels/ai.draw50flash) |
| `draw-5-0-pro` | 每张低／高分辨率输出 24／48 分，首张参考图免费，其后每张 1.6 分。完整订单费用合计后取整 | [通道价目](https://open.mxapi.org/api/v2/api-channels/ai.draw50pro) |
| `draw-5-5` | 活动期每张输入 3.5 分，每张低／高／超高分辨率输出 9.1／16.1／36.4 分。常规分项为 5 和 13／23／52 分。完整订单费用合计后取整 | [通道价目](https://open.mxapi.org/api/v2/api-channels/ai.draw55) |

Seedream 5.5 活动公告截止于北京时间 2026-12-10 00:00。5.0 Pro 和 5.5 的低分辨率上限分别约 261 万和 260 万像素，5.5 的高分辨率上限约 463 万像素。拆层及参考图可能增加实际成本。[MXAPI 活动公告](https://open.mxapi.org/api/v1/announcements?placement=api_test&display_type=modal) · [5.0 Pro 通道价目](https://open.mxapi.org/api/v2/api-channels/ai.draw50pro) · [5.5 通道价目](https://open.mxapi.org/api/v2/api-channels/ai.draw55)

## Seedance 视频

各型号使用 `POST /api/v2/video/{型号}`，统一用 `GET /api/v2/video/task` 查询。全站价目中的 0 分表示没有统一的单次价格。供应商按实际视频 Token 扣积分，估算可用总视频秒数 × 宽 × 高 × 24 ÷ 1024。传入参考视频时将输入秒数计入，并改用有视频输入的 Token 单价。实际费用还受分辨率、宽高比和向上取整影响。[当前测试台价格表与公式](https://open.mxapi.org/_nuxt/D2H5nAXU.js) · [MXAPI 价目接口](https://open.mxapi.org/api/v2/gemini3pro/v2/channel-points)

| 上游型号 | 720p 无／有视频输入刊例价（¥／Token） | 当前页面脚本的折扣 | 720p 16:9 无视频输入 5 秒示例 |
| --- | --- | --- | ---: |
| `seedance2` | 0.000046／0.000028 | 8 折 | ¥3.98 |
| `seedance2-fast` | 0.000037／0.000022 | 5.5 折 | ¥2.20 |
| `seedance2-mini` | 0.000023／0.000014 | 4.5 折 | ¥1.12 |
| `seedance2-5` | 0.000070／0.000042 | 8 折 | ¥6.05 |
| `seedance2-5-flash` | 0.000046／0.000028 | 8 折 | ¥3.98 |

以上示例来自 2026-12-07 加载的测试台脚本。官方页面较早的索引快照把 2.0、2.5 和 2.5 Flash 标为 9 折，实时公开渠道响应只给出动态计费标记，具体商户成交价仍需用账单核实。从上述脚本折扣和公式可推得 720p、16:9 无参考视频时每秒约 ¥0.79488／0.43956／0.22356／1.20960／0.79488，顺序对应表格。Platform 若对视频统一按输出秒数定价，其价格是一项客户费率，包含参考视频、自动时长或其他比例的供应商账单仍需独立核算。[MXAPI 在线测试](https://open.mxapi.org/api-test) · [当前页面脚本](https://open.mxapi.org/_nuxt/D2H5nAXU.js) · [2.5 通道价目](https://open.mxapi.org/api/v2/api-channels/ai.video.seedance25)

## Suno

`POST /api/v2/music/generate` 的 `mv` 支持 `chirp-hawk`（V6）、`chirp-hawk-wild`（V6 Wild）和 `chirp-goose`（V6 Mini）。公开价目 `ai.music` 为 36 分，即 ¥0.36／次，一单可产出两首歌。已确定的 DeckWise 售价为 ¥0.25／次，对应 1.25 DeckWise 积分，按一单成功计一次，与公开上游成本相差 ¥0.11／单。[MXAPI 音乐生成](https://open.mxapi.org/api-test?id=v2-music-generate) · [MXAPI 价目接口](https://open.mxapi.org/api/v2/gemini3pro/v2/channel-points) · [DeckWise 计费方案](managed-ai-billing-implementation-plan.md)

MP3、WAV、M4A 导出各 ¥0.05／次，单查和批查各 ¥0。其他独立接口的公开价目为音效 ¥0.15、Remaster ¥0.36，音频／图片／视频参考上传、整曲合成、歌词时间戳、MV、裁剪、变速各 ¥0.01／次。它们各自使用单独操作级价目。[MXAPI 使用指南](https://open.mxapi.org/api-guide) · [MXAPI 价目接口](https://open.mxapi.org/api/v2/gemini3pro/v2/channel-points)

## 验证范围

以上基于供应商公开网页、公告和无鉴权 GET 接口。商户专属折扣、余额、实际成交和任务结果地址需用商户记录或真实订单验证。
