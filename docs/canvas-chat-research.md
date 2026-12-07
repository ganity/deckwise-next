# 课件素材画布的多轮对话

建议每个任务保留一段独立的画布对话。打开画布时恢复上次的聊天和选中的素材，老师点任意图片、视频或音乐的「继续修改」，输入框就显示缩略图、标题和版本。老师可以连续修改，也可以选回旧版再做一个候选。课件对话保持自己的输入框和历史。

## 可以借鉴的产品交互

| 产品 | 公开可核对的行为 | Deckwise 可以采用的做法 |
| --- | --- | --- |
| Lovart | 在画布里点对象或在输入框用 @ 指定对象，都会把目标附到本次生成请求。画布右上角可以找回项目里的会话。选中素材后也能唤起快速修改。[聊天工具](https://www.lovart.ai/docs/how-to-prompt/chat-tools) · [对象选择和快速编辑](https://www.lovart.ai/docs/edit-your-design/customize-your-canvas) | 先选图再说“把太阳放低一点”。发送前能看见所选版本；发送时固定这个版本，等待期间允许老师切去改另一张图。 |
| Adobe Firefly Boards | 选中多张图后可以 Remix，得到一组新候选。选中某一版可以加载该版本的提示词，改好后再生成一组。[官方操作说明](https://helpx.adobe.com/firefly/web/create-mood-boards/firefly-boards/remix-images.html) | 每次修改保留原稿，以选中版本为起点生成候选。课件里已经采用的版本可以继续用于授课。 |
| Jaaz | 画布页为画布和 Chat 提供相同的画布 ID，为 Chat 单独提供会话 ID。选中图片后有显式的“添加到聊天”。[画布页源码](https://github.com/11cafe/jaaz/blob/145dd85067be77e36d400637a595e19a7b07c77a/react/src/routes/canvas.%24id.tsx) · [选图操作源码](https://github.com/11cafe/jaaz/blob/145dd85067be77e36d400637a595e19a7b07c77a/react/src/components/canvas/pop-bar/CanvasPopbar.tsx) | 让画布会话拥有自己的消息、摘要和生成记录。将某个版本放入课件对话，是老师明确执行的动作。 |

## 可以用哪些代码

- dim0 是值得局部复用的 MIT 项目。它的画布对话输入组件能选择是否带上当前选区，对话模块按会话维护滚动摘要。若接入 Deckwise，应保留版权与许可声明，按现有原生 UI 适配选区控件，并检查复制模块所引用的依赖。[画布选区组件](https://github.com/vcmf/dim0/blob/1bf00bae37bf06234271b6e16e014f2395b3d335/webui/src/features/agent/components/chat/input-settings/message-board-context.tsx) · [对话摘要实现](https://github.com/vcmf/dim0/blob/1bf00bae37bf06234271b6e16e014f2395b3d335/webui/src/features/agent/local/conversation-context.ts) · [项目许可](https://github.com/vcmf/dim0/blob/1bf00bae37bf06234271b6e16e014f2395b3d335/LICENSE)
- 第一版沿用 Deckwise 的媒体画布、素材归档和聊天输入组件。现有原生画布的「交给 Chat」会调用主会话的输入接口，需要接入单独的画布会话。复用输入框时绑定画布自己的草稿、消息历史和提交处理函数；图片、视频的实际生成继续走 llm-ha。[原生画布](../native/Canvas.tsx) · [聊天输入框](../native/Composer.tsx) · [已有 Web 画布交互](../renderer/vendor/apps/desktop/src/components/workpanel/CoursewareMediaCanvas.tsx)
- Jaaz 当前公开的社区许可限制修改和随商业产品再分发，许可也专门约束品牌及界面设计。若要嵌入 Jaaz，应先取得相应商业许可。Deckwise 可以用自己的组件实现对象引用、并排预览这些通用操作。[Jaaz 许可原文](https://github.com/11cafe/jaaz/blob/145dd85067be77e36d400637a595e19a7b07c77a/LICENSE)
- 若以后要在 Web 画布上直接手绘、圈注，Excalidraw 提供可嵌入的 React 组件，其 MIT 许可允许使用、修改和分发并要求保留版权和许可声明。接入时仍需把编辑器选区映射到 Deckwise 的素材版本与会话。[组件文档](https://docs.excalidraw.com/docs/@excalidraw/excalidraw/installation) · [项目许可](https://github.com/excalidraw/excalidraw/blob/master/LICENSE)

## 采用和验收

画布可以读取老师已经确认的课题、年级和画风。「放进课件对话」只添加选定版本的附件并保留输入草稿。「用于第 2 页」把归档版本绑定到指定页。课件生成的历史和摘要都只读取课件对话以及老师明确采用的材料。

用一节影子课验证。老师在画布里试了两次夜景，从第一版日景继续修改，最后把日景插入第 2 页。重开任务应能找回画布对话；第 2 页仍引用选定的日景，生成第 3 页的模型请求不含夜景指令。

调研依据为产品官方文档、开源许可和源码。未进行付费试用或验证供应商模型效果。
