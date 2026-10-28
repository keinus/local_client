const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureAgenticHome, assertInsideAgenticHome } = require('./privateHome');

function byteLength(value) {
  return Buffer.byteLength(String(value || ''), 'utf8');
}

const LIVE_OUTPUT_TRUNCATION_MARKER = '\n[Output truncated while process was running]\n';

function utf8Prefix(value, maxBytes) {
  const buffer = Buffer.from(String(value || ''), 'utf8');
  if (buffer.length <= maxBytes) return buffer.toString('utf8');
  let end = Math.max(0, Math.min(buffer.length, Math.floor(maxBytes)));
  while (end > 0 && end < buffer.length && (buffer[end] & 0xc0) === 0x80) end -= 1;
  return buffer.subarray(0, end).toString('utf8');
}

function utf8Suffix(value, maxBytes) {
  const buffer = Buffer.from(String(value || ''), 'utf8');
  if (buffer.length <= maxBytes) return buffer.toString('utf8');
  let start = Math.max(0, buffer.length - Math.max(0, Math.floor(maxBytes)));
  while (start < buffer.length && (buffer[start] & 0xc0) === 0x80) start += 1;
  return buffer.subarray(start).toString('utf8');
}

function appendBoundedText(current, chunk, maxBytes = 100000) {
  const limit = Math.max(256, Math.floor(Number(maxBytes) || 100000));
  const currentText = String(current || '');
  const wasTruncated = currentText.includes(LIVE_OUTPUT_TRUNCATION_MARKER);
  const previous = currentText.replaceAll(LIVE_OUTPUT_TRUNCATION_MARKER, '');
  const next = `${previous}${String(chunk || '')}`;
  if (!wasTruncated && byteLength(next) <= limit) return next;
  const markerBytes = byteLength(LIVE_OUTPUT_TRUNCATION_MARKER);
  const contentBytes = Math.max(0, limit - markerBytes);
  const headBytes = Math.floor(contentBytes * 0.25);
  const tailBytes = contentBytes - headBytes;
  return `${utf8Prefix(next, headBytes)}${LIVE_OUTPUT_TRUNCATION_MARKER}${utf8Suffix(next, tailBytes)}`;
}

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function normalizeLimits(input: any = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  return {
    maxBytes: clampInt(raw.maxBytes || raw.max_bytes, 100000, 1000, 10 * 1024 * 1024),
    maxLines: clampInt(raw.maxLines || raw.max_lines, 2000, 10, 100000),
    maxLineLength: clampInt(raw.maxLineLength || raw.max_line_length, 4000, 100, 100000),
    persistOverBytes: clampInt(raw.persistOverBytes || raw.persist_over_bytes, 60000, 1000, 10 * 1024 * 1024),
    turnBudgetBytes: clampInt(raw.turnBudgetBytes || raw.turn_budget_bytes, 200000, 10000, 20 * 1024 * 1024)
  };
}

function truncateLine(line, maxLineLength) {
  const text = String(line || '');
  if (text.length <= maxLineLength) return text;
  return `${text.slice(0, Math.max(1, maxLineLength - 30))}... [line truncated]`;
}

function limitText(value, limitsInput: any = {}) {
  const limits = normalizeLimits(limitsInput);
  const lines = String(value || '').split(/\r?\n/);
  const lineLimited = lines.slice(0, limits.maxLines).map((line) => truncateLine(line, limits.maxLineLength));
  let text = lineLimited.join('\n');
  if (lines.length > limits.maxLines) text += `\n[Output truncated: ${lines.length - limits.maxLines} more lines]`;
  if (byteLength(text) > limits.maxBytes) {
    let bytes = 0;
    let cut = '';
    for (const char of text) {
      const nextBytes = Buffer.byteLength(char, 'utf8');
      if (bytes + nextBytes > limits.maxBytes) break;
      cut += char;
      bytes += nextBytes;
    }
    text = `${cut}\n[Output truncated: exceeded ${limits.maxBytes} bytes]`;
  }
  return text;
}

function resultPath(dataRoot, id) {
  return assertInsideAgenticHome(dataRoot, path.join(ensureAgenticHome(dataRoot).toolResultsDir, `${id}.txt`));
}

function serializeOutput(output) {
  if (typeof output === 'string') return output;
  const serialized = JSON.stringify(output, null, 2);
  return serialized == null ? String(output ?? '') : serialized;
}

function persistTextResult(dataRoot, text, meta: any = {}) {
  const id = `result_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
  const filePath = resultPath(dataRoot, id);
  const header = [
    `# Agentic Tool Result ${id}`,
    `tool: ${String(meta.tool || '')}`,
    `created_at: ${new Date().toISOString()}`,
    ''
  ].join('\n');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${header}${String(text || '')}`, 'utf8');
  return {
    id,
    path: path.relative(ensureAgenticHome(dataRoot).root, filePath).replaceAll('\\', '/'),
    absolutePath: filePath,
    bytes: byteLength(text)
  };
}

// These tools bound/page their results. Replacing a page with a preview loses
// read coverage, continuation metadata, or evidence-check outcomes.
const PERSIST_EXEMPT_TOOLS = new Set(['read_file', 'read_source', 'read_tool_result', 'session_read', 'skill_view', 'wiki_get_doc', 'wiki_list_docs', 'rag_check_evidence']);

function shouldPersistToolResult(toolName, output, limitsInput: any = {}, force = false) {
  if (PERSIST_EXEMPT_TOOLS.has(String(toolName || ''))) return false;
  if (output && typeof output === 'object' && output.storedToolResult === true) return false;
  if (force) return true;
  const limits = normalizeLimits(limitsInput);
  return byteLength(serializeOutput(output)) > limits.persistOverBytes;
}

function buildPersistedToolResult(dataRoot, toolName, output, limitsInput: any = {}) {
  const limits = normalizeLimits(limitsInput);
  const serialized = serializeOutput(output);
  const stored = persistTextResult(dataRoot, serialized, { tool: toolName });
  return {
    resultDigest: require('./runtime/executionEvidence').resultDigest(toolName, output),
    ...(output?.executionEvidence ? { executionEvidence: output.executionEvidence } : {}),
    ...(['delegate', 'delegate_task'].includes(toolName) && output?.childUsage ? { childUsage: output.childUsage } : {}),
    ok: output?.ok !== false,
    ...(output?.errorDetails ? { errorDetails: output.errorDetails } : {}),
    storedToolResult: true,
    tool: toolName,
    resultId: stored.id,
    resultPath: stored.path,
    bytes: stored.bytes,
    preview: limitText(serialized, {
      ...limits,
      maxBytes: Math.min(8000, limits.maxBytes),
      maxLines: Math.min(120, limits.maxLines)
    }),
    hint: `Use read_tool_result with resultId="${stored.id}", offset, and limit if the persisted result is needed.`
  };
}

function maybePersistToolResult(dataRoot, toolName, output, limitsInput: any = {}) {
  if (!dataRoot) return output;
  if (!shouldPersistToolResult(toolName, output, limitsInput)) return output;
  return buildPersistedToolResult(dataRoot, toolName, output, limitsInput);
}

function enforceToolResultTurnBudget(dataRoot, results, limitsInput: any = {}) {
  if (!dataRoot || !Array.isArray(results) || !results.length) return results;
  const limits = normalizeLimits(limitsInput);
  let totalBytes = results.reduce((sum, row) => sum + byteLength(serializeOutput(row?.output ?? row?.error)), 0);
  if (totalBytes <= limits.turnBudgetBytes) return results;
  const candidates = results
    .map((row, index) => ({
      row,
      index,
      bytes: byteLength(serializeOutput(row?.output ?? row?.error))
    }))
    .filter((item) => item.row?.output != null && shouldPersistToolResult(item.row.name, item.row.output, limits, true))
    .sort((a, b) => b.bytes - a.bytes);
  for (const item of candidates) {
    if (totalBytes <= limits.turnBudgetBytes) break;
    const before = item.bytes;
    item.row.output = buildPersistedToolResult(dataRoot, item.row.name, item.row.output, limits);
    totalBytes = totalBytes - before + byteLength(serializeOutput(item.row.output));
  }
  return results;
}

function readPersistedToolResult(dataRoot, input: any = {}) {
  if (!dataRoot) throw new Error('agentic_data_root_required');
  const id = String(input.resultId || input.result_id || input.id || '').trim();
  if (!/^result_[0-9]+_[a-f0-9]+$/.test(id)) throw new Error('invalid_tool_result_id');
  const filePath = resultPath(dataRoot, id);
  if (!fs.existsSync(filePath)) throw new Error(`tool_result_not_found:${id}`);
  const text = fs.readFileSync(filePath, 'utf8');
  const lines = text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const offset = clampInt(input.offset, 1, 1, Math.max(1, lines.length));
  const limit = clampInt(input.limit, 500, 1, 2000);
  const start = offset - 1;
  const page = lines.slice(start, start + limit);
  const truncated = start + limit < lines.length;
  return {
    ok: true,
    resultId: id,
    offset,
    limit,
    totalLines: lines.length,
    sizeBytes: byteLength(text),
    content: page.map((line, index) => `${offset + index}|${line}`).join('\n'),
    truncated,
    nextOffset: truncated ? offset + page.length : null
  };
}

module.exports = {
  normalizeLimits,
  limitText,
  byteLength,
  appendBoundedText,
  enforceToolResultTurnBudget,
  maybePersistToolResult,
  persistTextResult,
  readPersistedToolResult,
  shouldPersistToolResult
};
