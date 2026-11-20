function compactConversationText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function appendReadableTextChunk(previous, chunk) {
  const before = String(previous || '');
  const next = String(chunk || '');
  if (!before || !next) return `${before}${next}`;
  if (/\s$/.test(before) || /^\s/.test(next)) return `${before}${next}`;
  const last = before.slice(-1);
  const first = next[0];
  if (/[,.;:!?)}\]%]/.test(first)) return `${before}${next}`;
  if (/[(\[{]$/.test(last)) return `${before}${next}`;
  if (/[A-Za-z0-9_]$/.test(last) && /^[A-Za-z0-9_]/.test(first)) return `${before}${next}`;
  return `${before} ${next}`;
}

function appendAgenticReasoningChunk(previous, chunk) {
  return String(previous || '') + String(chunk || '');
}

function normalizeAgenticAssistantDisplayText(text, options: any = {}) {
  const raw = String(text || '');
  if (!raw) return '';
  const stream = options.streamState || {};
  const input = stream.endedWithCr && raw.startsWith('\n') ? raw.slice(1) : raw;
  stream.endedWithCr = raw.endsWith('\r');
  const maxNewlines = Math.max(0, Number(options.maxTrailingNewlines ?? 2) || 0);
  let display = '';
  for (const line of input.replace(/\r\n?/g, '\n').split(/(?<=\n)/)) {
    const newline = line.endsWith('\n');
    const body = newline ? line.slice(0, -1) : line;
    if (/[^ \t]/.test(body)) {
      // Once more text arrives the withheld whitespace is inside the answer.
      display += (stream.pending || '') + body;
      stream.pending = '';
      stream.started = true;
      stream.trailingNewlines = 0;
    } else if (stream.started && stream.trailingNewlines < maxNewlines) {
      display += body;
    } else {
      stream.pending = (stream.pending || '') + body;
    }
    if (!newline) continue;
    if (!stream.started) stream.pending = '';
    else if (stream.trailingNewlines < maxNewlines) {
      display += '\n';
      stream.trailingNewlines++;
    } else {
      stream.pending += '\n';
    }
  }
  if (options.streamState) return display;
  if (!raw.trim()) return '';
  const trailing = display.match(/[ \t]*(?:\n[ \t]*)+$/);
  if (trailing) return display.slice(0, -trailing[0].length) + trailing[0].replace(/[ \t]/g, '');
  return options.preserveTrailingInlineSpace && !/[\r\n][ \t]*$/.test(raw) ? display : display.replace(/[ \t]+$/, '');
}

function clipConversationText(text, maxChars) {
  const normalized = compactConversationText(text);
  const safeMax = Math.max(1, Number(maxChars || 0));
  if (!normalized || normalized.length <= safeMax) return normalized;
  if (safeMax <= 1) return normalized.slice(0, safeMax);
  return `${normalized.slice(0, safeMax - 1).trimEnd()}…`;
}

module.exports = {
  compactConversationText,
  appendReadableTextChunk,
  appendAgenticReasoningChunk,
  normalizeAgenticAssistantDisplayText,
  clipConversationText
};
