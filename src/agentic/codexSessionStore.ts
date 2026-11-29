const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function codexSessionPaths(options: any = {}) {
  if (!options.dataRoot) throw new Error('codex_data_root_required');
  const home = path.join(path.resolve(options.dataRoot), 'agentic', 'codex');
  const context = options.workspaceContext || {};
  const logicalKey = crypto.createHash('sha256').update(JSON.stringify([
    context.kind || 'local', context.workspaceId || context.workspaceRoot || '', options.threadId || 'default'
  ])).digest('hex');
  const firstTurnFile = path.join(home, 'app-threads', `${logicalKey}.first-turn.json`);
  const pathsForRoot = (root) => {
    const key = crypto.createHash('sha256').update(JSON.stringify([
      context.workspaceId || '', root, options.threadId || 'default', options.runtime?.baseUrl || '',
      ...(context.kind === 'ssh' ? ['local-codex', context.policy?.writeMode || 'ask', context.policy?.executeMode || 'ask'] : [])
    ])).digest('hex');
    return { home, key, logicalKey, firstTurnFile, file: path.join(home, 'app-threads', `${key}.json`) };
  };
  const current = pathsForRoot(context.workspaceRoot || '');
  // Earlier SSH registrations passed an empty root to Codex. Keep the same thread and isolated local cwd.
  if (context.kind === 'ssh' && context.workspaceId && context.workspaceRoot && !fs.existsSync(current.file)) {
    const legacy = pathsForRoot('');
    if (fs.existsSync(legacy.file)) return legacy;
  }
  return current;
}

function readSessionJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw new Error('codex_session_unreadable');
  }
}

function readCodexSession(file) {
  const row = readSessionJson(file);
  return typeof row?.threadId === 'string' && (row.threadId || row.firstTurnState === 'pending') ? row : null;
}

function writeSessionJson(file, row) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(row), { mode: 0o600 });
    fs.renameSync(temp, file);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch { /* The temporary file may not have been created. */ }
    throw error;
  }
}

function saveCodexSession(file, row) {
  writeSessionJson(file, { threadId: row.threadId, turnId: row.turnId || '',
    ...(row.firstTurnState ? { firstTurnState: row.firstTurnState } : {}),
    ...(row.pendingUserInput ? { pendingUserInput: row.pendingUserInput } : {}),
    ...(row.kbRegistrationTool ? { kbRegistrationTool: true } : {}), updatedAt: new Date().toISOString() });
}

function readCodexFirstTurn(file) {
  const row = readSessionJson(file);
  if (row !== undefined && (!['accepted', 'pending', 'uncertain'].includes(row?.state)
      || (row.state === 'uncertain' && (typeof row.threadId !== 'string' || !row.threadId)))) throw new Error('codex_first_turn_unreadable');
  return row;
}

function createCodexRunSession({ file, run, firstTurn, hasKbTool, previousUserInput, runId, emit }) {
  let pendingUserInput = previousUserInput;
  let submittingReply = false;
  function persist() {
    firstTurn.persist();
    saveCodexSession(file, { threadId: run.threadId, turnId: run.turnId, firstTurnState: firstTurn.state,
      kbRegistrationTool: hasKbTool, pendingUserInput });
  }
  return {
    persist,
    submitReply() { submittingReply = Boolean(pendingUserInput); },
    acceptReply() {
      if (!submittingReply) return;
      submittingReply = false;
      if (pendingUserInput?.runId) emit({ type: 'codex_user_input_answered', output: { runId: pendingUserInput.runId } });
      pendingUserInput = null;
    },
    requestReply(kind) {
      pendingUserInput = { kind, runId };
      persist();
      emit({ type: 'codex_user_input', output: { kind } });
    }
  };
}

module.exports = { createCodexRunSession, codexSessionPaths, readCodexSession, saveCodexSession, readCodexFirstTurn, saveCodexFirstTurn: writeSessionJson };
