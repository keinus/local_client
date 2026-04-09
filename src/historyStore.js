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

  function applyThreadMetadata(row, model, ragEnabled, kbId = '', codeKbId = '') {
    if (model) row.model_id = model;
    if (ragEnabled != null) row.rag_enabled = Boolean(ragEnabled);
    if (kbId) row.kb_id = kbId;
    if (codeKbId) row.code_kb_id = codeKbId;
    return row;
  }

  function ensureThread(state, threadId, model, ragEnabled, kbId = '', codeKbId = '') {
    if (state.threads[threadId]) {
      return applyThreadMetadata(state.threads[threadId], model, ragEnabled, kbId, codeKbId);
    }
    const row = {
      thread_id: threadId,
      title: '',
      model_id: model,
      kb_id: kbId,
      code_kb_id: codeKbId,
      rag_enabled: Boolean(ragEnabled),
      created_at: nowMs(),
      updated_at: nowMs()
    };
    state.threads[threadId] = applyThreadMetadata(row, model, ragEnabled, kbId, codeKbId);
    return row;
  }

  function appendMessage({ threadId, role, content, model, ragEnabled, kbId, codeKbId, metadata }) {
    const normalizedThreadId = threadId || 'default';
    const state = readState();
    const thread = ensureThread(state, normalizedThreadId, model || 'local-mvp-model', ragEnabled, kbId, codeKbId);
    thread.updated_at = nowMs();

    state.messages.push({
      message_id: crypto.randomUUID(),
      thread_id: normalizedThreadId,
      role,
      content,
      created_at: nowMs(),
      metadata_json: metadata || {}
    });

    writeState(state);
  }

  function setActiveThread({ threadId, model, ragEnabled, kbId, codeKbId }) {
    const normalizedThreadId = String(threadId || 'default').trim() || 'default';
    const state = readState();
    ensureThread(state, normalizedThreadId, model || 'local-mvp-model', ragEnabled, kbId, codeKbId);
    state.ui.last_active_thread_id = normalizedThreadId;
    writeState(state);
    return normalizedThreadId;
  }

  function listRecentMessages(threadId, limit = 50) {
    const state = readState();
    return state.messages
      .filter((msg) => (threadId ? msg.thread_id === threadId : true))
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
    return Object.values(state.threads)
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
