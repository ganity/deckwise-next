import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";

async function start(databasePath) {
  const child = spawn(process.execPath, [new URL("host.mjs", import.meta.url).pathname], {
    env: { ...process.env, DECKWISE_SPIKE_PORT: "0", DECKWISE_SPIKE_DB: databasePath },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stderr.on("data", (chunk) => { output += chunk; });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`Host start timed out: ${output}`)); }, 10_000);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/ready at (http:\/\/127\.0\.0\.1:\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Host exited (${code}): ${output}`)); });
  });
  return {
    url,
    state: async () => {
      const response = await fetch(`${url}/api/state`);
      assert.equal(response.status, 200);
      return response.json();
    },
    post: (input, headers = {}) => fetch(`${url}/api/input`, {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(input),
    }),
    async stop(signal = "SIGTERM") {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, "exit", { signal: AbortSignal.timeout(5_000) });
      child.kill(signal);
      await exited;
    },
  };
}

async function until(host, predicate) {
  const deadline = Date.now() + 10_000;
  let state;
  do {
    state = await host.state();
    if (predicate(state)) return state;
    await delay(20);
  } while (Date.now() < deadline);
  assert.fail(`State condition timed out: ${JSON.stringify(state)}`);
}

test("HTTP turn streams, validates requests and remains deduplicated after restart", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "deckwise-next-"));
  const databasePath = join(directory, "conversation.sqlite");
  let host;
  t.after(async () => { await host?.stop("SIGKILL"); await rm(directory, { recursive: true, force: true }); });
  host = await start(databasePath);
  assert.equal((await host.post({ text: "" })).status, 400);
  assert.equal((await host.post({ text: "test", requestId: "bad-origin" }, { origin: "https://example.com" })).status, 403);
  const preflight = await fetch(`${host.url}/api/input`, { method: "OPTIONS", headers: { origin: "http://127.0.0.1:8792" } });
  assert.equal(preflight.headers.get("access-control-allow-origin"), "http://127.0.0.1:8792");

  const input = { text: "正文保持八页", requestId: "restart-check-1" };
  const submitted = await host.post(input);
  assert.equal(submitted.status, 202);
  const receipt = await submitted.json();
  assert.ok(receipt.submissionId);
  await until(host, (state) => state.busy && state.entries.some((row) => row.id === "live-answer"));
  const done = await until(host, (state) => !state.busy);
  assert.equal(done.failure, null);
  assert.match(done.entries.find((row) => row.role === "assistant").text, /8 页正文/);
  assert.equal(done.entries.filter((row) => row.role === "toolResult").length, 1);
  await host.stop();
  host = await start(databasePath);
  assert.deepEqual(await host.state(), done);
  const repeated = await host.post(input);
  assert.equal(repeated.status, 202);
  assert.deepEqual(await repeated.json(), receipt);
  assert.deepEqual(await host.state(), done);
});

test("SIGKILL during a reply resumes from SQLite without duplicating the completed tool", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "deckwise-next-crash-"));
  const databasePath = join(directory, "conversation.sqlite");
  let host;
  t.after(async () => { await host?.stop("SIGKILL"); await rm(directory, { recursive: true, force: true }); });
  host = await start(databasePath);
  const input = { text: "崩溃恢复验证。".repeat(15), requestId: "crash-check-1" };
  assert.equal((await host.post(input)).status, 202);
  await until(host, (state) => state.busy && state.entries.some((row) => row.id === "live-answer"));
  await host.stop("SIGKILL");
  host = await start(databasePath);
  const done = await until(host, (state) => !state.busy && state.entries.some((row) => row.role === "assistant"));
  assert.equal(done.failure, null);
  assert.equal(done.entries.filter((row) => row.role === "user").length, 1);
  assert.equal(done.entries.filter((row) => row.role === "toolResult").length, 1);
  assert.equal(done.entries.filter((row) => row.role === "assistant").length, 1);
  assert.ok(done.entries.find((row) => row.role === "assistant").text.endsWith(input.text));
});
