const { writeWorkspaceJson } = require('./workspaceJson');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { workspaceAgenticDir } = require('./workspacePolicy');
const { completionForRun, taskStatusForCompletion } = require('./completionStatus');
const { mergeRunStatus } = require('./runStatus');
const { codexCommandResults } = require('./codexCommandResults');
const { sanitizeChatAttachmentMetadata } = require('../attachmentStore');
const { createWorkspaceHistoryFiles } = require('./workspaceHistoryFiles');
const { textFromTextPartsOnly } = require('../thinkingContent');

const HISTORY_VERSION = 2;
const MAX_TEXT_CHARS = 0;
const MAX_MESSAGES = 200;
const ERROR_EVENT_TYPES = new Set(['runtime_error', 'runtime_retry', 'run_failed', 'run_error', 'stream_error', 'recovery_limit']);

function nowIso() {
  return new Date().toISOString();
}

function workspaceHistoryDir(workspaceRoot) {
  return path.join(workspaceAgenticDir(workspaceRoot), 'history');
}

function workspaceRunDir(workspaceRoot) {
  return path.join(workspaceHistoryDir(workspaceRoot), 'runs');
}

function assertInsideWorkspaceAgentic(workspaceRoot, targetPath) {
  const root = workspaceAgenticDir(workspaceRoot);
  const resolved = path.resolve(String(targetPath || ''));
  const rel = path.relative(path.resolve(root), resolved);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return resolved;
  throw new Error('workspace_agentic_history_path_escape');
}

function safeRunFileName(runId) {
  const raw = String(runId || '').trim() || `run-${Date.now()}`;
  const slug = raw.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80) || 'run';
  const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
  return `${slug}-${hash}.json`;
}

function runFilePath(workspaceRoot, runId) {
  return assertInsideWorkspaceAgentic(workspaceRoot, path.join(workspaceRunDir(workspaceRoot), safeRunFileName(runId)));
}

function clipText(value, maxChars = MAX_TEXT_CHARS) {
  const text = typeof value === 'string' ? value : String(value || '');
  const rawLimit = Number(maxChars || 0);
  if (!Number.isFinite(rawLimit) || rawLimit <= 0) return text;
  const limit = Math.max(1000, rawLimit);
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 120))}\n\n[...agentic history truncated: ${text.length - limit} chars omitted...]`;
}

function cloneJson(value) {
  try {
    return JSON.parse(JSON.stringify(value == null ? null : value));
  } catch {
    return null;
  }
}

function normalizeEvent(event) {
  const cloned = event && typeof event === 'object' ? cloneJson(event) : null;
  return cloned && typeof cloned === 'object' ? cloned : null;
}

function normalizeStatus(value, input: any = {}) {
  const raw = String(value || '').trim().toLowerCase();
  if (['completed', 'success', 'succeeded'].includes(raw)) return 'completed';
  if (['waiting_approval', 'approval_required'].includes(raw)) return 'waiting_approval';
  if (['running', 'queued', 'pending'].includes(raw)) return raw;
  if (['cancelled', 'canceled'].includes(raw)) return 'cancelled';
  if (['terminated', 'timeout', 'timed_out', 'failed', 'error'].includes(raw)) return 'failed';
  if (input.ok === false) return 'failed';
  return raw || 'completed';
}

function isNonFailureToolResult(event) {
  return String(event?.type || event?.event || '') === 'tool_result' &&
    (event.output?.approval_required === true || ['declined', 'rejected', 'interrupted', 'cancelled', 'canceled'].includes(event.output?.status));
}

function errorMessageFromEvent(event: any = {}) {
  if (!event || typeof event !== 'object') return '';
  if (isNonFailureToolResult(event)) return '';
  const type = String(event.type || event.event || '').trim();
  const output = event.output && typeof event.output === 'object' ? event.output : {};
  const failedTool = type === 'tool_result' && output.ok === false;
  if (type === 'recovery_limit' && output.partialFinal === true) return '';
  if (!ERROR_EVENT_TYPES.has(type) && !failedTool) return '';
  return String(
    event.message ||
    event.error ||
    output.error ||
    output.message ||
    output.reason ||
    type
  ).trim();
}

function collectErrorLog(input, events, directError) {
  const explicit = Array.isArray(input.errorLog || input.error_log) ? (input.errorLog || input.error_log) : [];
  const rows = explicit.filter((row) => !isNonFailureToolResult(row));
  for (const event of events) {
    const message = errorMessageFromEvent(event);
    if (!message) continue;
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    rows.push({
      type: String(event.type || event.event || ''),
      step: Number(event.step || 0) || 0,
      tool: String(event.tool || ''),
      callId: String(event.callId || event.call_id || ''),
      status: output.retrying === true || String(output.status || '').trim() === 'retrying' ? 'retrying' : 'failed',
      message: clipText(message, 8000),
      error: clipText(output.error || event.error || message, 8000),
      ...(event.input ? { input: cloneJson(event.input) } : {}),
      ...(event.errorDetails || output.errorDetails ? { errorDetails: cloneJson(event.errorDetails || output.errorDetails) } : {}),
      output: cloneJson(output)
    });
  }
  if (directError && !rows.some((row) => String(row?.message || row?.error || '') === directError)) {
    rows.push({
      type: 'run_error',
      step: 0,
      status: 'failed',
      message: clipText(directError, 8000),
      error: clipText(directError, 8000),
      ...(input.errorDetails ? { errorDetails: cloneJson(input.errorDetails) } : {})
    });
  }
  const deduped = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const key = fingerprintJson(row);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }
  return deduped.slice(-50);
}

function normalizeMessage(message: any = {}) {
  const role = String(message?.role || '').trim();
  if (!['system', 'user', 'assistant', 'tool'].includes(role)) return null;
  const out: any = {
    role,
    content: clipText(Array.isArray(message.content) ? textFromTextPartsOnly(message.content) : message.content || '')
  };
  if (message.name) out.name = String(message.name || '').slice(0, 128);
  if (message.tool_call_id || message.toolCallId) {
    out.tool_call_id = String(message.tool_call_id || message.toolCallId || '').slice(0, 256);
  }
  if (Array.isArray(message.tool_calls || message.toolCalls)) {
    out.tool_calls = cloneJson(message.tool_calls || message.toolCalls);
  }
  if (Array.isArray(message.responsesItems)) out.responsesItems = cloneJson(message.responsesItems);
  return out;
}

function normalizeSkillNames(value) {
  return (Array.isArray(value) ? value : [])
    .map((name) => String(name || '').trim().toLowerCase())
    .filter((name) => /^[a-z0-9][a-z0-9._-]{0,63}$/.test(name))
    .slice(0, 6);
}

function normalizeAgenticCommandRecord(input: any = {}) {
  const raw = input.agenticCommand ||
    input.agentic_command ||
    input.slashCommand ||
    input.slash_command ||
    input.command ||
    input.commandName ||
    input.command_name;
  if (!raw) return null;
  if (typeof raw === 'string') {
    const command = raw.trim().toLowerCase();
    if (!command) return null;
    return {
      command,
      skillNames: normalizeSkillNames(input.skillNames || input.skill_names),
      skill_names: normalizeSkillNames(input.skillNames || input.skill_names)
    };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cloned = cloneJson(raw);
  if (!cloned || typeof cloned !== 'object') return null;
  const command = String(cloned.command || cloned.name || cloned.mode || '').trim().toLowerCase();
  if (!command) return null;
  const skillNames = normalizeSkillNames(cloned.skillNames || cloned.skill_names || input.skillNames || input.skill_names);
  return {
    ...cloned,
    command,
    skillNames,
    skill_names: skillNames
  };
}

function arrayFromAny(...values) {
  for (const value of values) {
    if (Array.isArray(value)) return value;
  }
  return [];
}

function fingerprintJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value || '');
  }
}

function mergeJsonRows(existingRows, incomingRows) {
  const out = [];
  const seen = new Set();
  for (const row of [...arrayFromAny(existingRows), ...arrayFromAny(incomingRows)]) {
    const normalized = normalizeEvent(row);
    if (!normalized) continue;
    const key = fingerprintJson(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

function chooseLongerText(incoming, existing) {
  const next = typeof incoming === 'string' ? incoming : String(incoming || '');
  const previous = typeof existing === 'string' ? existing : String(existing || '');
  return next.length >= previous.length ? next : previous;
}

function mergeWorkspaceRunInput(existing: any = {}, incoming: any = {}) {
  if (!existing || typeof existing !== 'object') return incoming;
  const merged: any = {
    ...existing,
    ...incoming,
    ...mergeRunStatus(existing, incoming)
  };
  const events = mergeJsonRows(
    arrayFromAny(existing.events, existing.agenticEvents, existing.agentic_events),
    arrayFromAny(incoming.events, incoming.agenticEvents, incoming.agentic_events)
  );
  if (events.length) {
    merged.events = events;
    delete merged.agenticEvents;
    delete merged.agentic_events;
  }
  const incomingMessages = arrayFromAny(incoming.messages);
  const existingMessages = arrayFromAny(existing.messages);
  merged.messages = (incomingMessages.length ? incomingMessages : existingMessages).slice(-MAX_MESSAGES);

  const finalText = chooseLongerText(incoming.finalText || incoming.final_text, existing.finalText || existing.final_text);
  merged.finalText = finalText;
  merged.final_text = finalText;

  const liveOutput = chooseLongerText(
    incoming.liveOutput || incoming.live_output || incoming.finalText || incoming.final_text,
    existing.liveOutput || existing.live_output || existing.finalText || existing.final_text
  );
  merged.liveOutput = liveOutput;
  merged.live_output = liveOutput;

  const liveThinking = chooseLongerText(
    incoming.liveThinking || incoming.live_thinking || incoming.thinking || incoming.reasoning,
    existing.liveThinking || existing.live_thinking || existing.thinking || existing.reasoning
  );
  merged.liveThinking = liveThinking;
  merged.live_thinking = liveThinking;

  const prompt = String(incoming.prompt || incoming.task || existing.prompt || existing.task || '');
  merged.prompt = prompt;
  merged.task = prompt;

  const rawPrompt = String(incoming.rawPrompt || incoming.raw_prompt || existing.rawPrompt || existing.raw_prompt || '');
  if (rawPrompt) {
    merged.rawPrompt = rawPrompt;
    merged.raw_prompt = rawPrompt;
  }

  const agenticCommand = normalizeAgenticCommandRecord(merged);
  if (agenticCommand) {
    merged.agenticCommand = agenticCommand;
    merged.agentic_command = agenticCommand;
    merged.commandName = agenticCommand.command;
    merged.command_name = agenticCommand.command;
    merged.skillNames = agenticCommand.skillNames;
    merged.skill_names = agenticCommand.skillNames;
  }

  const stats = {
    ...(existing.stats && typeof existing.stats === 'object' ? existing.stats : {}),
    ...(incoming.stats && typeof incoming.stats === 'object' ? incoming.stats : {})
  };
  merged.stats = stats;
  return merged;
}

function normalizeRunRecord(input: any = {}) {
  const runId = String(input.runId || input.run_id || '').trim();
  if (!runId) throw new Error('agentic_run_id_required');
  const events = (Array.isArray(input.events || input.agenticEvents || input.agentic_events)
    ? (input.events || input.agenticEvents || input.agentic_events)
    : [])
    .map(normalizeEvent)
    .filter(Boolean);
  const messages = (Array.isArray(input.messages) ? input.messages : [])
    .map(normalizeMessage)
    .filter(Boolean)
    .slice(-MAX_MESSAGES);
  const completedAt = String(input.completedAt || input.completed_at || input.updatedAt || input.updated_at || nowIso());
  const startedAt = String(input.startedAt || input.createdAt || input.started_at || input.created_at || completedAt);
  const status = normalizeStatus(input.status, input);
  const storedError = String(input.error || input.body?.error?.message || '').trim();
  const savedErrors = arrayFromAny(input.errorLog, input.error_log);
  // Older records also copied approval pseudo-errors into the run-level summary.
  const staleApprovalError = storedError && !input.errorDetails && savedErrors.some((row) => (
    isNonFailureToolResult(row) && String(row.message || row.error || '').trim() === storedError
  ));
  const directError = staleApprovalError ? '' : storedError;
  const errorLog = collectErrorLog(input, events, directError);
  const firstError = errorLog.find((row) => String(row?.message || row?.error || '').trim()) || null;
  const error = clipText(directError || firstError?.message || firstError?.error || '');
  const terminal = events.filter(event => event.type === 'run_terminal').at(-1)?.output;
  const finalText = clipText(terminal?.finalText ?? (input.finalText || input.final_text || ''));
  const savedStatusDetail = input.statusDetail || input.status_detail;
  const statusDetail = clipText(terminal?.status === status
    ? mergeRunStatus({}, terminal).statusDetail
    : (staleApprovalError && savedStatusDetail === storedError ? '' : savedStatusDetail) || error || status);
  const agenticCommand = normalizeAgenticCommandRecord(input);
  const skillNames = agenticCommand ? agenticCommand.skillNames : normalizeSkillNames(input.skillNames || input.skill_names);
  const record: any = {
    version: HISTORY_VERSION,
    runId,
    run_id: runId,
    threadId: String(input.threadId || input.thread_id || '').trim(),
    thread_id: String(input.threadId || input.thread_id || '').trim(),
    workspaceId: String(input.workspaceId || input.workspace_id || '').trim(),
    workspace_id: String(input.workspaceId || input.workspace_id || '').trim(),
    ...(input.workspaceAttachments === true ? { workspaceAttachments: true } : {}),
    requestId: String(input.requestId || input.request_id || '').trim(),
    request_id: String(input.requestId || input.request_id || '').trim(),
    model: String(input.model || '').trim(),
    resumedApprovalIds: [...new Set((Array.isArray(input.resumedApprovalIds) ? input.resumedApprovalIds : [])
      .map((id) => String(id || '').trim()).filter(Boolean))],
    status,
    taskStatus: taskStatusForCompletion(completionForRun(input)),
    completionEvidence: cloneJson(completionForRun(input)),
    statusDetail,
    status_detail: statusDetail,
    prompt: clipText(input.prompt || input.task || ''),
    task: clipText(input.task || input.prompt || ''),
    rawPrompt: clipText(input.rawPrompt || input.raw_prompt || ''),
    raw_prompt: clipText(input.rawPrompt || input.raw_prompt || ''),
    ...(Array.isArray(input.attachments) ? { attachments: input.attachments.map(row => sanitizeChatAttachmentMetadata(row || {})) } : {}),
    finalText,
    final_text: finalText,
    liveOutput: clipText(input.liveOutput || input.live_output || input.finalText || input.final_text || ''),
    live_output: clipText(input.liveOutput || input.live_output || input.finalText || input.final_text || ''),
    liveThinking: clipText(input.liveThinking || input.live_thinking || input.thinking || input.reasoning || ''),
    live_thinking: clipText(input.liveThinking || input.live_thinking || input.thinking || input.reasoning || ''),
    error,
    ...(input.errorDetails ? { errorDetails: cloneJson(input.errorDetails) } : {}),
    errorLog,
    error_log: errorLog,
    events,
    messages,
    stats: input.stats && typeof input.stats === 'object' ? cloneJson(input.stats) : {},
    startedAt,
    started_at: startedAt,
    completedAt,
    completed_at: completedAt,
    updatedAt: String(input.updatedAt || input.updated_at || completedAt),
    updated_at: String(input.updatedAt || input.updated_at || completedAt)
  };
  if (agenticCommand) {
    record.agenticCommand = agenticCommand;
    record.agentic_command = agenticCommand;
    record.commandName = agenticCommand.command;
    record.command_name = agenticCommand.command;
    record.skillNames = skillNames;
    record.skill_names = skillNames;
  }
  return record;
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError || error.code === 'ENOENT') return null;
    throw error;
  }
}

function saveWorkspaceAgenticRun(workspaceRoot, input: any = {}) {
  const runId = String(input.runId || input.run_id || '').trim();
  if (!runId) throw new Error('agentic_run_id_required');
  const filePath = runFilePath(workspaceRoot, runId);
  const existing = readJson(filePath);
  const record = normalizeRunRecord(mergeWorkspaceRunInput(existing, input));
  const before = fs.statSync(path.dirname(filePath), { throwIfNoEntry: false })?.mtimeMs;
  writeWorkspaceJson(filePath, record, 0o600);
  // A failed cache update must never turn a successful run save into a failure.
  try {
    workspaceRunEntries(workspaceRoot, { saved: { filePath, record, before } });
  } catch {
    localIndexes.delete(workspaceRunDir(workspaceRoot));
  }
  return {
    ...record,
    filePath
  };
}

function workspaceRunSummary(run) {
  const events = arrayFromAny(run.events, run.agenticEvents, run.agentic_events);
  const evidence = completionForRun({ ...run, events });
  const command = normalizeAgenticCommandRecord(run);
  // The rail displays an 86-character title after removing any command prefix.
  const preview = value => String(value || '').trim().replace(/\s+/g, ' ').slice(0, 256);
  const prompt = preview(run.prompt || run.task);
  return {
    runId: String(run.runId || run.run_id || '').trim(),
    threadId: String(run.threadId || run.thread_id || '').trim(),
    workspaceId: String(run.workspaceId || run.workspace_id || '').trim(),
    model: String(run.model || '').trim(),
    prompt,
    ...(!prompt ? { rawPrompt: preview(run.rawPrompt || run.raw_prompt), summary: preview(run.finalText || run.final_text || run.summary) } : {}),
    ...(command ? { agenticCommand: { command: command.command, skillNames: command.skillNames } } : {}),
    status: normalizeStatus(run.status, run),
    failedCommandCount: codexCommandResults(events).filter(row => row.status === 'failed').length,
    startedAt: String(run.startedAt || run.started_at || run.createdAt || run.created_at || ''),
    completedAt: String(run.completedAt || run.completed_at || run.updatedAt || run.updated_at || ''),
    updatedAt: String(run.updatedAt || run.updated_at || run.completedAt || run.completed_at || ''),
    ...(evidence ? { completionEvidence: {
      engine: evidence.engine, status: evidence.status, taskStatus: evidence.taskStatus, verified: evidence.verified,
      ...(evidence.goal ? { goal: { status: evidence.goal.status } } : {}),
      ...(evidence.userInput ? { userInput: { kind: evidence.userInput.kind } } : {}),
      ...(evidence.answeredRunId ? { answeredRunId: evidence.answeredRunId } : {})
    } } : {})
  };
}

const INDEX_FILE = 'history-index.json';
const localIndexes = new Map();

function newestFirst(a, b) {
  return b.summary.completedAt.localeCompare(a.summary.completedAt)
    || b.summary.runId.localeCompare(a.summary.runId);
}

function validIndex(value) {
  return value?.version === 1 && Array.isArray(value.entries) && value.entries.every(entry =>
    typeof entry?.name === 'string' && /^[^/\\:]+\.json$/.test(entry.name)
    && typeof entry.summary?.runId === 'string' && typeof entry.summary.completedAt === 'string');
}

function workspaceRunEntries(workspaceRoot, options: any = {}) {
  const dir = workspaceRunDir(workspaceRoot);
  const directory = fs.statSync(dir, { throwIfNoEntry: false });
  if (!directory) return [];
  const indexPath = path.join(workspaceHistoryDir(workspaceRoot), INDEX_FILE);
  const stat = fs.lstatSync(indexPath, { throwIfNoEntry: false });
  const stamp = stat?.isFile() ? [stat.mtimeMs, stat.ctimeMs, stat.size].join(':') : '';
  let indexStamp = stamp;
  const cached = localIndexes.get(dir);
  let index = stamp && cached?.stamp === stamp ? cached.index : null;
  if (!index && stamp) {
    try {
      const saved = readJson(indexPath);
      if (validIndex(saved)) index = saved;
    } catch {
      // A missing or unreadable index is recoverable from the run files.
    }
  }
  // Atomic run replacements change the directory timestamp. Full searches also
  // check individual file metadata to discover edits made outside the app.
  if (!options.useIndex || index?.directoryTime !== directory.mtimeMs) {
    const previous = new Map<string, any>(index?.entries.map(row => [row.name, row]));
    const incremental = options.saved && index && index.directoryTime === options.saved.before;
    const entries = incremental ? index.entries.filter(row => row.name !== path.basename(options.saved.filePath)) : [];
    let changed = !index || index.directoryTime !== directory.mtimeMs;
    const names = incremental ? [path.basename(options.saved.filePath)] : fs.readdirSync(dir, { withFileTypes: true })
      .filter(file => file.isFile() && file.name.endsWith('.json')).map(file => file.name);
    for (const name of names) {
      const filePath = path.join(dir, name);
      const info = fs.statSync(filePath, { throwIfNoEntry: false });
      if (!info) continue;
      const known = previous.get(name);
      const saved = filePath === options.saved?.filePath ? options.saved.record : null;
      if (!saved && known && info.mtimeMs === known.mtimeMs && info.ctimeMs === known.ctimeMs && info.size === known.size) {
        entries.push(known);
        continue;
      }
      changed = true;
      const run = saved || readJson(filePath);
      if (!(run?.runId || run?.run_id)) continue;
      entries.push({ name, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, size: info.size, summary: workspaceRunSummary(run) });
    }
    if (changed || entries.length !== previous.size) {
      index = { version: 1, directoryTime: directory.mtimeMs, entries: entries.sort(newestFirst) };
      try {
        writeWorkspaceJson(indexPath, index, 0o600);
        const written = fs.statSync(indexPath);
        indexStamp = [written.mtimeMs, written.ctimeMs, written.size].join(':');
      } catch {
        indexStamp = '';
      }
    }
  }
  localIndexes.delete(dir);
  if (indexStamp) localIndexes.set(dir, { stamp: indexStamp, index });
  if (localIndexes.size > 10) localIndexes.delete(localIndexes.keys().next().value);
  if (options.saved) return [];
  if (options.summaries) return index.entries;
  return index.entries.map(entry => ({ summary: entry.summary, filePath: path.join(dir, entry.name) }));
}

function matchesWorkspace(run, workspaceId) {
  // The selected folder identifies old records without a workspace ID; copied records retain their explicit owner.
  return !workspaceId || !run.workspaceId || run.workspaceId === workspaceId;
}

function recentConversationPage(entries, limit) {
  // Keep the first prompt and status history of each selected conversation.
  const threads = new Set();
  const runs = [];
  let hasMore = false;
  for (const { summary } of entries) {
    const key = summary.threadId ? 'thread:' + summary.threadId : 'run:' + summary.runId;
    if (threads.size >= limit && !threads.has(key)) {
      hasMore = true;
      continue;
    }
    threads.add(key);
    runs.push(summary);
  }
  return { runs, hasMore };
}

function listWorkspaceAgenticRunPage(workspaceRoot, options: any = {}) {
  const threadId = String(options.threadId || options.thread_id || '').trim();
  const workspaceId = String(options.workspaceId || options.workspace_id || '').trim();
  const entries = workspaceRunEntries(workspaceRoot, {
    useIndex: options.recentConversations || Boolean(threadId),
    summaries: options.recentConversations || options.historyIndex === true
  }).filter(({ summary }) => (!threadId || summary.threadId === threadId)
    && matchesWorkspace(summary, workspaceId));
  if (options.recentConversations) return recentConversationPage(entries, options.limit);
  if (options.historyIndex === true) return { runs: entries.map(entry => entry.summary), hasMore: false };
  const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
  const runs = readWorkspaceRunEntries(entries.slice(0, limit));
  return { runs, hasMore: entries.length > limit };
}

function readWorkspaceRunEntries(entries) {
  return entries.map(entry => {
    if (!fs.lstatSync(entry.filePath, { throwIfNoEntry: false })?.isFile()) return null;
    const row = readJson(entry.filePath);
    if (!row) return null;
    const run = normalizeRunRecord(row);
    return run.runId === entry.summary.runId && run.threadId === entry.summary.threadId
      && run.workspaceId === entry.summary.workspaceId ? run : null;
  }).filter(Boolean);
}

function getWorkspaceAgenticRunContext(workspaceRoot, run) {
  if (!run?.threadId) return [];
  const entries = workspaceRunEntries(workspaceRoot, { useIndex: true }).filter(({ summary }) => summary.threadId === run.threadId
    && summary.runId !== run.runId && matchesWorkspace(summary, run.workspaceId));
  return readWorkspaceRunEntries(entries);
}

function listWorkspaceAgenticRuns(workspaceRoot, options: any = {}) {
  return listWorkspaceAgenticRunPage(workspaceRoot, options).runs;
}

function getWorkspaceAgenticRun(workspaceRoot, runId, options: any = {}) {
  const id = String(runId || '').trim();
  if (!id) return null;
  const threadId = String(options.threadId || options.thread_id || '').trim();
  const workspaceId = String(options.workspaceId || options.workspace_id || '').trim();
  const matches = run => (!threadId || run.threadId === threadId) && matchesWorkspace(run, workspaceId);
  const direct = readJson(runFilePath(workspaceRoot, id));
  if (direct) {
    const record = normalizeRunRecord(direct);
    return matches(record) ? record : null;
  }
  const entry = workspaceRunEntries(workspaceRoot).find(entry => entry.summary.runId === id && matches(entry.summary));
  const row = entry && readJson(entry.filePath);
  const record = row && normalizeRunRecord(row);
  return record && record.runId === id && matches(record) ? record : null;
}

function compactConversationText(text, limit) {
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.55);
  return `${text.slice(0, head).trimEnd()}\n\n[...agentic conversation content truncated...]\n\n${text.slice(head + 80 - limit).trimStart()}`;
}

function buildWorkspaceConversationMessages(runs, currentContent) {
  const messages = [];
  for (const run of [...runs].reverse()) {
    const priorUser = run.messages?.findLast(message => message.role === 'user' && message.content.trim());
    const steering = (run.events || []).filter(event => event.type === 'user_steer').map(event => event.text);
    const prompt = [priorUser?.content || run.prompt, ...steering].filter(Boolean).join('\n\n').trim();
    const answer = String(run.finalText || run.final_text || '').trim();
    if (prompt) messages.push({ role: 'user', content: compactConversationText(prompt, 8000) });
    if (answer) messages.push({ role: 'assistant', content: compactConversationText(answer, 12000) });
  }
  messages.push({ role: 'user', content: currentContent });
  return messages.slice(-24);
}

const sshImports = new Map();
const sshIndexUpdates = new Map();

async function openAgenticWorkspaceHistory(workspace, backend = null, legacyRoot = '') {
  const files = createWorkspaceHistoryFiles(workspace, backend);
  const attachmentsName = runId => `attachments/${safeRunFileName(runId)}`;
  const attachmentStore = {
    async saveAttachments(runId, attachments) {
      await files.ensureGitignore();
      await files.writeJson(attachmentsName(runId), attachments);
    },
    async getAttachments(runId) {
      return await files.readJson(attachmentsName(runId));
    }
  };
  const attachWorkspace = run => run && { ...run, workspaceId: workspace.id,
    ...(run.workspace_id !== undefined ? { workspace_id: workspace.id } : {}) };
  const runName = runId => `runs/${safeRunFileName(runId)}`;
  if (!files.remote) {
    files.localPath('runs');
    return {
      files,
      ...attachmentStore,
      async save(input) {
        files.localPath(runName(input.runId || input.run_id));
        await files.ensureGitignore();
        return attachWorkspace(saveWorkspaceAgenticRun(files.root, input));
      },
      async list(options) {
        const page = listWorkspaceAgenticRunPage(files.root, options);
        return { ...page, runs: page.runs.map(attachWorkspace) };
      },
      async get(runId, options) {
        files.localPath(runName(runId));
        return attachWorkspace(getWorkspaceAgenticRun(files.root, runId, options));
      },
      async context(run) {
        return getWorkspaceAgenticRunContext(files.root, run).map(attachWorkspace);
      }
    };
  }
  const cacheKey = `${workspace.id}:${files.root}`;

  async function save(input, importing = false) {
    const runId = String(input.runId || input.run_id || '').trim();
    if (!runId) throw new Error('agentic_run_id_required');
    const name = runName(runId);
    const existing = await files.readJson(name);
    const run = attachWorkspace(normalizeRunRecord(mergeWorkspaceRunInput(existing, input)));
    await files.ensureGitignore();
    await files.writeJson(name, run);
    if (!importing) {
      const pending = (sshIndexUpdates.get(cacheKey) || Promise.resolve())
        .then(() => remoteRuns('', { name, run })).catch(() => {
          // The next read can rebuild a missing index from the saved runs.
        });
      sshIndexUpdates.set(cacheKey, pending);
      await pending;
      if (sshIndexUpdates.get(cacheKey) === pending) sshIndexUpdates.delete(cacheKey);
    }
    return run;
  }

  async function remoteRuns(threadId = '', saved = null) {
    const [listing, index] = await Promise.all([files.list('runs'), files.readJson(INDEX_FILE).catch(() => null)]);
    const entries = listing.filter(entry => entry.name.endsWith('.json'));
    const previous = new Map<string, any>(validIndex(index) ? index.entries.map(row => [row.name, row]) : []);
    const runs = [];
    let changed = entries.length !== previous.size;
    for (let offset = 0; offset < entries.length; offset += 8) {
      const rows = await Promise.all(entries.slice(offset, offset + 8).map(async entry => {
        const name = 'runs/' + entry.name;
        const known = previous.get(entry.name);
        if (saved?.name !== name && known && known.size === entry.size && known.mtimeMs === entry.mtimeMs) {
          return known;
        }
        changed = true;
        const row = saved?.name === name ? saved.run : await files.readJson(name);
        if (!(row?.runId || row?.run_id)) return null;
        return { name: entry.name, size: entry.size, mtimeMs: entry.mtimeMs, summary: workspaceRunSummary(row) };
      }));
      runs.push(...rows.filter(Boolean));
    }
    const sorted = changed ? runs.sort(newestFirst) : index?.entries || [];
    if (changed) {
      await files.writeJson(INDEX_FILE, { version: 1, entries: sorted }).catch(() => {});
    }
    return sorted.filter(entry => !threadId || entry.summary.threadId === threadId)
      .map(entry => ({ name: 'runs/' + entry.name, summary: entry.summary }));
  }

  async function readRemoteRows(entries) {
    const runs = [];
    for (let index = 0; index < entries.length; index += 8) {
      const rows = await Promise.all(entries.slice(index, index + 8).map(async entry => {
        const row = await files.readJson(entry.name);
        if (!row) return null;
        const run = normalizeRunRecord(row);
        return run.runId === entry.summary.runId && run.threadId === entry.summary.threadId ? attachWorkspace(run) : null;
      }));
      runs.push(...rows.filter(Boolean));
    }
    return runs;
  }

  if (legacyRoot && fs.existsSync(workspaceRunDir(legacyRoot))) {
    const key = `${legacyRoot}:${workspace.root}`;
    let pending = sshImports.get(key);
    if (!pending) {
      pending = (async () => {
        if (await files.readJson('legacy-imported.json')) return;
        for (const entry of workspaceRunEntries(legacyRoot)) {
          const row = readJson(entry.filePath);
          if (row && entry.summary.workspaceId === workspace.id && !await files.readJson(runName(entry.summary.runId))) {
            await save(row, true);
          }
        }
        await files.writeJson('legacy-imported.json', { version: 1 });
      })().catch(error => {
        sshImports.delete(key);
        throw error;
      });
      sshImports.set(key, pending);
    }
    await pending;
  }

  return {
    files,
    ...attachmentStore,
    save,
    async list(options: any = {}) {
      const threadId = String(options.threadId || options.thread_id || '').trim();
      const workspaceId = String(options.workspaceId || options.workspace_id || '').trim();
      const rows = (await remoteRuns(threadId)).filter(entry => matchesWorkspace(entry.summary, workspaceId));
      if (options.recentConversations) {
        const page = recentConversationPage(rows, options.limit);
        return { ...page, runs: page.runs.map(attachWorkspace) };
      }
      if (options.historyIndex === true) return { runs: rows.map(entry => attachWorkspace(entry.summary)), hasMore: false };
      const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
      return { runs: await readRemoteRows(rows.slice(0, limit)), hasMore: rows.length > limit };
    },
    async get(runId, options: any = {}) {
      const row = await files.readJson(runName(runId), options.requireFile === true);
      if (!row) return null;
      const run = normalizeRunRecord(row);
      const threadId = String(options.threadId || options.thread_id || '').trim();
      const workspaceId = String(options.workspaceId || options.workspace_id || '').trim();
      return run.runId === runId && (!threadId || run.threadId === threadId) && matchesWorkspace(run, workspaceId)
        ? attachWorkspace(run) : null;
    },
    async context(run) {
      if (!run?.threadId) return [];
      const rows = await remoteRuns(run.threadId);
      return await readRemoteRows(rows.filter(entry => entry.summary.runId !== run.runId));
    }
  };
}

module.exports = {
  workspaceHistoryDir,
  workspaceRunDir,
  saveWorkspaceAgenticRun,
  workspaceRunSummary,
  listWorkspaceAgenticRunPage,
  getWorkspaceAgenticRunContext,
  listWorkspaceAgenticRuns,
  getWorkspaceAgenticRun,
  openAgenticWorkspaceHistory,
  buildWorkspaceConversationMessages
};
