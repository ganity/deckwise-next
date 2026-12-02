import { lazy, type ReactNode } from 'react';
// Explicit imports keep every copied page independently reachable and bundled.
const page = (load: () => Promise<any>, name: string) => lazy(async () => ({ default: (await load())[name] }));
const Shell = page(() => import('./vendor/apps/desktop/src/features/app/AppShell'), 'AppShell');
const Plugins = page(() => import('./vendor/apps/desktop/src/pages/PluginsPage'), 'PluginsPage');
const Projects = page(() => import('./vendor/apps/desktop/src/pages/ProjectsPage'), 'ProjectsPage');
const Skills = page(() => import('./vendor/apps/desktop/src/components/settings/AgentSkillsPage'), 'AgentSkillsPage');
const Mcp = page(() => import('./vendor/apps/desktop/src/components/settings/AgentMcpPage'), 'AgentMcpPage');
const Subagents = page(() => import('./vendor/apps/desktop/src/components/settings/AgentSubagentsPage'), 'AgentSubagentsPage');
const SkillMarket = page(() => import('./vendor/apps/desktop/src/components/settings/SkillMarketPanel'), 'SkillMarketPanel');
const McpMarket = page(() => import('./vendor/apps/desktop/src/components/settings/McpMarketPanel'), 'McpMarketPanel');
const ProviderSetup = page(() => import('./vendor/apps/desktop/src/components/settings/ProviderSetupDialog'), 'ProviderSetupDialog');
const SkillEditor = page(() => import('./editors'), 'SkillEditor');
const McpEditor = page(() => import('./editors'), 'McpEditor');
const SubagentEditor = page(() => import('./editors'), 'SubagentEditor');
const Auth = page(() => import('./vendor/apps/desktop/src/features/auth/AuthGate'), 'AuthGate');
const Launcher = page(() => import('./vendor/apps/desktop/src/components/PluginLauncher'), 'PluginLauncher');
const Files = page(() => import('./vendor/apps/desktop/src/components/workpanel/FilesTab'), 'FilesTab');
const Review = page(() => import('./vendor/apps/desktop/src/components/workpanel/ReviewTab'), 'ReviewTab');
const Team = page(() => import('./vendor/apps/desktop/src/components/workpanel/TeamProjectsTab'), 'TeamProjectsTab');
const Canvas = page(() => import('./vendor/apps/desktop/src/components/workpanel/CoursewareMediaCanvasTab'), 'CoursewareMediaCanvasTab');
const Teaching = page(() => import('./vendor/apps/desktop/src/components/workpanel/CoursewareTeachingPanel'), 'CoursewareTeachingPanel');
const Classroom = page(() => import('./vendor/apps/desktop/src/components/workpanel/CoursewareClassroomEditor'), 'CoursewareClassroomEditor');
const Workflow = page(() => import('./vendor/apps/desktop/src/components/courseware/CoursewareChatWorkflow'), 'CoursewareChatWorkflow');
const Ppt = page(() => import('./vendor/apps/desktop/src/components/workpanel/PptEditorTab'), 'PptEditorTab');
const Svg = page(() => import('./vendor/apps/desktop/src/components/workpanel/SvgEditorTab'), 'SvgEditorTab');
const Search = page(() => import('./vendor/apps/desktop/src/components/SearchDialog'), 'SearchDialog');
const ContextInspector = page(() => import('./vendor/apps/desktop/src/components/ContextUsageInspector'), 'ContextUsageInspector');
const ProjectEdit = page(() => import('./vendor/apps/desktop/src/components/ProjectEditDialog'), 'ProjectEditDialog');
const ProjectDelete = page(() => import('./vendor/apps/desktop/src/components/ProjectDeleteDialog'), 'ProjectDeleteDialog');
const Memory = page(() => import('./vendor/apps/desktop/src/components/ProjectMemoryDialog'), 'ProjectMemoryDialog');
const Instructions = page(() => import('./vendor/apps/desktop/src/components/ProjectInstructionsDialog'), 'ProjectInstructionsDialog');
const Rename = page(() => import('./vendor/apps/desktop/src/components/SessionRenameDialog'), 'SessionRenameDialog');
const Releases = page(() => import('./vendor/apps/desktop/src/components/ReleaseNotesDialog'), 'ReleaseNotesDialog');
const Import = page(() => import('./vendor/apps/desktop/src/components/workpanel/CoursewareImportDialog'), 'CoursewareImportDialog');
import { project, session, version } from './bridge';
const close = () => { location.hash = 'home'; };
const fail = (error: unknown) => { alert(String(error)); };
const blockedSave = async () => { throw new Error('原版页面对照：保存尚未连接新后端。'); };
export type Entry = { id: string; label: string; group: string; render: () => ReactNode; state?: Record<string, unknown> };
export const entries: Entry[] = [
  { id: 'home', label: '首页 / Chat', group: '主界面', render: () => <Shell/> },
  { id: 'context-inspector', label: '上下文用量对照', group: '主界面', render: () => <div className="main-pane" style={{height:'100%',display:'flex',alignItems:'flex-end',justifyContent:'center',paddingBottom:32}}><ContextInspector usage={{inputTokens:20000,outputTokens:2000,cacheReadTokens:10000,cacheWriteTokens:0,totalTokens:32000}} turnUsage={{inputTokens:20000,outputTokens:2000,totalTokens:22000}} contextWindow={128000} tools={[]}/></div> },
  { id: 'conversation', label: '对话 / Markdown', group: '主界面', render: () => <Shell/>, state: { activeSessionId: session.id, retainedSessionIds: [session.id], sessions: [session], messages: [
    { id: 'preview-user', role: 'user', content: '请保留 8 页正文，另外增加互动与 Quiz 页面。', createdAt: '2026-11-07T00:00:00Z' },
    { id: 'preview-assistant', role: 'assistant', content: '这是隔离的**页面样例**。\n\n- 正文额度：8 页\n- 互动页面单独增加\n\n> 仅用于检查原版消息样式，不代表任务已执行。', createdAt: '2026-11-07T00:00:01Z', status: 'complete' },
  ] } },
  { id: 'projects', label: '项目管理', group: '主界面', render: () => <Projects/> },
  { id: 'plugins', label: '插件 / 插件市场', group: '扩展', render: () => <Plugins/> },
  { id: 'skills', label: 'Skills / Skill 市场 / 编辑器', group: '扩展', render: () => <Skills/> },
  { id: 'mcp', label: 'MCP / MCP 市场 / 编辑器', group: '扩展', render: () => <Mcp/> },
  { id: 'subagents', label: '子 Agent / 编辑器', group: '扩展', render: () => <Subagents/> },
  { id: 'skill-market', label: 'Skill 市场', group: '扩展', render: () => <SkillMarket installedIds={[]} onBack={close} onInstalled={close}/> },
  { id: 'mcp-market', label: 'MCP 市场', group: '扩展', render: () => <McpMarket installedIds={[]} onBack={close} onInstalled={close}/> },
  { id: 'pulls', label: 'Pull Requests', group: '主界面', render: () => <Shell/>, state: { page: 'pulls' } },
  { id: 'scheduled', label: '定时任务', group: '主界面', render: () => <Shell/>, state: { page: 'scheduled' } },
  ...[['general','通用'], ['ai','AI 偏好 / 语音'], ['shortcuts','快捷键'], ['agent','模型 / Provider'], ['import','导入'], ['projects','项目'], ['account','账户'], ['about','关于 / 更新']].map(([id, label]) => ({ id: `settings-${id}`, label, group: '设置', render: () => <Shell/>, state: { page: 'settings', settingsTab: id } })),
  { id: 'files', label: '文件浏览', group: '工作面板', render: () => <Files/> },
  { id: 'workflow', label: '课件工作区 / 规划 / 审批', group: '工作面板', render: () => <Workflow/>, state: { activeSessionId: session.id, sessions: [session] } },
  { id: 'story', label: '故事方案审批', group: '工作面板', render: () => <Workflow/>, state: { activeSessionId: session.id, sessions: [session] } },
  { id: 'review', label: '变更审阅', group: '工作面板', render: () => <Review/> },
  { id: 'team', label: '团队课件', group: '工作面板', render: () => <Team sessionId={session.id}/> },
  { id: 'canvas', label: '媒体画布 / 图片 / 音乐', group: '工作面板', render: () => <Canvas sessionId={session.id}/> },
  { id: 'teaching', label: '教学 / TTS / 图片 / 历史', group: '工作面板', render: () => <Teaching sessionId={session.id} enabled/> },
  { id: 'classroom', label: '课堂 / Quiz / 互动编辑', group: '工作面板', render: () => <Classroom sessionId={session.id}/> },
  { id: 'ppt', label: 'PPT / WiseOffice 编辑', group: '工作面板', render: () => <Ppt path="/preview/courseware.pptx" tabId="preview-ppt"/> },
  { id: 'svg', label: 'SVG 编辑', group: '工作面板', render: () => <Svg path="/preview/slides" tabId="preview-svg" sessionId={session.id}/> },
  { id: 'new-task', label: '新建课件任务', group: '弹窗', render: () => <Shell/>, state: { newTaskDialog: { projectPath: project.path } } },
  { id: 'new-project', label: '新建项目', group: '弹窗', render: () => <Shell/>, state: { createProjectDialogOpen: true } },
  { id: 'provider-setup', label: '配置模型服务商', group: '弹窗', render: () => <><Shell/><ProviderSetup onClose={close} onSaved={close}/></> },
  { id: 'skill-editor', label: 'Skill 编辑器', group: '弹窗', render: () => <><Skills/><SkillEditor/></> },
  { id: 'mcp-editor', label: 'MCP 编辑器', group: '弹窗', render: () => <><Mcp/><McpEditor/></> },
  { id: 'subagent-editor', label: '子 Agent 编辑器', group: '弹窗', render: () => <><Subagents/><SubagentEditor/></> },
  { id: 'search', label: '全局搜索', group: '弹窗', render: () => <><Shell/><Search open onClose={close}/></> },
  { id: 'project-edit', label: '编辑项目', group: '弹窗', render: () => <><Shell/><ProjectEdit project={project} onClose={close} onSaved={close} onError={fail}/></> },
  { id: 'project-delete', label: '删除项目确认', group: '弹窗', render: () => <><Shell/><ProjectDelete project={{...project, sessionCount: 0}} runningSessionIds={[]} onClose={close} onDeleted={close} onError={fail}/></> },
  { id: 'memory', label: '项目记忆', group: '弹窗', render: () => <><Shell/><Memory project={project} onClose={close} onSaved={close} onError={fail}/></> },
  { id: 'instructions', label: '项目指令', group: '弹窗', render: () => <><Shell/><Instructions project={project} onClose={close} onSaved={close} onError={fail}/></> },
  { id: 'rename', label: '对话重命名', group: '弹窗', render: () => <><Shell/><Rename session={session} onClose={close} onSave={blockedSave} onError={fail}/></> },
  { id: 'releases', label: '版本说明', group: '弹窗', render: () => <><Shell/><Releases currentVersion={version.version} onClose={close}/></> },
  { id: 'courseware-import', label: '课件导入', group: '弹窗', render: () => <><Shell/><Import open sessionId={session.id} initialTitle="课件预览" pptxPath="/preview/courseware.pptx" firstLessonPlan={null} onClose={close}/></> },
  { id: 'auth', label: '微信扫码登录', group: '独立窗口', render: () => <Auth><span/></Auth> },
  { id: 'launcher', label: '插件启动器', group: '独立窗口', render: () => <Launcher/> },
];
