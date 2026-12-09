function runStartedAt(run) {
  return run?.startedAt || run?.started_at || run?.createdAt || run?.created_at || undefined;
}

function runElapsedLabel(run, endedAt) {
  const startedMs = new Date(runStartedAt(run)).getTime();
  const endMs = new Date(endedAt).getTime();
  if (!(endMs >= startedMs)) return '—';
  const seconds = Math.floor((endMs - startedMs) / 1000);
  return [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}

function runAnswerTiming(run, events) {
  const event = events.findLast(row =>
    (row?.type || row?.event) === 'final_text' &&
    (!row.output?.phase || row.output.phase === 'final_answer') &&
    String(row.text ?? row.finalText ?? row.final_text ?? row.output?.text ?? row.output?.message ?? '').trim() &&
    row.at != null && Number.isFinite(new Date(row.at).getTime()));
  const endedAt = run?.completedAt || run?.completed_at;
  const savedAnswer = String(run?.finalText || run?.final_text || run?.answer || run?.result || '').trim();
  const completed = ['completed', 'succeeded', 'success'].includes(run?.status);
  const answeredAt = event?.at || (completed && savedAnswer ? endedAt : undefined);
  const date = new Date(answeredAt);
  if (!Number.isFinite(date.getTime())) return null;
  return { event, at: date.toISOString(), elapsed: runElapsedLabel(run, endedAt || answeredAt) };
}

function runClockLabel(timestamp) {
  return new Date(timestamp).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

module.exports = { runStartedAt, runElapsedLabel, runAnswerTiming, runClockLabel };
