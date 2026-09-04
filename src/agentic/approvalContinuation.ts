function approvalWasResumed(run: any, approval: any) {
  if (!run || !approval) return false;
  if ((Array.isArray(run.resumedApprovalIds) ? run.resumedApprovalIds : []).includes(approval.id)) return true;
  // Older history records only have the runtime's projection event.
  const events = Array.isArray(run.events) ? run.events : [];
  let requestedIndex = -1;
  events.forEach((event, index) => {
    if (event.type === 'tool_result' && String(event.output?.approvalId || event.output?.approval_id || '') === approval.id) {
      requestedIndex = index;
    }
  });
  return events.some((event, index) => (
    index > requestedIndex && event.type === 'approval_resume_projected' && approval.toolCallId &&
    event.output?.toolCallId === approval.toolCallId
  ));
}

function approvalNeedsContinuation(run: any, approval: any) {
  if (approval?.status !== 'approved' || !run || approvalWasResumed(run, approval)) return false;
  if (String(run.runId || run.run_id || '') !== String(approval.runId || '')) return false;
  if (!['waiting_approval', 'failed'].includes(String(run.status || ''))) return false;
  return (Array.isArray(run.events) ? run.events : []).some((event) => (
    event.type === 'tool_result' && event.output?.approval_required === true &&
    String(event.output.approvalId || event.output.approval_id || '') === approval.id
  ));
}

module.exports = { approvalWasResumed, approvalNeedsContinuation };
