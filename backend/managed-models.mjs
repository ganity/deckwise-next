import {managedAccessToken} from '../model.mjs';
import {modelIdsMatch} from '../native/origin/composer-models.js';
import {contextWindow} from './context-usage.mjs';

export const managedProviderId = 'deckwise-managed';
export const managedModelId = () => process.env.DECKWISE_LLM_MODEL?.trim() || 'deepseek-v4-1-flash';
const platformBaseUrl = 'https://trainwise.efrobot.com/llm-ha/v1';
export const managedBaseUrl = () => {
  const url = new URL(process.env.DECKWISE_LLM_BASE_URL?.trim() || platformBaseUrl);
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) throw Error('内置 AI 服务地址无效');
  if (url.pathname === '/') url.pathname = '/v1';
  return url.href.replace(/\/+$/, '');
};
export const managedToken = auth => {
  if (auth.getState().status === 'authenticated') return auth.resolveAccessToken();
  if (managedBaseUrl() !== platformBaseUrl && !process.env.DECKWISE_NEXT_API_KEY) throw Error('此内置 AI 地址需要单独配置密钥');
  return managedAccessToken();
};

export const managedBinding = (id, window, alias = id) => ({
  id, alias, contextWindow: contextWindow(window), maxTokens: 32768, supportsImages: true,
  thinkingLevels: ['off', 'low', 'medium', 'high'], defaultThinkingLevel: 'off',
  ...(window !== undefined ? {contextWindowSource: 'user'} : {}),
});

export function managedCatalog(auth) {
  let cached;
  return async (settings, cacheOnly = false) => {
    const fallback = managedBinding(managedModelId(), settings.managedContextWindow, 'DeckWise AI');
    const baseUrl = managedBaseUrl();
    let ids;
    const current = auth.getState();
    try {
      const token = await managedToken(auth);
      if (cached?.token !== token || cached?.baseUrl !== baseUrl) cached = undefined;
      if (!cacheOnly && (!cached || cached.expires <= Date.now())) {
          const batch = {token, baseUrl, expires: Infinity, models:cached?.models};
          cached = batch;
          batch.result = (async () => {
            const response = await fetch(`${baseUrl}/models`, {
              headers: {Authorization: `Bearer ${token}`}, redirect: 'error', signal: AbortSignal.timeout(4000),
            });
            if (!response.ok) return [];
            const payload = await response.json();
            const image = process.env.DECKWISE_IMAGE_MODEL?.trim() || 'doubao-seedream-5-0-pro';
            return [...new Set((Array.isArray(payload.data) ? payload.data : []).flatMap(item => {
              const id = typeof item?.id === 'string' ? item.id.trim() : '';
              return id && !modelIdsMatch(id, image) ? [id] : [];
            }))];
          })().catch(() => []).then(models => {
            batch.expires = Date.now() + (models.length ? 60000 : 5000);
            if(models.length)batch.models=models;
            return batch.models;
          });
      }
      ids = cacheOnly ? cached?.models : await cached?.result;
      const latest = auth.getState();
      if (latest.status !== current.status || latest.profile !== current.profile) ids = undefined;
    } catch { cached = undefined; }
    const models = ids?.length ? ids.map(id => managedBinding(id, settings.managedContextWindow)) : [fallback];
    return {id: managedProviderId, name: 'DeckWise AI', vendorKey: 'deckwise', type: 'managed', enabled: true,
      hasOauth: true, authKind: 'oauth', apiStyle: 'responses', baseUrl, models,
      defaultModelId: models.find(model => modelIdsMatch(model.id, fallback.id))?.id ?? models[0].id};
  };
}
