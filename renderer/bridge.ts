import { IPC, PROTOCOL_VERSION } from '@pi-desktop/shared';
import { classroomView, plan, story, task } from './fixtures';

export const settings = { defaultMode: 'agent', theme: 'dark', language: 'zh-CN', enterToSend: true };
export const version = { name: 'DeckWise · 页面对照', version: '0.17.7', protocolVersion: PROTOCOL_VERSION, platform: 'linux', arch: 'x64' };
export const project = { name: '课件项目（预览）', path: '/preview/courseware' };
export const session = { id: 'preview-session', title: '课件制作（预览）', projectPath: project.path, createdAt: 0, updatedAt: 0, mode: 'agent' };
const profile = { userId: 0, userName: '页面预览', tenantId: 0, tenantName: '本地隔离预览', role: 'OWNER', edition: 'EDUCATION' };
const qr = { status: 'waitingForScan', ticket: 'preview', qrCodeText: 'https://example.invalid/deckwise-ui-preview', expiresAt: Date.now() + 3600000 };
export const unavailable: string[] = [];
const keyOf = Object.fromEntries(Object.entries(IPC.invoke).map(([k, v]) => [v, k]));
const events = new Map<string, Set<(value: unknown) => void>>();
const handlers: Record<string, (...args: any[]) => unknown> = {
  authRestore: () => location.hash === '#auth' ? { status: 'signedOut' } : { status: 'authenticated', profile },
  authStartQr: () => qr,
  authPollQr: () => qr,
  settingsGet: () => settings,
  appGetVersion: () => version,
  appHealth: () => ({ ok: true, protocolVersion: PROTOCOL_VERSION, version: version.version, uptimeMs: 0 }),
  appHostStatus: () => null,
  appGetOnboarding: () => ({ dismissed: true }),
  sessionList: () => ({ sessions: [] }),
  sessionConfigure: (_id, config) => ({ session: { ...session, ...config } }),
  sessionSearch: () => ({ sessions: [], results: [] }),
  providersList: () => ({ providers: [] }),
  providersListModels: () => ({ models: [] }),
  plansPending: () => ({ plans: [] }),
  agentQueueList: () => ({ entries: [], queue: [] }),
  projectGet: () => ({ workspace: project }),
  projectList: () => ({ projects: [] }),
  projectGroupList: () => ({ groups: [] }),
  projectMemoryGet: () => ({ memory: { content: '', entries: [] } }),
  projectGroupMemoryGet: () => ({ memory: { content: '', entries: [] } }),
  projectGroupInstructionsGet: () => ({ content: '' }),
  agentInstructionsGet: () => ({ project: { scope: 'project', path: '/preview/courseware/AGENTS.md', content: '', exists: false } }),
  pluginList: () => ({ plugins: [] }),
  pluginThemes: () => [],
  pluginViews: () => [],
  pluginSettingsDestinations: () => [],
  pluginServices: () => [],
  marketSearch: () => ({ plugins: [], providerId: 'preview', sourceUrl: '' }),
  marketRefresh: () => ({ providerId: 'preview', pluginCount: 0, sourceUrl: '' }),
  skillList: () => ({ skills: [] }),
  mcpList: () => ({ servers: [], statuses: [] }),
  subagentList: () => ({ subagents: [] }),
  subagentCatalog: () => ({ subagents: [], builtins: [], diagnostics: [], projectPath: project.path }),
  scheduledList: () => ({ tasks: [] }),
  pullsList: () => ({ pulls: [] }),
  notificationList: () => ({ notifications: [], unreadCount: 0 }),
  fsList: () => ({ entries: [] }),
  fsIndex: () => ({ entries: [] }),
  systemFontsList: () => [],
  updatesGetState: () => ({ status: 'idle', mode: 'disabled', currentVersion: version.version }),
  coursewareTeamProjects: () => [],
  coursewareTaskGet: () => ({ task: null }),
  coursewareWorkflowGet: () => ({ task, plan, story: location.hash === '#story' ? story : null }),
  coursewareClassroomOpen: () => classroomView,
  coursewareMediaCanvasGet: () => ({ projectId: 'preview', revision: null, document: null }),
  speechGetStatus: () => ({ transcribe: { ready: false }, synthesize: { ready: false }, protocols: [] }),
  closeBehaviorGet: () => ({ behavior: 'tray' }),
  providersOauthVendors: () => ({ vendors: [] }),
  commandShellList: () => ({ configuredId: null, effective: null, fallback: false, choices: [] }),
  // Embedded Electron view geometry has no corresponding surface in this browser.
  pptEditorSetBounds: () => ({ ok: false, preview: true }),
  pptEditorSetVisible: () => ({ ok: false, preview: true }),
  pptEditorConfigureUi: () => ({ ok: false, preview: true }),
};

for (const key of Object.keys(handlers)) {
  if (!(key in IPC.invoke)) throw new Error(`Unknown preview IPC handler: ${key}`);
}

// This bridge never reads DeckWise data or dispatches a real host operation.
window.piDesktop = {
  platform: 'linux', locale: 'zh-CN', channels: IPC,
  async invoke(channel, ...args) {
    const key = keyOf[channel] ?? channel;
    const handler = handlers[key];
    if (handler) return { ok: true, data: await handler(...args) } as any;
    if (!unavailable.includes(key)) unavailable.push(key);
    return { ok: false, error: { code: 'PREVIEW_NOT_CONNECTED', message: `原版页面对照：${key} 尚未连接 NSH / Pi Durable 后端。` } };
  },
  on(channel, listener) {
    const listeners = events.get(channel) ?? new Set();
    listeners.add(listener); events.set(channel, listeners);
    return () => { listeners.delete(listener); };
  },
};
