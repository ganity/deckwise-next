---
name: canvas-media
description: 为 DeckWise 画布生成图片、视频或音乐，或查询原订单和采用已完成的素材。
---

# 画布媒体

在创作会话中先调用 `creative_context`，用当前界面选定的模型和已绑定素材。老师明确要求生成时调用 `creative_generate`，传入实际媒体类型和提示词。基于旧作品生成时，使用原作品的 `source`。续写音乐时使用原候选的 `candidateId`。保留提示词中的素材编号。查询进度时从原订单读取状态，结果以画布中的订单回执为准。

如果当前只提供 `courseware_canvas_get` 和草稿工具，先定位当前草稿，再用可用的 `courseware_canvas_prepare` 或 `courseware_canvas_edit` 保存变更。提交和采用走界面已有操作。

为已保存课件的教学动作生成素材时，先用 `courseware_media_context` 获取真实页面、动作和模型。使用 `courseware_media_prepare` 提交，再用 `courseware_media_refresh` 取回同一个意图的结果。请求状态未知时保留原订单号。

供应商凭据由 DeckWise 的托管服务使用。余额从桌面账户页读取。
