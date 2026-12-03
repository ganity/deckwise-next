import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

/** Give one native WebView access to one loopback Office instance. */
export async function openOfficeSurface(editor, mount, send) {
  const key = randomUUID();
  const credential = `deckwise-office-${key}=${key}`;
  let origin, unmount, claimed = false;
  const server = createServer(async (req, res) => {
    const site = req.headers['sec-fetch-site'];
    if (!origin || req.headers.host !== new URL(origin).host || req.headers.origin && req.headers.origin !== origin ||
        site && !['none','same-origin'].includes(site))
      return send(res, 403, { error: '课件编辑器来源无效' });
    let url;
    try { url = new URL(req.url, origin); }
    catch { return send(res, 400, { error: '课件编辑器地址无效' }); }
    const authenticated = req.headers.cookie?.split(';').some(cookie => cookie.trim() === credential);
    const bootstrap = req.method === 'GET' && url.pathname === '/module.html' && url.searchParams.get('surface') === key;
    if (!authenticated && (!bootstrap || claimed)) return send(res, 403, { error: '课件编辑器连接已失效' });
    if (!authenticated) {
      claimed = true;
      res.setHeader('set-cookie', `${credential}; HttpOnly; SameSite=Strict; Path=/`);
    }
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('cross-origin-opener-policy', 'same-origin');
    res.setHeader('cross-origin-embedder-policy', 'require-corp');
    res.setHeader('cross-origin-resource-policy', 'cross-origin');
    try { if (!await editor.handle(req, res, send)) send(res, 404, { error: '课件接口不存在' }); }
    catch (error) { if (!res.headersSent) send(res, 400, { error: error.message }); else res.destroy(); }
  });
  const close = async () => {
    if (server.listening) server.close();
    server.closeAllConnections();
    await unmount?.();
  };
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    origin = `http://127.0.0.1:${server.address().port}`;
    unmount = await mount(`${origin}/module.html?deckwise=1&surface=${key}`);
    return close;
  } catch (error) {
    await close();
    throw error;
  }
}
