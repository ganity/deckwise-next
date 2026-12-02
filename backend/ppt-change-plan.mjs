export const plannedPptTools = [
  'ppt_replace_selection', 'ppt_add_slide_text', 'ppt_set_slide_font_family',
  'ppt_set_slide_font_size', 'ppt_set_slide_text_color', 'ppt_set_slide_text_bold',
  'ppt_set_slide_text_italic', 'ppt_set_slide_text_box_position', 'ppt_set_slide_text_box_size',
  'ppt_set_slide_image_size', 'ppt_set_slide_image_position', 'ppt_add_slide_object_animation',
  'ppt_replace_slide_image_from_asset', 'ppt_insert_slide_image_from_asset', 'ppt_set_slide_fade',
  'ppt_propose_page_narration', 'ppt_propose_page_redo', 'ppt_propose_page_fade',
];

export async function runPptChange(core, request, signal, canDispatch, execute) {
  if (signal?.aborted || !canDispatch()) throw Error('PPT 操作已取消');
  let executionId, cancelled = false;
  const active = () => !cancelled && !signal?.aborted && canDispatch();
  const dispatch = message => {
    const params = message.params;
    if (message.method === 'ppt.cancelExecution' && executionId && params?.executionId === executionId) {
      cancelled = true;
    }
    if (!execute || executionId || message.method !== 'plugins.execute' || !params?.executionId ||
        ['sessionId', 'turnId', 'toolCallId', 'toolName'].some(key => params[key] !== request[key])) return;
    executionId = params.executionId;
    void (async () => {
      let reply;
      try {
        if (params.mode !== 'agent' || !active()) throw Error('PPT 编辑权限或会话已改变');
        const content = await execute(active);
        if (!active()) throw Error('PPT 操作已中断，请检查实际编辑结果');
        reply = { ok: true, content };
      } catch (error) {
        reply = { ok: false, content: { error: error.message }, errorCode: 'TOOL_FAILED' };
      }
      if (!cancelled) await core.call('plugins.resolveExecution', { executionId, ...reply });
    })().catch(() => {});
  };
  const abort = () => {
    cancelled = true;
    void core.call('tools.abort', { sessionId: request.sessionId, toolCallId: request.toolCallId }).catch(() => {});
  };
  if (execute) core.on('notification', dispatch);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const result = await core.call('tools.execute', { ...request, mode: 'agent', timeoutMs: 240_000 });
    if (!active()) throw Error('PPT 操作已中断，请检查实际编辑结果');
    if (!result.ok) throw Error(result.content?.error ?? result.errorCode ?? 'PPT 操作失败，请检查实际编辑结果');
    return result.content;
  } finally {
    cancelled = true;
    if (execute) core.off('notification', dispatch);
    signal?.removeEventListener('abort', abort);
    core.emit('shell-finished', request);
  }
}
