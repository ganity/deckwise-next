import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { createMediaProbe } from "../media-probe.mjs";
import { openWorkflowProbe, makeProbePlan } from "../workflow-probe.mjs";

const results = fileURLToPath(new URL("../.tools/results/", import.meta.url));
await mkdir(results, { recursive: true });
const directory = await mkdtemp(resolve(results, "real-media-"));
const probe = await openWorkflowProbe(resolve(directory, "workflow.sqlite"), createMediaProbe({ directory, live: true }));
const report = { passed: false, backend: "real DeckWise image gateway + local TTS relay", runDir: directory, maximumReservedPoints: 18, tasks: [] };
try {
  const plan = makeProbePlan("real-media-approved-probe");
  await probe.plan(plan, 0);
  await probe.approve(plan.hash);
  const inputs = [
    { key: `next-img-${randomUUID()}`, planHash: plan.hash, maxPoints: 2, body: { kind: "image", model: "scene-master", input: "A simple warm picture-book illustration for a kindergarten English family lesson: a friendly cartoon bear family holding a photo album, cream background, clean composition, no text, no watermark." } },
    { key: `next-tts-${randomUUID()}`, planHash: plan.hash, maxPoints: 16, body: { kind: "tts", model: "doubao-tts", input: "This is my family. I love my family.", voice: "zh_female_yingyujiaoxue_uranus_bigtts" } },
  ];
  // One task of each kind; persisted input and memo prevent a second paid POST after interruption.
  const tasks = await Promise.all(inputs.map(async (input) => ({ input, id: await probe.start(input) })));
  await Promise.all(tasks.map(async ({ input, id }) => {
    const task = await probe.wait(id);
    const result = task.state.outcome;
    assert.equal(result.status, "completed", JSON.stringify(result));
    assert.equal(result.result.status, "adopted");
    const artifact = result.result.artifact;
    const decoded = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height:format=duration", "-of", "json", artifact.file], { encoding: "utf8" }));
    assert.ok(decoded.streams.length > 0);
    if (input.body.kind === "tts") assert.ok(Number(decoded.format.duration) > 0);
    else assert.ok(decoded.streams[0].width > 0 && decoded.streams[0].height > 0);
    assert.equal(await probe.start(input), id);
    report.tasks.push({ kind: input.body.kind, model: input.body.model, id, artifact, decoded, duplicateRequestSameTask: true });
  }));
  report.passed = true;
} catch (error) { report.error = error.message; process.exitCode = 1; }
finally {
  report.state = await probe.state();
  await writeFile(resolve(results, "media-integration.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, state: undefined }, null, 2));
  await probe.close();
}
