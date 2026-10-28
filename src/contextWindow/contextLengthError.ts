const MAX_ERROR_DEPTH = 4;

const TIMEOUT_PATTERNS = [
  /\bcontext deadline exceeded\b/i,
  /\bdeadline exceeded\b/i,
  /\b(?:request|connection|read|context)\s+timed out\b/i,
  /\b(?:request|connection|read|context)\s+timeout\b/i
];

const CONTEXT_LENGTH_PATTERNS = [
  /\bupstream[_\s-]?input[_\s-]?too[_\s-]?large\b/i,
  /\bcontext[_\s-]?length[_\s-]?exceeded\b/i,
  /\bexceed[_\s-]?context[_\s-]?size[_\s-]?error\b/i,
  /\bmaximum context length\b/i,
  /\bavailable context size\b/i,
  /\bcontext\s+(?:length|window|size)\s+(?:(?:is|was|has been)\s+)?exceed(?:s|ed|ing)?\b/i,
  /\bprompt\s+(?:is\s+)?too long\b/i,
  /\binput\s+(?:token\s+)?(?:count\s+|length\s+)?(?:is\s+)?too long\b/i,
  /\brange of input length should be\b/i,
  /\btoo many tokens\b/i,
  /\btokens?\s*>\s*[\d,]+\s*(?:maximum|max|limit)\b/i,
  /\brequest\s*\(\s*\d[\d,]*\s*tokens?\s*\)\s*exceeds\b/i,
  /\b(?:input|prompt|messages?|context)\b[^\n]{0,120}\btokens?\b[^\n]{0,120}\bexceed(?:s|ed|ing)?\b/i,
  /\brequest body\b[\s\S]{0,80}\bexceeds?\b[\s\S]{0,80}\b(?:hard cap|bytes)\b/i,
  /\binput hard cap\b/i
];

function tryParseJson(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  const direct = text.startsWith('{') || text.startsWith('[');
  const start = direct ? 0 : text.indexOf('{');
  const end = direct ? text.length : text.lastIndexOf('}') + 1;
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end));
  } catch {
    return null;
  }
}

function collectErrorFragments(value, seen = new Set(), depth = 0) {
  if (value == null || depth > MAX_ERROR_DEPTH) return [];
  if (typeof value === 'string') {
    const parsed = tryParseJson(value);
    return parsed == null
      ? [value]
      : [value, ...collectErrorFragments(parsed, seen, depth + 1)];
  }
  if (typeof value === 'number' || typeof value === 'boolean') return [String(value)];
  if (typeof value !== 'object' || seen.has(value)) return [];
  seen.add(value);

  const fragments = [];
  if (value instanceof Error) {
    fragments.push(String(value.name || ''));
    fragments.push(String(value.message || ''));
    fragments.push(...collectErrorFragments(value.cause, seen, depth + 1));
  }
  let values = [];
  try {
    values = Object.values(value);
  } catch {
    values = [];
  }
  for (const nested of values) {
    fragments.push(...collectErrorFragments(nested, seen, depth + 1));
  }
  return fragments;
}

function contextLengthErrorFragments(error) {
  const unique = [];
  const seen = new Set();
  for (const fragment of collectErrorFragments(error)) {
    const text = String(fragment || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    unique.push(text);
  }
  return unique;
}

function contextLengthErrorText(error) {
  return contextLengthErrorFragments(error).join('\n');
}

function getContextLengthExceededInfo(error) {
  const fragments = contextLengthErrorFragments(error);
  const text = fragments.join('\n');
  if (!text) return null;
  const timedOut = TIMEOUT_PATTERNS.some((pattern) => pattern.test(text));
  const matched = !timedOut && fragments.some((fragment) =>
    CONTEXT_LENGTH_PATTERNS.some((pattern) => pattern.test(fragment))
  );
  if (!matched) return null;
  const requestedMatch =
    text.match(/request\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i) ||
    text.match(/(?:resulted in|requested|used)\s*([0-9][0-9,]*)\s*tokens?/i);
  const availableMatch =
    text.match(/available\s+context\s+size\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i) ||
    text.match(/(?:context\s+(?:size|window|length)|token\s+limit|max(?:imum)? context length)[^0-9]{0,80}([0-9][0-9,]*)\s*tokens?/i) ||
    text.match(/"n_ctx"\s*:\s*([0-9][0-9,]*)/i);
  const requestedTokens = requestedMatch ? Number(requestedMatch[1].replace(/,/g, '')) : 0;
  const availableContextTokens = availableMatch ? Number(availableMatch[1].replace(/,/g, '')) : 0;
  return {
    message: text.slice(0, 1000),
    requestedTokens: Number.isFinite(requestedTokens) && requestedTokens > 0 ? Math.floor(requestedTokens) : 0,
    availableContextTokens: Number.isFinite(availableContextTokens) && availableContextTokens > 0 ? Math.floor(availableContextTokens) : 0
  };
}

function isContextLengthExceeded(error) {
  return Boolean(getContextLengthExceededInfo(error));
}

module.exports = {
  contextLengthErrorText,
  getContextLengthExceededInfo,
  isContextLengthExceeded
};
