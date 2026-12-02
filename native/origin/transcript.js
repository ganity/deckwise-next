// ../deckwise-desktop-worktrees/courseware-par-A/apps/desktop/src/lib/tool-display.ts
function bareToolName(toolName) {
  return (toolName || "").split(".").pop().toLowerCase().replace(/[^a-z0-9]+/g, "");
}
function isDelegationStartTool(toolName) {
  const bare = bareToolName(toolName);
  return bare === "task" || bare === "subagent";
}
function formatToolDuration(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const remainingSeconds = seconds % 60;
  const parts = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (remainingSeconds > 0) parts.push(`${remainingSeconds}s`);
  if (parts.length === 0) parts.push("0s");
  return parts.join(" ");
}

// ../deckwise-desktop-worktrees/courseware-par-A/apps/desktop/src/lib/assistant-turns.ts
function messageThinking(message) {
  if (typeof message.thinking !== "string") return "";
  return message.thinking.trim() ? message.thinking : "";
}
function isVisibleMessage(message) {
  return !(message.role === "assistant" && !(message.content || "").trim() && !messageThinking(message) && !message.error);
}
function isDelegationStartActivity(item) {
  return item.kind === "tool" && isDelegationStartTool(item.message.toolName);
}
function collectSubagentRuns(messages) {
  const latestCall = chainLatestCalls(messages);
  const runs = /* @__PURE__ */ new Map();
  for (const message of messages) {
    const parent = message.parentToolCallId;
    if (!parent) continue;
    const key = latestCall(parent);
    let run = runs.get(key);
    if (!run) {
      run = { items: [] };
      runs.set(key, run);
    }
    if (message.agentName && !run.agentName) run.agentName = message.agentName;
    if (message.role === "tool") {
      run.items.push({ kind: "tool", message });
      continue;
    }
    const thinking = messageThinking(message);
    if (thinking) run.items.push({ kind: "thinking", message });
    if ((message.content || "").trim() || message.error) {
      run.items.push({ kind: "answer", message });
    }
  }
  return runs;
}
function chainLatestCalls(messages) {
  const callByDelegationId = /* @__PURE__ */ new Map();
  const childOf = /* @__PURE__ */ new Map();
  for (const message of messages) {
    if (message.role !== "tool" || !isDelegationStartTool(message.toolName)) {
      continue;
    }
    const toolCallId = message.toolCallId;
    if (!toolCallId) continue;
    const result = message.toolResult;
    const details = result && typeof result === "object" && !Array.isArray(result) ? result.details : void 0;
    const delegationId = details && typeof details === "object" && !Array.isArray(details) ? details.delegationId : void 0;
    if (typeof delegationId === "string" && delegationId) {
      callByDelegationId.set(delegationId, toolCallId);
    }
    const args = message.toolArgs;
    const resume = args && typeof args === "object" && !Array.isArray(args) ? args.resume : void 0;
    const prior = typeof resume === "string" && resume.trim() ? callByDelegationId.get(resume.trim()) : void 0;
    if (prior) childOf.set(prior, toolCallId);
  }
  const latest = /* @__PURE__ */ new Map();
  return (toolCallId) => {
    const cached = latest.get(toolCallId);
    if (cached) return cached;
    let current = toolCallId;
    const seen = /* @__PURE__ */ new Set([current]);
    for (; ; ) {
      const next = childOf.get(current);
      if (!next || seen.has(next)) break;
      seen.add(next);
      current = next;
    }
    latest.set(toolCallId, current);
    return current;
  };
}
function buildTranscriptEntries(messages, compactions = []) {
  const runs = collectSubagentRuns(messages);
  const visible = messages.filter(
    (message) => !message.parentToolCallId && isVisibleMessage(message)
  );
  const anchored = /* @__PURE__ */ new Map();
  for (const mark of compactions) {
    const marks = anchored.get(mark.throughMessageId);
    if (marks) marks.push(mark);
    else anchored.set(mark.throughMessageId, [mark]);
  }
  const entries = [];
  let turn;
  const ensureTurn = (message) => {
    if (turn) return turn;
    turn = {
      kind: "assistant-turn",
      id: message.id,
      parts: []
    };
    entries.push(turn);
    return turn;
  };
  const pushActivity = (item) => {
    const current = ensureTurn(item.message);
    const last = current.parts[current.parts.length - 1];
    if (last?.kind === "activity" && last.items.length > 0 && isDelegationStartActivity(last.items[0]) === isDelegationStartActivity(item)) {
      last.items.push(item);
      return;
    }
    current.parts.push({ kind: "activity", items: [item] });
  };
  const appendMessage = (message) => {
    if (message.role === "user" || message.role === "system") {
      turn = void 0;
      entries.push({ kind: "message", message });
      return;
    }
    if (message.role === "tool") {
      const delegate = message.toolCallId ? runs.get(message.toolCallId) : void 0;
      pushActivity({
        kind: "tool",
        message,
        ...delegate ? { delegate } : {}
      });
      return;
    }
    const current = ensureTurn(message);
    const thinking = messageThinking(message);
    if (thinking) pushActivity({ kind: "thinking", message });
    if ((message.content || "").trim() || !thinking || message.error) {
      current.parts.push({ kind: "message", message });
      if (!current.anchorId && (message.content || "").trim()) {
        current.anchorId = message.id;
      }
    }
  };
  for (const message of visible) {
    appendMessage(message);
    const marks = anchored.get(message.id);
    if (!marks) continue;
    turn = void 0;
    for (const mark of marks) entries.push({ kind: "compaction", mark });
  }
  for (const entry of entries) {
    if (entry.kind !== "assistant-turn") continue;
    for (let index = 0; index < entry.parts.length; index += 1) {
      const part = entry.parts[index];
      const next = entry.parts[index + 1];
      if (part.kind === "activity" && next?.kind === "message" && !part.items.some((item) => item.message.id === next.message.id)) {
        part.endedAt = next.message.createdAt;
      }
    }
  }
  return { entries, visible };
}
function assistantTurnMessages(entry) {
  return entry.parts.flatMap(
    (part) => part.kind === "message" ? [part.message] : []
  );
}
function assistantTurnResponseDuration(entry) {
  const durations = assistantTurnMessages(entry).flatMap(
    (message) => typeof message.responseDurationMs === "number" && Number.isFinite(message.responseDurationMs) && message.responseDurationMs > 0 ? [message.responseDurationMs] : []
  );
  if (durations.length === 0) return void 0;
  return durations.reduce((total, duration) => total + duration, 0);
}
function assistantTurnResponseOutputTokens(entry) {
  const counts = assistantTurnMessages(entry).flatMap((message) => {
    const value = message.usage?.outputTokens ?? message.responseOutputTokens;
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? [value] : [];
  });
  if (counts.length === 0) return void 0;
  return counts.reduce((total, count) => total + count, 0);
}
function assistantTurnResponseOutputIsEstimated(entry) {
  return assistantTurnMessages(entry).some(
    (message) => (!message.usage || message.usage.outputTokens <= 0) && typeof message.responseOutputTokens === "number" && message.responseOutputTokens > 0
  );
}
function assistantTurnContent(entry) {
  return assistantTurnMessages(entry).map((message) => (message.content || "").trim()).filter(Boolean).join("\n\n");
}
function assistantTurnUsage(entry) {
  const usages = assistantTurnMessages(entry).flatMap(
    (message) => message.usage ? [message.usage] : []
  );
  if (usages.length === 0) return void 0;
  const sum = (field) => usages.reduce((total, usage) => total + (typeof usage[field] === "number" ? usage[field] : 0), 0);
  const optionalSum = (field) => usages.some((usage) => usage[field] !== void 0) ? sum(field) : void 0;
  const cacheReadTokens = optionalSum("cacheReadTokens");
  const cacheWriteTokens = optionalSum("cacheWriteTokens");
  const reasoningTokens = optionalSum("reasoningTokens");
  return {
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    totalTokens: sum("totalTokens"),
    ...cacheReadTokens !== void 0 ? { cacheReadTokens } : {},
    ...cacheWriteTokens !== void 0 ? { cacheWriteTokens } : {},
    ...reasoningTokens !== void 0 ? { reasoningTokens } : {}
  };
}

// ../deckwise-desktop-worktrees/courseware-par-A/apps/desktop/src/lib/turn-process.ts
function resolveThinkingDisplayMode(value) {
  return value === "compact" ? "compact" : "detailed";
}
function isThinkingActive(message, active) {
  return active && message.status === "streaming" && !message.content.trim();
}
function isTurnThinking(parts, active) {
  const latestPart = parts.at(-1);
  const latestActivity = latestPart?.kind === "activity" ? latestPart.items.at(-1) : void 0;
  return latestActivity?.kind === "thinking" && isThinkingActive(latestActivity.message, active);
}
function hasFailedProcessTool(parts) {
  return parts.some(
    (part) => part.kind === "activity" && part.items.some(
      (item) => item.kind === "tool" && (item.message.toolStatus === "error" || item.message.toolStatus === "denied" || item.message.isError)
    )
  );
}
function projectTurnProcess(entry) {
  const last = entry.parts.at(-1);
  const answer = last?.kind === "message" && last.message.content.trim() ? last : void 0;
  const process = [];
  const responses = [];
  for (const part of entry.parts) {
    if (part.kind === "message" && (part === answer || part.message.error)) {
      responses.push(part);
    } else {
      process.push(part);
    }
  }
  return { process, responses };
}
function visibleProcessSteps(parts, mode, active) {
  let count = 0;
  for (const part of parts) {
    if (part.kind === "message") {
      if (part.message.content.trim()) count += 1;
      continue;
    }
    for (const item of part.items) {
      if (item.kind === "tool" || mode === "detailed" || isThinkingActive(item.message, active)) {
        count += 1;
      }
    }
  }
  return count;
}
function turnProcessTiming(parts) {
  const messages = parts.flatMap(
    (part) => part.kind === "message" ? [part.message] : part.items.map((item) => item.message)
  );
  const starts = messages.map((message) => Date.parse(message.createdAt)).filter(Number.isFinite);
  if (starts.length === 0) return { startedAt: void 0, endedAt: void 0 };
  const startedAt = Math.min(...starts);
  const endedAt = Math.max(
    startedAt,
    ...messages.map((message) => {
      const createdAt = Date.parse(message.createdAt);
      if (!Number.isFinite(createdAt)) return startedAt;
      const duration = message.role === "tool" ? message.toolDurationMs : message.responseDurationMs;
      const recordedEnd = Date.parse(message.toolCompletedAt ?? "");
      return Number.isFinite(recordedEnd) ? recordedEnd : createdAt + (typeof duration === "number" && Number.isFinite(duration) ? Math.max(0, duration) : 0);
    })
  );
  return { startedAt, endedAt };
}
export {
  assistantTurnContent,
  assistantTurnResponseDuration,
  assistantTurnResponseOutputIsEstimated,
  assistantTurnResponseOutputTokens,
  assistantTurnUsage,
  buildTranscriptEntries,
  formatToolDuration,
  hasFailedProcessTool,
  isTurnThinking,
  projectTurnProcess,
  resolveThinkingDisplayMode,
  turnProcessTiming,
  visibleProcessSteps
};
