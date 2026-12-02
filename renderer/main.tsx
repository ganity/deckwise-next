import './bridge';
import React, { Component, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { catalogs, flattenCatalog } from '@pi-desktop/i18n';
import { useAppStore } from './vendor/apps/desktop/src/stores/app-store';
import { createInitialState } from './vendor/apps/desktop/src/stores/slices/initial-state';
import { initLanguageSync } from './vendor/apps/desktop/src/lib/app-language';
import { installScrollbarReveal } from './vendor/apps/desktop/src/lib/scrollbar-reveal';
import { entries } from './catalog';
import { project, settings, version, unavailable } from './bridge';
import './vendor/apps/desktop/src/styles/globals.css';
import './vendor/packages/courseware-runtime/src/maic-quiz.css';
import './reference.css';

await i18n.use(initReactI18next).init({
  lng: 'zh-CN', fallbackLng: 'en', interpolation: { escapeValue: false },
  resources: Object.fromEntries(Object.entries(catalogs).map(([lng, catalog]) => [lng, { translation: flattenCatalog(catalog) }])),
});
installScrollbarReveal(document);
initLanguageSync();
document.documentElement.dataset.platform = 'linux';
document.documentElement.dataset.theme = 'dark';
class Boundary extends Component<{ children: React.ReactNode }, { error: string }> {
  state = { error: '' };
  static getDerivedStateFromError(error: Error) { return { error: error.stack ?? error.message }; }
  render() { return this.state.error ? <pre className="reference-error">{this.state.error}</pre> : this.props.children; }
}
const root = createRoot(document.getElementById('root')!);
const toolbar = createRoot(document.getElementById('reference-toolbar')!);
const initialStore = useAppStore.getState();
function render() {
  const id = location.hash.slice(1) || 'home';
  const entry = entries.find(entry => entry.id === id) ?? entries[0];
  useAppStore.setState({ ...initialStore, ...createInitialState(), ready: true, healthOk: true, settings, version,
    workspace: project, onboarding: { dismissed: true }, bootstrap: async () => {}, ...entry.state } as any, true);
  document.documentElement.dataset.surface = entry.id === 'launcher' ? 'plugin-launcher' : '';
  root.render(<Boundary key={entry.id}><Suspense fallback={<div role="status">载入原版页面…</div>}><div className="reference-page">{entry.render()}</div></Suspense></Boundary>);
  toolbar.render(<>
    <strong>DeckWise 原版页面对照</strong>
    <select aria-label="切换原版页面" value={entry.id} onChange={e => { location.hash = e.target.value; }}>
      {[...new Set(entries.map(e => e.group))].map(group => <optgroup label={group} key={group}>{entries.filter(e => e.group === group).map(e => <option value={e.id} key={e.id}>{e.label}</option>)}</optgroup>)}
    </select>
    <button onClick={() => { document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; }}>明 / 暗</button>
    <small>隔离样例 · 非 NSH 原生页面 · 后端操作未接入</small>
  </>);
}
window.addEventListener('hashchange', render);
Object.assign(window, { reference: { entries: entries.map(({id, label, group}) => ({id,label,group})), unavailable } });
render();
