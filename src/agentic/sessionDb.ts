const crypto = require('node:crypto');
const { ensureAgenticHome, agenticStateDbPath } = require('./privateHome');

let Database = null;
let sqliteLoadError = null;
try {
  Database = require('better-sqlite3');
} catch (err) {
  sqliteLoadError = err;
}

function assertSqliteAvailable() {
  if (!Database) {
    const detail = sqliteLoadError?.message ? `:${sqliteLoadError.message}` : '';
    throw new Error(`agentic_sqlite_unavailable${detail}`);
  }
}

function nowIso() {
  return new Date().toISOString();
}

function createId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function asJson(value) {
  return JSON.stringify(value == null ? null : value);
}

function parseJson(value, fallback) {
  try {
    return value ? JSON.parse(String(value)) : fallback;
  } catch {
    return fallback;
  }
}

const AGENTIC_TOOL_EVENT_INPUT_JSON_MAX_CHARS = 60000;
const AGENTIC_TOOL_EVENT_OUTPUT_JSON_MAX_CHARS = 120000;
const AGENTIC_RUN_EVENT_JSON_MAX_CHARS = 120000;

function compactJsonValueForStorage(value, maxChars) {
  const json = asJson(value);
  const safeMax = Math.max(1000, Number(maxChars || 0));
  if (json.length <= safeMax) return value;
  if (value?.errorDetails && typeof value.errorDetails === 'object') {
    const retained: any = {
      truncated: true,
      original_chars: json.length,
      ...(typeof value.ok === 'boolean' ? { ok: value.ok } : {}),
      errorDetails: require('../errorDiagnostics').safeDiagnosticValue(value.errorDetails, { maxChars: Math.floor(safeMax / 2) }),
      preview_json: ''
    };
    // Reserve space for structured diagnostics before the potentially huge command output.
    retained.preview_json = json.slice(0, Math.floor(Math.max(0, safeMax - asJson(retained).length - 180) / 6));
    return retained;
  }
  return {
    truncated: true,
    original_chars: json.length,
    preview_json: json.slice(0, Math.max(0, safeMax - 180))
  };
}

function compactJsonStringForStorage(value, maxChars) {
  return asJson(compactJsonValueForStorage(value, maxChars));
}

const MERGEABLE_AGENTIC_DELTA_TYPES = new Set(['text_delta', 'step_text_delta', 'reasoning_delta']);

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value == null ? null : value));
}

function agenticDeltaMergeKey(event: any = {}) {
  const type = String(event?.type || '');
  if (!MERGEABLE_AGENTIC_DELTA_TYPES.has(type)) return '';
  const step = String(event.step ?? '');
  const section = String(event.section || event.message || event.heading || '');
  const attemptId = String(event.attemptId || event.attempt_id || '');
  return JSON.stringify([type, step, attemptId, event.callId || event.call_id || '', section]);
}

function agenticDeltaChunk(event: any = {}) {
  if (String(event?.type || '') === 'reasoning_delta') {
    return String(event.reasoning ?? event.text ?? event.delta ?? '');
  }
  return String(event.text ?? event.delta ?? event.content ?? '');
}

function appendAgenticDeltaEvent(target: any = {}, event: any = {}) {
  const chunk = agenticDeltaChunk(event);
  if (!chunk) return target;
  if (String(target.type || '') === 'reasoning_delta') {
    const previous = String(target.reasoning ?? target.text ?? target.delta ?? '');
    const next = `${previous}${chunk}`;
    target.reasoning = next;
    target.text = next;
    delete target.delta;
    return target;
  }
  const previous = String(target.text ?? target.delta ?? '');
  target.text = `${previous}${chunk}`;
  delete target.delta;
  return target;
}

function normalizeAgenticDeltaEventCopy(event: any = {}) {
  const copy = cloneJson(event);
  const chunk = agenticDeltaChunk(event);
  if (String(copy.type || '') === 'reasoning_delta') {
    copy.reasoning = chunk;
    copy.text = chunk;
    delete copy.delta;
    return copy;
  }
  copy.text = chunk;
  delete copy.delta;
  return copy;
}

function compactAgenticEventsForStorage(events, limit = 400) {
  const rows = Array.isArray(events) ? events.filter((event) => event && typeof event === 'object') : [];
  const merged = [];
  const indexByKey = new Map();
  for (const event of rows) {
    if (event.type === 'artifact_created') indexByKey.clear();
    const key = agenticDeltaMergeKey(event);
    if (key && indexByKey.has(key)) {
      appendAgenticDeltaEvent(merged[indexByKey.get(key)], event);
      continue;
    }
    const copy = key ? normalizeAgenticDeltaEventCopy(event) : cloneJson(event);
    if (Object.prototype.hasOwnProperty.call(copy, 'input')) {
      copy.input = compactJsonValueForStorage(copy.input, AGENTIC_RUN_EVENT_JSON_MAX_CHARS);
    }
    if (Object.prototype.hasOwnProperty.call(copy, 'output')) {
      copy.output = compactJsonValueForStorage(copy.output, AGENTIC_RUN_EVENT_JSON_MAX_CHARS);
    }
    if (key) {
      indexByKey.set(key, merged.length);
    }
    merged.push(copy);
  }
  const safeLimit = Math.max(1, Math.min(5000, Number(limit || 400)));
  if (merged.length <= safeLimit) return merged;
  const headCount = Math.min(80, Math.max(1, Math.floor(safeLimit / 3)));
  const tailCount = safeLimit - headCount;
  return [...merged.slice(0, headCount), ...merged.slice(-tailCount)];
}

function initializeAgenticSessionSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agentic_workspaces (
      id TEXT PRIMARY KEY,
      root TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      policy_hash TEXT NOT NULL DEFAULT '',
      last_active_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agentic_threads (
      thread_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL DEFAULT '',
      active_session_id TEXT NOT NULL DEFAULT '',
      system_prompt TEXT NOT NULL DEFAULT '',
      prompt_snapshot_hash TEXT NOT NULL DEFAULT '',
      continuation_state_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(thread_id, workspace_id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL DEFAULT 'agentic',
      workspace_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT NOT NULL DEFAULT '',
      parent_session_id TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      config_json TEXT NOT NULL DEFAULT '{}',
      system_prompt TEXT NOT NULL DEFAULT '',
      system_prompt_hash TEXT NOT NULL DEFAULT '',
      prompt_snapshot_hash TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'running',
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL DEFAULT '',
      end_reason TEXT NOT NULL DEFAULT '',
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      tool_call_id TEXT NOT NULL DEFAULT '',
      tool_calls_json TEXT NOT NULL DEFAULT '',
      reasoning TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY(session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_session_seq ON messages(session_id, seq);

    CREATE TABLE IF NOT EXISTS session_contexts (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL,
      source_seq INTEGER NOT NULL,
      messages_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS context_archives (
      message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
      reason TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tool_events (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL DEFAULT '',
      run_id TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL,
      tool TEXT NOT NULL DEFAULT '',
      call_id TEXT NOT NULL DEFAULT '',
      input_json TEXT NOT NULL DEFAULT '',
      output_json TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS prompt_snapshots (
      hash TEXT PRIMARY KEY,
      system_prompt TEXT NOT NULL,
      stable_json TEXT NOT NULL DEFAULT '{}',
      context_json TEXT NOT NULL DEFAULT '{}',
      volatile_json TEXT NOT NULL DEFAULT '{}',
      source_hash TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL DEFAULT '',
      workspace_id TEXT NOT NULL DEFAULT '',
      thread_id TEXT NOT NULL DEFAULT '',
      request_id TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'completed',
      final_text TEXT NOT NULL DEFAULT '',
      events_json TEXT NOT NULL DEFAULT '[]',
      stats_json TEXT NOT NULL DEFAULT '{}',
      started_at TEXT NOT NULL,
      completed_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_runs_session_scope ON runs(session_id, workspace_id, thread_id);

    CREATE TABLE IF NOT EXISTS processes (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL DEFAULT '',
      workspace_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      command TEXT NOT NULL DEFAULT '',
      cwd TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL DEFAULT '',
      run_id TEXT NOT NULL DEFAULT '',
      workspace_id TEXT NOT NULL DEFAULT '',
      operation TEXT NOT NULL,
      tool_call_id TEXT NOT NULL DEFAULT '',
      tool_name TEXT NOT NULL DEFAULT '',
      arguments_json TEXT NOT NULL DEFAULT '{}',
      cwd TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      request_json TEXT NOT NULL DEFAULT '{}',
      decision_json TEXT NOT NULL DEFAULT '{}',
      replay_result_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      decided_at TEXT NOT NULL DEFAULT ''
    );
  `);

  db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(id UNINDEXED, session_id UNINDEXED, role, content)');
  try {
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts_trigram USING fts5(id UNINDEXED, session_id UNINDEXED, content, tokenize='trigram')");
  } catch {
    db.exec('CREATE TABLE IF NOT EXISTS messages_fts_trigram (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, content TEXT NOT NULL)');
  }
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'messages_search'").get()) {
    db.transaction(() => {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'messages_search'").get()) return;
      db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS messages_search USING fts5(id UNINDEXED, text)');
      db.exec("INSERT INTO messages_search (id, text) SELECT id, content || char(10) || tool_calls_json FROM messages");
    }).immediate();
  }
}

function openAgenticSessionDb(dataRoot) {
  assertSqliteAvailable();
  ensureAgenticHome(dataRoot);
  const db = new Database(agenticStateDbPath(dataRoot));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  initializeAgenticSessionSchema(db);
  return db;
}

function upsertAgenticWorkspaceInSessionDb(dataRoot, workspace) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const now = nowIso();
    db.prepare(`
      INSERT INTO agentic_workspaces (id, root, display_name, policy_hash, last_active_at, created_at, updated_at)
      VALUES (@id, @root, @displayName, @policyHash, @lastActiveAt, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        root = excluded.root,
        display_name = excluded.display_name,
        policy_hash = excluded.policy_hash,
        last_active_at = excluded.last_active_at,
        updated_at = excluded.updated_at
    `).run({
      id: String(workspace?.id || ''),
      root: String(workspace?.root || ''),
      displayName: String(workspace?.displayName || workspace?.display_name || ''),
      policyHash: String(workspace?.policyHash || workspace?.policy_hash || ''),
      lastActiveAt: String(workspace?.lastActiveAt || workspace?.last_active_at || now),
      createdAt: String(workspace?.createdAt || workspace?.created_at || now),
      updatedAt: String(workspace?.updatedAt || workspace?.updated_at || now)
    });
  } finally {
    db.close();
  }
}

function rowToAgenticThread(row) {
  if (!row) return null;
  return {
    thread_id: row.thread_id,
    threadId: row.thread_id,
    workspace_id: row.workspace_id,
    workspaceId: row.workspace_id,
    active_session_id: row.active_session_id,
    activeSessionId: row.active_session_id,
    system_prompt: row.system_prompt,
    systemPrompt: row.system_prompt,
    prompt_snapshot_hash: row.prompt_snapshot_hash,
    promptSnapshotHash: row.prompt_snapshot_hash,
    continuation_state_json: row.continuation_state_json,
    continuationState: parseJson(row.continuation_state_json, {}),
    status: row.status,
    created_at: row.created_at,
    createdAt: row.created_at,
    updated_at: row.updated_at,
    updatedAt: row.updated_at
  };
}

function getAgenticThread(dataRoot, threadId, workspaceId = '') {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const row = db.prepare('SELECT * FROM agentic_threads WHERE thread_id = ? AND workspace_id = ?')
      .get(String(threadId || '').trim(), String(workspaceId || '').trim());
    return rowToAgenticThread(row);
  } finally {
    db.close();
  }
}

function upsertAgenticThread(dataRoot, input: any = {}) {
  const threadId = String(input.threadId || input.thread_id || '').trim();
  if (!threadId) throw new Error('agentic_thread_id_required');
  const workspaceId = String(input.workspaceId || input.workspace_id || '').trim();
  const now = nowIso();
  const db = openAgenticSessionDb(dataRoot);
  try {
    db.prepare(`
      INSERT INTO agentic_threads (
        thread_id, workspace_id, active_session_id, system_prompt,
        prompt_snapshot_hash, status, created_at, updated_at
      )
      VALUES (
        @threadId, @workspaceId, @activeSessionId, @systemPrompt,
        @promptSnapshotHash, @status, @createdAt, @updatedAt
      )
      ON CONFLICT(thread_id, workspace_id) DO UPDATE SET
        active_session_id = CASE
          WHEN excluded.active_session_id <> '' THEN excluded.active_session_id
          ELSE agentic_threads.active_session_id
        END,
        system_prompt = CASE
          WHEN agentic_threads.system_prompt <> '' THEN agentic_threads.system_prompt
          ELSE excluded.system_prompt
        END,
        prompt_snapshot_hash = CASE
          WHEN agentic_threads.prompt_snapshot_hash <> '' THEN agentic_threads.prompt_snapshot_hash
          ELSE excluded.prompt_snapshot_hash
        END,
        status = excluded.status,
        updated_at = excluded.updated_at
    `).run({
      threadId,
      workspaceId,
      activeSessionId: String(input.activeSessionId || input.active_session_id || '').trim(),
      systemPrompt: String(input.systemPrompt || input.system_prompt || ''),
      promptSnapshotHash: String(input.promptSnapshotHash || input.prompt_snapshot_hash || ''),
      status: String(input.status || 'active'),
      createdAt: String(input.createdAt || input.created_at || now),
      updatedAt: String(input.updatedAt || input.updated_at || now)
    });
    const row = db.prepare('SELECT * FROM agentic_threads WHERE thread_id = ? AND workspace_id = ?')
      .get(threadId, workspaceId);
    return rowToAgenticThread(row);
  } finally {
    db.close();
  }
}

// Message rows only carry their session ID. A session shared by different workspaces or threads has no reliable transcript owner.
const UNAMBIGUOUS_SESSION = `NOT EXISTS (
  SELECT 1 FROM runs other WHERE other.session_id = s.id
    AND (other.thread_id <> s.thread_id OR (other.workspace_id <> '' AND other.workspace_id <> s.workspace_id))
)`;

function createAgenticSession(dataRoot, input: any = {}) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const id = String(input.id || input.sessionId || '').trim() || createId('session');
    const startedAt = String(input.startedAt || input.started_at || nowIso());
    const systemPrompt = String(input.systemPrompt || input.system_prompt || '');
    const systemPromptHash = systemPrompt
      ? crypto.createHash('sha256').update(systemPrompt).digest('hex')
      : '';
    const insert = db.prepare(`
      INSERT OR IGNORE INTO sessions (
        id, source, workspace_id, thread_id, parent_session_id, model, config_json,
        system_prompt, system_prompt_hash, prompt_snapshot_hash, status, started_at
      )
      VALUES (
        @id, @source, @workspaceId, @threadId, @parentSessionId, @model, @configJson,
        @systemPrompt, @systemPromptHash, @promptSnapshotHash, @status, @startedAt
      )
    `);
    const record = {
      source: String(input.source || 'agentic'),
      workspaceId: String(input.workspaceId || input.workspace_id || ''),
      threadId: String(input.threadId || input.thread_id || ''),
      parentSessionId: String(input.parentSessionId || input.parent_session_id || ''),
      model: String(input.model || ''),
      configJson: asJson(input.config || {}),
      systemPrompt,
      systemPromptHash,
      promptSnapshotHash: String(input.promptSnapshotHash || input.prompt_snapshot_hash || ''),
      status: String(input.status || 'running'),
      startedAt
    };
    const claim = sessionId => insert.run({ ...record, id: sessionId }).changes || db.prepare(`
      SELECT 1 FROM sessions s WHERE s.id = ? AND s.workspace_id = ? AND s.thread_id = ? AND ${UNAMBIGUOUS_SESSION}
    `).get(sessionId, record.workspaceId, record.threadId);
    if (claim(id)) return id;
    const scopedId = 'session_' + crypto.createHash('sha256').update(JSON.stringify([id, record.workspaceId, record.threadId])).digest('hex');
    if (claim(scopedId)) return scopedId;
    throw new Error('agentic_session_scope_conflict');
  } finally {
    db.close();
  }
}

function normalizeMessage(message: any = {}) {
  return {
    role: String(message.role || '').trim(),
    content: typeof message.content === 'string' ? message.content : '',
    name: String(message.name || '').trim().slice(0, 128),
    toolCallId: String(message.tool_call_id || message.toolCallId || '').trim().slice(0, 256),
    toolCallsJson: message.agenticInternal || message.agentic_internal || message.responsesItems?.length
      ? asJson({ version: 2, agenticInternal: String(message.agenticInternal || message.agentic_internal || ''), toolCalls: message.tool_calls || message.toolCalls,
          ...(message.responsesItems?.length ? { responsesItems: message.responsesItems } : {}) })
      : Array.isArray(message.tool_calls || message.toolCalls) ? asJson(message.tool_calls || message.toolCalls) : '',
    reasoning: String(message.reasoning_content || message.reasoning || '')
  };
}

function saveAgenticThreadContinuationState(dataRoot, threadId, workspaceId = '', state: any = {}) {
  const safeThreadId = String(threadId || '').trim();
  if (!safeThreadId) throw new Error('agentic_thread_id_required');
  const safeWorkspaceId = String(workspaceId || '').trim();
  const db = openAgenticSessionDb(dataRoot);
  try {
    const result = db.prepare(`
      UPDATE agentic_threads
      SET continuation_state_json = ?, updated_at = ?
      WHERE thread_id = ? AND workspace_id = ?
    `).run(asJson(state && typeof state === 'object' ? state : {}), nowIso(), safeThreadId, safeWorkspaceId);
    return Number(result.changes || 0) > 0;
  } finally {
    db.close();
  }
}

function appendAgenticMessageToDb(db, sessionId, message: any = {}, options: any = {}) {
  const msg = normalizeMessage(message);
  if (!['system', 'user', 'assistant', 'tool'].includes(msg.role)) throw new Error('invalid_message_role');
  const id = String(message.id || '').trim() || createId('msg');
  const row = db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM messages WHERE session_id = ?').get(sessionId);
  const seq = Number(row?.next_seq || 1);
  const createdAt = String(message.createdAt || message.created_at || nowIso());
  db.prepare(`
    INSERT INTO messages (id, session_id, seq, role, content, name, tool_call_id, tool_calls_json, reasoning, created_at)
    VALUES (@id, @sessionId, @seq, @role, @content, @name, @toolCallId, @toolCallsJson, @reasoning, @createdAt)
  `).run({
    id,
    sessionId,
    seq,
    role: msg.role,
    content: msg.content,
    name: msg.name,
    toolCallId: msg.toolCallId,
    toolCallsJson: msg.toolCallsJson,
    reasoning: msg.reasoning,
    createdAt
  });
  db.prepare('INSERT INTO messages_fts (id, session_id, role, content) VALUES (?, ?, ?, ?)').run(id, sessionId, msg.role, msg.content);
  db.prepare('INSERT INTO messages_fts_trigram (id, session_id, content) VALUES (?, ?, ?)').run(id, sessionId, msg.content);
  db.prepare('INSERT INTO messages_search (id, text) VALUES (?, ?)').run(id, `${msg.content}\n${msg.toolCallsJson}`);
  return options.withSequence ? { id, seq } : id;
}

function appendAgenticMessage(dataRoot, sessionId, message: any = {}, options: any = {}) {
  const db = openAgenticSessionDb(dataRoot);
  try { return db.transaction(() => appendAgenticMessageToDb(db, sessionId, message, options)).immediate(); }
  finally { db.close(); }
}

function truncateAgenticSessionMessages(dataRoot, sessionId, keepCount = 0) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const safeSessionId = String(sessionId || '').trim();
    if (!safeSessionId) return { deleted: 0 };
    const safeKeepCount = Math.max(0, Math.floor(Number(keepCount) || 0));
    const rows = db.prepare('SELECT id, role FROM messages WHERE session_id = ? ORDER BY seq ASC')
      .all(safeSessionId);
    let historyCount = 0;
    const rowsToDelete = [];
    for (const row of rows) {
      if (String(row.role || '') === 'system') continue;
      historyCount += 1;
      if (historyCount > safeKeepCount) rowsToDelete.push(row);
    }
    if (!rowsToDelete.length) return { deleted: 0 };
    const deleteTx = db.transaction((items) => {
      for (const row of items) {
        db.prepare('DELETE FROM messages_fts WHERE id = ?').run(row.id);
        db.prepare('DELETE FROM messages_fts_trigram WHERE id = ?').run(row.id);
        db.prepare('DELETE FROM messages_search WHERE id = ?').run(row.id);
        db.prepare('DELETE FROM messages WHERE id = ?').run(row.id);
      }
    });
    deleteTx(rowsToDelete);
    return { deleted: rowsToDelete.length };
  } finally {
    db.close();
  }
}

function appendAgenticToolEvent(dataRoot, event: any = {}) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const id = String(event.id || '').trim() || createId('tool_event');
    db.prepare(`
      INSERT INTO tool_events (id, session_id, run_id, type, tool, call_id, input_json, output_json, error, created_at)
      VALUES (@id, @sessionId, @runId, @type, @tool, @callId, @inputJson, @outputJson, @error, @createdAt)
    `).run({
      id,
      sessionId: String(event.sessionId || event.session_id || ''),
      runId: String(event.runId || event.run_id || ''),
      type: String(event.type || ''),
      tool: String(event.tool || ''),
      callId: String(event.callId || event.call_id || ''),
      inputJson: event.input == null ? '' : compactJsonStringForStorage(event.input, AGENTIC_TOOL_EVENT_INPUT_JSON_MAX_CHARS),
      outputJson: event.output == null ? '' : compactJsonStringForStorage(event.output, AGENTIC_TOOL_EVENT_OUTPUT_JSON_MAX_CHARS),
      error: String(event.error || ''),
      createdAt: String(event.createdAt || event.created_at || nowIso())
    });
    return id;
  } finally {
    db.close();
  }
}

function addAgenticSessionUsage(dataRoot, sessionId, usage: any = {}) {
  if (!dataRoot || !sessionId || usage.available !== true) return;
  const db = openAgenticSessionDb(dataRoot);
  try {
    db.prepare('UPDATE sessions SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ? WHERE id = ?')
      .run(Math.max(0, Math.floor(Number(usage.inputTokens) || 0)), Math.max(0, Math.floor(Number(usage.outputTokens) || 0)), sessionId);
  } finally { db.close(); }
}

function completeAgenticSession(dataRoot, sessionId, input: any = {}) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    db.prepare(`
      UPDATE sessions
      SET status = @status, ended_at = @endedAt, end_reason = @endReason,
          input_tokens = COALESCE(@inputTokens, input_tokens), output_tokens = COALESCE(@outputTokens, output_tokens), total_cost = COALESCE(@totalCost, total_cost)
      WHERE id = @sessionId
    `).run({
      sessionId,
      status: String(input.status || 'completed'),
      endedAt: String(input.endedAt || input.ended_at || nowIso()),
      endReason: String(input.endReason || input.end_reason || 'completed'),
      inputTokens: input.inputTokens == null && input.input_tokens == null ? null : Number(input.inputTokens ?? input.input_tokens),
      outputTokens: input.outputTokens == null && input.output_tokens == null ? null : Number(input.outputTokens ?? input.output_tokens),
      totalCost: input.totalCost == null && input.total_cost == null ? null : Number(input.totalCost ?? input.total_cost)
    });
  } finally {
    db.close();
  }
}

function reactivateAgenticSession(dataRoot, sessionId) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    db.prepare(`
      UPDATE sessions
      SET status = 'running', ended_at = '', end_reason = ''
      WHERE id = ?
    `).run(String(sessionId || '').trim());
  } finally {
    db.close();
  }
}

function recordAgenticRun(dataRoot, run: any = {}) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const id = String(run.runId || run.run_id || run.id || '').trim() || createId('run');
    db.prepare(`
      INSERT OR REPLACE INTO runs (
        id, session_id, workspace_id, thread_id, request_id, model, status,
        final_text, events_json, stats_json, started_at, completed_at
      )
      VALUES (
        @id, @sessionId, @workspaceId, @threadId, @requestId, @model, @status,
        @finalText, @eventsJson, @statsJson, @startedAt, @completedAt
      )
    `).run({
      id,
      sessionId: String(run.sessionId || run.session_id || ''),
      workspaceId: String(run.workspaceId || run.workspace_id || ''),
      threadId: String(run.threadId || run.thread_id || ''),
      requestId: String(run.requestId || run.request_id || ''),
      model: String(run.model || ''),
      status: String(run.status || 'completed'),
      finalText: String(run.finalText || run.final_text || ''),
      eventsJson: asJson(compactAgenticEventsForStorage(run.events)),
      statsJson: asJson(run.stats && typeof run.stats === 'object' ? run.stats : {}),
      startedAt: String(run.startedAt || run.started_at || run.createdAt || run.created_at || nowIso()),
      completedAt: String(run.completedAt || run.completed_at || nowIso())
    });
    return id;
  } finally {
    db.close();
  }
}

function rowToAgenticRun(row, options: any = {}) {
  const includeEvents = options.includeEvents === true || options.include_events === true;
  const stats = parseJson(row.stats_json, {});
  return {
    run_id: row.id,
    session_id: row.session_id,
    workspace_id: row.workspace_id,
    thread_id: row.thread_id,
    request_id: row.request_id,
    model: row.model,
    status: row.status,
    taskStatus: require('./completionStatus').taskStatusForCompletion(stats.completionEvidence),
    completionEvidence: stats.completionEvidence || null,
    created_at: Date.parse(row.started_at) || 0,
    completed_at: Date.parse(row.completed_at) || 0,
    final_text: row.final_text,
    events: includeEvents ? parseJson(row.events_json, []) : [],
    stats
  };
}

const SCOPED_RUN = `(runs.workspace_id = @workspaceId OR (runs.workspace_id = '' AND EXISTS (
  SELECT 1 FROM sessions s WHERE s.id = runs.session_id AND s.thread_id = runs.thread_id
    AND s.workspace_id = @workspaceId AND ${UNAMBIGUOUS_SESSION}
)))`;

function listAgenticRuns(dataRoot, threadId = '', limit = 20, options: any = {}) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const normalizedThreadId = String(threadId || '').trim();
    const workspaceId = String(options.workspaceId || options.workspace_id || '').trim();
    const safeLimit = Math.max(1, Math.min(100, Number(limit || 20)));
    const includeEvents = options.includeEvents === true || options.include_events === true;
    const columns = includeEvents
      ? '*'
      : 'id, session_id, workspace_id, thread_id, request_id, model, status, final_text, stats_json, started_at, completed_at';
    const filters = [];
    if (normalizedThreadId) filters.push('thread_id = @threadId');
    if (workspaceId) filters.push(SCOPED_RUN);
    const where = filters.length ? 'WHERE ' + filters.join(' AND ') : '';
    const rows = db.prepare(`SELECT ${columns} FROM runs ${where} ORDER BY completed_at DESC LIMIT @limit`)
      .all({ threadId: normalizedThreadId, workspaceId, limit: safeLimit });
    return rows.map((row) => rowToAgenticRun(row, { includeEvents }));
  } finally {
    db.close();
  }
}

function getAgenticRun(dataRoot, runId, options: any = {}) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const id = String(runId || '').trim();
    if (!id) return null;
    const threadId = String(options.threadId || options.thread_id || '').trim();
    const workspaceId = String(options.workspaceId || options.workspace_id || '').trim();
    const includeEvents = options.includeEvents !== false && options.include_events !== false;
    const filters = ['id = @id'];
    if (threadId) filters.push('thread_id = @threadId');
    if (workspaceId) filters.push(SCOPED_RUN);
    const row = db.prepare('SELECT * FROM runs WHERE ' + filters.join(' AND ')).get({ id, threadId, workspaceId });
    return row ? rowToAgenticRun(row, { includeEvents }) : null;
  } finally {
    db.close();
  }
}

function listAgenticSessionMessages(dataRoot, sessionId, limit = 200, options: any = {}) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const workspaceId = String(options.workspaceId || options.workspace_id || '').trim();
    const threadId = String(options.threadId || options.thread_id || '').trim();
    const scope = workspaceId ? `AND EXISTS (SELECT 1 FROM sessions s WHERE s.id = @sessionId
      AND s.workspace_id = @workspaceId AND s.thread_id = @threadId AND ${UNAMBIGUOUS_SESSION})` : '';
    const rows = db.prepare(`
      SELECT * FROM (
        SELECT * FROM messages WHERE session_id = @sessionId ${scope} ORDER BY seq DESC LIMIT @limit
      ) recent
      ORDER BY seq ASC
    `).all({ sessionId: String(sessionId || ''), workspaceId, threadId, limit: Math.max(1, Math.min(1000, Number(limit || 200))) });
    return rows.map(messageFromRow);
  } finally {
    db.close();
  }
}

function messageFromRow(row) {
  const storedCalls = parseJson(row.tool_calls_json, undefined);
  return {
    id: row.id,
    session_id: row.session_id,
    seq: row.seq,
    role: row.role,
    content: row.content,
    name: row.name,
    tool_call_id: row.tool_call_id,
    tool_calls: Array.isArray(storedCalls) ? storedCalls : storedCalls?.toolCalls,
    ...(Array.isArray(storedCalls?.responsesItems) ? { responsesItems: storedCalls.responsesItems } : {}),
    reasoning: row.reasoning,
    ...(storedCalls?.agenticInternal ? { agenticInternal: storedCalls.agenticInternal } : {}),
    created_at: row.created_at
  };
}

function listAgenticSessionLineage(dataRoot, sessionId) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const rootId = String(sessionId || '').trim();
    if (!rootId) return [];
    const rows = db.prepare('SELECT id, parent_session_id FROM sessions').all();
    const parents = new Map(rows.map((row) => [row.id, row.parent_session_id]));
    const children = new Map();
    for (const row of rows) {
      const parent = String(row.parent_session_id || '').trim();
      if (!parent) continue;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(row.id);
    }
    const out = new Set([rootId]);
    let current: string = String(parents.get(rootId) || '');
    while (current && !out.has(current)) {
      out.add(current);
      current = String(parents.get(current) || '');
    }
    const queue = [rootId];
    while (queue.length) {
      const id = queue.shift();
      for (const child of children.get(id) || []) {
        if (out.has(child)) continue;
        out.add(child);
        queue.push(child);
      }
    }
    return [...out];
  } finally {
    db.close();
  }
}

function historyVisibility(options, bindings) {
  const conditions = ["COALESCE(a.reason, '') != 'cancelled'"];
  const workspaceId = String(options.workspaceId || options.workspace_id || '').trim();
  if (workspaceId) { conditions.push('s.workspace_id = ?'); bindings.push(workspaceId); }
  if (options.sessionId) { conditions.push('m.session_id = ?'); bindings.push(String(options.sessionId)); }
  const role = options.roleFilter || options.role_filter;
  if (role) { conditions.push('m.role = ?'); bindings.push(String(role)); }
  const excluded = options.excludeSessionIds || options.exclude_session_ids || [];
  if (excluded.length) {
    const archived = options.allowArchivedExcluded ? " OR a.reason = 'compacted' OR s.end_reason = 'context_compression'" : '';
    conditions.push('(m.session_id NOT IN (' + excluded.map(() => '?').join(',') + ')' + archived + ')');
    bindings.push(...excluded);
  }
  return conditions.join(' AND ');
}

const HISTORY_JOINS = 'JOIN sessions s ON s.id = m.session_id LEFT JOIN context_archives a ON a.message_id = m.id';

function searchAgenticMessages(dataRoot, query, options: any = {}) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const q = String(query || '').trim();
    if (!q) return [];
    const bindings = [];
    const visible = historyVisibility(options, bindings);
    const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
    const ftsQuery = '"' + q.replace(/"/g, '""') + '"';
    try {
      const rows = db.prepare('SELECT m.*, s.workspace_id, a.reason AS archive_reason FROM messages_search f JOIN messages m ON m.id = f.id '
        + HISTORY_JOINS + ' WHERE messages_search MATCH ? AND ' + visible + ' ORDER BY rank LIMIT ?')
        .all(ftsQuery, ...bindings, limit);
      if (rows.length) return rows;
    } catch { /* Substring fallback for punctuation and non-tokenized identifiers. */ }
    return db.prepare('SELECT m.*, s.workspace_id, a.reason AS archive_reason FROM messages m ' + HISTORY_JOINS
      + ' WHERE (instr(m.content, ?) > 0 OR instr(m.tool_calls_json, ?) > 0) AND ' + visible + ' ORDER BY m.seq DESC LIMIT ?')
      .all(q, q, ...bindings, limit);
  } finally { db.close(); }
}

function readAgenticHistoryMessage(dataRoot, messageId, options: any = {}) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    const bindings = [];
    const visible = historyVisibility(options, bindings);
    const row = db.prepare('SELECT m.*, s.workspace_id FROM messages m ' + HISTORY_JOINS + ' WHERE m.id = ? AND ' + visible)
      .get(String(messageId || ''), ...bindings);
    if (!row) throw new Error('session_message_not_available');
    const field = ['content', 'tool_calls', 'reasoning'].includes(options.field) ? options.field : 'content';
    const text = field === 'tool_calls' ? JSON.stringify(messageFromRow(row).tool_calls || []) : String(row[field] || '');
    const offset = Math.max(0, Math.min(text.length, Math.floor(Number(options.offset) || 0)));
    const limit = Math.max(1, Math.min(8000, Math.floor(Number(options.limit) || 4000)));
    const end = Math.min(text.length, offset + limit);
    const neighbor = direction => db.prepare('SELECT m.id FROM messages m ' + HISTORY_JOINS
      + ' WHERE m.session_id = ? AND m.seq ' + (direction < 0 ? '<' : '>') + ' ? AND ' + visible
      + ' ORDER BY m.seq ' + (direction < 0 ? 'DESC' : 'ASC') + ' LIMIT 1').get(row.session_id, row.seq, ...bindings)?.id || null;
    return { message_id: row.id, session_id: row.session_id, role: row.role, field, offset,
      content: text.slice(offset, end), total_chars: text.length, next_offset: end < text.length ? end : null,
      previous_message_id: neighbor(-1), next_message_id: neighbor(1), created_at: row.created_at };
  } finally { db.close(); }
}

module.exports = {
  addAgenticSessionUsage,
  openAgenticSessionDb,
  initializeAgenticSessionSchema,
  upsertAgenticWorkspaceInSessionDb,
  getAgenticThread,
  upsertAgenticThread,
  saveAgenticThreadContinuationState,
  createAgenticSession,
  appendAgenticMessage,
  appendAgenticMessageToDb,
  truncateAgenticSessionMessages,
  appendAgenticToolEvent,
  completeAgenticSession,
  reactivateAgenticSession,
  compactAgenticEventsForStorage,
  recordAgenticRun,
  getAgenticRun,
  listAgenticRuns,
  listAgenticSessionMessages,
  messageFromRow,
  listAgenticSessionLineage,
  searchAgenticMessages,
  readAgenticHistoryMessage
};
