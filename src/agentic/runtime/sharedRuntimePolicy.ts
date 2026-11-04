function isTextToolReplayMode(value) {
  return value === 'json_fallback' || value === 'qwen_xml_fallback';
}

function activeToolReplayStrategy(value) {
  return isTextToolReplayMode(value) ? value : undefined;
}

function emitTextDeltas(emit, step, text) {
  const value = String(text || '');
  for (let index = 0; index < value.length; index += 500) {
    emit({ type: 'text_delta', step, text: value.slice(index, index + 500) });
  }
}

function emitStepTextDeltas(emit, step, text) {
  const value = String(text || '');
  if (!value.trim()) return;
  for (let index = 0; index < value.length; index += 500) {
    emit({ type: 'step_text_delta', step, text: value.slice(index, index + 500) });
  }
}

function emitStreamingModelDelta(emit, step, streamed, delta, options: any = {}) {
  const attemptId = String(delta?.attemptId || delta?.attempt_id || '').trim();
  const attemptFields = attemptId ? { attemptId } : {};
  const text = String(delta?.delta || delta?.content || delta?.text || '');
  if (text) {
    streamed.text += text;
    if (!options.deferText) emit({ type: 'text_delta', step, text, ...attemptFields });
  }
  const reasoning = String(delta?.reasoning || delta?.reasoning_content || '');
  if (reasoning) {
    streamed.reasoning += reasoning;
    emit({ type: 'reasoning_delta', step, reasoning, ...attemptFields });
  }
  const toolCallDelta = delta?.toolCallDelta || delta?.tool_call_delta;
  if (toolCallDelta && typeof toolCallDelta === 'object') {
    const input: any = {
      index: Number(toolCallDelta.index || 0) || 0
    };
    const argsDelta = String(toolCallDelta.argumentsDelta || toolCallDelta.arguments_delta || '');
    const argsPreview = String(toolCallDelta.arguments || '').slice(-1200);
    if (argsDelta) input.argumentsDelta = argsDelta.slice(-1200);
    if (argsPreview) input.argumentsPreview = argsPreview;
    emit({
      type: 'tool_call_delta',
      step,
      tool: String(toolCallDelta.name || '').trim(),
      callId: String(toolCallDelta.id || '').trim(),
      input,
      ...attemptFields
    });
  }
}

function emitModelStreamAttempt(emit, step, streamed, attempt: any = {}) {
  const status = String(attempt.status || '').trim();
  const attemptId = String(attempt.attemptId || attempt.attempt_id || '').trim();
  if (!attemptId || !['start', 'commit', 'superseded', 'failed'].includes(status)) return;
  if (!(streamed.attemptSnapshots instanceof Map)) streamed.attemptSnapshots = new Map();
  if (status === 'start') {
    streamed.attemptSnapshots.set(attemptId, {
      textChars: String(streamed.text || '').length,
      reasoningChars: String(streamed.reasoning || '').length
    });
  } else if (status === 'superseded') {
    const snapshot = streamed.attemptSnapshots.get(attemptId);
    if (snapshot) {
      streamed.text = String(streamed.text || '').slice(0, snapshot.textChars);
      streamed.reasoning = String(streamed.reasoning || '').slice(0, snapshot.reasoningChars);
    }
    streamed.attemptSnapshots.delete(attemptId);
  } else if (status === 'commit') {
    streamed.attemptSnapshots.delete(attemptId);
  }
  emit({
    type: `model_attempt_${status}`,
    step,
    attemptId,
    output: {
      mode: String(attempt.mode || '').trim(),
      reason: String(attempt.reason || '').trim(),
      ...(Array.isArray(attempt.errors) ? { errors: attempt.errors.slice(0, 8) } : {}),
      ...(attempt.error ? { error: String(attempt.error).slice(0, 500) } : {})
    }
  });
}

function emitUnstreamedTextDeltas(emit, step, finalText, streamedText) {
  const full = String(finalText || '');
  const streamed = String(streamedText || '');
  if (!full) return;
  if (!streamed) {
    emitTextDeltas(emit, step, full);
    return;
  }
  if (full.startsWith(streamed)) {
    emitTextDeltas(emit, step, full.slice(streamed.length));
  }
}

function emitUnstreamedStepTextDeltas(emit, step, text, streamedText) {
  const full = String(text || '');
  const streamed = String(streamedText || '');
  if (!full.trim()) return;
  if (!streamed) {
    emitStepTextDeltas(emit, step, full);
    return;
  }
  if (full.startsWith(streamed)) {
    emitStepTextDeltas(emit, step, full.slice(streamed.length));
    return;
  }
  const trimmedFull = full.trim();
  const trimmedStreamed = streamed.trim();
  if (trimmedStreamed && trimmedFull.startsWith(trimmedStreamed)) {
    emitStepTextDeltas(emit, step, trimmedFull.slice(trimmedStreamed.length));
  }
}

function toolNamesFromSpecs(specs) {
  return (Array.isArray(specs) ? specs : [])
    .map((tool) => String(tool?.function?.name || '').trim())
    .filter(Boolean);
}

function recoveryDetailRows(details) {
  return (Array.isArray(details) ? details : [])
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 8);
}

function recoveryInstructionWithDetails(instruction, details) {
  const rows = recoveryDetailRows(details);
  if (!rows.length) return instruction;
  return [
    instruction,
    '',
    'Recovery details:',
    ...rows.map((row) => `- ${row}`)
  ].join('\n');
}

function todoSnapshotFromValue(value: any = {}) {
  if (!value || typeof value !== 'object') return null;
  const todos = Array.isArray(value.todos) ? value.todos : value.todo ? [value.todo] : [];
  const filtered = todos.filter((todo) => todo && typeof todo === 'object');
  if (!filtered.length) return null;
  const summary = value.summary && typeof value.summary === 'object'
    ? value.summary
    : {
        total: filtered.length,
        pending: filtered.filter((todo) => String(todo.status || 'pending') === 'pending').length,
        in_progress: filtered.filter((todo) => String(todo.status || '') === 'in_progress').length,
        completed: filtered.filter((todo) => String(todo.status || '') === 'completed').length,
        completed_with_evidence: filtered.filter((todo) => String(todo.status || '') === 'completed' && todo.evidence).length,
        completed_without_evidence: filtered.filter((todo) => String(todo.status || '') === 'completed' && !todo.evidence).length,
        cancelled: filtered.filter((todo) => String(todo.status || '') === 'cancelled').length
      };
  return { todos: filtered, summary };
}

module.exports = {
  activeToolReplayStrategy,
  emitModelStreamAttempt,
  emitStepTextDeltas,
  emitStreamingModelDelta,
  emitTextDeltas,
  emitUnstreamedStepTextDeltas,
  emitUnstreamedTextDeltas,
  isTextToolReplayMode,
  recoveryDetailRows,
  recoveryInstructionWithDetails,
  todoSnapshotFromValue,
  toolNamesFromSpecs
};
