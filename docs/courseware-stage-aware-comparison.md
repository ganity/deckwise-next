# 课件生成和导入对照记录

参照 DeckWise 的 `feat/courseware-stage-aware-scene` 提交 `97fd81fa3`。对照从用户入口追到工具、保存、再次读取和 WiseOffice 播放。本地验证使用隔离项目与测试素材，原有课件保持原文件。

| DeckWise 文件 | 当前程序的对应路径 | 核对结果 |
| --- | --- | --- |
| `courseware-presentation.ts`、`courseware-presentation-prepare.ts` | `backend/vendor/main/` 同名文件 | 两个文件内容一致。PPT Master 校验通过后先展示页面预览，经确认才导出并登记 PPTX。 |
| `courseware-presentation-review.ts`、`CoursewareChatPresentation.tsx` | `backend/vendor/main/courseware-presentation-review.ts`、`native/Presentation.tsx` | 当前 Host 渲染保存件执行源文件检查，课件工作区打开 SVG 页面预览。 |
| `courseware-scene-plan.ts`、`courseware-scene-workflow.ts`、`courseware-scene-image-pipeline.ts`、`courseware-scene-master-review.ts` | `backend/vendor/main/` 同名文件 | 四个文件内容一致。流程在首图可查阅时停下来等确认，其余页继承所选风格，拆层重试沿用原任务。 |
| `courseware-scene-deck.ts`、`courseware-scene-staging.ts` | `backend/vendor/main/` 同名文件 | 按本地 Host 调用适配。编译生成可编辑的 PPTX，独立 Quiz 和口头互动跟原页绑定，集成测试重读已保存结果。 |
| `courseware-chat-workflow.ts`、`CoursewareChatContinue.tsx` | `backend/vendor/main/courseware-chat-workflow.ts`、`native/CoursewareChatContinue.tsx` | 未完成项保留缺失原因。继续前重查保存版本和缺项，语音与测验配图继续沿用各自的原任务。 |
| `courseware-import-file.ts`、`import-start.ts`、`CoursewareImportStart.tsx` | `backend/vendor/main/courseware-import-file.ts`、`native/CoursewareImportStart.tsx` | 导入文件入口内容一致。恢复编辑器加载期间选择教案和外部讲解稿，并识别当前项目下同一课件的相对路径。开始完善课件仍等已保存页面读完才可用。 |
| `page-narration-candidate.ts`、`courseware-narration-batch.ts`、`courseware-content-review.ts` | `backend/vendor/agent-runtime/courseware/` 与 `backend/vendor/main/` 同名文件 | 对照起草、分批重试和保存后复核。普通与场景正文的讲解都要覆盖保存的教学目标，已选用的原稿按原话保留。 |
| `courseware-saved-narration.ts`、`courseware-native-narration.ts` | `backend/vendor/main/` 同名文件 | 修复向已有口答的导入页补讲解时丢失原动作的问题。重读 PPTX 验证讲解、口答和其他页音频。 |
| `courseware-narration-visuals.ts`、`courseware-saved-animations.ts`、`courseware-teaching-effects.ts` | `backend/vendor/main/` 同名的讲解、动画文件以及 `courseware-teaching.ts` | 当前将效果修改校验放在 `courseware-teaching.ts`。参考版本普通页按名称查找形状，同页同名时原生动画写入失败。现在写入和保存都按 PPTX 内部形状编号定位。普通生成回归重读同名对象的绑定，用 WiseOffice 播放语音、聚光、高亮和原生动画，并再次保存检查效果。 [修复前](../.tools/results/duplicate-shape-animation-red.log) · [修复后](../.tools/results/duplicate-shape-animation-green.log) |
| `ppt-editor-ipc.ts`、`courseware-native-sidebar.ts`、`courseware-classroom.ts` | `backend/native-teaching-handler.mjs`、`backend/vendor/main/courseware-native-sidebar.ts` | 修复正文讲解与口答同页时的教学视图失效。课堂读取复用经过保存版本校验的路径。按参考分支将媒体只读操作移出保存队列，保存顺序和等待上限继续生效。 [队列测试](../.tools/results/teaching-objects-sidebar-final.log) |
| `ppt-editor.ts`、`courseware-workflow.ts`、`courseware-assessment-media.ts` | `office.mjs`、`backend/vendor/main/courseware-assessment-media.ts` | 顶部音频进度计入与当前保存版本匹配的 Quiz 和口答配音。要求配图时，缺图仍会阻止教学进度显示齐备。 |
| `ppt-edit/SKILL.md`、`ppt-import/SKILL.md`、`scene-courseware/SKILL.md` | `fixtures/skills/`、`backend/courseware-skill.mjs` 及工具注册表 | 对照了讲解来源、授权、预览、继续和失败恢复。保留当前工具参数与分批上限，PPT Master 继续使用随应用加载的脚本。 |

场景素材下载、拆层和编译还逐段对照了 `courseware-scene-context.ts`、`courseware-scene-generation.ts`、`courseware-scene-generator.ts`、`courseware-scene-image-assets.ts` 和 `courseware-scene-images.ts`。当前 Host 使用异步图片解码，编译回传校验值，首图确认前后都核对最新候选。`courseware-classroom-timeline.ts` 另外支持将 PPT 原生组中的可辨认子元素映射到桌面播放动作。

## 保存与播放验证

先重读每条路径的保存数据，检查讲解、音频绑定、课堂题目和教学动作，再进入播放。模型和付费媒体供应商使用测试响应，应用实际生成或导入 PPTX，WiseOffice 读取保存数据并播放测试音频。

| 路径 | 样本 | 验证结果 |
| --- | --- | --- |
| 普通生成 | 1 页 | 程序完成预览、确认、导出并打开 WiseOffice。正文缺少教学要点时保留待处理状态。正文讲解与口答同页曾报教学视图失效。修复后在桌面 1 实际点击「幻灯片放映」，2.6 秒音频播放至结束，触发聚光、高亮和原生动画。点击「教师继续」后显示本页教学播放完成。 [桌面日志](../.tools/results/desktop1-import-U2xd9W/native-desktop1-ordinary-trusted-final.log#L255) · [回归日志](../.tools/results/mixed-ordinary-playback-green.log) |
| 场景生成 | 1 页播放样本 | 保存数据含与当前题目绑定的语音。桌面 1 播放 Quiz，语音播到结束，实际显示问题和选项。编辑器顶部曾显示音频 0/1，修复后浏览器回归覆盖音频就绪、错误和正确选项、教师继续。 [桌面日志](../.tools/results/desktop1-import-U2xd9W/native-desktop1-scene.log) · [交互回归](../.tools/results/native-sidebar-quiz-playback-final.log) |
| PPTX 导入 | 3 页 | 编辑器加载时可选择自定义讲解稿。路径回归覆盖项目相对路径及另一个项目的同名文件。重读保存件确认新讲解在原口答前，另一页的原讲解和音频保留。桌面 1 用幻灯片放映验证语音、聚光、高亮和原生动画。 [导入入口回归](../.tools/results/import-workspace-path-green.log) · [保存回归](../.tools/results/import-checkpoint-final.log) · [桌面日志](../.tools/results/desktop1-import-U2xd9W/native-desktop1-full-actual-play.log) · [音频日志](../.tools/results/desktop1-import-U2xd9W/native-desktop1-verified-playback.log) |

测试输入写入隔离项目，人工补写交付课件和付费供应商调用均为 0 次。桌面放映按钮和「教师继续」由桌面点击触发。另有 1 次退出 GNOME 概览恢复窗口显示，普通课件的控件探针复位了侧栏的位置。普通和场景生成回归共 23 项通过，教学定向回归 10 项通过。最后一次教学侧栏改动后，普通生成及导入的 WiseOffice 播放、场景 Quiz 配音和交互、类型检查全部重跑通过。真实供应商从全新任务到配音交付的验证仍待执行。 [普通及导入复测](../.tools/results/native-sidebar-live-rerun.log)

形状编号修复后，生成与流程回归 23 项通过，普通生成和导入分别在 WiseOffice 重验保存及放映，场景 Quiz 重验配音播完、答错重试、答对和教师继续。 [流程回归](../.tools/results/duplicate-shape-verify-skills.log) · [普通放映](../.tools/results/duplicate-shape-animation-green.log) · [导入放映](../.tools/results/duplicate-shape-import-playback.log) · [测验播放](../.tools/results/duplicate-shape-quiz-playback.log)
