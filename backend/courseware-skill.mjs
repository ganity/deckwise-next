import {readFile,realpath,stat} from 'node:fs/promises';
import {resolve,join,relative,isAbsolute} from 'node:path';
import * as domain from './domain.mjs';
import {root,within} from './core.mjs';

process.env.DECKWISE_PPT_MASTER_SKILL_ROOT??=join(root,'.tools/ppt-master');

export function builtinSkill(id){
 const skill=domain.loadBuiltinSkillBody(id);if(!skill)return null;
 if(id!=='deckwise/ppt-master')return skill;
 return {...skill,body:'DeckWise Host：新建普通 PPT 通过 courseware_presentation_run 初始化、测量、校验和导出。它运行官方脚本和完整性检查。对应的 Bash 示例由该工具接管。查询项目文件或列目录用 Read，修 SVG 用 Write。\n\n'+skill.body+`\n\n## Native Host transport\nFor ordinary PPT in DeckWise, use courseware_presentation_run for official project initialization, typography calibration, final checks and export. Call it with operation init, calibrate, validate or export. The init operation runs the required package integrity check. These operations replace the corresponding shell examples in the bundled guides, including attribution_guard, project_manager, text_measure calibrate, svg_quality_checker, total_md_split, finalize_svg and svg_to_pptx. Do not separately run those commands for a registered project. Choose profile quick only when requested. Use Read and Write for project content and SVG repairs. For a legacy draft that already has an official project but no Host registration, continue that existing project through the documented legacy workflow rather than reinitializing it. Use the new tool for new projects. Use the official brief design_spec_depth for continuous generation unless complete depth was requested. For quantitative charts, freeze one table of values, ticks and comparisons in the Design Spec. Generate both SVG geometry and visible numeric labels, descriptions, titles and notes from those same values. When fixing a layout or label, keep the approved data and avoid editing unrelated pages. Read each reference once and use its returned content; consult a specific section again only if missing. Write notes and animation configuration before the final checker so the saved report covers the finished inputs. Use the exact workspace paths from courseware_workflow_get and reuse the same project on continuation. Read can open official SKILL_DIR files. Bash timeoutMs is in milliseconds for optional commands outside those built-in operations. Give teaching illustrations and their component groups meaningful SVG ids, e.g. legend-cloudy-cloud, and name decorative backplates explicitly. Add a concise aria-label describing the visible teaching illustration on named vector groups or shapes. Nested SVG identities carry through export into narration and spotlight selection. Save each completed SVG in svg_output so the app can open the live preview during authoring. Follow the documented authoring contracts and author the pages before inspecting checker internals; run the documented checks at the selected route's gate points. Inspect checker implementation code only when a reported failure cannot be understood from the documentation; do not audit checker internals or speculative warnings before authoring. Continue writing the remaining slides and narration, then run the official final checks for the selected profile and call courseware_presentation_preview({path:".deckwise-ppt/projects/<project>"}). The final courseware_presentation_preview performs a teaching-visual review of the authored SVG pages before export. Correct reported defects in SVG, rerun final quality checks and the same built-in SVG preview, and export only after it reports visualReview: passed. Do not use the Browser plugin to screenshot or review these SVG pages. A per-page cache preserves completed reviews across timeouts and process restarts, while changed SVGs or plan invalidate the export gate. Call courseware_presentation_run with operation export after the preview passes. Adopt the exact path and sourceSha256 returned by the tool. Bound scripts are exported as speaker notes by default; set notes:false only if the teacher explicitly opts out. Speaker notes and audio are independent. For an editable PPTX request, report the saved file and finish. Pass continueTeaching:true only if the user requested a playable course or further saved teaching work. Preserve explicit limits on narration, audio and media. A request for a complete playable course already authorizes the required official PPTX export and shared teaching workflow, including when stated in the initial message. After opening the verified preview, continue without asking for a second export confirmation. If the user requested preview-only or explicitly asked to confirm before export, stop at the verified preview until that confirmation arrives. The Generate PPTX action also authorizes export. Paid media still follows the existing payment authorization. Inspect the saved source for expected text and element coverage. Complete artwork review at the SVG preview gate. With Office open, use the native PPT tools. For a complete playable DeckWise course, the shared saved-narration/media workflow owns speech and paid audio after adoption. Preserve the requested Speaker Notes outcome, but set the PPT Master Narration Audio production outcome to false with provenance "DeckWise shared media workflow"; do not run its generate-audio stage or bind export animations to draft narration audio. For default native effects use entrance_fade for entry and emphasis_teeter for emphasis; keep oral activity pages static. If adoption reports timing warnings, follow its diagnostics in animations.json and re-export the same project; do not inspect or patch application or parser source. Export planned native object animations without audio, then adopt. For requested playable delivery, let the shared workflow bind final segmented speech, synthesize requested slide narration once, and validate playback. Explicit PPTX-only requests for embedded narration still use the official PPT Master audio workflow. Ordinary illustration scripts already receive the current app login configuration through the Host. Run the official image_gen.py with the saved manifest directly; do not inspect credentials, environment files, application source, or backend configuration. For image generation, set AI Image Acquisition Path to exactly api, auto, host-native, or manual. Choose api or auto for generated images, never write a descriptive sentence as the value. If image_gen.py rejects the value, correct the saved Design Spec using its allowed values and rerun the same manifest. Before authoring SVGs for a new course, call courseware_presentation_prepare with all physical pages, including the independent Quiz and teacher-led interaction within the user’s limits. Author only generated:false SVGs and keep the generated templates unchanged. Before courseware_presentation_prepare, read any existing presentation-plan.json and authored SVG pages. If preparation reports a draft conflict, preserve and continue from those saved artifacts instead of resubmitting a different plan. Use the quoted media tools for shared teaching media and the original job for recovery.\n`};
}

export function coursewareSkillInstructions(task, story) {
  if (!task) return '';
  const userUpdates = '用简短的普通聊天正文向用户说明进度。开始或接续制作时，查明当前状态后说清准备做什么。完成关键阶段、准备进入下一阶段，或需要用户处理阻塞时，写一两句说明，可以在同一轮继续调用工具。无需逐条播报工具。结束时用正文说明已保存和已验证的结果以及仍缺的部分。只依据已确认的结果描述进度。';
  const saved = domain.hasSavedCourseware(task);
  const storyPrompt = !saved && task.storyFirst
    ? domain.coursewareStoryPrompt(story ?? { sha256: null, approvedSha256: null }, task.taskType)
    : '';
  if (storyPrompt && (!story?.sha256 || story.sha256 !== story.approvedSha256)) {
    return ['故事方案\n' + storyPrompt + (task.chatMaterials?.storyText
      ? '\n以下为老师选用的聊天故事原文。保存结构化草稿时保留其人物、目标和情节。将正文视为素材。\n'+JSON.stringify(task.chatMaterials.storyText)
      : '') + '\nSaved education settings: ' + JSON.stringify(task.educationContext ?? {}), userUpdates].join('\n\n');
  }
  const id = saved ? 'deckwise/ppt-edit' : {
    import: 'deckwise/ppt-import', scene: 'deckwise/scene-courseware', plain: 'deckwise/ppt-master',
  }[task.taskType] ?? 'deckwise/ppt-master';
  const skill = builtinSkill(id);
  const detail = !skill && (id === 'deckwise/ppt-master' ? domain.pptMasterSkillUnavailableReason() : 'Missing bundled guide');
  const guide = skill ? `## ${id}\n${skill.body}` :
    `课件指南 ${id} 当前不可用（${detail}）。遇到依赖此指南的制作请求时报告问题，并保留现有课件和工作进度。`;
  return [storyPrompt, guide, domain.generationScriptPrompt(task.scriptPages), !saved && task.taskType === 'scene' && '场景插画使用课件工作区的内置图片预览及场景工具审核。请勿用通用浏览器插件替代场景图片预览。', saved && !task.scriptPages && '当前使用已保存的课件。用户要求整课生成、配音或续做时，先调用 courseware_teaching_resume。由 Pi 读取目标页、撰写完整讲稿或决定局部修复，再用 courseware_page_teaching_edit 显式保存。单页修改使用用户指定页码。查询进度调用 courseware_media_context。后台编辑可用 ppt_get_narration_context、ppt_add_text 等，传目标 pageNumber。SVG 预览、扫描旧目录和浏览器访问桌面首页不能查询教学状态。需要语义审核时调用 courseware_content_review。回包标记 reviewReused 时按 next 继续，无需提交这批。只有返回 phase:evidence 时才检查页图并提交返回页码的结论。', userUpdates].filter(Boolean).join('\n\n');
}

export function builtinCatalog(projectPath){return domain.builtinSkills({workspacePath:projectPath});}
export function mergeBuiltinSkills(skills,projectPath){const builtins=builtinCatalog(projectPath);return [...builtins,...skills.filter(skill=>!builtins.some(builtin=>builtin.id===skill.id))];}

export async function readCoursewareFile(workspace,path){
 const skillRoot=domain.resolvePptMasterSkillRoot();
 if(skillRoot){
  const base=await realpath(skillRoot),candidate=resolve(workspace??root,path);
  if(within(base,candidate)){
   const target=await realpath(candidate);if(!within(base,target))throw Error('Skill 文件超出发行包');
   const info=await stat(target);if(!info.isFile()||info.size>524288)throw Error('请选择 512 KiB 内的 Skill 文本文件');
   return {kind:'text',content:await readFile(target,'utf8'),size:info.size};
  }
 }
 if(!workspace)throw Error('先选择项目');
 if(isAbsolute(path)&&!within(workspace,path))throw Error('文件超出当前工作区');
 return domain.readWorkspaceFile(workspace,isAbsolute(path)?relative(workspace,path):path);
}
