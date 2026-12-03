import { defineDoc, LiveDoc } from '@earendil-works/pi-durable';
import { CoursewareTurnContinuation } from './domain.mjs';

const Checkpoints = defineDoc({
  kind: 'deckwise.courseware-workflow', version: 1, scope: 'conversation', history: 'latest', fork: 'initial',
  initial: () => ({ projects: {} }), checkpointWhen: () => true,
});

function turnOf(entries) {
  const messages = entries.flatMap(entry => entry?.model ?? []);
  return {
    message: messages.find(message => message.role === 'assistant'),
    toolResults: messages.filter(message => message.role === 'toolResult').map(message => {
      if (message.details !== undefined || message.isError || !message.toolName.startsWith('courseware_')) return message;
      try { return { ...message, details: JSON.parse(message.content[0]?.text) }; }
      catch { return message; }
    }),
  };
}

// Only a committed project snapshot can establish which pages have official narration or audio.
function unfinishedNarrationReport(snapshot, progress) {
  if (!Array.isArray(snapshot.pages)) return;
  const pages = snapshot.pages.filter(p => p && !p.independentAssessment && !p.silent);
  if (!pages?.length || !pages.every(p => Number.isSafeInteger(p.pageNumber) && typeof p.pageId === 'string' &&
      (typeof p.hasNarration === 'boolean' || Array.isArray(p.speeches)))) return;
  const hasSpeech = p => p.hasNarration ?? p.speeches.length > 0;
  const missing = pages.filter(p => !hasSpeech(p));
  if (!missing.length) return;
  const list = rows => rows.length ? '第 ' + rows.map(p => p.pageNumber).join('、') + ' 页' : '0 页';
  const drafts = missing.filter(p => progress.some(row => row.kind === 'narration' && row.project === snapshot.projectId &&
    row.source === snapshot.sourceSha256 && row.page === p.pageId && row.draftHash && row.state !== 'approved'));
  const problems = [...new Set((snapshot.completion?.issues ?? []).filter(i => missing.some(p => p.pageNumber === i.pageNumber))
    .map(i => i.message || i.code).filter(Boolean))];
  return ['本次整课未完成。', '课件中已保存正文讲稿：' + list(pages.filter(hasSpeech)) + '。',
    '已配齐正文语音：' + list(pages.filter(p => hasSpeech(p) && p.audioReady === true)) + '。',
    ...(drafts.length ? ['仅保存待审草稿：' + list(drafts) + '。'] : []),
    '尚缺正式讲稿：' + list(missing) + '。', ...problems].join('\n');
}

/** Continue the current durable turn from committed tool results after a restart. */
export function coursewareContinuation({ state, core, sessionId, authorize, assertWritable, context, narrationInstruction }) {
  let continuation, owner, lastResultId, instruction;
  const controls = async (api, ctx) => {
    const conversation = state.conversation;
    if (!conversation || api?.conversationId !== conversation.id) return;
    const watch = await conversation.watch(context);
    let run;
    try { run = watch.value.docs['pi.live']?.run; } finally { await watch.stop(); }
    if (!run) return;
    const key = `${conversation.id}:${run.first ?? run.taskId}`, epoch = state.epoch;
    const signal = ctx?.signal;
    const canWait = () => state.conversation === conversation && state.epoch === epoch && !signal?.aborted;
    if (owner !== key) {
      owner = key;
      continuation = new CoursewareTurnContinuation();
      instruction = undefined;
      lastResultId = 0;
      let cursor, assistant, results = [];
      const observe = () => {
        if (!assistant || !results.length) return;
        const legacy=new Set(assistant.content.filter(b=>b.type==='toolCall' && b.name==='courseware_media_context' &&
          b.arguments?.continueTeaching===true).map(b=>b.id));
        continuation.observe({message:{...assistant,content:assistant.content.map(b=>legacy.has(b.id) ? {...b,name:'courseware_teaching_resume',arguments:{}} : b)},
          toolResults:results.map(r=>legacy.has(r.toolCallId) ? {...r,toolName:'courseware_teaching_resume'} : r)});
      };
      const query = { order: 'ascending', minEntryId: run.first ?? 0 };
      do {
        const page = await conversation.entries(query, 100, cursor, context);
        for (const entry of page.items) {
          const { message, toolResults } = turnOf([entry]);
          if (message) { observe(); assistant = message; results = []; }
          // Replayed observations restore state; afterTools must still finalize the current result.
          results.push(...toolResults);
        }
        cursor = page.next;
      } while (cursor && canWait());
      observe();
    }
    const writeCheckpoint = (next, expectedRevision) => conversation.commit(async tx => {
      const live = await tx.doc(LiveDoc, conversation.id);
      if (!canWait() || !live.run || live.run.first !== run.first || live.run?.taskId !== run.taskId) throw Error('课件会话已改变');
      await assertWritable();
      const { turnId } = await core.call('session.beginTurn', { sessionId });
      let status = 'aborted';
      try {
        if (!canWait()) throw Error('课件会话已改变');
        const saved = await core.call('courseware.workflow.checkpoint', {
          sessionId, projectId: next.projectId, turnId, expectedRevision, checkpoint: next,
        });
        status = 'completed';
        return saved.checkpoint;
      } finally {
        await core.call('session.endTurn', { turnId, status, createNotification: false });
      }
    }, context);
    return {
      canWait, signal,
      checkpoints: {
        read: async projectId => {
          const result = await core.call('courseware.workflow.get', { sessionId, projectId });
          if (result.checkpoint) return result;
          const legacy = await conversation.commit(async tx => (await tx.doc(Checkpoints, conversation.id)).projects[projectId], context);
          if (!legacy || legacy.sourceSha256 !== result.completion.sourceSha256 && !result.nativeSourceLineage?.includes(legacy.sourceSha256)) return result;
          const rebound = legacy.sourceSha256 !== result.completion.sourceSha256;
          result.checkpoint = await writeCheckpoint({ ...legacy, revision: 1, sourceSha256: result.completion.sourceSha256,
            status: legacy.status === 'completed' ? 'blocked' : legacy.status, lastResume: rebound ? null : legacy.lastResume }, 0);
          return result;
        },
        write: writeCheckpoint,
      },
      execute: async (name, args) => {
        if (name === 'courseware_narration_propose' && narrationInstruction)
          args = {...args,instruction:await narrationInstruction(args.instruction)};
        await authorize(name, args, name.endsWith('_get') || name.endsWith('_context') && args.reviewContent !== true && args.continueTeaching !== true);
        if (!canWait()) throw Error('课件会话已改变');
        await assertWritable();
        const details = await state.workflow.execute(sessionId, name, args, canWait);
        return { content: [{ type: 'text', text: JSON.stringify(details) }], details };
      },
    };
  };
  return {
    async afterTools(assistant, results, api, ctx) {
      const scope = await controls(api, ctx);
      if (!scope?.canWait()) return;
      const bound = results.filter(id => id > lastResultId);
      if (!bound.length) return;
      const entries = await Promise.all([assistant, ...bound].map(id => api.entry(id, ctx)));
      const turn = turnOf(entries);
      if (turn.message) instruction = await continuation.finish(turn, scope, scope.signal);
      lastResultId = Math.max(...bound);
    },
    async beforeRequest(request, api, ctx) {
      if (!await controls(api, ctx) || !instruction) return;
      return { messages: [...request.messages, { role: 'user', content: instruction, timestamp: Date.now() }] };
    },
    async onYield(message, api, ctx) {
      const scope = await controls(api, ctx);
      if (!scope?.canWait()) return;
      const instruction = await continuation.finish({ message, toolResults: [] }, scope, scope.signal);
      if (continuation.reportOnly && continuation.unfinishedSnapshot && scope.canWait()) {
        const snapshot = continuation.unfinishedSnapshot;
        if (snapshot.completion?.verificationPending && !snapshot.completion.issues?.length) {
          message.content = [{type:'text', text:'课件完成检查待核验。当前检查没有发现可定位的课件问题。'}];
          return;
        }
        const {task} = await core.call('courseware.task.get', {sessionId});
        const rows = state.workflow.pageProgress?.(task?.generatedPath ?? task?.importPath) ?? [];
        const report = unfinishedNarrationReport(snapshot, rows);
        if (report && scope.canWait()) {
          message.content = [{type:'text', text:report}];
          return;
        }
      }
      if (instruction && scope.canWait()) return { kind: 'continue', continue: instruction };
    },
    async draftWriteError(name, args, api, ctx) {
      if (!await controls(api, ctx)) return;
      if (continuation?.reportOnly)
        return 'The courseware workflow has reached its final reporting pass; this tool performed no work. Preserve saved results and report the latest acceptance or remaining failures. Do not start more repairs or claim unverified completion.';
      return continuation?.draftWriteError(name, args);
    },
    toolArguments(name, args) {
      return continuation?.toolArguments(name, args) ?? args;
    },
  };
}
