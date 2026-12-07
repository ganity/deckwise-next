# MXAPI Agent Skill 与 DeckWise 的接入方式

2026-12-06 核对。官方 Skill 可以作为 DeckWise 自有媒体 Skill 的参考。给教师使用的生成入口宜调用已有的 Bun 媒体服务，由 llm-ha 继续提交订单和结算。官方脚本通过 llm-ha 原始转发可覆盖大部分供应商请求，适合服务侧调用和联调。

## 官方 Skill 已实现的部分

- MXAPI 测试台指向 SkillHub 的 `@csd/mxapi`。本次读取的分发包版本为 `1.0.10`，`SKILL.md` 声明 `license: MIT`，ZIP 未附独立许可证文件。包里包含供 Agent 阅读的说明、Python 脚本、Windows PowerShell 启动器、接口契约及更新脚本。模型别名及路径以包内 `assets/api-contract.json` 为准。[MXAPI 测试台](https://open.mxapi.org/api-test) · [SkillHub 发布页](https://skillhub.cn/skills/@csd/mxapi) · [版本固定的 SKILL.md](https://api.skillhub.cn/api/v1/skills/mxapi/file?path=SKILL.md&version=1.0.10) · [官方分发包](https://api.skillhub.cn/api/v1/download?slug=%40csd%2Fmxapi)
- `mxapi.py` 已支持 `--base-url`、`MXAPI_BASE_URL` 及 `~/.mxapi/config.json` 中的 `base_url`，优先级依此次序。密钥从 `--key`、`MXAPI_KEY` 或同一配置文件加载，通过 `Authorization: Bearer` 发送。`--channel` 发送 `X-Channel`。`image`、`video`、`music` 命令负责上传或读取参考素材地址、提交、轮询和下载。另有 `task` 恢复查询、`models` 及通用 JSON `request`。[官方分发包中的 `scripts/mxapi.py`](https://api.skillhub.cn/api/v1/download?slug=%40csd%2Fmxapi)
- 视频快捷命令接收参考图和首尾帧，`--audio` 控制生成声音。参考视频、参考音频需要按各模型契约走原始请求。提示词中 `@图片/@视频/@音频` 的选择、绑定和校验由 DeckWise 实现。[官方分发包中的 `scripts/mxapi.py` 和 `references/视频生成.md`](https://api.skillhub.cn/api/v1/download?slug=%40csd%2Fmxapi)

## 把地址改为 llm-ha 后的实际兼容性

在服务端，向脚本传 `MXAPI_BASE_URL=<llm-ha地址>/internal/mxapi`，并使用 llm-ha 配置的服务凭据，请求路径就能拼成 `/internal/mxapi/api/v2/...`。llm-ha 移除前缀，校验方法及路径，只接受标记为 `mxapi-relay` 的非平台服务凭据，并用服务器配置的 MXAPI 商户密钥向上游认证。它保留查询、请求体、`X-Channel` 等头部以及上游状态、响应体和 `Location`。[llm-ha 转发实现](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_media/mxapi.rs) · [认证中间件](../../../llm-ha-worktrees/courseware-par-A/src/auth/mod.rs)

| 操作 | 从源码确认的行为 |
| --- | --- |
| 图片、视频、Suno | 逐项对照分发包后，16 个内置图片别名有 15 个提交与查单路径全匹配，例外是已下线的 `jimeng-4x`。6 个内置视频别名全部匹配。Suno 的提交和查单也匹配。 |
| 本地参考图 | multipart 上传路径匹配。上传如果返回相对 `/tmp/uploads/...`，脚本会直接拼到 llm-ha 内部前缀。这个地址既没有转发规则，也无法作为上游的公网素材地址。服务侧如有需要，应沿用业务端已有的参考图处理或显式解析原始上游地址。 |
| 下载 | 脚本直接下载任务返回的 URL，下载时不附 API Bearer。应保留可访问的绝对签名 URL。原始 relay 明确排除 `/api/v2/proxy/resource`。 |
| 自检、余额 | `doctor` 请求 `/api/v2/status` 时不带认证，且该路径无白名单；某些其他公共查询也不发认证。带服务凭据的余额查询看到的是 MXAPI 商户账户。 |

[官方分发包](https://api.skillhub.cn/api/v1/download?slug=%40csd%2Fmxapi) · [llm-ha 转发白名单](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_media/mxapi_routes.txt) · [已有 MXAPI 接口盘点](mxapi-api-inventory.md)

## DeckWise 当前的生成链路

原生画布调用本地 Bun 的 `/api/canvas/media`、`/api/canvas/video`、`/api/canvas/mxapi`。Bun 读取登录身份、整理请求及参考素材、维护任务状态，再调用 llm-ha 的图片、视频、音乐业务路由。桌面 Rust Host 提供本地画布、文件和任务记录 RPC。llm-ha 是另一个 Rust 服务，负责向上游发请求。普通 GPT Image 走 MXAPI，视频走方舟 Seedance，Suno 音乐走 MXAPI。画布的一键生成以 `chargeOnSuccess: true` 进入业务链，按成功结果的用量结算。[画布入口](../native/Canvas.tsx#L68) · [Bun 画布 API](../backend/server.mjs#L1217) · [llm-ha 视频适配](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_media/video.rs) · [业务计费处理](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_gateway.rs#L720) · [Suno 业务处理](../../../llm-ha-worktrees/courseware-par-A/src/api/courseware_gateway/mxapi_music.rs)

直接运行官方脚本还会遇到桌面的执行环境差异。现有第三方 Skill 脚本运行时无网络，有 100 秒限时，产物白名单以课件、文本和图片为主。官方脚本使用异步任务轮询，默认分别允许图、视频、音乐等待 300、900、600 秒，并将文件下载到输出目录。画布 Chat 的现有工具目前只能读取和准备草稿。[桌面 Skill 执行器](../backend/skill-runner.mjs#L88) · [限时及产物处理](../backend/skill-runner.mjs#L220) · [画布 Chat 工具](../backend/agents.mjs#L1293) · [官方分发包](https://api.skillhub.cn/api/v1/download?slug=%40csd%2Fmxapi)

建议给有需要的 Agent 提供一份 DeckWise 自有 Skill，借用官方的参数说明、提示词例子和排错经验，调用与现有生成按钮相同的受控媒体服务。需要让 Agent 真正发起生成时，可以让后端暴露提交和查单工具，沿用已有的个人或团队身份、幂等键、任务归属、产物及积分记录。原始 relay 保持服务侧使用。官方更新脚本也无需进入这个产品链路。

本次只读取公开资料、分发包和当前工作树，未安装或执行官方脚本，未读取凭据或提交付费任务。表中匹配指路径和方法的静态核对，尚未验证生产部署或具体商户的模型可用性。
