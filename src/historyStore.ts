const fs = require('node:fs');
const path = require('node:path');
const nodeCrypto = require('node:crypto');
const { appDbPath, getAppDb, registerAppDbInitializer } = require('./sqliteDb');

function nowMs() {
  return Date.now();
}

function legacyHistoryPath(dataRoot) {
  return path.join(dataRoot, 'chat-history.json');
}

function normalizedThreadId(threadId) {
  return String(threadId || 'default').trim() || 'default';
}

function normalizedMetadata(metadata) {
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {};
}

function messageClientRequestId(metadata) {
  const row = normalizedMetadata(metadata);
  return String(row.client_request_id || row.clientRequestId || '').trim();
}

function metadataJson(metadata) {
  try {
    return JSON.stringify(normalizedMetadata(metadata));
  } catch {
    return '{}';
  }
}

function parseMetadataJson(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value || '{}'));
    return normalizedMetadata(parsed);
  } catch {
    return {};
  }
}

function hasThinkingMetadata(metadata) {
  const row = normalizedMetadata(metadata);
  return Boolean(
    String(row.reasoning_content || row.thinking_content || row.reasoning || row.thinking || '').trim()
  );
}

function visibleMessageSql(alias = '') {
  const prefix = alias ? `${alias}.` : '';
  return `(
    trim(${prefix}content) <> ''
    OR (
      ${prefix}role = 'assistant'
      AND (
        ${prefix}metadata_json LIKE '%"reasoning_content"%'
        OR ${prefix}metadata_json LIKE '%"thinking_content"%'
        OR ${prefix}metadata_json LIKE '%"reasoning"%'
        OR ${prefix}metadata_json LIKE '%"thinking"%'
      )
    )
  )`;
}

function rowToThread(row) {
  return {
    ...row,
    rag_enabled: Boolean(row?.rag_enabled)
  };
}

function rowToMessage(row) {
  return {
    ...row,
    metadata_json: parseMetadataJson(row?.metadata_json)
  };
}

function initHistorySchema(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS history_threads (
  thread_id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  model_id TEXT NOT NULL DEFAULT '',
  kb_id TEXT NOT NULL DEFAULT '',
  rag_enabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS history_messages (
  message_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  client_request_id TEXT NOT NULL DEFAULT '',
  FOREIGN KEY(thread_id) REFERENCES history_threads(thread_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS history_ui (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_history_messages_thread_created
  ON history_messages(thread_id, created_at);
CREATE INDEX IF NOT EXISTS idx_history_messages_created
  ON history_messages(created_at);
CREATE INDEX IF NOT EXISTS idx_history_threads_updated
  ON history_threads(updated_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_history_messages_client_request
  ON history_messages(thread_id, role, client_request_id)
  WHERE client_request_id <> '';
`);
}

registerAppDbInitializer('history', initHistorySchema);

function applyThreadMetadata(db, threadId, model, ragEnabled, kbId = '') {
  const patch: any = {};
  if (model) patch.model_id = String(model);
  if (ragEnabled != null) patch.rag_enabled = Boolean(ragEnabled) ? 1 : 0;
  if (kbId) patch.kb_id = String(kbId);
  const keys = Object.keys(patch);
  if (!keys.length) return;
  const setSql = keys.map((key) => `${key} = @${key}`).join(', ');
  db.prepare(`UPDATE history_threads SET ${setSql} WHERE thread_id = @thread_id`).run({
    ...patch,
    thread_id: threadId
  });
}

function ensureThread(db, threadId, model, ragEnabled, kbId = '') {
  const id = normalizedThreadId(threadId);
  const existing = db.prepare('SELECT * FROM history_threads WHERE thread_id = ?').get(id);
  if (existing) {
    applyThreadMetadata(db, id, model, ragEnabled, kbId);
    return rowToThread({ ...existing, model_id: model || existing.model_id, kb_id: kbId || existing.kb_id });
  }
  const timestamp = nowMs();
  const row = {
    thread_id: id,
    title: '',
    model_id: String(model || 'local-mvp-model'),
    kb_id: String(kbId || ''),
    rag_enabled: Boolean(ragEnabled) ? 1 : 0,
    created_at: timestamp,
    updated_at: timestamp
  };
  db.prepare(
    `INSERT INTO history_threads(thread_id, title, model_id, kb_id, rag_enabled, created_at, updated_at)
     VALUES (@thread_id, @title, @model_id, @kb_id, @rag_enabled, @created_at, @updated_at)`
  ).run(row);
  return rowToThread(row);
}

function touchThread(db, threadId, updatedAt = nowMs()) {
  db.prepare('UPDATE history_threads SET updated_at = ? WHERE thread_id = ?').run(updatedAt, threadId);
}

function findExistingMessage(db, { threadId, role, metadata }) {
  const clientRequestId = messageClientRequestId(metadata);
  if (!clientRequestId) return null;
  return db.prepare(
    `SELECT *
     FROM history_messages
     WHERE thread_id = ? AND role = ? AND client_request_id = ?
     LIMIT 1`
  ).get(threadId, String(role || ''), clientRequestId);
}

function insertMessage(db, { threadId, role, content, metadata }, createdAt = nowMs()) {
  const row = {
    message_id: nodeCrypto.randomUUID(),
    thread_id: normalizedThreadId(threadId),
    role: String(role || ''),
    content: String(content || ''),
    created_at: createdAt,
    metadata_json: metadataJson(metadata),
    client_request_id: messageClientRequestId(metadata)
  };
  db.prepare(
    `INSERT INTO history_messages(message_id, thread_id, role, content, created_at, metadata_json, client_request_id)
     VALUES (@message_id, @thread_id, @role, @content, @created_at, @metadata_json, @client_request_id)`
  ).run(row);
  return row;
}

function legacyTimestamp(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? Math.floor(numeric) : fallback;
}

function legacyMessageMetadata(message) {
  if (message?.metadata_json && typeof message.metadata_json === 'object' && !Array.isArray(message.metadata_json)) {
    return message.metadata_json;
  }
  if (message?.metadata && typeof message.metadata === 'object' && !Array.isArray(message.metadata)) {
    return message.metadata;
  }
  if (typeof message?.metadata_json === 'string') {
    return parseMetadataJson(message.metadata_json);
  }
  return {};
}

function stableLegacyMessageId(message, index) {
  const existingId = String(message?.message_id || '').trim();
  if (existingId) return existingId;
  const identity = JSON.stringify({
    index,
    thread_id: normalizedThreadId(message?.thread_id),
    role: String(message?.role || ''),
    content: String(message?.content || ''),
    created_at: Number(message?.created_at || 0),
    metadata_json: legacyMessageMetadata(message)
  });
  return `legacy-${nodeCrypto.createHash('sha256').update(identity).digest('hex')}`;
}

function parseLegacyHistory(filePath) {
  let serialized;
  try {
    serialized = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw new Error(`history_migration_read_failed: ${filePath}: ${err?.message || err}`);
  }

  let raw;
  try {
    raw = JSON.parse(serialized);
  } catch (err) {
    throw new Error(`history_migration_parse_failed: ${filePath}: ${err?.message || err}`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`history_migration_parse_failed: ${filePath}: root must be a JSON object`);
  }
  if (raw.threads != null && (typeof raw.threads !== 'object' || Array.isArray(raw.threads))) {
    throw new Error(`history_migration_parse_failed: ${filePath}: threads must be an object`);
  }
  if (raw.messages != null && !Array.isArray(raw.messages)) {
    throw new Error(`history_migration_parse_failed: ${filePath}: messages must be an array`);
  }
  if (raw.ui != null && (typeof raw.ui !== 'object' || Array.isArray(raw.ui))) {
    throw new Error(`history_migration_parse_failed: ${filePath}: ui must be an object`);
  }
  return {
    serialized,
    threads: raw.threads || {},
    messages: raw.messages || [],
    ui: raw.ui || {},
    fallbackTimestamp: legacyTimestamp(fs.statSync(filePath).mtimeMs, nowMs())
  };
}

function archiveLegacyHistory(filePath) {
  const baseArchivePath = `${filePath}.migrated.bak`;
  let archivePath = baseArchivePath;
  let suffix = 1;
  while (fs.existsSync(archivePath)) {
    archivePath = `${filePath}.migrated-${suffix}.bak`;
    suffix += 1;
  }
  try {
    fs.renameSync(filePath, archivePath);
  } catch (err) {
    throw new Error(`history_migration_archive_failed: ${filePath}: ${err?.message || err}`);
  }
  return archivePath;
}

function migrateLegacyHistory(db, dataRoot) {
  const filePath = legacyHistoryPath(dataRoot);
  const legacy = parseLegacyHistory(filePath);
  if (!legacy) return null;

  const threadRows = new Map();
  for (const [threadKey, value] of Object.entries(legacy.threads)) {
    const row: any = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const threadId = normalizedThreadId(row.thread_id || threadKey);
    const createdAt = legacyTimestamp(row.created_at, legacy.fallbackTimestamp);
    threadRows.set(threadId, {
      thread_id: threadId,
      title: String(row.title || ''),
      model_id: String(row.model_id || 'local-mvp-model'),
      kb_id: String(row.kb_id || ''),
      rag_enabled: Boolean(row.rag_enabled) ? 1 : 0,
      created_at: createdAt,
      updated_at: legacyTimestamp(row.updated_at, createdAt)
    });
  }

  const seenMessageIds = new Set();
  const messageRows = legacy.messages.map((value, index) => {
    const message: any = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const threadId = normalizedThreadId(message.thread_id);
    const metadata = legacyMessageMetadata(message);
    let messageId = stableLegacyMessageId(message, index);
    if (seenMessageIds.has(messageId)) {
      messageId = `${messageId}-legacy-${index}`;
    }
    seenMessageIds.add(messageId);
    const createdAt = legacyTimestamp(message.created_at, legacy.fallbackTimestamp + index);
    if (!threadRows.has(threadId)) {
      threadRows.set(threadId, {
        thread_id: threadId,
        title: '',
        model_id: 'local-mvp-model',
        kb_id: '',
        rag_enabled: 0,
        created_at: createdAt,
        updated_at: createdAt
      });
    } else {
      const thread = threadRows.get(threadId);
      thread.created_at = Math.min(thread.created_at, createdAt);
      thread.updated_at = Math.max(thread.updated_at, createdAt);
    }
    return {
      message_id: messageId,
      thread_id: threadId,
      role: String(message.role || ''),
      content: String(message.content || ''),
      created_at: createdAt,
      metadata_json: metadataJson(metadata),
      client_request_id: messageClientRequestId(metadata)
    };
  });

  const migrate = db.transaction(() => {
    const upsertThread = db.prepare(
      `INSERT INTO history_threads(thread_id, title, model_id, kb_id, rag_enabled, created_at, updated_at)
       VALUES (@thread_id, @title, @model_id, @kb_id, @rag_enabled, @created_at, @updated_at)
       ON CONFLICT(thread_id) DO UPDATE SET
         title = CASE WHEN excluded.updated_at >= history_threads.updated_at THEN excluded.title ELSE history_threads.title END,
         model_id = CASE WHEN excluded.updated_at >= history_threads.updated_at THEN excluded.model_id ELSE history_threads.model_id END,
         kb_id = CASE WHEN excluded.updated_at >= history_threads.updated_at THEN excluded.kb_id ELSE history_threads.kb_id END,
         rag_enabled = CASE WHEN excluded.updated_at >= history_threads.updated_at THEN excluded.rag_enabled ELSE history_threads.rag_enabled END,
         created_at = min(history_threads.created_at, excluded.created_at),
         updated_at = max(history_threads.updated_at, excluded.updated_at)`
    );
    const upsertMessage = db.prepare(
      `INSERT INTO history_messages(message_id, thread_id, role, content, created_at, metadata_json, client_request_id)
       VALUES (@message_id, @thread_id, @role, @content, @created_at, @metadata_json, @client_request_id)
       ON CONFLICT(message_id) DO NOTHING`
    );
    const findClientRequestOwner = db.prepare(
      `SELECT message_id
       FROM history_messages
       WHERE thread_id = ? AND role = ? AND client_request_id = ?
       LIMIT 1`
    );
    const upsertUi = db.prepare(
      `INSERT INTO history_ui(key, value)
       VALUES (?, ?)
       ON CONFLICT(key) DO NOTHING`
    );

    for (const row of threadRows.values()) upsertThread.run(row);
    for (const row of messageRows) {
      if (row.client_request_id) {
        const owner = findClientRequestOwner.get(row.thread_id, row.role, row.client_request_id);
        if (owner && owner.message_id !== row.message_id) row.client_request_id = '';
      }
      upsertMessage.run(row);
    }
    for (const [key, value] of Object.entries(legacy.ui)) {
      const serializedValue = typeof value === 'string' ? value : JSON.stringify(value);
      upsertUi.run(String(key), serializedValue == null ? '' : serializedValue);
    }
  });
  try {
    migrate();
  } catch (err) {
    throw new Error(`history_migration_failed: ${filePath}: ${err?.message || err}`);
  }

  return archiveLegacyHistory(filePath);
}

function createHistoryStore(dataRoot, config: any = {}) {
  const db = getAppDb(dataRoot, config);
  migrateLegacyHistory(db, dataRoot);

  function appendMessageInTransaction({ threadId, role, content, model, ragEnabled, kbId, metadata }, timestamp = nowMs()) {
    const id = normalizedThreadId(threadId);
    const nextMetadata = normalizedMetadata(metadata);
    ensureThread(db, id, model || 'local-mvp-model', ragEnabled, kbId);
    touchThread(db, id, timestamp);

    const existing = findExistingMessage(db, {
      threadId: id,
      role,
      metadata: nextMetadata
    });
    if (existing) {
      db.prepare(
        `UPDATE history_messages
         SET content = @content,
             metadata_json = @metadata_json
         WHERE message_id = @message_id`
      ).run({
        message_id: existing.message_id,
        content: String(content || ''),
        metadata_json: metadataJson({
          ...parseMetadataJson(existing.metadata_json),
          ...nextMetadata
        })
      });
      return false;
    }

    insertMessage(db, {
      threadId: id,
      role,
      content,
      metadata: nextMetadata
    }, timestamp);
    return true;
  }

  function appendMessage(params) {
    const tx = db.transaction(() => appendMessageInTransaction(params));
    return tx();
  }

  function appendTurn({ threadId, userContent, assistantContent, model, ragEnabled, kbId, metadata, userMetadata, assistantMetadata }) {
    const id = normalizedThreadId(threadId);
    const userText = String(userContent || '').trim();
    const assistantText = String(assistantContent || '').trim();
    const assistantHasThinking = hasThinkingMetadata(assistantMetadata || metadata);
    if (!userText || (!assistantText && !assistantHasThinking)) return false;
    const timestamp = nowMs();
    const tx = db.transaction(() => {
      appendMessageInTransaction({
        threadId: id,
        role: 'user',
        content: userText,
        model,
        ragEnabled,
        kbId,
        metadata: {
          ...normalizedMetadata(metadata),
          ...normalizedMetadata(userMetadata)
        }
      }, timestamp);
      appendMessageInTransaction({
        threadId: id,
        role: 'assistant',
        content: assistantText,
        model,
        ragEnabled,
        kbId,
        metadata: {
          ...normalizedMetadata(metadata),
          ...normalizedMetadata(assistantMetadata)
        }
      }, timestamp + 1);
    });
    tx();
    return true;
  }

  function setActiveThread({ threadId, model, ragEnabled, kbId }) {
    const id = normalizedThreadId(threadId);
    const existing = db.prepare('SELECT thread_id FROM history_threads WHERE thread_id = ?').get(id);
    if (existing) {
      applyThreadMetadata(db, id, model || 'local-mvp-model', ragEnabled, kbId);
    }
    db.prepare(
      `INSERT INTO history_ui(key, value)
       VALUES ('last_active_thread_id', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(id);
    return id;
  }

  function listRecentMessages(threadId, limit = 50) {
    const id = String(threadId || '').trim();
    const maxRows = Math.max(1, Math.min(500, Number(limit || 50)));
    const visibleWhere = visibleMessageSql();
    const rows = id
      ? db.prepare(
        `SELECT *
         FROM history_messages
         WHERE thread_id = ?
           AND role IN ('user', 'assistant')
           AND ${visibleWhere}
         ORDER BY created_at DESC
         LIMIT ?`
      ).all(id, maxRows)
      : db.prepare(
        `SELECT *
         FROM history_messages
         WHERE role IN ('user', 'assistant')
           AND ${visibleWhere}
         ORDER BY created_at DESC
         LIMIT ?`
      ).all(maxRows);
    return rows.map(rowToMessage);
  }

  function listThreads() {
    return db.prepare(
      `SELECT *
       FROM history_threads ht
       WHERE EXISTS (
         SELECT 1
         FROM history_messages hm
         WHERE hm.thread_id = ht.thread_id
           AND hm.role IN ('user', 'assistant')
           AND ${visibleMessageSql('hm')}
       )
       ORDER BY updated_at DESC`
    ).all().map(rowToThread);
  }

  function getLastActiveThreadId() {
    const row = db.prepare("SELECT value FROM history_ui WHERE key = 'last_active_thread_id'").get();
    return String(row?.value || '').trim();
  }

  function getStorePath() {
    return appDbPath(dataRoot, config);
  }

  function getStoreMode() {
    return 'sqlite';
  }

  return {
    appendMessage,
    appendTurn,
    setActiveThread,
    listRecentMessages,
    listThreads,
    getLastActiveThreadId,
    getStorePath,
    getStoreMode
  };
}

module.exports = {
  createHistoryStore,
  initHistorySchema
};
