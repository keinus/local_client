const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureAgenticHome, assertInsideAgenticHome } = require('./privateHome');

function byteLength(value) {
  return Buffer.byteLength(String(value || ''), 'utf8');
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
    persistOverBytes: clampInt(raw.persistOverBytes || raw.persist_over_bytes, 60000, 1000, 10 * 1024 * 1024)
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

function maybePersistToolResult(dataRoot, toolName, output, limitsInput: any = {}) {
  if (!dataRoot) return output;
  const limits = normalizeLimits(limitsInput);
  const serialized = typeof output === 'string' ? output : JSON.stringify(output, null, 2);
  if (byteLength(serialized) <= limits.persistOverBytes) return output;
  const stored = persistTextResult(dataRoot, serialized, { tool: toolName });
  return {
    ok: true,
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
    hint: `Use read_file on .agentic/${stored.path} with offset and limit if the persisted result is needed.`
  };
}

module.exports = {
  normalizeLimits,
  limitText,
  maybePersistToolResult,
  persistTextResult
};
