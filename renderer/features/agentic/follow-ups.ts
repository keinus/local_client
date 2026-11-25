function currentAgenticFollowUpQueue(state) {
  const snapshot = state.agenticFollowUps;
  if (snapshot?.workspaceId !== state.agenticWorkspaceId) return null;
  return snapshot?.threads.find(row => row.threadId === state.agenticThreadId) || null;
}

function applyAgenticFollowUpSnapshot(state, snapshot) {
  if (!snapshot || snapshot.workspaceId !== state.agenticWorkspaceId) return false;
  const previous = state.agenticFollowUps;
  if (previous?.workspaceId === snapshot.workspaceId && previous.revision >= snapshot.revision) return false;
  state.agenticFollowUps = snapshot;
  return true;
}

function activeAgenticFollowUpScope(state, activeRun, selectedRun) {
  if (!state.agenticRunning || state.agenticCanceling || !state.agenticWorkspaceId || !state.agenticThreadId) return null;
  const runId = activeRun?.runId || activeRun?.run_id;
  const threadId = activeRun?.threadId || activeRun?.thread_id;
  const selectedThreadId = selectedRun?.threadId || selectedRun?.thread_id;
  if (!runId || runId !== state.agenticRunId || threadId !== state.agenticThreadId || (selectedThreadId && selectedThreadId !== threadId)) return null;
  return { runId, threadId, workspaceId: state.agenticWorkspaceId };
}

module.exports = { currentAgenticFollowUpQueue, applyAgenticFollowUpSnapshot, activeAgenticFollowUpScope };
