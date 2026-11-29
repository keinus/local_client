// Shared by the desktop composer, IPC preparation and the provider. Keep this
// module free of Node/Electron dependencies so the renderer uses the same rule.
const PERSONAL_SYSTEM_PROMPT_MAX_CHARS = 4000;

function resolveChatSourcePolicy({ ragEnabled = true, attachmentCount = 0 } = {}) {
  const mode = attachmentCount > 0 ? 'attachments' : ragEnabled ? 'knowledge' : 'conversation';
  return { mode, ragEnabled: mode === 'knowledge' };
}

function normalizeDesktopChatRequest(body, defaults: any = {}) {
  const metadata = body?.metadata || {};
  // Other API clients and the separate Agentic workflow retain their contract.
  if (metadata.chat_context?.version !== 1 || metadata.agentic?.enabled === true) return body;
  const rag = metadata.rag || {};
  const policy = resolveChatSourcePolicy({
    ragEnabled: typeof rag.enabled === 'boolean' ? rag.enabled : defaults.ragEnabled !== false,
    attachmentCount: Array.isArray(metadata.attachments) ? metadata.attachments.length : 0
  });
  const rawTopK = Number(rag.doc_top_k ?? defaults.docTopK ?? 25);
  const docTopK = Number.isFinite(rawTopK) && rawTopK >= 1 ? Math.min(50, Math.floor(rawTopK)) : 25;
  return {
    ...body,
    metadata: {
      ...metadata,
      chat_context: { version: 1, source_mode: policy.mode },
      rag: { ...rag, enabled: policy.ragEnabled, doc_top_k: docTopK }
    }
  };
}

function personalSystemMessage(prompt) {
  const content = typeof prompt === 'string' ? prompt.trim() : '';
  return content ? { role: 'system', content } : null;
}

module.exports = {
  PERSONAL_SYSTEM_PROMPT_MAX_CHARS,
  resolveChatSourcePolicy,
  normalizeDesktopChatRequest,
  personalSystemMessage
};
