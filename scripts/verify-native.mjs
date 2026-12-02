import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const results = resolve(root, ".tools/results");
const managed = process.env.DECKWISE_NEXT_MODEL_MODE === "managed";
const realCourseware = Boolean(process.env.DECKWISE_NEXT_PPTX);
assert.ok(!realCourseware || managed, "Real courseware test requires managed model mode");
const label = realCourseware ? "real-courseware" : managed ? "real-model" : "native";
const marker = realCourseware ? "NSHRealCoursewareIntegration" : managed ? "NSHRealModelIntegration" : "NSHNativeIntegration";
await mkdir(results, { recursive: true });
const runDir = await mkdtemp(resolve(results, `${label}-`));
const logs = [];
const children = [];
function start(command, args, extraEnv = {}) {
  const child = spawn(command, args, { cwd: root, env: { ...process.env, ...extraEnv }, stdio: ["ignore", "pipe", "pipe", "pipe"] });
  children.push(child);
  child.stdout.on("data", (data) => { logs.push(String(data)); process.stdout.write(data); });
  child.stderr.on("data", (data) => { logs.push(String(data)); process.stderr.write(data); });
  return child;
}
async function finished(child) {
  const [code, signal] = await once(child, "exit");
  assert.equal(code, 0, `Child failed (${code}, ${signal})`);
}
try {
  const xvfb = start("Xvfb", ["-displayfd", "3", "-screen", "0", "1440x900x24", "-nolisten", "tcp"]);
  const display = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Xvfb did not start")), 5000);
    xvfb.stdio[3].once("data", (data) => { clearTimeout(timer); resolve(`:${String(data).trim()}`); });
    xvfb.once("error", (error) => { clearTimeout(timer); reject(error); });
  });
  const host = start(process.execPath, ["host.mjs"], { DECKWISE_SPIKE_PORT: "8791", DECKWISE_SPIKE_DB: resolve(runDir, "conversation.sqlite") });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Host did not start")), 5000);
    host.stdout.on("data", (data) => { if (String(data).includes("host ready")) { clearTimeout(timer); resolve(); } });
    host.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Port 8791 must be free; host exited (${code})`)); });
  });
  const relaxedSandbox = process.env.DECKWISE_TEST_UNSANDBOXED_WEBKIT === "1";
  const test = start(process.execPath, ["scripts/nsh.mjs", "test", realCourseware ? "RealCourseware.test.tsx" : managed ? "RealModel.test.tsx" : "Native.test.tsx", "--target", "linux", "--junit", `.tools/results/${label}-junit.xml`, "-v"], {
    DISPLAY: display, GDK_BACKEND: "x11", ...(relaxedSandbox ? { WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: "1" } : {}),
  });
  await finished(test);
  const state = await (await fetch("http://127.0.0.1:8791/api/state")).json();
  assert.ok(state.editor.environment);
  assert.equal(state.failure, null);
  assert.equal(state.busy, false);
  const calls = state.generations.flatMap((row) => row.toolCalls);
  const toolResults = state.entries.filter((row) => row.role === "toolResult");
  assert.ok(toolResults.every((row) => !row.isError));
  if (managed && !realCourseware) {
    assert.equal(state.model.mode, "managed");
    assert.equal(calls.filter((call) => call.name === "ppt_add_text").length, 1);
    assert.equal(calls.find((call) => call.name === "ppt_add_text").arguments.text, marker);
    const editIndex = toolResults.findIndex((row) => row.toolName === "ppt_add_text");
    assert.ok(toolResults.slice(0, editIndex).some((row) => row.toolName === "ppt_get_text"));
    assert.ok(toolResults.slice(editIndex + 1).some((row) => row.toolName === "ppt_get_text" && JSON.parse(row.text).text.includes(marker)));
  }
  if (realCourseware) {
    assert.equal(calls.filter((call) => call.name === "ppt_add_text").length, 0);
    assert.equal(calls.filter((call) => call.name === "ppt_save").length, 1);
    const saveIndex = toolResults.findIndex((row) => row.toolName === "ppt_save");
    assert.ok(toolResults.slice(saveIndex + 1).some((row) => row.toolName === "ppt_get_text" && JSON.parse(row.text).totalSlides === 12));
  }
  const edited = state.entries.filter((row) => row.role === "toolResult").map((row) => { try { return JSON.parse(row.text); } catch { return null; } }).find((value) => value?.saved);
  assert.ok(edited?.saved?.sha256);
  const savedFile = resolve(runDir, "edited.pptx");
  const check = JSON.parse(execFileSync("python3", ["-c", `import json,sys,zipfile,xml.etree.ElementTree as E
with zipfile.ZipFile(sys.argv[1]) as z:
 text='\\n'.join(''.join(E.fromstring(z.read(n)).itertext()) for n in z.namelist() if n.startswith('ppt/slides/slide') and n.endswith('.xml'))
 print(json.dumps({'markerCount':text.count(sys.argv[2])}))`, savedFile, marker], { encoding: "utf8" }));
  assert.equal(check.markerCount, realCourseware ? 0 : 1);
  const preservation = realCourseware ? JSON.parse(execFileSync("python3", ["scripts/inspect-pptx.py", resolve(root, process.env.DECKWISE_NEXT_PPTX), savedFile, ""], { cwd: root, encoding: "utf8" })) : null;
  const usage = state.generations.reduce((sum, row) => ({ input: sum.input + row.usage.input, output: sum.output + row.usage.output, cacheRead: sum.cacheRead + row.usage.cacheRead, cacheWrite: sum.cacheWrite + row.usage.cacheWrite }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  const report = { passed: true, target: "NSH 0.4.0 Linux GTK + WebKitGTK", agent: "Pi Durable 1.5.0", model: state.model, usage, toolCalls: calls, webkitSandbox: relaxedSandbox ? "disabled only in this fixture test process" : "default", environment: state.editor.environment, runDir, saved: edited.saved, markerCount: check.markerCount, checks: ["native window and real WebView", "WebView capabilities recorded without assuming Chromium parity", "chat UI sends request", "native read capability", "native add text capability", "PPTX saved and acknowledged", "exported XML verified", ...(managed ? ["natural language interpreted by DeckWise managed model", "model requested exactly one write", "model read back after save"] : [])], screenshot: resolve(results, `${label}-window.png`) };
  Object.assign(report, { preservation, ...(realCourseware ? { checks: ["native NSH window and real WebKitGTK", "real model reads all 12 pages", "Quiz and checkpoint text present", "model calls save exactly once", "PPTX saved and acknowledged", "model reads back after save", "all embedded image bytes preserved", "original slide text and picture counts preserved", "animation trees still present"] } : {}) });
  await writeFile(resolve(results, `${label}-integration.json`), JSON.stringify(report, null, 2));
  await writeFile(resolve(runDir, "conversation.json"), JSON.stringify(state, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  for (const child of children.reverse()) {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit", { signal: AbortSignal.timeout(5000) }).catch(() => child.kill("SIGKILL"));
      child.kill("SIGTERM");
      await exit;
    }
  }
  await writeFile(resolve(runDir, "run.log"), logs.join(""));
}
