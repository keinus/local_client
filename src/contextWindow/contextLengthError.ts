function contextLengthErrorText(error) {
  if (!error) return '';
  const parts = [
    error.message,
    error.detail,
    error.text,
    error.body,
    error.payload ? JSON.stringify(error.payload) : ''
  ];
  return parts.map((part) => String(part || '')).filter(Boolean).join('\n');
}

function getContextLengthExceededInfo(error) {
  const text = contextLengthErrorText(error);
  if (!text) return null;
  const matched = /(context[_\s-]?length[_\s-]?exceeded|maximum context length|context (?:length|window|size)|too many tokens|token limit|prompt is too long|exceed_context_size_error|request\s*\(\s*\d[\d,]*\s*tokens?\s*\)\s*exceeds)/i.test(text);
  if (!matched) return null;
  const requestedMatch = text.match(/request\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i);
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
