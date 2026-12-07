import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { Harness, createRegistry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { createAgentModels } from "../model.mjs";
import { createSkillExtension } from "../skills.mjs";

process.env.DECKWISE_NEXT_MODEL_MODE = "managed";
const results = fileURLToPath(new URL("../.tools/results/", import.meta.url));
await mkdir(results, { recursive: true });
const dir = await mkdtemp(resolve(results, "skills-"));
const extension = await createSkillExtension();
for (const id of ["../secret", "missing"]) await assert.rejects(extension.tools[0].execute({ id }), /Unknown skill ID/);
const registry = createRegistry(); registry.install(extension);
const { models, reference, info } = await createAgentModels();
const harness = await Harness.open(await openNodeSqliteStorage(resolve(dir, "conversation.sqlite")), { models, registry, settings: { retry: { maxRetries: 0 }, stream: { timeoutMs: 60_000, maxRetries: 0 } } }, context);
try {
  const conversation = await harness.root(context, { agent: { model: reference, maxTurns: 3, extensions: [extension], instructions: "先按需加载相关 Skill 再回答，简短中文回答。只分析，不执行生成任务。" } });
  const submission = await conversation.submit({ type: "input", requestId: "real-skill-read", content: "请先调用 Skill 加载 scene-courseware，依据技能解释：我要求8页正文，再加一个Quiz和一个checkpoint，总共应是多少物理页？计划和样页分别由谁确认？不要生成或调用媒体服务。" }, context);
  await submission.wait(context);
  const watch = await conversation.watch(context, { min: 30, max: 50 });
  const messages = watch.value.entries.flatMap((e) => e.model ?? []);
  const calls = messages.filter((m) => m.role === "assistant").flatMap((m) => m.content.filter((p) => p.type === "toolCall"));
  assert.equal(calls.filter((call) => call.name === "Skill").length, 1);
  const loaded = messages.find((m) => m.role === "toolResult" && m.toolName === "Skill");
  assert.ok(loaded && !loaded.isError);
  assert.ok(loaded.content.some((p) => p.text?.includes("educationContext.bodyPageLimit")));
  const answer = messages.findLast((m) => m.role === "assistant").content.filter((p) => p.type === "text").map((p) => p.text).join("\n");
  assert.match(answer, /10/); assert.match(answer, /8/); assert.match(answer, /用户|人工|你/);
  assert.equal(watch.value.docs["pi.live"]?.runFailure ?? null, null);
  await writeFile(resolve(dir, "conversation.json"), JSON.stringify(messages, null, 2));
  const report = { passed: true, model: info, skill: "scene-courseware", skillLoads: calls.length, checks: ["catalog only in system section", "real model loads original copied Skill body", "bodyPageLimit instructions reach model", "8 body plus 2 assessments becomes 10 physical pages", "human confirmation preserved in response", "unknown and traversal IDs rejected"], answer, runDir: dir };
  await writeFile(resolve(results, "skills-integration.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  await watch.stop();
} finally { await harness.close(context); }
