import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
const root = new URL('../', import.meta.url);
const reportDir = new URL('.tools/results/renderer/', root);
await mkdir(reportDir, { recursive: true });
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '8794', '--strictPort'], { cwd: new URL('renderer/', root), stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', data => { serverLog += data; });
server.stderr.on('data', data => { serverLog += data; });
server.on('error', error => { serverLog += error.message; });
let browser;
const results = [];
try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw new Error(serverLog);
    try { ready = (await fetch('http://127.0.0.1:8794/')).ok; } catch {}
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, `Reference preview failed to start: ${serverLog}`);
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const external = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== 'http://127.0.0.1:8794') {
      external.push(url.origin); await route.abort();
    } else await route.continue();
  });
  const index = await context.newPage();
  await index.goto('http://127.0.0.1:8794/');
  await index.waitForFunction(() => Boolean(window.reference));
  const entries = await index.evaluate(() => window.reference.entries);
  await index.close();
  for (const entry of entries) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:8794/#${entry.id}`);
    await page.waitForFunction(() => Boolean(window.reference));
    await page.waitForFunction(() => !document.querySelector('#root [role="status"]')?.textContent?.includes('载入原版页面'));
    await page.locator('.startup-splash').waitFor({ state: 'hidden' });
    await page.waitForTimeout(400);
    const text = await page.locator('#root').innerText();
    if (await page.locator('.reference-error').count()) errors.push(text);
    if (text.trim().length < 3) errors.push('Empty page');
    if (entry.group === '弹窗' && !await page.getByRole('dialog').count()) errors.push('Dialog did not open');
    const expected = {
      home: '今天想生成什么课件', conversation: '正文额度：8 页',
      workflow: '认识分数 · 页面样例', story: '分数小侦探 · 故事样例',
      classroom: '答题反馈设置',
    }[entry.id];
    if (expected && !text.includes(expected)) errors.push(`Missing content: ${expected}`);
    const unavailable = await page.evaluate(() => window.reference.unavailable);
    await page.screenshot({ path: new URL(`${entry.id}.png`, reportDir).pathname });
    results.push({ ...entry, errors, unavailable, text: text.slice(0, 500) });
    console.log(`${errors.length ? 'FAIL' : 'PASS'} ${entry.id}${errors.length ? ': ' + errors.join('; ') : ''}`);
    await page.close();
  }
  // Check state reset in the same window as the gallery selector is used.
  const navigation = await context.newPage();
  await navigation.goto('http://127.0.0.1:8794/#conversation');
  await navigation.getByText('正文额度：8 页', { exact: false }).waitFor();
  await navigation.getByRole('combobox', { name: '切换原版页面' }).selectOption('settings-general');
  await navigation.getByRole('combobox', { name: '切换原版页面' }).selectOption('home');
  await navigation.getByText('今天想生成什么课件？', { exact: true }).waitFor();
  assert.equal(await navigation.locator('[data-session-pane]').count(), 0, 'Conversation leaked into the home page');
  const blocked = await navigation.evaluate(async () => {
    const bridge = window.piDesktop;
    return Promise.all(['agentPrompt', 'projectRemove', 'settingsSet'].map(key => bridge.invoke(bridge.channels.invoke[key], {})));
  });
  assert.ok(blocked.every(result => !result.ok && result.error.code === 'PREVIEW_NOT_CONNECTED'), 'A business write escaped the isolated preview bridge');
  await navigation.close();
  await writeFile(new URL('report.json', reportDir), JSON.stringify({ pages: results, external }, null, 2));
  assert.deepEqual(external, [], 'Reference preview attempted an external network request');
  assert.equal(results.filter(row => row.errors.length).length, 0, 'Some reference pages failed (see report.json)');
  console.log(`PASS ${results.length} page entries, screenshots saved; no external requests.`);
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
