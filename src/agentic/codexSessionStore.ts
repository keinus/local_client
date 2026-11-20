const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function codexSessionPaths(options: any = {}) {
  if (!options.dataRoot) throw new Error('codex_data_root_required');
  const home = path.join(path.resolve(options.dataRoot), 'agentic', 'codex');
  const key = crypto.createHash('sha256').update(JSON.stringify([
    options.workspaceContext?.workspaceId || '', options.workspaceContext?.workspaceRoot || '',
    options.threadId || 'default', options.runtime?.baseUrl || '',
    ...(options.workspaceContext?.kind === 'ssh' ? ['local-codex',
      options.workspaceContext.policy?.writeMode || 'ask',
      options.workspaceContext.policy?.executeMode || 'ask'] : [])
  ])).digest('hex');
  return { home, key, file: path.join(home, 'app-threads', `${key}.json`) };
}

function readCodexSession(file) {
  try {
    const row = JSON.parse(fs.readFileSync(file, 'utf8'));
    return typeof row.threadId === 'string' && row.threadId ? row : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('codex_session_unreadable');
  }
}

function saveCodexSession(file, row) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ threadId: row.threadId, turnId: row.turnId || '',
    ...(row.pendingUserInput ? { pendingUserInput: row.pendingUserInput } : {}),
    ...(row.kbRegistrationTool ? { kbRegistrationTool: true } : {}), updatedAt: new Date().toISOString() }), { mode: 0o600 });
  fs.renameSync(temp, file);
}

module.exports = { codexSessionPaths, readCodexSession, saveCodexSession };
