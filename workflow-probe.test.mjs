import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { digest, requestHash, createMediaProbe } from "./media-probe.mjs";
import { openWorkflowProbe, makeProbePlan } from "./workflow-probe.mjs";

const root = new URL("./", import.meta.url).pathname;
const plan = (title = "plan-1") => makeProbePlan(title, [...Array.from({ length: 8 }, () => ({ kind: "body" })), { kind: "quiz" }, { kind: "interaction_checkpoint" }]);
const input = (key = "image-1", hash = plan().hash) => ({ key, planHash: hash, maxPoints: 2, body: { kind: "image", model: "scene-master", input: "fixture image" } });
async function directory() { await mkdir(resolve(root, ".tools/results"), { recursive: true }); return mkdtemp(resolve(root, ".tools/results/workflow-")); }

test("8 body pages survive reopen; approval, revision and request deduplication are enforced", async () => {
  const dir = await directory(); let submits = 0;
  const media = { quote: async () => ({}), submit: async () => { submits++; return { state: "ready", feeState: "settled" }; }, archive: async () => ({ file: "fixture.png" }) };
  let p = await openWorkflowProbe(resolve(dir, "state.sqlite"), media);
  try {
    await assert.rejects(p.plan({ ...plan(), pages: plan().pages.slice(2) }, 0), /8 body/);
    await assert.rejects(p.plan({ ...plan(), hash: "fake" }, 0), /hash mismatch/);
    await p.plan(plan(), 0);
    await assert.rejects(p.start(input()), /Human approval/);
    await p.close(); p = await openWorkflowProbe(resolve(dir, "state.sqlite"), media);
    assert.equal((await p.state()).bodyPages, 8);
    assert.equal((await p.state()).plan.pages.length, 10);
    await assert.rejects(p.approve("old-plan"), /stale plan/);
    await p.approve(plan().hash);
    const sample = { ...input(), stage: "sample" };
    const id = await p.start(sample); await p.wait(id);
    assert.equal((await p.state()).jobs["image-1"].status, "adopted");
    assert.equal(await p.start(sample), id); assert.equal(submits, 1);
    await assert.rejects(p.start({ ...input("rest"), stage: "remaining" }), /sample style/);
    await p.confirmStyle(sample.key);
    await p.wait(await p.start({ ...input("rest"), stage: "remaining" }));
    await assert.rejects(p.start({ ...input(), body: { ...input().body, input: "changed prompt" } }), /Idempotency conflict/);
    await assert.rejects(p.plan(plan("next"), 0), /revision changed/);
  } finally { await p.close(); }
});

test("late media results cannot overwrite a changed plan; cancellation remains durable", async () => {
  const dir = await directory(); let release; let started;
  const active = new Promise((resolve) => { started = resolve; });
  const media = { quote: async () => ({}), submit: async () => { started(); return new Promise((resolve) => { release = resolve; }); }, archive: async () => ({ file: "fixture.png" }) };
  let p = await openWorkflowProbe(resolve(dir, "state.sqlite"), media);
  try {
    await p.plan(plan(), 0); await p.approve(plan().hash);
    const id = await p.start(input()); p.harness.resume(); await active;
    await p.plan(plan("plan-2"), 1);
    release({ state: "ready", feeState: "settled" }); await p.wait(id);
    assert.equal((await p.state()).jobs["image-1"].status, "stale");
    await p.approve(plan("plan-2").hash);
    const second = await p.start(input("cancel-me", plan("plan-2").hash));
    await p.cancel(second);
    await p.wait(second);
    assert.equal((await p.state()).jobs["cancel-me"].status, "cancelled");
    assert.equal((await p.wait(second)).state.outcome.status, "aborted");
    await p.close(); p = await openWorkflowProbe(resolve(dir, "state.sqlite"), media);
    assert.equal((await p.state()).jobs["cancel-me"].status, "cancelled");
  } finally { await p.close(); }
});

for (const kind of ["image", "tts"]) test(`${kind}: a paid POST cut off by SIGKILL is recovered without a second purchase`, async () => {
  const dir = await directory(); const jobs = new Map(); const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9t0AAAAASUVORK5CYII=", "base64");
  const bytes = kind === "image" ? png : Buffer.concat([Buffer.from("ID3"), Buffer.alloc(1000)]);
  let posts = 0, lookups = 0, accepted;
  const received = new Promise((resolve) => { accepted = resolve; });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const send = (data) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ code: 200, data })); };
    if (url.pathname.endsWith("/quote")) return send({ kind, model: kind === "image" ? "scene-master" : "doubao-tts", maxPoints: 2, maxChars: 4000, priceVersion: "fixture", quoteToken: "fixture", expiresAt: new Date(Date.now() + 60_000).toISOString() });
    if (req.method === "POST") {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString()).request; const key = req.headers["idempotency-key"]; posts++;
      jobs.set(key, { taskId: "gw-fixture", idempotencyKey: key, requestHash: requestHash(body), kind: "image", model: body.model, state: "ready", feeState: "settled", reservedPoints: 2, actualPoints: 1, receiptId: "fixture-receipt", assetRef: { sha256: digest(png), byteLength: png.length, mime: "image/png" } });
      accepted(); return; // Supplier accepted; deliberately withhold its HTTP response.
    }
    if (url.pathname.endsWith("/relay/recover")) { lookups++; return send({ kind: "tts", mime: "audio/mpeg", bytesBase64: bytes.toString("base64"), actualPoints: 1, billingReceipt: "fixture-billing-receipt" }); }
    if (url.pathname.endsWith("by-idempotency")) { lookups++; return send(jobs.get(url.searchParams.get("key"))); }
    if (url.pathname.endsWith("/asset")) { res.end(png); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  if (kind === "image") await assert.rejects(createMediaProbe({ directory: dir, imageBase: endpoint, ttsBase: endpoint }).quote({ ...input(), maxPoints: 1 }), /budget/);
  const configFile = resolve(dir, "config.json"), result = resolve(dir, "result.json");
  await writeFile(configFile, JSON.stringify({ database: resolve(dir, "state.sqlite"), result, input: { ...input("crash-image", makeProbePlan("probe-approved-plan").hash), ...(kind === "tts" ? { body: { kind: "tts", model: "doubao-tts", input: "fixture speech" } } : {}) }, media: { directory: dir, imageBase: endpoint, ttsBase: endpoint } }));
  let child;
  const launch = () => { child = spawn(process.execPath, ["scripts/workflow-worker.mjs", configFile], { cwd: root, stdio: ["ignore", "pipe", "pipe"] }); child.stderr.on("data", () => {}); return child; };
  try {
    launch(); await Promise.race([received, new Promise((_, reject) => setTimeout(() => reject(new Error("Worker POST timed out")), 10_000).unref())]);
    let exit = once(child, "exit"); child.kill("SIGKILL"); await exit;
    launch(); const [code] = await once(child, "exit"); assert.equal(code, 0);
    const restored = JSON.parse(await readFile(result, "utf8"));
    assert.equal(restored.state.jobs["crash-image"].status, "adopted");
    assert.equal(posts, 1); assert.equal(lookups, 1);
    assert.equal(digest(await readFile(resolve(dir, kind === "image" ? "crash-image.png" : "crash-image.mp3"))), digest(bytes));
  } finally { if (child?.exitCode === null) child.kill("SIGKILL"); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
});

test("unsettled fees and corrupt assets never become adopted", async () => {
  const dir = await directory(); let receipt = { state: "ready", feeState: "reserved" };
  const media = { quote: async () => ({}), submit: async () => receipt, archive: async () => { throw new Error("corrupt bytes"); } };
  const p = await openWorkflowProbe(resolve(dir, "state.sqlite"), media);
  try {
    await p.plan(plan(), 0); await p.approve(plan().hash);
    const id = await p.start(input()); p.harness.resume();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal((await p.state()).jobs["image-1"].status, "pending");
    await p.cancel(id);
    receipt = { state: "ready", feeState: "settled" };
    const corrupt = await p.start(input("corrupt-image")); const result = await p.wait(corrupt);
    assert.notEqual(result.state.outcome.status, "completed");
    assert.notEqual((await p.state()).jobs["corrupt-image"].status, "adopted");
  } finally { await p.close(); }
});
