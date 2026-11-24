const crypto = require('node:crypto');
const approvals = new Map<string, any>();

function publicApproval(row) {
  const { respond, timer, dataRoot, approvalOwner, ...value } = row;
  return value;
}

function registerCodexApproval(options, message, client, emit) {
  const params = message.params || {};
  const operation = message.method === 'item/commandExecution/requestApproval' ? 'execute' : 'write';
  return registerApproval(options, params, operation, (approved) => {
    client.respond(message.id, { decision: approved ? 'accept' : 'decline' });
  }, emit);
}

function registerApproval(options, params, operation, respond, emit) {
  const id = `codex_${crypto.randomUUID()}`;
  const row: any = {
    id, dataRoot: options.dataRoot, approvalOwner: options.approvalOwner, workspaceId: options.workspaceContext?.workspaceId || '',
    sessionId: params.threadId, runId: options.runId || options.sessionId || '',
    toolCallId: params.itemId, toolName: options.toolName || (operation === 'execute' ? 'terminal' : 'patch'),
    operation, arguments: params,
    cwd: params.cwd || options.workspaceContext?.workspaceRoot || '',
    status: 'pending', request: params, createdAt: new Date().toISOString(),
    engine: 'codex', resumeRequired: false,
    respond: (approved, reason?) => {
      respond(approved, reason);
      emit({ type: 'approval_resolved', output: { approval_id: id, approved } });
    }
  };
  row.timer = setTimeout(() => {
    if (row.status !== 'pending') return;
    row.status = 'expired';
    try { row.respond(false, 'timeout'); } catch { /* Closed transports cannot consume late decisions. */ }
  }, options.agenticConfig?.approvals?.timeoutMs || 300000);
  approvals.set(id, row);
  emit({ type: 'tool_result', tool: row.toolName, callId: params.itemId, step: options.step,
    output: { ok: false, approval_required: true, approval_id: id, approval: publicApproval(row) } });
  return id;
}

async function requestCodexToolApproval(options, params, operation, signal, emit) {
  if (signal.aborted) return false;
  let cancel;
  try {
    return await new Promise<boolean>((resolve, reject) => {
      let id;
      cancel = () => {
        const row = approvals.get(id);
        if (row?.status === 'pending') {
          row.status = 'expired';
          clearTimeout(row.timer);
        }
        resolve(false);
      };
      signal.addEventListener('abort', cancel, { once: true });
      id = registerApproval(options, params, operation, (approved, reason) => {
        if (reason === 'timeout' && options.rejectOnApprovalTimeout) {
          reject(Object.assign(new Error('codex_approval_timeout'), { name: 'TimeoutError' }));
        } else resolve(approved);
      }, emit);
      if (signal.aborted) cancel();
    });
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

function listCodexApprovals(dataRoot, workspaceId = '') {
  return [...approvals.values()].filter((row) => row.dataRoot === dataRoot && row.status === 'pending'
    && (!workspaceId || row.workspaceId === workspaceId)).map(publicApproval);
}

function getCodexApproval(dataRoot, id) {
  const row = approvals.get(id);
  return row?.dataRoot === dataRoot ? publicApproval(row) : null;
}

function decideCodexApproval(dataRoot, id, approved) {
  const row = approvals.get(id);
  if (!row || row.dataRoot !== dataRoot) throw new Error('approval_not_found');
  if (row.status !== 'pending') throw new Error('approval_not_pending');
  row.status = approved ? 'approved' : 'rejected';
  clearTimeout(row.timer);
  try { row.respond(approved === true); } catch (error) {
    row.status = 'expired';
    throw error;
  }
  return publicApproval(row);
}

function expireCodexApprovals(dataRoot, approvalOwner) {
  for (const row of approvals.values()) {
    if (row.dataRoot !== dataRoot || row.approvalOwner !== approvalOwner) continue;
    clearTimeout(row.timer);
    if (row.status === 'pending') row.status = 'expired';
    row.respond = null;
  }
  if (approvals.size > 500) {
    for (const [id, row] of approvals) {
      if (row.status !== 'pending') approvals.delete(id);
      if (approvals.size <= 500) break;
    }
  }
}

module.exports = { registerCodexApproval, requestCodexToolApproval, listCodexApprovals, getCodexApproval, decideCodexApproval, expireCodexApprovals };
