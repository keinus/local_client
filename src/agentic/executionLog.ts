const crypto = require('node:crypto');
const { openAgenticSessionDb } = require('./sessionDb');

// Full exchanges live outside the compact run-event timeline. Lists never load
// the bodies; a single body is read only when the user opens its record.
function withLogDb(dataRoot, action) {
  const db = openAgenticSessionDb(dataRoot);
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS execution_records (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL, record_id TEXT NOT NULL, workspace_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL,
      step INTEGER NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL,
      started_at TEXT NOT NULL, completed_at TEXT NOT NULL DEFAULT '',
      request_json TEXT NOT NULL, response_json TEXT,
      UNIQUE(run_id, record_id)
    );
    CREATE INDEX IF NOT EXISTS execution_records_run ON execution_records(run_id, seq);`);
    return action(db);
  } finally { db.close(); }
}

function writeExecutionRecord(dataRoot, record) {
  return withLogDb(dataRoot, (db) => {
    db.prepare(`INSERT INTO execution_records
      (run_id, record_id, workspace_id, kind, step, title, status, started_at, completed_at, request_json, response_json)
      VALUES (@runId, @recordId, @workspaceId, @kind, @step, @title, @status, @startedAt, @completedAt, @request, @response)
      ON CONFLICT(run_id, record_id) DO UPDATE SET
        status = excluded.status, completed_at = excluded.completed_at,
        response_json = excluded.response_json`).run({
      ...record, workspaceId: record.workspaceId || '', completedAt: record.completedAt || '',
      request: JSON.stringify(record.request ?? null),
      response: record.response === undefined ? null : JSON.stringify(record.response)
    });
  });
}

function readExecutionLog(dataRoot, runId, options: any = {}) {
  return withLogDb(dataRoot, (db) => {
    const scope = String(options.workspaceId || '');
    if (options.recordId) {
      const row = db.prepare("SELECT * FROM execution_records WHERE run_id = ? AND record_id = ? AND (? = '' OR workspace_id = ?)")
        .get(runId, options.recordId, scope, scope);
      return { record: row ? { ...recordSummary(row), request: JSON.parse(row.request_json),
        response: row.response_json === null ? null : JSON.parse(row.response_json) } : null };
    }
    const after = Math.max(0, Math.floor(Number(options.after) || 0));
    const limit = Math.max(1, Math.min(200, Math.floor(Number(options.limit) || 100)));
    const rows = db.prepare(`SELECT seq, record_id, kind, step, title, status, started_at, completed_at
      FROM execution_records WHERE run_id = ? AND seq > ? AND (? = '' OR workspace_id = ?) ORDER BY seq LIMIT ?`)
      .all(runId, after, scope, scope, limit + 1);
    const page = rows.slice(0, limit);
    return { records: page.map(recordSummary), nextCursor: rows.length > limit ? page[page.length - 1].seq : null };
  });
}

function recordSummary(row) {
  return { seq: row.seq, recordId: row.record_id, kind: row.kind, step: row.step,
    title: row.title, status: row.status, startedAt: row.started_at, completedAt: row.completed_at };
}

function saveRecord(context, record) {
  if (!context?.dataRoot || !context?.runId) return;
  try {
    writeExecutionRecord(context.dataRoot, record);
  } catch (error) {
    try {
      context.onUpdate?.({ type: 'execution_record_error', step: record.step,
        message: `요청·응답 기록을 저장하지 못했습니다: ${String(error?.message || error)}` });
    } catch { /* Recording failures must not interrupt the agent's work. */ }
  }
}

function createModelExecutionRecord(context, body, strategy) {
  if (!context?.dataRoot || !context?.runId) return null;
  const record: any = {
    runId: context.runId, workspaceId: context.workspaceId, recordId: crypto.randomUUID(), kind: 'model',
    step: Number(context.step || 0), title: String(body.model || '모델'),
    status: 'running', startedAt: new Date().toISOString(), request: body
  };
  saveRecord(context, record);
  const partial = { content: '', reasoning_content: '', tool_call_deltas: [] };
  return {
    delta(event) {
      partial.content += event.contentDelta || '';
      partial.reasoning_content += event.reasoningDelta || '';
      partial.tool_call_deltas.push(...(event.toolCallDeltas || []));
    },
    finish(completion) {
      record.status = completion.ok ? 'completed' : 'failed';
      record.completedAt = new Date().toISOString();
      record.response = {
        content: completion.content ?? '', reasoning_content: completion.reasoningContent ?? '',
        tool_calls: completion.toolCalls || [], finish_reason: completion.finishReason || '',
        usage: completion.usage || {}, status: completion.status, strategy,
        ...(completion.errorText ? { error: completion.errorText } : {}),
        ...(completion.payload ? { provider_payload: completion.payload } : {})
      };
      saveRecord(context, record);
    },
    fail(error) {
      record.status = context.signal?.aborted ? 'cancelled' : 'failed';
      record.completedAt = new Date().toISOString();
      record.response = { ...partial, partial: true, error: String(error?.message || error),
        ...(error?.code ? { code: error.code } : {}) };
      saveRecord(context, record);
    }
  };
}

function toolRecordFromEvent(context, event) {
  if (!['tool_start', 'tool_result'].includes(event?.type)) return null;
  const complete = event.type === 'tool_result';
  const output = event.output;
  const failed = output?.ok === false || Boolean(event.error);
  const tool = String(event.tool || '도구');
  const target = String(event.input?.path || '').split(/[\\/]/).pop()
    || String(event.input?.command || '').trim().split(/\r?\n/)[0];
  const preview = target.length > 80 ? target.slice(0, 79) + '…' : target;
  return {
    runId: context.runId, workspaceId: context.workspaceId, recordId: `tool:${event.step || 0}:${event.callId || event.call_id || event.tool}`,
    kind: 'tool', step: Number(event.step || 0), title: preview ? `${tool} · ${preview}` : tool,
    status: complete ? output?.approval_required ? 'waiting_approval' : failed ? 'failed' : 'completed' : 'running',
    startedAt: event.at || new Date().toISOString(), completedAt: complete ? new Date().toISOString() : '',
    request: event.input ?? null, response: complete ? output ?? { error: event.error || '' } : undefined
  };
}

function recordToolExecutionEvent(context, event) {
  if (!context?.dataRoot || !context?.runId) return;
  const record = toolRecordFromEvent(context, event);
  if (record) saveRecord(context, record);
}

function readWorkspaceExecutionLog(run, options: any = {}) {
  const byId = new Map();
  for (const event of run?.events || []) {
    const record = toolRecordFromEvent(run, event);
    if (!record) continue;
    const previous = byId.get(record.recordId);
    if (previous) {
      previous.status = record.status;
      previous.completedAt = record.completedAt;
      previous.response = record.response;
    } else {
      const { runId, workspaceId, ...fields } = record;
      byId.set(record.recordId, { seq: byId.size + 1, ...fields, response: fields.response ?? null });
    }
  }
  if (options.recordId) return { record: byId.get(options.recordId) || null };
  const after = Math.max(0, Math.floor(Number(options.after) || 0));
  const limit = Math.max(1, Math.min(200, Math.floor(Number(options.limit) || 100)));
  const records = [...byId.values()].slice(after, after + limit).map(({ request, response, ...summary }) => summary);
  return { records, nextCursor: after + records.length < byId.size ? records.at(-1)?.seq || null : null };
}

module.exports = { readExecutionLog, writeExecutionRecord, createModelExecutionRecord, recordToolExecutionEvent, readWorkspaceExecutionLog };
