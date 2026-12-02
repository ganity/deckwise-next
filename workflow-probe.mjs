import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { Harness, createRegistry, defineDoc, defineExtension, defineTask } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { digest } from "./media-probe.mjs";

export function makeProbePlan(title, pages = Array.from({ length: 8 }, () => ({ kind: "body" }))) {
  return { title, pages, hash: digest(Buffer.from(JSON.stringify({ title, pages }))) };
}

export const Workflow = defineDoc({ kind: "probe.courseware", version: 1, scope: "conversation", history: "latest", fork: "initial",
  initial: () => ({ bodyPages: 8, plan: null, approved: null, styleConfirmed: null, revision: 0, jobs: {} }), checkpointWhen: () => false });

// A bounded executable probe, not a replacement for DeckWise's full domain state machine.
export async function openWorkflowProbe(database, media) {
  const MediaTask = defineTask({
    name: "probe.media", version: 1, initial: () => ({ phase: "submit" }),
    phases: {
      async submit(task, runtime, ctx) {
        const input = task.input;
        const state = await runtime.snapshot(Workflow, runtime.conversationId, ctx);
        if (state.plan?.hash !== input.planHash || state.approved !== input.planHash) {
          await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: { status: "stale" } } }), ctx); return;
        }
        let receipt;
        // Persist the decision before a paid POST. A replay only queries the original key.
        if (await runtime.memo("attempted", ctx)) receipt = await media.find(input, runtime.signal);
        else {
          const quote = await media.quote(input, runtime.signal);
          await runtime.memo("attempted", true, ctx);
          try { receipt = await media.submit(input, quote, runtime.signal); }
          catch (error) {
            if (runtime.signal.aborted) throw error;
            receipt = await media.find(input, runtime.signal);
          }
        }
        if (!receipt) {
          await runtime.commit(async (tx) => {
            const doc = await tx.doc(Workflow, runtime.conversationId);
            doc.jobs[input.key].status = "submission-unknown";
            return { status: "terminal", outcome: { status: "completed", result: { status: "submission-unknown" } } };
          }, ctx); return;
        }
        await runtime.commit(() => ({ status: "pending", checkpoint: { phase: "poll", receipt, attempts: 0 } }), ctx);
      },
      async poll(task, runtime, ctx) {
        const input = task.input;
        let { receipt, attempts } = task.state.checkpoint;
        if (receipt.state !== "ready") receipt = await media.refresh(input, receipt, runtime.signal);
        if (!receipt || ["failed", "cancelled", "archive_failed"].includes(receipt.state) || attempts >= 240) {
          await runtime.commit(async (tx) => {
            (await tx.doc(Workflow, runtime.conversationId)).jobs[input.key].status = "unresolved";
            return { status: "terminal", outcome: { status: "completed", result: { status: "unresolved" } } };
          }, ctx); return;
        }
        if (receipt.state !== "ready" || receipt.feeState !== "settled") {
          await runtime.sleepUntil(runtime.now() + 500, { phase: "poll", receipt, attempts: attempts + 1 }, ctx); return;
        }
        const artifact = await media.archive(input, receipt, runtime.signal);
        await runtime.commit(async (tx) => {
          const doc = await tx.doc(Workflow, runtime.conversationId);
          const current = doc.plan?.hash === input.planHash && doc.approved === input.planHash;
          const result = { status: current ? "adopted" : "stale", artifact };
          doc.jobs[input.key] = { ...doc.jobs[input.key], ...result };
          return { status: "terminal", outcome: { status: "completed", result } };
        }, ctx);
      },
    },
    abort: (task, runtime, ctx) => runtime.commit(async (tx) => {
      (await tx.doc(Workflow, runtime.conversationId)).jobs[task.input.key].status = "cancelled";
      return { status: "terminal", outcome: { status: "aborted" } };
    }, ctx),
  });
  const extension = defineExtension({ name: "workflow-probe", tasks: [MediaTask] });
  const registry = createRegistry(); registry.install(extension);
  await mkdir(dirname(database), { recursive: true });
  const harness = await Harness.open(await openNodeSqliteStorage(database), { registry, models: createModels() }, context);
  const conversation = await harness.root(context, { agent: { extensions: [extension] } });
  await conversation.commit(async (tx) => { await tx.doc(Workflow, conversation.id); }, context);
  return {
    harness, conversation,
    state: () => harness.snapshot(Workflow, conversation.id, context),
    async plan(plan, expectedRevision) {
      await conversation.commit(async (tx) => {
        const doc = await tx.doc(Workflow, conversation.id);
        if (doc.revision !== expectedRevision) throw new Error("Workflow revision changed");
        if (!plan || typeof plan.hash !== "string" || !Array.isArray(plan.pages) || plan.pages.filter((p) => p.kind === "body").length !== doc.bodyPages || plan.pages.some((p) => !["body", "quiz", "interaction_checkpoint"].includes(p.kind))) throw new Error("Expected 8 body pages; interaction pages are additional");
        if (makeProbePlan(plan.title, plan.pages).hash !== plan.hash) throw new Error("Plan content hash mismatch");
        doc.plan = plan; doc.approved = null; doc.styleConfirmed = null; doc.revision++;
      }, context);
    },
    async approve(hash) {
      await conversation.commit(async (tx) => {
        const doc = await tx.doc(Workflow, conversation.id);
        if (doc.plan?.hash !== hash) throw new Error("Approval is for a stale plan");
        doc.approved = hash;
      }, context);
    },
    async confirmStyle(key) {
      await conversation.commit(async (tx) => {
        const doc = await tx.doc(Workflow, conversation.id);
        const job = doc.jobs[key];
        if (job?.status !== "adopted" || job.input.body.kind !== "image" || job.input.stage !== "sample" || job.input.planHash !== doc.plan?.hash || doc.approved !== doc.plan.hash) throw new Error("A current completed sample is required");
        doc.styleConfirmed = doc.plan.hash;
      }, context);
    },
    async start(input) {
      if (!/^[A-Za-z0-9._-]{1,96}$/.test(input.key) || !["image", "tts"].includes(input.body.kind) || !input.body.input?.trim() || input.body.input.length > 4000 || !/^[A-Za-z0-9._-]+$/.test(input.body.model) || !Number.isSafeInteger(input.maxPoints) || input.maxPoints < 1) throw new Error("Invalid media input");
      return conversation.commit(async (tx) => {
        const doc = await tx.doc(Workflow, conversation.id);
        if (!doc.plan || doc.plan.hash !== input.planHash || doc.approved !== input.planHash) throw new Error("Human approval required for current plan");
        if (input.stage === "remaining" && doc.styleConfirmed !== input.planHash) throw new Error("Human sample style confirmation required");
        if (doc.jobs[input.key]) {
          if (JSON.stringify(doc.jobs[input.key].input) !== JSON.stringify(input)) throw new Error("Idempotency conflict");
          return doc.jobs[input.key].taskId;
        }
        // Read state before creating a task: Pi Durable forbids transaction reads after table writes.
        const id = await tx.createTask(MediaTask, input, { ownership: { kind: "conversation" } });
        doc.jobs[input.key] = { taskId: id, status: "pending", input };
        return id;
      }, context);
    },
    wait: (id) => harness.waitForTask(id, context),
    cancel: (id) => harness.abortTask(id, context),
    close: () => harness.close(context),
  };
}
