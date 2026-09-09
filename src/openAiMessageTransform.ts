const { createHash } = require('crypto');
const { textFromContentValue: messageContentToText } = require('./thinkingContent');
const { isQwenAgenticProfile } = require('./qwenAgenticSupport');

function clone(value) {
  return JSON.parse(JSON.stringify(value == null ? [] : value));
}

function profileText(profile: any = {}) {
  return String(`${profile.id || ''} ${profile.family || ''}`).toLowerCase();
}

function scrubClaudeToolId(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'tool_call';
}

function scrubMistralToolId(value, salt = 0) {
  const raw = String(value || 'tool_call');
  if (salt === 0 && /^[a-zA-Z0-9]{9}$/.test(raw)) return raw;
  const source = salt > 0 ? `${raw}\u0000${salt}` : raw;
  return createHash('sha256').update(source, 'utf8').digest('hex').slice(0, 9);
}

function hasAssistantPayloadWithoutContent(message) {
  if (message?.role !== 'assistant') return false;
  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) return true;
  if (message.function_call && typeof message.function_call === 'object') return true;
  return ['reasoning', 'reasoning_content', 'reasoning_details'].some((key) => {
    const value = message[key];
    return value != null && (typeof value !== 'string' || value.length > 0);
  });
}

function normalizeContentPartsForClaude(message) {
  if (typeof message.content === 'string') {
    if (message.content !== '') return message;
    return hasAssistantPayloadWithoutContent(message) ? { ...message, content: null } : null;
  }
  if (!Array.isArray(message.content)) return message;
  const filtered = message.content.filter((part) => {
    if (!part || typeof part !== 'object') return Boolean(part);
    if (part.type === 'text' || part.type === 'reasoning') return String(part.text || '') !== '';
    return true;
  });
  if (!filtered.length) return hasAssistantPayloadWithoutContent(message) ? { ...message, content: null } : null;
  return { ...message, content: filtered };
}

function collisionSafeToolIdMap(messages, scrub) {
  const rawIds = new Set();
  for (const message of messages) {
    for (const call of Array.isArray(message?.tool_calls) ? message.tool_calls : []) {
      rawIds.add(String(call?.id || ''));
    }
    if (message?.tool_call_id != null) rawIds.add(String(message.tool_call_id));
  }
  const idMap = new Map();
  const used = new Set();
  for (const rawId of [...rawIds].sort()) {
    let salt = 0;
    let safeId = scrub(rawId, salt);
    while (used.has(safeId)) {
      salt += 1;
      safeId = scrub(rawId, salt);
    }
    idMap.set(rawId, safeId);
    used.add(safeId);
  }
  return idMap;
}

function remapToolIds(messages, scrub, options: any = {}) {
  const idMap = options.collisionSafe ? collisionSafeToolIdMap(messages, scrub) : new Map();
  const out = messages.map((message) => {
    if (!message || typeof message !== 'object') return message;
    const next: any = { ...message };
    if (Array.isArray(next.tool_calls)) {
      next.tool_calls = next.tool_calls.map((call) => {
        const rawId = String(call?.id || '');
        const safeId = idMap.get(rawId) || scrub(rawId);
        if (rawId) idMap.set(rawId, safeId);
        return {
          ...call,
          id: safeId
        };
      });
    }
    if (next.tool_call_id) {
      next.tool_call_id = idMap.get(String(next.tool_call_id)) || scrub(next.tool_call_id);
    }
    return next;
  });
  return out;
}

function splitClaudeMixedToolMessages(messages) {
  const out = [];
  for (const message of messages) {
    if (message?.role !== 'assistant' || !Array.isArray(message.content)) {
      out.push(message);
      continue;
    }
    const firstTool = message.content.findIndex((part) => part?.type === 'tool-call' || part?.type === 'tool_call');
    if (firstTool < 0) {
      out.push(message);
      continue;
    }
    const hasNonToolAfter = message.content.slice(firstTool).some((part) => part?.type !== 'tool-call' && part?.type !== 'tool_call');
    if (!hasNonToolAfter) {
      out.push(message);
      continue;
    }
    out.push({ ...message, content: message.content.filter((part) => part?.type !== 'tool-call' && part?.type !== 'tool_call') });
    out.push({ ...message, content: message.content.filter((part) => part?.type === 'tool-call' || part?.type === 'tool_call') });
  }
  return out;
}

function insertMistralToolBridge(messages) {
  const out = [];
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index];
    const next = messages[index + 1];
    out.push(message);
    if (message?.role === 'tool' && next?.role === 'user') {
      out.push({ role: 'assistant', content: 'Done.' });
    }
  }
  return out;
}

function normalizeQwenAssistantReasoningMessages(messages, profile: any = {}) {
  const rows = Array.isArray(messages) ? messages : [];
  let latestUser = -1;
  rows.forEach((message, index) => {
    if (message?.role === 'user' && !message.agenticInternal && !message.agentic_internal && !String(message.content || '').trimStart().startsWith('<tool_response>')) latestUser = index;
  });
  return rows.map((message, index) => {
    if (message?.role !== 'assistant') return message;
    const next: any = { ...message };
    if (profile.qwen?.reasoning?.historyPolicy === 'current-user-turn' && index < latestUser) {
      delete next.reasoning;
      delete next.reasoning_content;
      return next;
    }
    const reasoning = typeof next.reasoning_content === 'string'
      ? next.reasoning_content
      : typeof next.reasoning === 'string' ? next.reasoning : '';
    if (reasoning) next.reasoning_content = reasoning;
    delete next.reasoning;
    if (reasoning && (next.content === null || next.content === undefined)) {
      next.content = '';
    }
    return next;
  });
}

function normalizeSystemMessagesAtStart(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  const systemMessages = [];
  const otherMessages = [];

  for (const message of rows) {
    if (message?.role === 'system') {
      systemMessages.push(message);
    } else {
      otherMessages.push(message);
    }
  }

  if (!systemMessages.length) return rows;
  if (systemMessages.length === 1 && rows[0]?.role === 'system') return rows;

  const content = systemMessages
    .map((message) => messageContentToText(message?.content))
    .filter((text) => String(text || '').trim())
    .join('\n\n');
  return [
    {
      ...systemMessages[0],
      content
    },
    ...otherMessages
  ];
}

function transformMessagesForModel(messages, profile: any = {}) {
  const text = profileText(profile);
  let out = normalizeSystemMessagesAtStart(clone(Array.isArray(messages) ? messages : []));
  const isClaudeLike = text.includes('claude') || text.includes('anthropic');
  const isMistralLike = text.includes('mistral') || text.includes('mixtral') || text.includes('devstral') || text.includes('ministral');
  const isQwenAgentic = isQwenAgenticProfile(profile);

  if (isClaudeLike) {
    out = out.map(normalizeContentPartsForClaude).filter(Boolean);
    out = remapToolIds(out, scrubClaudeToolId);
    out = splitClaudeMixedToolMessages(out);
  }

  if (isMistralLike) {
    out = remapToolIds(out, scrubMistralToolId, { collisionSafe: true });
    out = insertMistralToolBridge(out);
  }

  if (isQwenAgentic) {
    out = normalizeQwenAssistantReasoningMessages(out, profile);
  }

  if (profile.capabilities?.interleaved && typeof profile.capabilities.interleaved === 'object') {
    const field = profile.capabilities.interleaved.field;
    out = out.map((message) => {
      if (message?.role !== 'assistant') return message;
      if (message[field] != null) return message;
      if (message.reasoning_content != null && field === 'reasoning_content') return message;
      return message;
    });
  }

  // History provenance stays local; reasoning boundary decisions above use it
  // before it is removed from the provider request.
  return out.map((message) => {
    const next = { ...message };
    for (const key of ['id', 'session_id', 'seq', 'created_at', 'agenticInternal', 'agentic_internal']) delete next[key];
    return next;
  });
}

function hasToolCallHistory(messages) {
  return (Array.isArray(messages) ? messages : []).some((message) => {
    if (Array.isArray(message?.tool_calls) && message.tool_calls.length) return true;
    if (message?.tool_call_id) return true;
    if (!Array.isArray(message?.content)) return false;
    return message.content.some((part) => part?.type === 'tool-call' || part?.type === 'tool-result');
  });
}

module.exports = {
  hasToolCallHistory,
  normalizeSystemMessagesAtStart,
  normalizeQwenAssistantReasoningMessages,
  transformMessagesForModel,
  scrubClaudeToolId,
  scrubMistralToolId
};
