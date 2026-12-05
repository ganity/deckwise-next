import {get} from 'node:http';
import {PluginBrowser} from '../backend/plugin-browser.mjs';

export function officeSurfaces(origin, webview) {
  return new Promise((resolve, reject) => {
    get(origin + '/api/desktop/office-surfaces?webview=' + webview, async response => {
      try {
        if (response.statusCode !== 200) throw Error('Office desktop poll failed: HTTP ' + response.statusCode);
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        resolve(JSON.parse(Buffer.concat(chunks)));
      } catch (error) { reject(error); }
    }).on('error', reject);
  });
}

export async function startBackgroundOffice(origin, browser) {
  browser ??= await new PluginBrowser({}).browser();
  const pages = new Map();
  let timer, pending, failure;
  let stopped = false;
  const poll = async () => {
    const {urls} = await officeSurfaces(origin, 'ready');
    for (const url of urls) {
      if (pages.has(url)) continue;
      const page = await browser.newPage();
      pages.set(url, page);
      void page.goto(url, {waitUntil:'domcontentloaded'}).catch(error => {
        if (!stopped && pages.has(url)) failure ??= error;
      });
    }
    for (const [url, page] of pages) {
      if (urls.includes(url)) continue;
      pages.delete(url);
      await page.close();
    }
  };
  const close = async () => {
    stopped = true;
    clearInterval(timer);
    await pending;
    await browser.close();
    if (failure) throw failure;
  };
  try { await poll(); }
  catch (error) { await close(); throw error; }
  timer = setInterval(() => {
    pending ??= poll().catch(error => {
      if (!stopped) failure ??= error;
    }).finally(() => { pending = undefined; });
  }, 300);
  return close;
}
