const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { promisify } = require('node:util');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const MAX_SESSION_BYTES = 256 * 1024 * 1024;
const GOAL_FILES = ['goals_1.sqlite', 'goals_1.sqlite-wal'];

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
      ...(options.workspaceFiles ? [] : [context.workspaceId || '', root]), options.threadId || 'default', options.runtime?.baseUrl || '',
      ...(context.kind === 'ssh' ? ['local-codex', context.policy?.writeMode || 'ask', context.policy?.executeMode || 'ask'] : [])
    ])).digest('hex');
    return { home, key, logicalKey, firstTurnFile, file: path.join(home, 'app-threads', `${key}.json`) };
  };
  const current = pathsForRoot(context.workspaceRoot || '');
  // Earlier SSH registrations passed an empty root to Codex. Keep the same thread and isolated local cwd.
  if (!options.workspaceFiles && context.kind === 'ssh' && context.workspaceId && context.workspaceRoot && !fs.existsSync(current.file)) {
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
    ...(row.sshMcpKey ? { sshMcpKey: row.sshMcpKey } : {}),
    ...(row.ragSearchTool ? { ragSearchTool: true } : {}),
    ...(row.kbRegistrationTool ? { kbRegistrationTool: true } : {}), updatedAt: new Date().toISOString() });
}

function validateCodexFirstTurn(row) {
  if (row !== undefined && (!['accepted', 'pending', 'uncertain'].includes(row?.state)
      || (row.state === 'uncertain' && (typeof row.threadId !== 'string' || !row.threadId)))) throw new Error('codex_first_turn_unreadable');
  return row;
}

function readCodexFirstTurn(file) {
  return validateCodexFirstTurn(readSessionJson(file));
}

async function openWorkspaceCodexFirstTurn(files, threadId) {
  const key = crypto.createHash('sha256').update(String(threadId || 'default')).digest('hex');
  const name = `codex/first-turns/${key}.json`;
  let previous = await files.read(name);
  return {
    state: validateCodexFirstTurn(previous ? JSON.parse(previous.toString('utf8')) : undefined),
    async save(row) {
      const data = Buffer.from(JSON.stringify(row));
      const expected = previous
        ? { expectedHash: crypto.createHash('sha256').update(previous).digest('hex') }
        : { expectedExists: false };
      await files.ensureGitignore();
      await files.write(name, data, expected);
      previous = data;
    }
  };
}

async function stageWorkspaceCodexSession(files, paths) {
  // Only copy runtime history. Codex loads its configuration from a fresh app
  // owned directory, so workspace files cannot supply a trusted Codex config.
  const name = `codex/${paths.key}.json.gz`;
  const archive = await files.read(name);
  const stored = archive && JSON.parse((await gunzip(archive, { maxOutputLength: MAX_SESSION_BYTES })).toString('utf8'));
  // Codex can return the long Windows path even when TEMP uses an 8.3 name.
  const base = fs.realpathSync.native(os.tmpdir());
  const home = fs.mkdtempSync(path.join(base, 'pa-agentic-codex-'));
  const sessions = path.join(home, 'sessions');
  const sandboxLinks = [];
  let rolloutPath = '';

  function relativeRolloutPath(file) {
    const relative = path.relative(path.toNamespacedPath(sessions), path.toNamespacedPath(file));
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('codex_session_path_escape');
    return relative;
  }

  async function clean() {
    for (const link of sandboxLinks) await fs.promises.unlink(link);
    if (path.dirname(fs.realpathSync.native(home)) !== base) throw new Error('codex_session_path_escape');
    await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }

  try {
    if (process.platform === 'win32') {
      for (const directory of ['.sandbox', '.sandbox-bin', '.sandbox-secrets']) {
        const source = path.join(paths.home, directory);
        if (!fs.statSync(source, { throwIfNoEntry: false })?.isDirectory()) continue;
        const link = path.join(home, directory);
        fs.symlinkSync(source, link, 'junction');
        sandboxLinks.push(link);
      }
    }
    if (stored) {
      if (typeof stored.session?.threadId !== 'string' || !/^(?:\d{4}\/\d{2}\/\d{2}\/)?rollout-[0-9a-z-]+\.jsonl$/i.test(stored.rollout?.name)
        || typeof stored.rollout?.data !== 'string') throw new Error('codex_session_unreadable');
      rolloutPath = path.join(sessions, stored.rollout.name);
      fs.mkdirSync(path.dirname(rolloutPath), { recursive: true });
      fs.writeFileSync(rolloutPath, Buffer.from(stored.rollout.data, 'base64'), { mode: 0o600 });
      for (const filename of GOAL_FILES) {
        if (typeof stored.goals?.[filename] !== 'string') continue;
        fs.writeFileSync(path.join(home, filename), Buffer.from(stored.goals[filename], 'base64'), { mode: 0o600 });
      }
    }
  } catch (error) {
    await clean();
    throw error;
  }

  return {
    home,
    stored: stored?.session || null,
    get rolloutPath() { return rolloutPath; },
    setRolloutPath(value) {
      if (!value) return;
      const file = fs.existsSync(value) ? fs.realpathSync.native(value) : path.resolve(value);
      rolloutPath = path.join(sessions, relativeRolloutPath(file));
    },
    async save(session) {
      if (!session || !rolloutPath || !fs.existsSync(rolloutPath)) return;
      const real = fs.realpathSync.native(rolloutPath);
      const nameInSessions = relativeRolloutPath(real).split(path.sep).join('/');
      const goals = {};
      for (const filename of GOAL_FILES) {
        const file = path.join(home, filename);
        if (fs.existsSync(file)) goals[filename] = fs.readFileSync(file).toString('base64');
      }
      const snapshot = { session, goals, rollout: { name: nameInSessions, data: fs.readFileSync(real).toString('base64') } };
      const data = Buffer.from(JSON.stringify(snapshot));
      if (data.length > MAX_SESSION_BYTES) throw new Error('codex_workspace_session_too_large');
      await files.ensureGitignore();
      const expected = archive ? { expectedHash: crypto.createHash('sha256').update(archive).digest('hex') } : { expectedExists: false };
      await files.write(name, await gzip(data), expected);
    },
    clean
  };
}

function createCodexRunSession({ file, workspaceSession, run, firstTurn, hasKbTool, hasRagTool, sshMcpKey = '', previousUserInput, runId, emit }) {
  let pendingUserInput = previousUserInput;
  let state;
  let submittingReply = false;
  function persist() {
    firstTurn.persist();
    state = { threadId: run.threadId, turnId: run.turnId, firstTurnState: firstTurn.state,
      kbRegistrationTool: hasKbTool, ragSearchTool: hasRagTool, ...(sshMcpKey ? { sshMcpKey } : {}), pendingUserInput };
    if (!workspaceSession) saveCodexSession(file, state);
  }
  return {
    get state() { return state; },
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

module.exports = { createCodexRunSession, codexSessionPaths, readCodexSession, saveCodexSession, stageWorkspaceCodexSession,
  readCodexFirstTurn, saveCodexFirstTurn: writeSessionJson, openWorkspaceCodexFirstTurn };
