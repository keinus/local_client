const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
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
    message_id: crypto.randomUUID(),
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

function deleteLegacyHistoryFile(dataRoot) {
  fs.rmSync(legacyHistoryPath(dataRoot), { force: true });
}

function createHistoryStore(dataRoot, config: any = {}) {
  deleteLegacyHistoryFile(dataRoot);
  const db = getAppDb(dataRoot, config);

  function appendMessage({ threadId, role, content, model, ragEnabled, kbId, metadata }) {
    const id = normalizedThreadId(threadId);
    const nextMetadata = normalizedMetadata(metadata);
    ensureThread(db, id, model || 'local-mvp-model', ragEnabled, kbId);
    touchThread(db, id);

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
    });
    return true;
  }

  function appendTurn({ threadId, userContent, assistantContent, model, ragEnabled, kbId, metadata, userMetadata, assistantMetadata }) {
    const id = normalizedThreadId(threadId);
    const userText = String(userContent || '').trim();
    const assistantText = String(assistantContent || '').trim();
    const assistantHasThinking = hasThinkingMetadata(assistantMetadata || metadata);
    if (!userText || (!assistantText && !assistantHasThinking)) return false;
    if (messageClientRequestId(metadata)) {
      appendMessage({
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
      });
      appendMessage({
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
      });
      return true;
    }

    const timestamp = nowMs();
    const tx = db.transaction(() => {
      ensureThread(db, id, model || 'local-mvp-model', ragEnabled, kbId);
      touchThread(db, id, timestamp);
      insertMessage(db, {
        threadId: id,
        role: 'user',
        content: userText,
        metadata: userMetadata || metadata || {}
      }, timestamp);
      insertMessage(db, {
        threadId: id,
        role: 'assistant',
        content: assistantText,
        metadata: assistantMetadata || metadata || {}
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
