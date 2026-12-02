import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("../", import.meta.url));
const results = resolve(root, ".tools/results");
await mkdir(results, { recursive: true });
await mkdir(resolve(root, ".tools/tmp"), { recursive: true });
process.env.TMPDIR = resolve(root, ".tools/tmp");
const runDir = await mkdtemp(resolve(results, "office-"));
const database = resolve(runDir, "conversation.sqlite");
const sourceHash = createHash("sha256").update(await readFile(resolve(root, "fixtures/demo.pptx"))).digest("hex");
const marker = `DeckWiseNext-${randomUUID()}`;
const logs = [];
let host;
let browser;

async function start() {
  host = spawn(process.execPath, [resolve(root, "host.mjs")], {
    cwd: root, env: { ...process.env, DECKWISE_SPIKE_PORT: "0", DECKWISE_SPIKE_DB: database }, stdio: ["ignore", "pipe", "pipe"],
  });
  host.stderr.on("data", (data) => logs.push(String(data)));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Host start timed out")), 10_000);
    host.stdout.on("data", (data) => {
      logs.push(String(data));
      const match = String(data).match(/ready at (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    host.once("error", (error) => { clearTimeout(timer); reject(error); });
    host.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Host exited: ${code}`)); });
  });
}
async function stop() {
  if (!host || host.exitCode !== null || host.signalCode !== null) return;
  const exited = once(host, "exit", { signal: AbortSignal.timeout(5000) });
  host.kill("SIGTERM");
  await exited;
}
async function state(url) {
  const response = await fetch(`${url}/api/state`);
  assert.equal(response.status, 200);
  return response.json();
}
async function until(url, predicate) {
  const deadline = Date.now() + 90_000;
  let latest;
  do {
    latest = await state(url);
    if (latest.editor.failure) throw new Error(latest.editor.failure);
    if (predicate(latest)) return latest;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(`Integration timed out: ${JSON.stringify(latest)}`);
}
async function open(url) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  page.on("pageerror", (error) => logs.push(`PAGE_ERROR ${error.message}`));
  page.on("response", (response) => { if (response.status() >= 400) logs.push(`HTTP ${response.status()} ${new URL(response.url()).pathname}`); });
  await page.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  await page.goto(`${url}/module.html?deckwise=1`, { waitUntil: "domcontentloaded" });
  assert.equal(await page.evaluate(() => crossOriginIsolated && typeof SharedArrayBuffer === "function"), true);
  await until(url, (value) => value.editor.ready);
  return page;
}
async function submit(url, input) {
  const response = await fetch(`${url}/api/input`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
  });
  const body = await response.text();
  logs.push(body);
  assert.equal(response.status, 202, body);
  return JSON.parse(body);
}
async function turn(url, text) {
  const input = { text, requestId: randomUUID() };
  const receipt = await submit(url, input);
  const value = await until(url, (value) => !value.busy);
  assert.equal(value.failure, null);
  const output = value.entries.findLast((row) => row.role === "toolResult");
  assert.ok(!output.text.startsWith("<harness>"), output.text);
  const result = JSON.parse(output.text);
  return { value, result, input, receipt };
}

try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN ?? "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  let url = await start();
  let page = await open(url);
  console.log("WiseOffice opened without Electron; cross-origin isolation and native API ready");
  const before = await turn(url, "读取PPT");
  assert.ok(before.result.totalSlides > 0);
  const edited = await turn(url, `添加文字：${marker}`);
  assert.equal(edited.result.verified, true);
  assert.ok(edited.result.saved.sha256);
  const saved = resolve(runDir, "edited.pptx");
  const savedBytes = await readFile(saved);
  assert.equal(createHash("sha256").update(savedBytes).digest("hex"), edited.result.saved.sha256);
  const xmlCheck = JSON.parse(execFileSync("python3", ["-c", `import json,sys,zipfile,xml.etree.ElementTree as E
with zipfile.ZipFile(sys.argv[1]) as z:
 slides=[n for n in z.namelist() if n.startswith('ppt/slides/slide') and n.endswith('.xml')]
 text='\\n'.join(''.join(E.fromstring(z.read(n)).itertext()) for n in slides)
 print(json.dumps({'slides':len(slides),'markerCount':text.count(sys.argv[2])}))`, saved, marker], { encoding: "utf8" }));
  assert.equal(xmlCheck.markerCount, 1);
  assert.equal(xmlCheck.slides, before.result.totalSlides);
  const after = await turn(url, "读取PPT");
  assert.ok(after.result.text.includes(marker));
  assert.deepEqual(await submit(url, edited.input), edited.receipt);
  await page.screenshot({ path: resolve(runDir, "office.png") });
  const entries = (await state(url)).entries;
  await page.close();
  await stop();
  url = await start();
  page = await open(url);
  assert.deepEqual((await state(url)).entries, entries);
  const reopened = await turn(url, "读取PPT");
  assert.ok(reopened.result.text.includes(marker));
  // Cut off an unsafe edit after Office produced bytes but before the Host accepted its export.
  const interruptedMarker = `Uncommitted-${randomUUID()}`;
  let releaseExport;
  const exportStarted = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Export interception timed out")), 30_000);
    void page.route("**/api/editor/export?**", async (route) => {
      clearTimeout(timer);
      resolve();
      await new Promise((release) => { releaseExport = release; });
      await route.abort().catch(() => undefined);
    });
  });
  await submit(url, { text: `添加文字：${interruptedMarker}`, requestId: randomUUID() });
  await exportStarted;
  const killed = once(host, "exit", { signal: AbortSignal.timeout(5000) });
  host.kill("SIGKILL");
  await killed;
  releaseExport();
  await page.close();
  url = await start();
  const recovered = await until(url, (value) => !value.busy && value.entries.some((row) => row.role === "toolResult" && row.text.includes("interrupted")));
  assert.ok(recovered.entries.some((row) => row.text.includes("may have partially run")));
  assert.equal(createHash("sha256").update(await readFile(saved)).digest("hex"), edited.result.saved.sha256);
  page = await open(url);
  const inspected = await turn(url, "读取PPT");
  assert.ok(inspected.result.text.includes(marker));
  assert.ok(!inspected.result.text.includes(interruptedMarker));
  assert.equal(createHash("sha256").update(await readFile(resolve(root, "fixtures/demo.pptx"))).digest("hex"), sourceHash);
  await page.screenshot({ path: resolve(runDir, "reopened.png") });
  const report = { passed: true, model: "faux", office: "real native SDK in Chromium", piDurable: "1.5.0", marker, runDir, sourceHash, savedSha256: edited.result.saved.sha256, savedBytes: savedBytes.length, slides: xmlCheck.slides, checks: ["isolated Office open", "Pi Durable read tool", "native add_slide_text", "atomic PPTX save and acknowledgement", "exported XML contains marker exactly once", "request deduplication", "host restart and Office reopen", "saved text read back", "SIGKILL during unsafe edit does not replay it", "uncommitted export leaves saved PPTX unchanged", "original fixture unchanged"], logs };
  await writeFile(resolve(results, "office-integration.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  await stop();
  await writeFile(resolve(runDir, "run.log"), logs.join("\n"));
}
