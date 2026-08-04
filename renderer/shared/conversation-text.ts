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
  const before = String(previous || '');
  const next = String(chunk || '');
  if (!before || !next) return `${before}${next}`;
  if (/\s$/.test(before) || /^\s/.test(next)) return `${before}${next}`;
  const last = before.slice(-1);
  const first = next[0];
  if (/[,.;:!?)}\]%]/.test(first)) return `${before}${next}`;
  if (/[(\[{]$/.test(last)) return `${before}${next}`;
  if (/[A-Za-z0-9_]$/.test(last) && /^[A-Za-z0-9_]/.test(first)) return `${before}${next}`;
  if (/[\u3131-\uD79D]$/.test(last) && /^[\u3131-\uD79D]/.test(first)) return `${before}${next}`;
  if (/`$/.test(last) || /^`/.test(first)) return `${before} ${next}`;
  if ((/[\u3131-\uD79D]$/.test(last) && /^[A-Za-z0-9_]/.test(first)) || (/[A-Za-z0-9_]$/.test(last) && /^[\u3131-\uD79D]/.test(first))) {
    return `${before} ${next}`;
  }
  return appendReadableTextChunk(before, next);
}

function normalizeAgenticAssistantDisplayText(text, options: any = {}) {
  const raw = String(text || '').replace(/\r\n?/g, '\n');
  if (!raw.trim()) return '';
  let display = raw.replace(/^(?:[ \t]*\n)+/, '');
  const trailingMatch = display.match(/[ \t]*(?:\n[ \t]*)+$/);
  if (trailingMatch) {
    const trailing = trailingMatch[0];
    const newlineCount = (trailing.match(/\n/g) || []).length;
    const maxTrailingNewlines = Math.max(0, Number(options.maxTrailingNewlines ?? 2) || 0);
    const keep = Math.min(newlineCount, maxTrailingNewlines);
    display = `${display.slice(0, display.length - trailing.length).replace(/[ \t]+$/, '')}${'\n'.repeat(keep)}`;
  }
  if (options.preserveTrailingInlineSpace !== true) {
    display = display.replace(/[ \t]+$/, '');
  }
  return display;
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
