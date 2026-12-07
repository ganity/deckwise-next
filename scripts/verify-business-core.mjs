import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = resolve(root, ".tools/results/business-core");
await mkdir(resolve(directory, "tmp"), { recursive: true });
const origin = JSON.parse(await readFile(resolve(root, ".tools/business-core-tests/origin.json"), "utf8"));
// Run only the copied binary's file-commit tests. Their fixtures are read from the original compiled path.
const child = spawn(resolve(root, ".tools/business-core-tests/host-core-tests"), ["courseware::project_commit::tests::", "--test-threads=1"], {
  cwd: directory, env: { ...process.env, TMPDIR: resolve(directory, "tmp"), PI_DESKTOP_DATA_DIR: resolve(directory, "data") }, stdio: ["ignore", "pipe", "pipe"],
});
let output = ""; child.stdout.on("data", (d) => { output += d; }); child.stderr.on("data", (d) => { output += d; });
const code = await new Promise((resolve, reject) => { child.once("exit", resolve); child.once("error", reject); });
await writeFile(resolve(directory, "run.log"), output);
const summary = /test result: (\w+)\. (\d+) passed; (\d+) failed/.exec(output);
const report = { passed: code === 0 && summary?.[1] === "ok", testsPassed: Number(summary?.[2]), testsFailed: Number(summary?.[3]), origin, integratedIntoPiDurable: false,
  checks: ["PPTX + teaching pair commits", "actual process exits at commit boundaries", "CAS rejects stale writes", "external saves preserved", "portable identity and media validation"], log: resolve(directory, "run.log") };
await writeFile(resolve(root, ".tools/results/business-core-integration.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
assert.ok(report.passed && report.testsPassed > 0, output);
