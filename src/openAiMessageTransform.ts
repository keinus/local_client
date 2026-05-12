function clone(value) {
  return JSON.parse(JSON.stringify(value == null ? [] : value));
}

function profileText(profile: any = {}) {
  return String(`${profile.id || ''} ${profile.family || ''}`).toLowerCase();
}

function scrubClaudeToolId(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'tool_call';
}

function scrubMistralToolId(value) {
  const raw = String(value || '').replace(/[^a-zA-Z0-9]/g, '');
  return raw.slice(0, 9).padEnd(9, '0') || '000000000';
}

function normalizeContentPartsForClaude(message) {
  if (typeof message.content === 'string') {
    return message.content === '' ? null : message;
  }
  if (!Array.isArray(message.content)) return message;
  const filtered = message.content.filter((part) => {
    if (!part || typeof part !== 'object') return Boolean(part);
    if (part.type === 'text' || part.type === 'reasoning') return String(part.text || '') !== '';
    return true;
  });
  if (!filtered.length) return null;
  return { ...message, content: filtered };
}

function remapToolIds(messages, scrub) {
  const idMap = new Map();
  const out = messages.map((message) => {
    if (!message || typeof message !== 'object') return message;
    const next: any = { ...message };
    if (Array.isArray(next.tool_calls)) {
      next.tool_calls = next.tool_calls.map((call) => {
        const rawId = String(call?.id || '');
        const safeId = scrub(rawId);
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

function messageContentToText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (part == null) return '';
      if (typeof part === 'string') return part;
      if (typeof part.text === 'string') return part.text;
      if (part.text && typeof part.text.value === 'string') return part.text.value;
      return '';
    })
    .filter(Boolean)
    .join('\n');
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

  if (isClaudeLike) {
    out = out.map(normalizeContentPartsForClaude).filter(Boolean);
    out = remapToolIds(out, scrubClaudeToolId);
    out = splitClaudeMixedToolMessages(out);
  }

  if (isMistralLike) {
    out = remapToolIds(out, scrubMistralToolId);
    out = insertMistralToolBridge(out);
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

  return out;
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
  transformMessagesForModel,
  scrubClaudeToolId,
  scrubMistralToolId
};
