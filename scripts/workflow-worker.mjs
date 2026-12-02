import { readFile, writeFile } from "node:fs/promises";
import { createMediaProbe } from "../media-probe.mjs";
import { openWorkflowProbe, makeProbePlan } from "../workflow-probe.mjs";

const config = JSON.parse(await readFile(process.argv[2], "utf8"));
const probe = await openWorkflowProbe(config.database, createMediaProbe(config.media));
try {
  let state = await probe.state();
  if (!state.plan) {
    const plan = makeProbePlan("probe-approved-plan");
    await probe.plan(plan, 0);
    await probe.approve(plan.hash);
  }
  const id = await probe.start(config.input);
  console.log(JSON.stringify({ taskId: id }));
  const outcome = await probe.wait(id);
  state = await probe.state();
  await writeFile(config.result, JSON.stringify({ outcome, state }, null, 2));
} finally {
  await probe.close();
}
