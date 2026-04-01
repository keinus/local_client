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

  function readState() {
    if (!fs.existsSync(filePath)) {
      return { threads: {}, messages: [] };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return parsed && typeof parsed === 'object'
        ? { threads: parsed.threads || {}, messages: Array.isArray(parsed.messages) ? parsed.messages : [] }
        : { threads: {}, messages: [] };
    } catch {
      return { threads: {}, messages: [] };
    }
  }

  function writeState(state) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  function ensureThread(state, threadId, model, ragEnabled, kbId = '', codeKbId = '') {
    if (state.threads[threadId]) return state.threads[threadId];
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
    state.threads[threadId] = row;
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

  function getStorePath() {
    return filePath;
  }

  function getStoreMode() {
    return 'json';
  }

  return {
    appendMessage,
    listRecentMessages,
    getStorePath,
    getStoreMode
  };
}

module.exports = {
  createHistoryStore
};
