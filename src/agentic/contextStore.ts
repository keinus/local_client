const { openAgenticSessionDb, messageFromRow, appendAgenticMessageToDb } = require('./sessionDb');

function contextIdentity(message: any = {}) {
  return JSON.stringify({ role: message.role, content: message.content || '', name: message.name || '',
    tool_call_id: message.tool_call_id || '', tool_calls: message.tool_calls || [],
    reasoning: message.reasoning_content || message.reasoning || '',
    responsesItems: message.responsesItems || [],
    internal: message.agenticInternal || message.agentic_internal || '' });
}

function readContext(db, sessionId) {
  const row = db.prepare('SELECT * FROM session_contexts WHERE session_id = ?').get(sessionId);
  const sourceSeq = Number(row?.source_seq || 0);
  const tail = db.prepare(`SELECT m.* FROM messages m LEFT JOIN context_archives a ON a.message_id = m.id
    WHERE m.session_id = ? AND m.seq > ? AND COALESCE(a.reason, '') != 'cancelled' ORDER BY m.seq`)
    .all(sessionId, sourceSeq);
  const watermark = db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM messages WHERE session_id = ?').get(sessionId).seq;
  return { revision: Number(row?.revision || 0), baseSeq: sourceSeq, sourceSeq: Number(watermark),
    pendingIds: tail.map(message => message.id),
    messages: [...(row ? JSON.parse(row.messages_json) : []), ...tail.map(messageFromRow)] };
}

function loadAgenticContext(dataRoot, sessionId) {
  const db = openAgenticSessionDb(dataRoot);
  try { return db.transaction(() => readContext(db, sessionId))(); } finally { db.close(); }
}

// Raw messages are immutable. Only this request projection is replaced. Compare
// both the checkpoint generation and the exact source range before publication.
function saveAgenticContext(dataRoot, sessionId, messages, state, options: any = {}) {
  const db = options.db || openAgenticSessionDb(dataRoot);
  try {
    return db.transaction(() => {
      if (options.signal?.aborted) throw new Error('agentic_context_cancelled');
      const current = readContext(db, sessionId);
      const known = new Set(state.pendingIds || []);
      if (current.revision !== state.revision || current.sourceSeq !== state.sourceSeq ||
          current.baseSeq !== state.baseSeq || current.pendingIds.some(id => !known.has(id))) {
        throw new Error('agentic_context_stale');
      }
      const candidates = new Map(messages.filter(message => message.id).map(message => [message.id, contextIdentity(message)]));
      const cancelled = new Set(options.excludeIds || []);
      const originals = db.prepare('SELECT * FROM messages WHERE session_id = ? AND seq <= ?').all(sessionId, state.sourceSeq);
      const mark = db.prepare('INSERT INTO context_archives (message_id, reason) VALUES (?, ?) ON CONFLICT(message_id) DO UPDATE SET reason = excluded.reason');
      const clear = db.prepare("DELETE FROM context_archives WHERE message_id = ? AND reason != 'cancelled'");
      const hidden = new Set(db.prepare("SELECT a.message_id FROM context_archives a JOIN messages m ON m.id = a.message_id WHERE m.session_id = ? AND a.reason = 'cancelled'").all(sessionId).map(row => row.message_id));
      for (const row of originals) {
        if (cancelled.has(row.id) || (options.excludeAfterSeq != null && row.seq > options.excludeAfterSeq)) mark.run(row.id, 'cancelled');
        else if (hidden.has(row.id)) continue;
        else if (candidates.get(row.id) === contextIdentity(messageFromRow(row))) clear.run(row.id);
        else mark.run(row.id, 'compacted');
      }
      const revision = current.revision + 1;
      db.prepare(`INSERT INTO session_contexts (session_id, revision, source_seq, messages_json, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET revision = excluded.revision, source_seq = excluded.source_seq,
          messages_json = excluded.messages_json, updated_at = excluded.updated_at`)
        .run(sessionId, revision, state.sourceSeq, JSON.stringify(messages), new Date().toISOString());
      return { revision, baseSeq: state.sourceSeq, sourceSeq: state.sourceSeq, pendingIds: [] };
    }).immediate();
  } finally { if (!options.db) db.close(); }
}

function repairAgenticContext(dataRoot, sessionId, messages) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    return db.transaction(() => {
      const current = readContext(db, sessionId);
      const used = new Set();
      const repaired = messages.map(message => {
        const existing = current.messages.find(row => !used.has(row.id) &&
          (message.id ? message.id === row.id : contextIdentity(message) === contextIdentity(row)));
        if (existing) { used.add(existing.id); return { ...message, id: existing.id }; }
        if (['context_summary', 'llm_context_summary', 'history_reset_boundary'].includes(message.agenticInternal)) return message;
        const record = appendAgenticMessageToDb(db, sessionId, { ...message, id: undefined }, { withSequence: true });
        current.sourceSeq = record.seq;
        current.pendingIds.push(record.id);
        return { ...message, id: record.id };
      });
      return saveAgenticContext(dataRoot, sessionId, repaired, current, { db });
    }).immediate();
  } finally { db.close(); }
}

module.exports = { loadAgenticContext, saveAgenticContext, repairAgenticContext, contextIdentity };
