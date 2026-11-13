// Status details belong to the state that supplied them. A sparse state change
// must not inherit the description of the previous state.
function mergeRunStatus(previous: any = {}, incoming: any = {}) {
  const status = String(incoming.status || previous.status || '');
  if (!status) return {};
  const sameStatus = status === previous.status;
  const detail = incoming.statusDetail ?? incoming.status_detail
    ?? (sameStatus ? previous.statusDetail ?? previous.status_detail : undefined);
  const statusDetail = String(detail || incoming.error || status);
  return { status, statusDetail, status_detail: statusDetail };
}

module.exports = { mergeRunStatus };
