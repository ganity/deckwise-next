import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { createOffice } from "../office.mjs";

const root = new URL("../", import.meta.url).pathname.replace(/\/$/, "");
const native = JSON.parse(await readFile(resolve(root, ".tools/results/real-courseware-integration.json"), "utf8"));
const origin = JSON.parse(await readFile(resolve(root, "fixtures/real-courseware/origin.json"), "utf8"));
const directory = resolve(native.runDir, "previews");
await mkdir(directory, { recursive: true });
process.env.TMPDIR = resolve(root, ".tools/tmp");
const office = createOffice({ rootDir: root, dataDir: native.runDir, readOnly: true });
const sendJson = (response, code, data) => { response.writeHead(code, { "content-type": "application/json" }); response.end(JSON.stringify(data)); return true; };
const errors = [];
const server = createServer(async (request, response) => {
  const own = `127.0.0.1:${server.address().port}`;
  if (request.headers.host !== own || request.headers.origin && request.headers.origin !== `http://${own}`) return sendJson(response, 403, {});
  for (const [name, value] of Object.entries({ "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp", "cross-origin-resource-policy": "cross-origin" })) response.setHeader(name, value);
  try { if (!await office.handle(request, response, sendJson)) sendJson(response, 404, {}); }
  catch (error) { errors.push(error.message); if (!response.headersSent) sendJson(response, 500, {}); else response.destroy(); }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  await page.goto(`http://127.0.0.1:${server.address().port}/module.html?deckwise=1`);
  const deadline = Date.now() + 120_000;
  while (!office.status().ready) {
    if (office.status().failure || Date.now() > deadline) throw new Error(office.status().failure || "Reopen timed out");
    await delay(100);
  }
  const text = await office.readText();
  assert.equal(text.totalSlides, origin.slides);
  assert.ok(text.text.includes("相册的封面上写着哪个英文词"));
  assert.ok(text.text.includes("举起你的相册页"));
  const previews = [];
  for (let number = 1; number <= origin.slides; number++) {
    const preview = await office.preview(number);
    assert.equal(preview.sourceSha256, native.saved.sha256);
    const file = resolve(directory, `page-${String(number).padStart(2, "0")}.png`);
    await writeFile(file, preview.bytes);
    previews.push({ page: number, file, bytes: preview.bytes.length, pageToken: preview.pageToken });
  }
  await page.screenshot({ path: resolve(directory, "reopened.png") });
  const report = { passed: true, renderer: "real WiseOffice native preview API in Chromium", reopenedAfterNativeSave: true, pages: text.totalSlides, previews, errors, runDir: native.runDir };
  assert.equal(errors.length, 0);
  await writeFile(resolve(root, ".tools/results/real-courseware-reopen.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser?.close(); office.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
