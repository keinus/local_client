const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function nowMs() {
  return Date.now();
}

function historyPath(dataRoot) {
  return path.join(dataRoot, 'chat-history.json');
}

function createHistoryStore(dataRoot) {
  const filePath = historyPath(dataRoot);

  function normalizeState(raw) {
    const parsed = raw && typeof raw === 'object' ? raw : {};
    const threads = parsed.threads && typeof parsed.threads === 'object' && !Array.isArray(parsed.threads) ? parsed.threads : {};
    const ui = parsed.ui && typeof parsed.ui === 'object' && !Array.isArray(parsed.ui) ? parsed.ui : {};
    return {
      threads,
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      ui
    };
  }

  function readState() {
    if (!fs.existsSync(filePath)) {
      return normalizeState(null);
    }
    try {
      return normalizeState(JSON.parse(fs.readFileSync(filePath, 'utf8')));
    } catch {
      return normalizeState(null);
    }
  }

  function writeState(state) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  function applyThreadMetadata(row, model, ragEnabled, kbId = '') {
    if (model) row.model_id = model;
    if (ragEnabled != null) row.rag_enabled = Boolean(ragEnabled);
    if (kbId) row.kb_id = kbId;
    return row;
  }

  function ensureThread(state, threadId, model, ragEnabled, kbId = '') {
    if (state.threads[threadId]) {
      return applyThreadMetadata(state.threads[threadId], model, ragEnabled, kbId);
    }
    const row = {
      thread_id: threadId,
      title: '',
      model_id: model,
      kb_id: kbId,
      rag_enabled: Boolean(ragEnabled),
      created_at: nowMs(),
      updated_at: nowMs()
    };
    state.threads[threadId] = applyThreadMetadata(row, model, ragEnabled, kbId);
    return row;
  }

  function completedThreadIds(state) {
    const ids = new Set();
    for (const msg of Array.isArray(state.messages) ? state.messages : []) {
      if (String(msg?.role || '') === 'assistant' && String(msg?.content || '').trim()) {
        ids.add(String(msg.thread_id || 'default'));
      }
    }
    return ids;
  }

  function visibleMessageIndexes(state) {
    const rows = Array.isArray(state.messages) ? state.messages : [];
    const byThread = new Map();
    rows.forEach((msg, index) => {
      const threadId = String(msg?.thread_id || 'default');
      if (!byThread.has(threadId)) byThread.set(threadId, []);
      byThread.get(threadId).push({ msg, index });
    });

    const indexes = new Set();
    for (const messages of byThread.values()) {
      let lastAssistantIndex = -1;
      for (let index = 0; index < messages.length; index += 1) {
        const msg = messages[index].msg;
        if (String(msg?.role || '') === 'assistant' && String(msg?.content || '').trim()) {
          lastAssistantIndex = index;
        }
      }
      for (let index = 0; index <= lastAssistantIndex; index += 1) {
        indexes.add(messages[index].index);
      }
    }
    return indexes;
  }

  function normalizeMessageRow({ threadId, role, content, metadata }, createdAt = nowMs()) {
    return {
      message_id: crypto.randomUUID(),
      thread_id: threadId || 'default',
      role,
      content,
      created_at: createdAt,
      metadata_json: metadata || {}
    };
  }

  function appendMessage({ threadId, role, content, model, ragEnabled, kbId, metadata }) {
    const normalizedThreadId = threadId || 'default';
    const state = readState();
    const thread = ensureThread(state, normalizedThreadId, model || 'local-mvp-model', ragEnabled, kbId);
    thread.updated_at = nowMs();

    state.messages.push(normalizeMessageRow({
      threadId: normalizedThreadId,
      role,
      content,
      metadata
    }));

    writeState(state);
  }

  function appendTurn({ threadId, userContent, assistantContent, model, ragEnabled, kbId, metadata, userMetadata, assistantMetadata }) {
    const normalizedThreadId = String(threadId || 'default').trim() || 'default';
    const userText = String(userContent || '').trim();
    const assistantText = String(assistantContent || '').trim();
    if (!userText || !assistantText) return false;

    const state = readState();
    const timestamp = nowMs();
    const thread = ensureThread(state, normalizedThreadId, model || 'local-mvp-model', ragEnabled, kbId);
    thread.updated_at = timestamp;

    state.messages.push(
      normalizeMessageRow({
        threadId: normalizedThreadId,
        role: 'user',
        content: userText,
        metadata: userMetadata || metadata || {}
      }, timestamp),
      normalizeMessageRow({
        threadId: normalizedThreadId,
        role: 'assistant',
        content: assistantText,
        metadata: assistantMetadata || metadata || {}
      }, timestamp + 1)
    );

    writeState(state);
    return true;
  }

  function setActiveThread({ threadId, model, ragEnabled, kbId }) {
    const normalizedThreadId = String(threadId || 'default').trim() || 'default';
    const state = readState();
    if (state.threads[normalizedThreadId]) {
      applyThreadMetadata(state.threads[normalizedThreadId], model || 'local-mvp-model', ragEnabled, kbId);
    }
    state.ui.last_active_thread_id = normalizedThreadId;
    writeState(state);
    return normalizedThreadId;
  }

  function listRecentMessages(threadId, limit = 50) {
    const state = readState();
    const completeThreadIds = completedThreadIds(state);
    const visibleIndexes = visibleMessageIndexes(state);
    return state.messages
      .map((msg, index) => ({ msg, index }))
      .filter(({ msg, index }) => {
        const msgThreadId = String(msg?.thread_id || 'default');
        if (!visibleIndexes.has(index)) return false;
        if (!completeThreadIds.has(msgThreadId)) return false;
        return threadId ? msgThreadId === threadId : true;
      })
      .map(({ msg }) => msg)
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, limit)
      .map((msg) => ({
        ...msg,
        metadata_json:
          msg && typeof msg.metadata_json === 'object' && msg.metadata_json != null ? msg.metadata_json : {}
      }));
  }

  function listThreads() {
    const state = readState();
    const completeThreadIds = completedThreadIds(state);
    return (Object.values(state.threads) as any[])
      .filter((row) => completeThreadIds.has(String(row?.thread_id || 'default')))
      .sort((a, b) => Number(b?.updated_at || 0) - Number(a?.updated_at || 0))
      .map((row) => ({ ...row }));
  }

  function getLastActiveThreadId() {
    const state = readState();
    return String(state.ui?.last_active_thread_id || '').trim();
  }

  function getStorePath() {
    return filePath;
  }

  function getStoreMode() {
    return 'json';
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
  createHistoryStore
};
