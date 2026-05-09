const { chatCompletion, completionFinishReason } = require('../llmClient');

function parseJsonSafe(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function extractTextContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part.text === 'string') return part.text;
      if (part?.text && typeof part.text.value === 'string') return part.text.value;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function normalizeToolArguments(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  const parsed = parseJsonSafe(value);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function normalizeToolCall(raw, index = 0) {
  const fn = raw?.function && typeof raw.function === 'object' ? raw.function : {};
  const name = String(fn.name || raw?.name || '').trim();
  if (!name) return null;
  const id = String(raw?.id || `call_${Date.now()}_${index}`).trim();
  return {
    id,
    name,
    arguments: normalizeToolArguments(fn.arguments ?? raw?.arguments ?? raw?.input),
    raw: {
      id,
      type: 'function',
      function: {
        name,
        arguments: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(normalizeToolArguments(fn.arguments ?? raw?.arguments ?? raw?.input))
      }
    }
  };
}

function fallbackToolCallFromContent(content) {
  const parsed = parseJsonSafe(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const name = String(parsed.tool || parsed.action || parsed.name || parsed.function || '').trim();
  if (!name) return [];
  const id = `call_${Date.now()}_fallback`;
  return [
    {
      id,
      name,
      arguments: normalizeToolArguments(parsed.arguments || parsed.args || parsed.input || {}),
      raw: {
        id,
        type: 'function',
        function: {
          name,
          arguments: JSON.stringify(normalizeToolArguments(parsed.arguments || parsed.args || parsed.input || {}))
        }
      },
      fallback: true
    }
  ];
}

function buildToolRequestBody(options: any = {}) {
  const runtime = options.runtime && typeof options.runtime === 'object' ? options.runtime : {};
  const body: any = {
    model: String(options.model || runtime.model || ''),
    stream: false,
    messages: Array.isArray(options.messages) ? options.messages : []
  };
  if (options.temperature != null) body.temperature = Number(options.temperature);
  if (options.maxTokens != null) body.max_tokens = Number(options.maxTokens);
  if (Array.isArray(options.tools) && options.tools.length) {
    body.tools = options.tools;
    body.tool_choice = options.toolChoice || 'auto';
  } else if (options.toolChoice) {
    body.tool_choice = options.toolChoice;
  }
  if (options.extraBody && typeof options.extraBody === 'object') {
    Object.assign(body, options.extraBody);
  }
  return body;
}

async function requestToolChat(options: any = {}) {
  const result = await chatCompletion({
    runtime: options.runtime,
    timeoutCode: options.timeoutCode || 'agentic_llm_timeout',
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    body: buildToolRequestBody(options)
  });
  const resp = result.resp;
  const text = await resp.text();
  let payload = parseJsonSafe(text);
  if (!resp.ok) {
    throw new Error(`agentic_llm_request_failed:${resp.status}:${text.slice(0, 256)}`);
  }
  if (!payload || typeof payload !== 'object') {
    throw new Error(`agentic_llm_invalid_json:${text.slice(0, 256)}`);
  }

  const message = payload?.choices?.[0]?.message || {};
  const content = extractTextContent(message.content || payload.output_text || payload.response || '');
  const nativeCalls = Array.isArray(message.tool_calls)
    ? message.tool_calls.map(normalizeToolCall).filter(Boolean)
    : [];
  const toolCalls = nativeCalls.length ? nativeCalls : fallbackToolCallFromContent(content);
  return {
    payload,
    content,
    toolCalls,
    finishReason: completionFinishReason(payload),
    url: result.url
  };
}

module.exports = {
  buildToolRequestBody,
  requestToolChat,
  parseJsonSafe,
  normalizeToolCall
};
