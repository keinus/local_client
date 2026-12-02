const { appendAgenticReasoningChunk } = require('./conversation-text');

function agenticEventIpcSequence(event) {
  const value = Number(event?.ipcSequence || event?.ipc_sequence || 0);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function agenticEventErrorMessage(event) {
  if (!event || typeof event !== 'object') return '';
  const type = String(event.type || event.event || '').trim();
  if (!new Set(['runtime_error', 'runtime_retry', 'run_error', 'run_failed', 'stream_error', 'recovery_limit']).has(type)) return '';
  const output = event.output && typeof event.output === 'object' ? event.output : {};
  if (type === 'recovery_limit' && output.partialFinal === true) return '';
  return String(event.message || output.error || output.message || event.error || type).trim();
}

function agenticMergeableDeltaEvent(event) {
  const type = String(event?.type || event?.event || '').trim();
  return ['reasoning_delta', 'text_delta', 'step_text_delta', 'section_delta', 'tool_call_delta', 'tool_delta'].includes(type);
}

function agenticAlwaysRetainEvent(event) {
  const type = String(event?.type || event?.event || '').trim();
  return [
    'verification_plan',
    'final_text',
    'tool_result',
    'artifact_created',
    'todo_snapshot',
    'approval_required',
    'approval_approved',
    'approval_rejected',
    'approval_resolved',
    'approval_error',
    'approval_continuation',
    'approval_continuation_error',
    'codex_user_input',
    'codex_user_input_answered',
    'codex_user_input_requested',
    'codex_user_input_resolved',
    'user_steer',
    'model_step',
    'completion_evidence',
    'model_attempt_start',
    'model_attempt_commit',
    'model_attempt_superseded',
    'model_attempt_failed',
    'runtime_error',
    'runtime_retry',
    'context_compression',
    'stream_error',
    'recovery',
    'recovery_limit',
    'run_start',
    'run_completed',
    'run_failed',
    'run_error',
    'run_cancel',
    'run_cancel_error',
    'run_waiting_approval',
    'private_runtime_done'
  ].includes(type);
}

function trimAgenticEventRows(rows, limit = 0) {
  const source = Array.isArray(rows) ? rows : [];
  // A run transcript is history, not a rolling status buffer. Coalesce deltas
  // below, but only discard events when a caller explicitly requests a limit.
  if (!Number.isFinite(Number(limit)) || Number(limit) <= 0) return source;
  const max = Math.max(20, Number(limit));
  if (source.length <= max) return source;
  let removable = source.length - max;
  const kept = [];
  for (const row of source) {
    if (removable > 0 && !agenticAlwaysRetainEvent(row)) {
      removable -= 1;
      continue;
    }
    kept.push(row);
  }
  return kept.length > max ? kept.slice(-max) : kept;
}

function agenticDeltaMergeKey(event) {
  const type = String(event?.type || event?.event || '').trim();
  const step = Number(event?.step || 0) || 0;
  const section = String(event?.section || event?.message || '').trim();
  const callId = String(event?.callId || event?.call_id || '').trim();
  const streamName = String(event?.output?.stream || '').trim();
  const attemptId = String(event?.attemptId || event?.attempt_id || '').trim();
  return `${type}:${step}:${attemptId}:${callId}:${streamName}:${section}`;
}

function agenticImageEvent(event) {
  return String(event?.type || event?.event || '').trim() === 'artifact_created';
}

function agenticToolDeltaText(event) {
  return String(event.output?.text || event.text || event.output?.delta || event.delta || '');
}

function mergeAgenticRunEventList(events, event) {
  const rows = Array.isArray(events) ? [...events] : [];
  if (event?.type === 'final_text' && (event.callId || event.call_id)) {
    const callId = event.callId || event.call_id;
    const previous = rows.findIndex(row => row.type === 'final_text' && (row.callId || row.call_id) === callId);
    if (previous >= 0) {
      if (agenticEventIpcSequence(event) >= agenticEventIpcSequence(rows[previous])) rows[previous] = event;
      return rows;
    }
  }
  if (event?.type === 'completion_review_progress') {
    const previous = rows.findIndex(row => row?.type === event.type && row.step === event.step && row.output?.phase === event.output?.phase);
    if (previous >= 0) {
      if (agenticEventIpcSequence(rows[previous]) > agenticEventIpcSequence(event)) return rows;
      rows.splice(previous, 1);
    }
    return trimAgenticEventRows([...rows, event]);
  }
  if (!agenticMergeableDeltaEvent(event)) return trimAgenticEventRows([...rows, event]);
  const key = agenticDeltaMergeKey(event);
  const textDelta = agenticTextDeltaEvent(event);
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (textDelta && agenticImageEvent(row)) break;
    if (!agenticMergeableDeltaEvent(row) || agenticDeltaMergeKey(row) !== key) continue;
    const merged = { ...row };
    if (String(event.type || '') === 'reasoning_delta') {
      merged.reasoning = appendAgenticReasoningChunk(String(row.reasoning || row.reasoning_content || row.text || row.delta || ''), String(event.reasoning || event.reasoning_content || event.text || event.delta || ''));
      delete merged.text;
      delete merged.delta;
    } else if (String(event.type || '') === 'tool_call_delta') {
      const previousInput = row.input && typeof row.input === 'object' ? row.input : {};
      const nextInput = event.input && typeof event.input === 'object' ? event.input : {};
      const previousPreview = String(previousInput.argumentsPreview || '');
      const nextDelta = String(nextInput.argumentsDelta || nextInput.argumentsPreview || '');
      merged.tool = String(event.tool || row.tool || '');
      merged.callId = String(event.callId || row.callId || '');
      merged.input = {
        ...previousInput,
        ...nextInput,
        argumentsPreview: `${previousPreview}${nextDelta}`.slice(-1200)
      };
    } else if (String(event.type || '') === 'tool_delta') {
      const previousOutput = row.output && typeof row.output === 'object' ? row.output : {};
      const nextOutput = event.output && typeof event.output === 'object' ? event.output : {};
      merged.tool = String(event.tool || row.tool || '');
      merged.callId = String(event.callId || row.callId || '');
      merged.output = {
        ...previousOutput,
        ...nextOutput,
        text: `${agenticToolDeltaText(row)}${agenticToolDeltaText(event)}`.slice(-20000)
      };
    } else {
      merged.text = `${String(row.text || row.delta || '')}${String(event.text || event.delta || '')}`;
      delete merged.delta;
    }
    const mergedSequence = Math.max(agenticEventIpcSequence(row), agenticEventIpcSequence(event));
    if (mergedSequence > 0) merged.ipcSequence = mergedSequence;
    rows[index] = merged;
    return trimAgenticEventRows(rows);
  }
  return trimAgenticEventRows([...rows, event]);
}

function mergeAgenticFinalEventList(currentEvents, returnedEvents) {
  const incoming = Array.isArray(returnedEvents)
    ? returnedEvents.filter((event) => event && typeof event === 'object')
    : [];
  const current = Array.isArray(currentEvents)
    ? currentEvents.filter((event) => event && typeof event === 'object')
    : [];
  return mergeAgenticEventListsPreservingLocal(current, incoming);
}

function agenticEventFingerprint(event) {
  try {
    return JSON.stringify(event);
  } catch {
    return String(event || '');
  }
}

function agenticTerminalErrorMergeKey(event) {
  const type = String(event?.type || event?.event || '').trim();
  if (!['stream_error', 'run_error'].includes(type)) return '';
  const message = String(event?.message || event?.error || event?.output?.error || event?.output?.message || '').trim();
  if (!message) return '';
  return `${type}:${Number(event?.step || 0) || 0}:${message}`;
}

function canonicalAgenticEventList(events) {
  let rows = [];
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue;
    rows = mergeAgenticRunEventList(rows, event);
  }
  return rows;
}

function agenticTextDeltaEvent(event) {
  return ['reasoning_delta', 'text_delta', 'step_text_delta', 'section_delta']
    .includes(String(event?.type || event?.event || '').trim());
}

function agenticTextDeltaValue(event) {
  const type = String(event?.type || event?.event || '').trim();
  if (type === 'reasoning_delta') {
    return String(event?.reasoning || event?.reasoning_content || event?.text || event?.delta || '');
  }
  return String(event?.text || event?.delta || event?.content || '');
}

function mergeAgenticTextDeltaSnapshots(localEvent, remoteEvent) {
  const localText = agenticTextDeltaValue(localEvent);
  const remoteText = agenticTextDeltaValue(remoteEvent);
  const preferredText = remoteText.startsWith(localText)
    ? remoteText
    : localText.startsWith(remoteText)
      ? localText
      : remoteText.length > localText.length ? remoteText : localText;
  const merged = { ...localEvent, ...remoteEvent };
  const mergedSequence = Math.max(agenticEventIpcSequence(localEvent), agenticEventIpcSequence(remoteEvent));
  if (mergedSequence > 0) merged.ipcSequence = mergedSequence;
  if (String(merged.type || merged.event || '').trim() === 'reasoning_delta') {
    merged.reasoning = preferredText;
    delete merged.reasoning_content;
    delete merged.text;
    delete merged.delta;
  } else {
    merged.text = preferredText;
    delete merged.delta;
  }
  return merged;
}

function mergeAgenticEventListsPreservingLocal(localEvents, remoteEvents) {
  let rows = canonicalAgenticEventList(localEvents);
  const seen = new Set(rows.map(agenticEventFingerprint));
  const seenSequences = new Set(rows.map(agenticEventIpcSequence).filter((sequence) => sequence > 0));
  const incoming = canonicalAgenticEventList(remoteEvents);
  const snapshotOrder = new Map(incoming.map((event, index) => [agenticEventIpcSequence(event), index]));
  const hasLocalSequences = seenSequences.size > 0;
  let incomingImageEvent = null;
  for (const event of incoming) {
    if (agenticImageEvent(event)) incomingImageEvent = event;
    const sequence = agenticEventIpcSequence(event);
    if (sequence > 0 && seenSequences.has(sequence)) continue;
    const key = agenticEventFingerprint(event);
    if (seen.has(key)) continue;
    const terminalErrorKey = agenticTerminalErrorMergeKey(event);
    if (terminalErrorKey) {
      const localIndex = rows.findIndex((row) => agenticTerminalErrorMergeKey(row) === terminalErrorKey);
      if (localIndex >= 0) {
        const localOutput = rows[localIndex]?.output && typeof rows[localIndex].output === 'object' ? rows[localIndex].output : {};
        const remoteOutput = event?.output && typeof event.output === 'object' ? event.output : {};
        rows[localIndex] = {
          ...rows[localIndex],
          ...event,
          output: { ...localOutput, ...remoteOutput }
        };
        seen.add(agenticEventFingerprint(rows[localIndex]));
        if (sequence > 0) seenSequences.add(sequence);
        continue;
      }
    }
    if (event.type === 'tool_delta' && (event.callId || event.call_id || event.step)) {
      const deltaKey = agenticDeltaMergeKey(event);
      const localIndex = rows.findIndex((row) => agenticDeltaMergeKey(row) === deltaKey);
      if (localIndex >= 0) {
        const local = rows[localIndex];
        const localSequence = agenticEventIpcSequence(local);
        const incomingText = agenticToolDeltaText(event);
        const localText = agenticToolDeltaText(local);
        if (incomingText.startsWith(localText) || localText.startsWith(incomingText)) {
          if (incomingText.length > localText.length || (incomingText === localText && sequence > localSequence)) rows[localIndex] = event;
          if (sequence > 0) seenSequences.add(sequence);
          continue;
        }
      }
    }
    if (agenticTextDeltaEvent(event)) {
      const deltaKey = agenticDeltaMergeKey(event);
      const imageSequence = agenticEventIpcSequence(incomingImageEvent);
      let sameImageBoundary = !incomingImageEvent;
      const localIndex = rows.findIndex((row) => {
        if (agenticImageEvent(row)) {
          sameImageBoundary = Boolean(incomingImageEvent) && (
            (imageSequence > 0 && agenticEventIpcSequence(row) === imageSequence) ||
            agenticEventFingerprint(row) === agenticEventFingerprint(incomingImageEvent)
          );
        }
        return sameImageBoundary && agenticTextDeltaEvent(row) && agenticDeltaMergeKey(row) === deltaKey;
      });
      if (localIndex >= 0) {
        rows[localIndex] = mergeAgenticTextDeltaSnapshots(rows[localIndex], event);
        seen.add(agenticEventFingerprint(rows[localIndex]));
        if (sequence > 0) seenSequences.add(sequence);
        continue;
      }
    }
    const previousLength = rows.length;
    rows = mergeAgenticRunEventList(rows, event);
    if (hasLocalSequences && sequence > 0 && rows.length > previousLength) {
      // A late snapshot may supply the request for an already received decision. The
      // snapshot order also keeps compacted deltas at their first position in a turn.
      const before = rows.findIndex(row => {
        const other = agenticEventIpcSequence(row);
        return other > 0 && (snapshotOrder.has(other) ? snapshotOrder.get(other) > snapshotOrder.get(sequence) : other > sequence);
      });
      if (before >= 0) rows.splice(before, 0, rows.pop());
    }
    seen.add(key);
    if (sequence > 0) seenSequences.add(sequence);
  }
  return rows;
}

function agenticEventNeedsTranscriptRender(type) {
  return [
    'codex_goal',
    'user_steer',
    'final_text',
    'verification_plan',
    'completion_evidence',
    'completion_review',
    'completion_review_progress',
    'document_review',
    'step_start',
    'section_start',
    'reasoning_delta',
    'step_finish',
    'model_step',
    'model_attempt_start',
    'model_attempt_commit',
    'model_attempt_superseded',
    'model_attempt_failed',
    'tool_start',
    'tool_call_delta',
    'tool_delta',
    'tool_result',
    'artifact_created',
    'approval_resolved',
    'todo_snapshot',
    'context_compression',
    'run_cancel',
    'run_cancel_error',
    'recovery',
    'recovery_limit',
    'recovery_partial_final',
    'stream_error',
    'runtime_error',
    'runtime_retry',
    'private_runtime_done'
  ].includes(String(type || '').trim());
}

function agenticEventCanPatchLiveTranscript(type) {
  return ['text_delta', 'step_text_delta', 'section_delta', 'reasoning_delta'].includes(String(type || '').trim());
}

function agenticEventRequiresApproval(event) {
  const output = event && typeof event.output === 'object' ? event.output : {};
  return String(event?.type || '') === 'tool_result' && output.approval_required === true;
}

module.exports = {
  agenticEventIpcSequence,
  agenticEventErrorMessage,
  agenticMergeableDeltaEvent,
  agenticAlwaysRetainEvent,
  trimAgenticEventRows,
  agenticDeltaMergeKey,
  mergeAgenticRunEventList,
  mergeAgenticFinalEventList,
  agenticEventFingerprint,
  agenticTerminalErrorMergeKey,
  canonicalAgenticEventList,
  agenticTextDeltaEvent,
  agenticTextDeltaValue,
  mergeAgenticTextDeltaSnapshots,
  mergeAgenticEventListsPreservingLocal,
  agenticEventNeedsTranscriptRender,
  agenticEventCanPatchLiveTranscript,
  agenticEventRequiresApproval
};
