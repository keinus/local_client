const { createAgenticSession, appendAgenticMessage, completeAgenticSession } = require('../sessionDb');

function compactMessagesForContinuation(messages, options: any = {}) {
  const maxChars = Math.max(1000, Math.min(60000, Number(options.maxChars || 12000)));
  const rows = Array.isArray(messages) ? messages : [];
  const joined = rows.map((message) => {
    const role = String(message.role || '').trim() || 'message';
    const content = String(message.content || '').trim();
    return `${role}: ${content}`;
  }).join('\n\n');
  const summary = joined.length > maxChars
    ? `${joined.slice(0, maxChars).trimEnd()}\n\n[compressed: truncated source transcript]`
    : joined;
  return {
    summary,
    sourceMessageCount: rows.length,
    summaryChars: summary.length
  };
}

function createCompressedContinuationSession(dataRoot, input: any = {}) {
  const parentSessionId = String(input.parentSessionId || input.parent_session_id || '').trim();
  if (!parentSessionId) throw new Error('parent_session_required');
  const childSessionId = String(input.childSessionId || input.child_session_id || `${parentSessionId}-continuation-${Date.now()}`);
  const compacted = input.summary
    ? { summary: String(input.summary), sourceMessageCount: 0, summaryChars: String(input.summary).length }
    : compactMessagesForContinuation(input.messages, input);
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
    systemPrompt: input.systemPrompt || input.system_prompt || ''
  });
  appendAgenticMessage(dataRoot, childSessionId, {
    role: 'system',
    content: [
      'Parent agentic session was compacted into this continuation summary.',
      'Write user-facing questions, progress explanations, and final answers in Korean unless the user explicitly asks for another language. Preserve tool names, file paths, commands, code, JSON, and quoted source text exactly.',
      'Use tools to re-read omitted details when needed. Treat the summary as compressed context, not as a replacement for verification.',
      '',
      compacted.summary,
      '',
      input.workspaceRoot ? `Workspace root: ${input.workspaceRoot}` : '',
      input.policySummary ? `policy_summary: ${JSON.stringify(input.policySummary)}` : ''
    ].filter(Boolean).join('\n')
  });
  return {
    parentSessionId,
    childSessionId,
    ...compacted
  };
}

module.exports = {
  compactMessagesForContinuation,
  createCompressedContinuationSession
};
