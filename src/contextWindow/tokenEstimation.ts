const { DEFAULT_TOKEN_LIMIT, tokenLimit } = require('./tokenLimits');

const DEFAULT_IMAGE_TOKEN_ESTIMATE = 1600;
const TOKEN_TO_CHAR_RATIO = 4;

function estimateTextTokens(text) {
  const value = String(text || '');
  if (!value) return 0;
  let ascii = 0;
  let cjk = 0;
  let other = 0;
  for (const char of value) {
    const code = char.codePointAt(0) || 0;
    if (/\s/.test(char)) {
      ascii += 0.25;
    } else if (
      (code >= 0x1100 && code <= 0x11ff) ||
      (code >= 0x3130 && code <= 0x318f) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0x3400 && code <= 0x9fff)
    ) {
      cjk += 1;
    } else if (code < 0x80) {
      ascii += 1;
    } else {
      other += 1;
    }
  }
  return Math.ceil((ascii / TOKEN_TO_CHAR_RATIO) + (cjk / 1.7) + (other / 2));
}

function sanitizedMime(value) {
  return String(value || 'application/octet-stream')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[[\]]/g, '')
    .trim()
    .slice(0, 128) || 'application/octet-stream';
}

function estimateContentPartChars(part: any = {}, imageTokenEstimate = DEFAULT_IMAGE_TOKEN_ESTIMATE) {
  if (!part || typeof part !== 'object') return String(part || '').length;
  if (typeof part.text === 'string') return part.text.length;
  if (typeof part.content === 'string') return part.content.length;
  if (part.type === 'text' && typeof part.text === 'string') return part.text.length;
  if (part.type === 'image_url' || part.image_url || part.inlineData || part.fileData) {
    return imageTokenEstimate * TOKEN_TO_CHAR_RATIO;
  }
  if (part.functionResponse || part.function_response) {
    const response = part.functionResponse || part.function_response || {};
    const output = response.response?.output ?? response.output ?? '';
    let total = typeof output === 'string' ? output.length : JSON.stringify(output || {}).length;
    const nested = Array.isArray(response.parts) ? response.parts : [];
    for (const inner of nested) total += estimateContentPartChars(inner, imageTokenEstimate);
    return total + 64;
  }
  if (part.mime_type || part.mimeType) {
    return `[document: ${sanitizedMime(part.mime_type || part.mimeType)}]`.length;
  }
  return JSON.stringify(part || {}).length;
}

function estimateContentChars(content, imageTokenEstimate = DEFAULT_IMAGE_TOKEN_ESTIMATE) {
  if (typeof content === 'string') return content.length;
  if (Array.isArray(content)) {
    return content.reduce((sum, part) => sum + estimateContentPartChars(part, imageTokenEstimate), 0);
  }
  if (content && typeof content === 'object') return JSON.stringify(content).length;
  return 0;
}

function estimateContentTokens(content, imageTokenEstimate = DEFAULT_IMAGE_TOKEN_ESTIMATE) {
  if (typeof content === 'string') return estimateTextTokens(content);
  if (Array.isArray(content)) {
    return content.reduce((sum, part) => {
      if (part && typeof part === 'object') {
        if (typeof part.text === 'string') return sum + estimateTextTokens(part.text);
        if (typeof part.content === 'string') return sum + estimateTextTokens(part.content);
        if (part.type === 'image_url' || part.image_url || part.inlineData || part.fileData) {
          return sum + imageTokenEstimate;
        }
      }
      return sum + estimateTextTokens(JSON.stringify(part || {}));
    }, 0);
  }
  if (content && typeof content === 'object') return estimateTextTokens(JSON.stringify(content));
  return 0;
}

function estimateMessageTokens(message: any = {}, options: any = {}) {
  const imageTokenEstimate = Number(options.imageTokenEstimate || DEFAULT_IMAGE_TOKEN_ESTIMATE);
  let tokens = 4;
  if (message.role) tokens += 2;
  if (message.name) tokens += 2;
  tokens += estimateContentTokens(message.content ?? '', imageTokenEstimate);
  if (Array.isArray(message.tool_calls)) {
    for (const call of message.tool_calls) {
      tokens += Math.ceil(JSON.stringify(call || {}).length / TOKEN_TO_CHAR_RATIO) + 8;
    }
  }
  if (message.tool_call_id) tokens += Math.ceil(String(message.tool_call_id || '').length / TOKEN_TO_CHAR_RATIO) + 2;
  if (message.reasoning || message.reasoning_content) {
    tokens += estimateTextTokens(message.reasoning || message.reasoning_content);
  }
  return tokens;
}

function estimateChatMessagesTokens(messages, options: any = {}) {
  const rows = Array.isArray(messages) ? messages : [];
  return rows.reduce((sum, message) => sum + estimateMessageTokens(message, options), 8);
}

function estimateToolSpecTokens(tools) {
  if (!Array.isArray(tools) || !tools.length) return 0;
  return Math.ceil(JSON.stringify(tools).length / TOKEN_TO_CHAR_RATIO) + 8;
}

function estimateChatBodyTokens(body: any = {}, options: any = {}) {
  let total = estimateChatMessagesTokens(body.messages, options);
  total += estimateToolSpecTokens(body.tools);
  const extra: any = { ...(body || {}) };
  delete extra.messages;
  delete extra.tools;
  if (Object.keys(extra).length) total += Math.ceil(JSON.stringify(extra).length / TOKEN_TO_CHAR_RATIO);
  return total;
}

function resolveContextWindowTokens({ model, modelProfile, fallback = DEFAULT_TOKEN_LIMIT }: any = {}) {
  const resolved = Number(
    modelProfile?.limit?.context ||
      modelProfile?.contextWindow ||
      modelProfile?.context_window ||
      tokenLimit(model || modelProfile?.id || modelProfile?.rawId || '', 'input') ||
      fallback
  );
  return Number.isFinite(resolved) && resolved > 0 ? Math.floor(resolved) : Math.max(1, Math.floor(Number(fallback || DEFAULT_TOKEN_LIMIT)));
}

function resolveOutputTokenLimit({ model, modelProfile, fallback = 32_000 }: any = {}) {
  const resolved = Number(
    modelProfile?.limit?.output ||
      modelProfile?.maxOutputTokens ||
      tokenLimit(model || modelProfile?.id || modelProfile?.rawId || '', 'output') ||
      fallback
  );
  return Number.isFinite(resolved) && resolved > 0 ? Math.floor(resolved) : Math.max(1, Math.floor(Number(fallback || 32_000)));
}

module.exports = {
  DEFAULT_IMAGE_TOKEN_ESTIMATE,
  TOKEN_TO_CHAR_RATIO,
  estimateChatBodyTokens,
  estimateChatMessagesTokens,
  estimateContentChars,
  estimateContentPartChars,
  estimateContentTokens,
  estimateMessageTokens,
  estimateTextTokens,
  resolveContextWindowTokens,
  resolveOutputTokenLimit
};
