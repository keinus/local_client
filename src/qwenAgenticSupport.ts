const QWEN_AGENTIC_CONTEXT_TOKENS = 1000000;
const QWEN_AGENTIC_OUTPUT_TOKENS = 65536;
const QWEN_DUPLICATE_ID_SUFFIX = '__qwen_dup_';
const QWEN_GENERATED_ID_PREFIX = 'call_qwen_';
const CUMULATIVE_DETECTION_WINDOW_BYTES = 8192;
const CUMULATIVE_DELTA_EXACT_REPEAT_MIN_LENGTH = 64;

function lowerId(value) {
  return String(value || '').trim().toLowerCase();
}

function isQwenAgenticModelId(modelId) {
  const id = lowerId(modelId);
  if (!id) return false;
  if (id === 'coder-model' || id.endsWith('/coder-model')) return true;
  return /qwen3[._-][568](?=$|[^0-9])/.test(id);
}

function isQwenToolCallModelId(modelId) {
  const id = lowerId(modelId);
  if (!id) return false;
  return id === 'coder-model' || id.endsWith('/coder-model') || id.includes('qwen');
}

function isQwenAgenticProfile(profile: any = {}) {
  const value = profile && typeof profile === 'object' ? profile : {};
  return value?.capabilities?.qwenAgentic === true ||
    isQwenAgenticModelId(value.id || value.rawId || value.model);
}

function isQwenToolCallProfile(profile: any = {}) {
  const value = profile && typeof profile === 'object' ? profile : {};
  return isQwenAgenticProfile(value) ||
    lowerId(value.family) === 'qwen' ||
    isQwenToolCallModelId(value.id || value.rawId || value.model);
}

function qwenToolCallStyle(profileOrModel: any = {}) {
  if (['qwen-coder', 'qwen-json'].includes(profileOrModel?.qwen?.toolTextFormat)) return profileOrModel.qwen.toolTextFormat;
  const value = profileOrModel && typeof profileOrModel === 'object'
    ? profileOrModel.id || profileOrModel.rawId || profileOrModel.model
    : profileOrModel;
  const id = lowerId(value);
  const coder = isQwenAgenticModelId(id) || /qwen[^-]*-coder/i.test(id);
  return coder ? 'qwen-coder' : 'qwen-json';
}

function decodeXmlEntities(value) {
  return String(value || '')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function encodeXmlText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function stringifyQwenToolResult(value) {
  return String(JSON.stringify(value == null ? null : value))
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e');
}

function qwenParameterValue(value) {
  const text = decodeXmlEntities(String(value || '')).replace(/^\s*\r?\n|\r?\n\s*$/g, '').trim();
  if (!text) return '';
  if (/^(?:true|false|null)$/i.test(text)) return JSON.parse(text.toLowerCase());
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text)) {
    const numberValue = Number(text);
    if (Number.isFinite(numberValue)) return numberValue;
  }
  if (/^[{[]/.test(text) || /^"/.test(text)) {
    const parsed = parseJsonSafe(text, undefined);
    if (parsed !== undefined) return parsed;
  }
  return text;
}

function qwenTextToolCall(name, args, index) {
  const id = `call_qwen_text_${Date.now()}_${index + 1}`;
  const safeArgs = args === undefined ? {} : args;
  return {
    id,
    name: String(name || '').trim(),
    arguments: safeArgs,
    raw: {
      id,
      type: 'function',
      function: {
        name: String(name || '').trim(),
        arguments: JSON.stringify(safeArgs)
      }
    },
    fallback: true,
    qwenText: true
  };
}

function parseQwenToolCallContent(content, options: any = {}) {
  const text = String(content || '');
  const calls = [];
  const errors = [];
  const blockPattern = /<tool_call\b[^>]*>([\s\S]*?)<\/tool_call\s*>/gi;
  let match;
  while ((match = blockPattern.exec(text)) != null) {
    const body = String(match[1] || '').trim().replace(/^```(?:xml|json)?\s*|\s*```$/gi, '').trim();
    if (!body) {
      errors.push('empty_qwen_tool_call');
      continue;
    }
    if (body.startsWith('{')) {
      const parsed = parseJsonSafe(body, null);
      const name = String(parsed?.name || parsed?.tool || parsed?.function || '').trim();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !name) {
        errors.push('invalid_qwen_json_tool_call');
        continue;
      }
      const args = Object.prototype.hasOwnProperty.call(parsed, 'arguments') ? parsed.arguments
        : Object.prototype.hasOwnProperty.call(parsed, 'args') ? parsed.args
          : Object.prototype.hasOwnProperty.call(parsed, 'input') ? parsed.input : {};
      calls.push(qwenTextToolCall(name, args, calls.length));
      continue;
    }
    const functionPattern = /<function\s*=\s*([^>\s]+)\s*>([\s\S]*?)<\/function\s*>/gi;
    let functionMatch;
    let foundFunction = false;
    while ((functionMatch = functionPattern.exec(body)) != null) {
      foundFunction = true;
      const name = decodeXmlEntities(functionMatch[1]).trim();
      const args = {};
      const parameterPattern = /<parameter\s*=\s*([^>\s]+)\s*>([\s\S]*?)<\/parameter\s*>/gi;
      let parameterMatch;
      while ((parameterMatch = parameterPattern.exec(functionMatch[2])) != null) {
        const parameterName = decodeXmlEntities(parameterMatch[1]).trim();
        if (parameterName) {
          if (Object.prototype.hasOwnProperty.call(args, parameterName)) errors.push(`duplicate_qwen_parameter:${parameterName}`);
          const spec = options.tools?.find((tool) => tool.function?.name === name)?.function?.parameters;
          const rawText = decodeXmlEntities(parameterMatch[2]).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
          const value = options.tools
            ? require('./agentic/toolSchemaValidation').decodeToolTextValue(rawText, spec?.properties?.[parameterName] || {}, spec || {})
            : qwenParameterValue(parameterMatch[2]);
          Object.defineProperty(args, parameterName, { value, enumerable: true, writable: true, configurable: true });
        }
      }
      if (functionMatch[2].replace(parameterPattern, '').trim()) errors.push('invalid_qwen_parameter_content');
      if (!name) errors.push('missing_qwen_function_name');
      else calls.push(qwenTextToolCall(name, args, calls.length));
    }
    if (!foundFunction) errors.push('invalid_qwen_function_tool_call');
    else if (body.replace(functionPattern, '').trim()) errors.push('invalid_qwen_function_content');
  }
  const remaining = text.replace(/<tool_call\b[^>]*>[\s\S]*?<\/tool_call\s*>/gi, '');
  if (/<tool_call\b/i.test(remaining)) {
    errors.push('truncated_qwen_tool_call');
  }
  const executable = !options.executableOnly || (!remaining.trim() && !/```/.test(text) && !errors.length);
  return { calls: executable ? calls : [], errors, content: executable && calls.length ? remaining.trim() : text.trim() };
}

function qwenArgumentText(value) {
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function formatQwenToolCalls(calls, style = 'qwen-coder') {
  return (Array.isArray(calls) ? calls : []).map((call) => {
    const name = String(call?.name || call?.function?.name || '').trim();
    const args = call?.arguments && typeof call.arguments === 'object' && !Array.isArray(call.arguments)
      ? call.arguments
      : parseJsonSafe(call?.function?.arguments, {}) || {};
    if (style === 'qwen-json') {
      return `<tool_call>\n${JSON.stringify({ name, arguments: args })}\n</tool_call>`;
    }
    const parameters = Object.entries(args).map(([key, value]) => [
      `<parameter=${key}>`,
      encodeXmlText(qwenArgumentText(value)),
      '</parameter>'
    ].join('\n')).join('\n');
    return [
      '<tool_call>',
      `<function=${name}>`,
      parameters,
      '</function>',
      '</tool_call>'
    ].filter(Boolean).join('\n');
  }).join('\n');
}

function createStreamingTextDeltaState() {
  return {
    emittedText: '',
    emittedLength: 0,
    cumulativeMode: false
  };
}

function normalizeStreamingTextDelta(rawDelta, state) {
  const text = String(rawDelta || '');
  if (!text) return '';

  if (!state.emittedText.length) {
    state.emittedText = text;
    state.emittedLength = text.length;
    return text;
  }

  if (state.cumulativeMode) {
    if (text.startsWith(state.emittedText)) {
      const suffix = text.slice(state.emittedText.length);
      state.emittedText = text;
      state.emittedLength = text.length;
      return suffix;
    }
    if (state.emittedText.startsWith(text)) return '';
    state.cumulativeMode = false;
    state.emittedText = text;
    state.emittedLength += text.length;
    return text;
  }

  if (text.length > state.emittedText.length && text.startsWith(state.emittedText)) {
    const baselineLen = state.emittedText.length;
    const baselineFrozenAtCap =
      baselineLen >= CUMULATIVE_DETECTION_WINDOW_BYTES &&
      state.emittedLength > baselineLen;
    const sliceFrom = baselineFrozenAtCap ? state.emittedLength : baselineLen;
    if (text.length > sliceFrom) {
      const suffix = text.slice(sliceFrom);
      state.emittedText = text;
      state.emittedLength = text.length;
      state.cumulativeMode = true;
      return suffix;
    }
  }

  if (text === state.emittedText) {
    if (text.length >= CUMULATIVE_DELTA_EXACT_REPEAT_MIN_LENGTH) {
      state.cumulativeMode = true;
      return '';
    }
    state.emittedLength += text.length;
    return text;
  }

  if (state.emittedText.length < CUMULATIVE_DETECTION_WINDOW_BYTES) {
    state.emittedText += text;
  }
  state.emittedLength += text.length;
  return text;
}

function parseJsonSafe(text, fallback = null) {
  try {
    return JSON.parse(String(text || ''));
  } catch {
    return fallback;
  }
}

class QwenStreamingToolCallParser {
  buffers: Map<number, string>;
  depths: Map<number, number>;
  inStrings: Map<number, boolean>;
  escapes: Map<number, boolean>;
  meta: Map<number, any>;
  idToIndexMap: Map<string, number>;
  streamIndexMap: Map<number, number>;
  nextAvailableIndex: number;

  constructor() {
    this.buffers = new Map();
    this.depths = new Map();
    this.inStrings = new Map();
    this.escapes = new Map();
    this.meta = new Map();
    this.idToIndexMap = new Map();
    this.streamIndexMap = new Map();
    this.nextAvailableIndex = 0;
  }

  ensureIndex(index) {
    if (!this.buffers.has(index)) {
      this.buffers.set(index, '');
      this.depths.set(index, 0);
      this.inStrings.set(index, false);
      this.escapes.set(index, false);
      this.meta.set(index, {});
    }
  }

  findNextAvailableIndex() {
    while (this.buffers.has(this.nextAvailableIndex)) {
      const buffer = this.buffers.get(this.nextAvailableIndex) || '';
      const depth = this.depths.get(this.nextAvailableIndex) || 0;
      const meta = this.meta.get(this.nextAvailableIndex) || {};
      if (!buffer.trim() || depth > 0 || !meta.id) return this.nextAvailableIndex;
      if (parseJsonSafe(buffer, null) != null && depth === 0) {
        this.nextAvailableIndex += 1;
        continue;
      }
      return this.nextAvailableIndex;
    }
    const index = this.nextAvailableIndex;
    this.nextAvailableIndex += 1;
    return index;
  }

  findMostRecentIncompleteIndex() {
    let maxIndex = -1;
    for (const [index, buffer] of this.buffers.entries()) {
      const depth = this.depths.get(index) || 0;
      const meta = this.meta.get(index) || {};
      if (meta.id && (depth > 0 || !buffer.trim())) {
        maxIndex = Math.max(maxIndex, index);
      } else if (buffer.trim() && parseJsonSafe(buffer, null) == null) {
        maxIndex = Math.max(maxIndex, index);
      }
    }
    return maxIndex >= 0 ? maxIndex : this.findNextAvailableIndex();
  }

  addChunk(index, chunk, id = '', name = '') {
    const streamIndex = Number.isInteger(Number(index)) && Number(index) >= 0 ? Number(index) : 0;
    let actualIndex = this.streamIndexMap.get(streamIndex) ?? streamIndex;
    const safeId = String(id || '').trim();
    const safeName = String(name || '').trim();
    const text = String(chunk || '');
    const isKnownId = Boolean(safeId && this.idToIndexMap.has(safeId));
    // Providers may finish a call with an empty arguments/type-only delta.
    // It must not allocate a second, incomplete call after valid JSON.
    if (!safeId && !safeName && !text && this.buffers.has(actualIndex)) return { complete: false };

    if (safeId) {
      if (this.idToIndexMap.has(safeId)) {
        actualIndex = this.idToIndexMap.get(safeId);
      } else {
        if (this.buffers.has(actualIndex)) {
          const buffer = this.buffers.get(actualIndex) || '';
          const depth = this.depths.get(actualIndex) || 0;
          const meta = this.meta.get(actualIndex) || {};
          if (buffer.trim() && depth === 0 && meta.id && meta.id !== safeId && parseJsonSafe(buffer, null) != null) {
            actualIndex = this.findNextAvailableIndex();
          }
        }
        this.idToIndexMap.set(safeId, actualIndex);
      }
    } else if (this.buffers.has(actualIndex)) {
      const buffer = this.buffers.get(actualIndex) || '';
      const depth = this.depths.get(actualIndex) || 0;
      if (!(depth > 0 || !buffer.trim()) && parseJsonSafe(buffer, null) != null) {
        const meta = this.meta.get(actualIndex) || {};
        if (!text.trim() && (!safeName || safeName === meta.name)) return { complete: false };
        actualIndex = this.findMostRecentIncompleteIndex();
      }
    }

    this.ensureIndex(actualIndex);
    // Some Qwen routes reuse wire index 0 for later IDs. Route their following
    // ID-less deltas to that call, including whitespace inside file contents.
    this.streamIndexMap.set(streamIndex, actualIndex);
    const currentBuffer = this.buffers.get(actualIndex) || '';
    const currentDepth = this.depths.get(actualIndex) || 0;
    if (isKnownId && currentBuffer.trim() && currentDepth === 0 && parseJsonSafe(currentBuffer, null) != null) {
      return { complete: false };
    }

    const meta = this.meta.get(actualIndex) || {};
    if (safeId) meta.id = safeId;
    if (safeName) meta.name = safeName;
    this.meta.set(actualIndex, meta);

    const nextBuffer = currentBuffer + text;
    this.buffers.set(actualIndex, nextBuffer);

    let depth = currentDepth;
    let inString = this.inStrings.get(actualIndex) || false;
    let escape = this.escapes.get(actualIndex) || false;
    for (const char of text) {
      if (!inString) {
        if (char === '{' || char === '[') depth += 1;
        else if (char === '}' || char === ']') depth -= 1;
      }
      if (char === '"' && !escape) inString = !inString;
      escape = char === '\\' && !escape;
    }
    this.depths.set(actualIndex, depth);
    this.inStrings.set(actualIndex, inString);
    this.escapes.set(actualIndex, escape);

    if (depth === 0 && nextBuffer.trim()) {
      const parsed = parseJsonSafe(nextBuffer, null);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { complete: true, value: parsed };
      if (inString) {
        const repaired = parseJsonSafe(`${nextBuffer}"`, null);
        if (repaired && typeof repaired === 'object' && !Array.isArray(repaired)) {
          return { complete: true, value: repaired, repaired: true };
        }
      }
    }
    return { complete: false };
  }

  hasIncompleteToolCalls() {
    for (const [index, buffer] of this.buffers.entries()) {
      const meta = this.meta.get(index) || {};
      if (!meta.name || !buffer.trim()) continue;
      if ((this.depths.get(index) || 0) !== 0 || this.inStrings.get(index)) return true;
    }
    return false;
  }

  getCompletedToolCalls() {
    const rows = [];
    const emittedIds = new Set();
    for (const [index, buffer] of this.buffers.entries()) {
      const meta = this.meta.get(index) || {};
      if (!meta.name || !buffer.trim()) continue;
      if (meta.id) {
        if (emittedIds.has(meta.id)) continue;
        emittedIds.add(meta.id);
      }
      rows.push({
        index,
        id: meta.id,
        name: meta.name,
        args: parseJsonSafe(buffer, undefined),
        rawArguments: buffer
      });
    }
    return rows.sort((a, b) => Number(a.index || 0) - Number(b.index || 0));
  }
}

function qwenProviderToolCallIdFromId(id) {
  const text = String(id || '').trim();
  const suffixIndex = text.indexOf(QWEN_DUPLICATE_ID_SUFFIX);
  return suffixIndex > 0 ? text.slice(0, suffixIndex) : text;
}

function collectQwenToolCallIdsFromMessages(messages) {
  const ids = new Set();
  for (const message of Array.isArray(messages) ? messages : []) {
    if (Array.isArray(message?.tool_calls)) {
      for (const call of message.tool_calls) {
        const id = String(call?.id || '').trim();
        if (id) ids.add(id);
      }
    }
    const toolCallId = String(message?.tool_call_id || '').trim();
    if (toolCallId) ids.add(toolCallId);
  }
  return ids;
}

function collectQwenProviderToolCallIdsFromMessages(messages) {
  const ids = new Set();
  for (const id of collectQwenToolCallIdsFromMessages(messages)) {
    const providerId = qwenProviderToolCallIdFromId(id);
    if (providerId) ids.add(providerId);
  }
  return ids;
}

function nextAvailableDuplicateId(rawId, usedIds) {
  if (!usedIds.has(rawId)) return rawId;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${rawId}${QWEN_DUPLICATE_ID_SUFFIX}${suffix}`;
    if (!usedIds.has(candidate)) return candidate;
  }
}

function nextGeneratedId(usedIds) {
  for (let suffix = 1; ; suffix += 1) {
    const candidate = `${QWEN_GENERATED_ID_PREFIX}${suffix}`;
    if (!usedIds.has(candidate)) return candidate;
  }
}

function normalizeQwenAgenticToolCalls(calls, messages) {
  const usedIds = collectQwenToolCallIdsFromMessages(messages);
  const rawIdsInTurn = new Set();
  const normalized = [];
  for (const call of Array.isArray(calls) ? calls : []) {
    if (!call || typeof call !== 'object') continue;
    const rawId = String(call.providerToolCallId || call.raw?.id || call.id || '').trim();
    if (rawId) {
      if (rawIdsInTurn.has(rawId)) continue;
      rawIdsInTurn.add(rawId);
    }
    const id = rawId ? nextAvailableDuplicateId(rawId, usedIds) : nextGeneratedId(usedIds);
    usedIds.add(id);
    const args = call.arguments === undefined ? {} : call.arguments;
    const raw = {
      ...(call.raw && typeof call.raw === 'object' ? call.raw : {}),
      id,
      type: 'function',
      function: {
        ...(call.raw?.function && typeof call.raw.function === 'object' ? call.raw.function : {}),
        name: String(call.name || call.raw?.function?.name || call.raw?.name || ''),
        arguments: JSON.stringify(args)
      }
    };
    normalized.push({
      ...call,
      id,
      arguments: args,
      raw,
      ...(rawId ? { providerToolCallId: rawId } : {})
    });
  }
  return normalized;
}

module.exports = {
  QWEN_AGENTIC_CONTEXT_TOKENS,
  QWEN_AGENTIC_OUTPUT_TOKENS,
  collectQwenProviderToolCallIdsFromMessages,
  createStreamingTextDeltaState,
  isQwenAgenticModelId,
  isQwenAgenticProfile,
  isQwenToolCallModelId,
  isQwenToolCallProfile,
  qwenToolCallStyle,
  parseQwenToolCallContent,
  formatQwenToolCalls,
  stringifyQwenToolResult,
  normalizeQwenAgenticToolCalls,
  normalizeStreamingTextDelta,
  qwenProviderToolCallIdFromId,
  QwenStreamingToolCallParser
};
