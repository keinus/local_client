const { createAgenticSession, appendAgenticMessage, completeAgenticSession } = require('../sessionDb');
const { textFromTextPartsOnly } = require('../../thinkingContent');

function clampChars(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1000, Math.min(60000, Math.floor(n)));
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value == null ? null : value));
}

function isValidImageDataUrl(value) {
  const text = String(value || '').trim();
  if (!text || text.length > 3 * 1024 * 1024) return false;
  return /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(text);
}

function sanitizeContentPart(part: any = {}) {
  if (!part || typeof part !== 'object') return null;
  if (part.type === 'text' && typeof part.text === 'string') {
    return part.text ? { type: 'text', text: part.text } : null;
  }
  if (part.type === 'image_url') {
    const imageUrl = part.image_url && typeof part.image_url === 'object' ? part.image_url : {};
    const url = String(imageUrl.url || '').trim();
    return isValidImageDataUrl(url) ? { type: 'image_url', image_url: { url } } : null;
  }
  return null;
}

function sanitizeMessageContent(message: any = {}) {
  if (String(message.role || '').trim() === 'user' && Array.isArray(message.content)) {
    const parts = message.content.map(sanitizeContentPart).filter(Boolean);
    if (parts.length) return parts;
  }
  return textFromTextPartsOnly(message.content ?? '');
}

function contentText(value) {
  return textFromTextPartsOnly(value ?? '');
}

function serializedChars(value) {
  try {
    return JSON.stringify(value == null ? null : value).length;
  } catch {
    return String(value || '').length;
  }
}

function normalizeMessage(message: any = {}) {
  const role = String(message.role || '').trim();
  if (!['user', 'assistant', 'tool'].includes(role)) return null;
  const out: any = {
    role,
    content: sanitizeMessageContent({ ...message, role })
  };
  if (message.agenticInternal || message.agentic_internal) {
    out.agenticInternal = String(message.agenticInternal || message.agentic_internal || '');
  }
  if (message.id) out.id = String(message.id);
  if (role === 'assistant' && Array.isArray(message.responsesItems)) out.responsesItems = cloneJson(message.responsesItems);
  if (role === 'assistant' && (message.reasoning_content || message.reasoning)) out.reasoning_content = String(message.reasoning_content || message.reasoning);
  if (role === 'tool') {
    out.tool_call_id = String(message.tool_call_id || message.toolCallId || '').trim();
    if (message.name) out.name = String(message.name || '').trim();
  }
  if (role === 'assistant' && Array.isArray(message.tool_calls)) {
    out.tool_calls = cloneJson(message.tool_calls).filter(Boolean);
  }
  return out;
}

function toolCallIds(message: any = {}) {
  if (!Array.isArray(message.tool_calls)) return [];
  return message.tool_calls
    .map((call) => String(call?.id || '').trim())
    .filter(Boolean);
}

function sanitizeToolPairsForContinuation(messages) {
  const rows = (Array.isArray(messages) ? messages : [])
    .map(normalizeMessage)
    .filter(Boolean);
  const out = [];
  const metadata = {
    source_message_count: rows.length,
    kept_message_count: 0,
    orphan_tool_results_removed: 0,
    dangling_tool_call_messages_removed: 0,
    duplicate_tool_results_removed: 0
  };

  for (let index = 0; index < rows.length; index += 1) {
    const message = rows[index];
    if (message.role === 'tool') {
      metadata.orphan_tool_results_removed += 1;
      continue;
    }
    if (message.role !== 'assistant' || !Array.isArray(message.tool_calls) || !message.tool_calls.length) {
      out.push(message);
      continue;
    }

    const ids = toolCallIds(message);
    const tools = [];
    const seen = new Set();
    let cursor = index + 1;
    while (cursor < rows.length && rows[cursor]?.role === 'tool') {
      const toolId = String(rows[cursor].tool_call_id || '').trim();
      if (ids.includes(toolId) && !seen.has(toolId)) {
        tools.push(rows[cursor]);
        seen.add(toolId);
      } else {
        metadata.duplicate_tool_results_removed += 1;
      }
      cursor += 1;
    }

    if (ids.length && tools.length === ids.length) {
      out.push(message);
      const byId = new Map(tools.map((tool) => [String(tool.tool_call_id || ''), tool]));
      for (const id of ids) out.push(byId.get(id));
    } else {
      metadata.dangling_tool_call_messages_removed += 1;
    }
    index = cursor - 1;
  }

  metadata.kept_message_count = out.length;
  return { messages: out, metadata };
}

const COMPRESSION_SUMMARY_INTERNAL_TYPES = new Set([
  'context_summary',
  'llm_context_summary'
]);

function compressionSummaryText(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return text
    .replace(/^\[(?:LLM-compacted|Compressed) agentic history[^\]]*\]\s*/i, '')
    .replace(/^This summary is reference-only\.[^\n]*\n*/i, '')
    .trim();
}

function messagesForCompression(messages) {
  const sanitized = sanitizeToolPairsForContinuation(messages);
  const rows = [];
  for (const message of sanitized.messages) {
    const internal = String(message?.agenticInternal || message?.agentic_internal || '').trim();
    if (!internal || internal === 'tool_result' || internal === 'tool_receipt') {
      rows.push(message);
      continue;
    }
    if (COMPRESSION_SUMMARY_INTERNAL_TYPES.has(internal)) {
      const content = compressionSummaryText(contentText(message?.content));
      if (content) rows.push({ role: 'assistant', content });
    }
  }
  return { messages: rows, metadata: sanitized.metadata };
}

function compactText(value, maxChars) {
  const text = String(value || '').trim();
  const limit = Math.max(200, Math.floor(Number(maxChars) || 200));
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 80)).trimEnd()}\n[compressed: ${text.length - limit} chars omitted]`;
}

function compactTextBalanced(value, maxChars) {
  const text = String(value || '').trim();
  const limit = Math.max(200, Math.floor(Number(maxChars) || 200));
  if (text.length <= limit) return text;
  if (limit < 520) return compactText(text, limit);

  const render = (headChars, middleChars, tailChars) => {
    const headEnd = Math.min(headChars, text.length);
    const middleStart = Math.max(headEnd, Math.floor((text.length - middleChars) / 2));
    const middleEnd = Math.min(text.length, middleStart + middleChars);
    const tailStart = Math.max(middleEnd, text.length - tailChars);
    const omittedBeforeMiddle = Math.max(0, middleStart - headEnd);
    const omittedBeforeTail = Math.max(0, tailStart - middleEnd);

    return [
      text.slice(0, headEnd).trimEnd(),
      `[compressed: ${omittedBeforeMiddle} chars omitted before middle]`,
      text.slice(middleStart, middleEnd).trim(),
      `[compressed: ${omittedBeforeTail} chars omitted before tail]`,
      text.slice(tailStart).trimStart()
    ].join('\n');
  };

  let contentBudget = Math.max(300, limit - 180);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const headChars = Math.max(80, Math.floor(contentBudget * 0.36));
    const middleChars = Math.max(80, Math.floor(contentBudget * 0.32));
    const tailChars = Math.max(80, contentBudget - headChars - middleChars);
    const output = render(headChars, middleChars, tailChars);
    if (output.length <= limit) return output;
    contentBudget = Math.max(240, contentBudget - (output.length - limit) - 20);
  }

  const fallbackBudget = Math.max(180, limit - 180);
  const fallbackSegment = Math.max(50, Math.floor(fallbackBudget / 3));
  return render(
    fallbackSegment,
    fallbackSegment,
    Math.max(50, fallbackBudget - (fallbackSegment * 2))
  );
}

function compactMessageForSummary(message, maxChars = 2400) {
  const role = String(message?.role || '').trim() || 'message';
  const reference = message.id ? ` [original message_id=${message.id}; recover with session_read]` : '';
  if (role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) {
    const calls = message.tool_calls.map((call) => {
      const fn = call?.function || {};
      return `${call?.id || ''}:${fn.name || ''}(${String(fn.arguments || '').slice(0, 500)})`;
    }).join(', ');
    return `assistant tool_calls${reference}: ${compactText(calls, maxChars)}`;
  }
  if (role === 'tool') {
    let source = '';
    try {
      const value = JSON.parse(contentText(message.content));
      const evidence = value.sourceEvidence || value.result?.sourceEvidence || value.output?.sourceEvidence;
      if (evidence) source = ` [exact source: ${JSON.stringify(evidence)}; use read_source]`;
    } catch { /* Non-JSON results still have the original message reference. */ }
    return `tool ${message.name || ''} ${message.tool_call_id || ''}${reference}${source}: ${compactText(contentText(message.content), maxChars)}`;
  }
  return `${role}${reference}: ${compactText(contentText(message?.content), maxChars)}`;
}

function compactToolCallArguments(value, maxChars) {
  const raw = typeof value === 'string' ? value : JSON.stringify(value == null ? {} : value);
  const limit = Math.max(240, Math.floor(Number(maxChars) || 240));
  if (raw.length <= limit) return raw;
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const compacted: any = {};
    const keys = Object.keys(parsed).slice(0, 20);
    const perValue = Math.max(80, Math.floor((limit - 160) / Math.max(1, keys.length)));
    for (const key of keys) {
      const item = parsed[key];
      compacted[key] = typeof item === 'string'
        ? compactTextBalanced(item, perValue)
        : item;
    }
    compacted._agentic_compressed = true;
    const json = JSON.stringify(compacted);
    if (json.length <= limit) return json;
  }
  return JSON.stringify({
    _agentic_compressed: true,
    preview: compactTextBalanced(raw, Math.max(120, Math.floor(limit * 0.55)))
  });
}

function compactAssistantToolCalls(message: any = {}, maxChars = 1200) {
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  if (!calls.length) return calls;
  const perCall = Math.max(240, Math.floor(Number(maxChars || 1200) / calls.length));
  return calls.map((call) => {
    if (!call || typeof call !== 'object') return call;
    const fn = call.function && typeof call.function === 'object' ? call.function : {};
    return {
      ...call,
      function: {
        ...fn,
        arguments: compactToolCallArguments(fn.arguments, perCall)
      }
    };
  });
}

function messageBudgetChars(message: any = {}) {
  return contentText(message?.content).length + serializedChars(message?.tool_calls || []) + String(message.reasoning_content || message.reasoning || '').length
    + (message.responsesItems?.length ? serializedChars(message.responsesItems) : 0);
}

function compactTailMessages(messages, maxChars) {
  const rows = Array.isArray(messages) ? messages : [];
  // Approval replay needs the original call and result, even under pressure.
  if (rows.some(message => message.role === 'tool' && /"approval_required"\s*:\s*true/.test(contentText(message.content)))) return rows;
  const budget = Math.max(800, Math.floor(Number(maxChars) || 800));
  const total = rows.reduce((sum, message) => sum + messageBudgetChars(message), 0);
  if (total <= budget) return rows;
  const perMessage = Math.max(400, Math.floor(budget / Math.max(1, rows.length)));
  return rows.map((message) => {
    if (!message || typeof message !== 'object') return message;
    if (message.reasoning_content || message.reasoning) {
      message = { ...message, reasoning_content: compactTextBalanced(message.reasoning_content || message.reasoning, Math.max(200, Math.floor(perMessage * 0.25))) };
      delete message.reasoning;
    }
    const role = String(message.role || '');
    if (role === 'user' && Array.isArray(message.content)) {
      // The current multimodal turn cannot be semantically compressed. Preserve it
      // intact and let the upstream byte guard return an explicit size error rather
      // than silently dropping image_url parts.
      return message;
    }
    if (role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) {
      return {
        ...message,
        content: compactText(contentText(message.content), Math.max(200, Math.floor(perMessage * 0.2))),
        responsesItems: undefined,
        tool_calls: compactAssistantToolCalls(message, Math.max(240, Math.floor(perMessage * 0.8)))
      };
    }
    return {
      ...message,
      content: role === 'user'
        ? compactTextBalanced(contentText(message.content), perMessage)
        : compactText(contentText(message.content), perMessage),
      responsesItems: undefined
    };
  });
}

function tailMessageGroups(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  const groups = [];
  for (let index = 0; index < rows.length; index += 1) {
    const message = rows[index];
    if (!message || ((message.agenticInternal || message.agentic_internal) && !['tool_result', 'tool_receipt'].includes(message.agenticInternal))) continue;
    if (message.role === 'assistant' && rows[index + 1]?.agenticInternal === 'tool_result') {
      const group = [message];
      while (rows[index + 1]?.agenticInternal === 'tool_result') group.push(rows[++index]);
      groups.push(group);
      continue;
    }
    if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) {
      const group = [message];
      let cursor = index + 1;
      while (cursor < rows.length && rows[cursor]?.role === 'tool') {
        group.push(rows[cursor]);
        cursor += 1;
      }
      groups.push(group);
      index = cursor - 1;
      continue;
    }
    if (message.role === 'tool') continue;
    groups.push([message]);
  }
  return groups;
}

function retainTailAtomically(messages, maxChars) {
  const groups = tailMessageGroups(messages);
  if (!groups.length) return [];
  const latestUser = groups[0][0];
  const retainedGroups = new Map([[0, [latestUser]]]);
  let used = messageBudgetChars(latestUser);
  const recentReads = groups.map((group, index) => group.some(message => {
      if (message.role !== 'tool' && message.agenticInternal !== 'tool_result') return false;
      let name = message.name;
      if (!name) {
        const text = contentText(message.content);
        try { name = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)).tool; } catch { return false; }
      }
      return ['read_file', 'read_source', 'read_tool_result'].includes(name);
    }) ? index : -1).filter(index => index > 0).slice(-2);
  // Reserve the recent source/target reads even after an intervening edit.
  // Saving a unit must not replace its next comparison with a lossy summary.
  // Keep the call/result pair intact; the final wire budget still guards it.
  for (const index of recentReads) {
    const exact = groups[index].map(message => {
      if (!message.reasoning_content && !message.reasoning) return message;
      const row = { ...message, reasoning_content: compactTextBalanced(message.reasoning_content || message.reasoning, 1000) };
      delete row.reasoning;
      return row;
    });
    retainedGroups.set(index, exact);
    used += exact.reduce((sum, message) => sum + messageBudgetChars(message), 0);
  }
  for (let index = groups.length - 1; index >= 1; index -= 1) {
    if (recentReads.includes(index)) continue;
    const remaining = Math.max(400, Number(maxChars || 0) - used);
    const compacted = compactTailMessages(groups[index], remaining);
    const groupChars = compacted.reduce((sum, message) => sum + messageBudgetChars(message), 0);
    if (used + groupChars > maxChars && retainedGroups.size > 1) continue;
    retainedGroups.set(index, compacted);
    used += groupChars;
    if (used >= maxChars) break;
  }
  return [...retainedGroups].sort(([left], [right]) => left - right).flatMap(([, group]) => group);
}

function buildBoundaryContent(input: any = {}) {
  const summary = String(input.summary || '').trim();
  if (!summary) return '';
  return [
    '[Compressed agentic history; the latest retained user message wins on conflict]',
    'This summary is reference-only. Recover exact commands, file contents and errors with session_search, then session_read(message_id, field, offset, limit). Load the session_search toolset when needed.',
    summary
  ].join('\n');
}

function compactMessagesForContinuation(messages, options: any = {}) {
  const maxChars = clampChars(options.maxChars || options.max_chars, 12000);
  const source = messagesForCompression(messages);
  const rows = source.messages;
  const latestUserIndex = (() => {
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      if (
        rows[index]?.role === 'user' &&
        !rows[index]?.agenticInternal &&
        !rows[index]?.agentic_internal
      ) return index;
    }
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      if (rows[index]?.role === 'user') return index;
    }
    return rows.length ? Math.max(0, rows.length - 6) : 0;
  })();
  let tailStart = latestUserIndex;
  // Keep recent complete exchanges verbatim when the budget allows it. Older
  // checkpoints stay in the summary prefix; never reload already archived rows.
  if (maxChars >= 16000) {
    let recentChars = 0;
    for (let index = latestUserIndex - 1; index >= 0; index -= 1) {
      recentChars += messageBudgetChars(rows[index]);
      if (recentChars > Math.min(12000, maxChars * 0.2)) break;
      if (rows[index].role === 'user' && !rows[index].agenticInternal) tailStart = index;
    }
  }
  const rawTail = rows.slice(tailStart);
  const protectedUserChars = options.preserveLatestUser === true && rows[latestUserIndex]?.role === 'user' ? messageBudgetChars(rows[latestUserIndex]) : 0;
  const retainedTailBudget = protectedUserChars + Math.max(800, Math.floor(maxChars * 0.32));
  const retainedTail = tailStart < latestUserIndex ? rawTail : retainTailAtomically(rawTail, retainedTailBudget);
  if (!protectedUserChars && rawTail[0] && messageBudgetChars(rawTail[0]) > maxChars) {
    return { rejected: true, summary: '', summaryChars: 0, boundaryMessage: null, retainedTail: rawTail, messages: rows,
      sourceMessageCount: rows.length, retainedTailCount: rawTail.length, toolPairsPruned: source.metadata,
      metadata: { rejected: true, reason: 'latest_user_exceeds_compaction_budget', retained_tail_count: rawTail.length, max_chars: maxChars, latest_user_chars: messageBudgetChars(rawTail[0]) } };
  }
  const retainedTailChars = retainedTail.reduce((sum, message) => sum + messageBudgetChars(message), 0);
  // Include every evicted or shortened message, including tools executed after
  // the latest user request. The old prefix-only selection lost a whole long turn.
  const kept = new Set(retainedTail.map(message => JSON.stringify(message)));
  const earlier = rows.filter(message => !kept.has(JSON.stringify(message)));
  const joined = earlier.length ? [
    'Work checkpoint: prior goals, constraints, decisions and tool outcomes follow. Use the latest user request and current work state for pending work.',
    ...earlier.map((message) => compactMessageForSummary(message))
  ].join('\n\n') : '';
  const boundaryPrefixChars = buildBoundaryContent({ summary: 'x' }).length - 1;
  // An intact fresh source page may exceed the soft tail allocation. Keep a
  // small checkpoint for evicted work instead of silently dropping it all.
  const summaryBudget = Math.max(earlier.length && retainedTailChars > maxChars ? 800 : 0,
    maxChars + protectedUserChars - retainedTailChars - boundaryPrefixChars);
  const summary = joined && summaryBudget >= 200
    ? compactTextBalanced(joined, summaryBudget)
    : '';
  const metadata = {
    source_message_count: rows.length,
    summarized_message_count: earlier.length,
    retained_tail_count: retainedTail.length,
    latest_user_index: latestUserIndex,
    tail_start_index: tailStart,
    max_chars: maxChars,
    summary_chars: summary.length,
    retained_tail_chars: retainedTailChars,
    tool_pair_sanitizer: source.metadata
  };
  const boundaryContent = buildBoundaryContent({ summary });
  const boundaryMessage = boundaryContent
    ? { role: 'user', content: boundaryContent, agenticInternal: 'context_summary' }
    : null;
  const compactedMessages = [boundaryMessage, ...retainedTail].filter(Boolean);
  return {
    summary,
    boundaryMessage,
    retainedTail,
    compactedHistory: earlier,
    messages: compactedMessages,
    metadata,
    sourceMessageCount: rows.length,
    summaryChars: summary.length,
    retainedTailCount: retainedTail.length,
    toolPairsPruned: source.metadata
  };
}

function createCompressedContinuationSession(dataRoot, input: any = {}) {
  const parentSessionId = String(input.parentSessionId || input.parent_session_id || '').trim();
  if (!parentSessionId) throw new Error('parent_session_required');
  const childSessionId = String(input.childSessionId || input.child_session_id || `${parentSessionId}-continuation-${Date.now()}`);
  const compacted = input.compacted && typeof input.compacted === 'object'
    ? input.compacted
    : compactMessagesForContinuation(input.messages, {
        ...input,
        parentSessionId,
        workspaceRoot: input.workspaceRoot || input.workspace_root || '',
        policySummary: input.policySummary || input.policy_summary || null
      });
  completeAgenticSession(dataRoot, parentSessionId, {
    status: 'compressed',
    endReason: 'context_compression'
  });
  createAgenticSession(dataRoot, {
    id: childSessionId,
    source: 'agentic',
    workspaceId: input.workspaceId || input.workspace_id || '',
    threadId: input.threadId || input.thread_id || '',
    parentSessionId,
    model: input.model || '',
    systemPrompt: input.systemPrompt || input.system_prompt || '',
    promptSnapshotHash: input.promptSnapshotHash || input.prompt_snapshot_hash || ''
  });
  for (const message of compacted.messages || []) {
    appendAgenticMessage(dataRoot, childSessionId, { ...message, id: undefined });
  }
  return {
    parentSessionId,
    childSessionId,
    ...compacted
  };
}

module.exports = {
  compactMessagesForContinuation,
  createCompressedContinuationSession,
  messagesForCompression,
  tailMessageGroups,
  sanitizeToolPairsForContinuation
};
