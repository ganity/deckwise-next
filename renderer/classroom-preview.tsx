import { createRoot } from 'react-dom/client';
import { FixedCoursewarePlayer } from './vendor/packages/courseware-runtime/src/player/components/courseware/FixedCoursewarePlayer';
import { chinesePlayerLabels, englishPlayerLabels } from './vendor/packages/courseware-runtime/src/player/labels';
import { COURSEWARE_FONT_STYLESHEETS } from './vendor/packages/courseware-runtime/src/player/lib/courseware-fonts';
import { loadMaicClassroom } from './vendor/packages/courseware-runtime/src/player/lib/courseware/load-maic-classroom';
import { loadFixedBuild } from './vendor/packages/courseware-runtime/src/player/lib/courseware/load-fixed-build';
import { loadTeamFixedBuild } from './vendor/packages/courseware-runtime/src/player/lib/courseware/load-team-fixed-build';
import './vendor/packages/courseware-runtime/src/player.css';
import './vendor/apps/desktop/src/styles/courseware-player.css';

const params = new URLSearchParams(location.search);
const token = params.get('token');
const lang = params.get('lang') || 'zh-CN';
const labels = lang === 'zh-CN' ? chinesePlayerLabels : englishPlayerLabels;
const endpoint = `/classroom-preview/data/${encodeURIComponent(token ?? '')}`;
const controller = new AbortController();
const resources: string[] = [];
const root = createRoot(document.getElementById('root')!);
const get = async (suffix = '') => {
  const response = await fetch(endpoint + suffix, { signal: controller.signal });
  if (!response.ok) throw new Error(lang === 'zh-CN' ? '课堂内容已更新，请从课件重新打开播放' : 'Reopen playback from the courseware.');
  return response;
};

const loadFonts = () => Promise.all(COURSEWARE_FONT_STYLESHEETS.map(path => new Promise<void>((resolve, reject) => {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = path;
  link.onload = () => resolve();
  link.onerror = () => reject(new Error(lang === 'zh-CN' ? '无法加载课件字体' : 'Bundled courseware fonts unavailable'));
  document.head.append(link);
})));

async function start() {
  document.documentElement.lang = lang;
  document.title = labels.player;
  const { classroom, revision, fixedBuildId, team } = await (await get()).json();
  await loadFonts();
  controller.signal.throwIfAborted();
  const readBytes = async (member: string) => new Uint8Array(await (await get(`/${encodeURIComponent(member)}`)).arrayBuffer());
  const build = team
    ? await loadTeamFixedBuild(team.selection, team.expected, readBytes, controller.signal)
    : fixedBuildId
    ? await loadFixedBuild(await readBytes('fixed-package'), fixedBuildId, ({ id }) => readBytes(id), controller.signal)
    : await loadMaicClassroom(classroom, revision, async ({ assetId, mimeType }) => {
    const bytes = await (await get(`/${encodeURIComponent(assetId)}`)).arrayBuffer();
    const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
    resources.push(url);
    return url;
  }, controller.signal);
  window.addEventListener('pagehide', () => build.dispose(), { once: true });
  const render = () => root.render(<FixedCoursewarePlayer build={build} labels={labels} width={Math.max(320, Math.min(960, innerWidth - 40))}/>);
  render();
  window.addEventListener('resize', render, { signal: controller.signal });
}

window.addEventListener('pagehide', () => {
  controller.abort();
  root.unmount();
  resources.forEach(url => URL.revokeObjectURL(url));
}, { once: true });
void start().catch(error => {
  if (!controller.signal.aborted) document.getElementById('error')!.textContent = error.message;
});
