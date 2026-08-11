const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { buildContextPackage, injectAfterFirstSystem } = require('./contextAssembler');
const { fitChatBodyToByteBudget, fitRagBodyToByteBudget, normalizeUpstreamMaxBudget, prepareUpstreamJsonBody } = require('./ragPromptBudget');
const { compactHitsForContext, normalizeCompactionSettings } = require('./contextCompactor');
const { normalizeError } = require('./errors');
const { installEmbeddingHost } = require('./embeddingHost');
const { installWikiVectorDrainHost } = require('./wikiVectorDrainHost');
const { buildChatCompletionUrls, fetchModelCatalog, fallbackModelCatalog, modelCatalogPayload } = require('./modelCatalog');
const { normalizeApiPaths, sameApiPath } = require('./apiPaths');
const { completionFinishReason, isLengthFinishReason, textContinuationMessages } = require('./llmClient');
const { resolveOpenAiModelProfile } = require('./openAiModelProfile');
const { transformChatBodyForModel } = require('./openAiModelTransform');
const { getUpstreamLlmClient } = require('./upstreamLlmClient');
const { shiftSseFrames, extractSseDataLines } = require('./sse');
const { contextWindowState, contextWindowTooLargeError } = require('./contextWindow/requestPreflight');
const { sanitizeChatAttachmentMetadata } = require('./attachmentStore');
const { assistantPartsFromMessage, messageReasoningText, textFromTextPartsOnly } = require('./thinkingContent');
const {
  createWikiDoc,
  updateWikiDoc,
  getWikiDoc
} = require('./wikiStore');
const { auditCitations } = require('./citationAudit');
const { createAgenticRunId, summarizeAgenticEvents } = require('./agentic/agenticLoop');
const { executeAgenticRun } = require('./agentic/agenticRunService');
const { createAgenticSessionStore } = require('./agentic/sessionStore');
const { getAgenticWorkspace } = require('./agentic/workspaceRegistry');
const { saveWorkspaceAgenticRun } = require('./agentic/workspaceHistory');
const { formatPrompt } = require('./promptResources');
const { buildRagResult } = require('./workers/ragWorker');
const { runRagWorkerOnce: runRagWorkerOnceBase } = require('./ragWorkerRunner');
const { prepareMcpRagPayload } = require('./mcpRagSearch');
const { parseJsonSafe, extractJsonObjectFromText } = require('./jsonParsing');

const MAX_CHAT_CONTINUATIONS = 3;
const MAX_RAG_DOC_TOP_K = 100;
const MAX_EMPTY_CHAT_RETRIES = 2;
const MAX_CHAT_IMAGE_PARTS = 4;
const MAX_CHAT_IMAGE_DATA_URL_CHARS = 3 * 1024 * 1024;
const PROVIDER_SHUTDOWN_GRACE_MS = 250;
const PROVIDER_SHUTDOWN_FORCE_SETTLE_MS = 100;
const RAG_WORKER_KEEP_ALIVE = true;
const RAG_PRELOAD_MODULES = Object.freeze([
  './contextAssembler',
  './contextCompactor',
  './wikiStore',
  './wikiVectorStore',
  './ragOptions',
  './agentic/toolRegistry'
]);

let reusableRagWorkerState: any = null;
let reusableRagRequestSeq = 0;
let ragPreloadState: any = null;

function preloadRagModules() {
  if (ragPreloadState) return ragPreloadState;
  const loaded = [];
  const errors = [];
  for (const moduleId of RAG_PRELOAD_MODULES) {
    try {
      // Keep RAG-related CommonJS modules resident in the provider process.
      require(moduleId);
      loaded.push(moduleId);
    } catch (err) {
      errors.push(`${moduleId}:${err?.message || String(err)}`);
    }
  }
  ragPreloadState = { loaded, errors };
  return ragPreloadState;
}

function jsonError(res, status, message, code, type = 'invalid_request_error') {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(
    JSON.stringify({
      error: {
        message,
        type,
        param: null,
        code
      }
    })
  );
}

function requestId() {
  return crypto.randomUUID();
}

const extractTextContent = textFromTextPartsOnly;

function writeJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function requestPathname(url) {
  try {
    return new URL(String(url || '/'), 'http://personalarchive.local').pathname;
  } catch {
    return String(url || '').split('?')[0] || '/';
  }
}

function extractAssistantPartsFromCompletionPayload(payload, options: any = {}) {
  const message = payload?.choices?.[0]?.message || {};
  return assistantPartsFromMessage(message, options);
}

function extractAssistantTextFromCompletionPayload(payload, options: any = {}) {
  const parts = extractAssistantPartsFromCompletionPayload(payload, options);
  return parts.content;
}

function reasoningTextFromDelta(delta) {
  return messageReasoningText(delta, { preserveWhitespace: true });
}

function resolveKbSelection(reqHeaders, metadata, defaults) {
  const headerKbId = String(reqHeaders?.['x-kb-id'] || '').trim();
  const bodyKbId = String(metadata?.kb_id || '').trim();
  void defaults;
  return {
    selectedKbId: 'wiki',
    explicitDocKb: Boolean(headerKbId || bodyKbId),
    ignoredLegacyKbId: headerKbId || bodyKbId
  };
}

function resolveTopK(ragMetadata, defaults) {
  const docTopKRaw = Number(ragMetadata?.doc_top_k);
  const docTopK =
    Number.isFinite(docTopKRaw) && docTopKRaw > 0 ? docTopKRaw : Number((defaults && defaults.docTopKDefault) || 20);
  return {
    safeDocTopK: Math.max(1, Math.min(docTopK, MAX_RAG_DOC_TOP_K))
  };
}

function isValidChatImageDataUrl(value) {
  const text = String(value || '').trim();
  if (!text || text.length > MAX_CHAT_IMAGE_DATA_URL_CHARS) return false;
  return /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(text);
}

function validateChatContentPart(part) {
  if (!part || typeof part !== 'object') return { ok: false, image: false };
  if (part.type === 'text') {
    return { ok: typeof part.text === 'string', image: false };
  }
  if (part.type === 'image_url') {
    const imageUrl = part.image_url && typeof part.image_url === 'object' ? part.image_url : {};
    return { ok: isValidChatImageDataUrl(imageUrl.url), image: true };
  }
  return { ok: false, image: false };
}

function sanitizeChatAttachmentList(value) {
  return (Array.isArray(value) ? value : [])
    .slice(0, MAX_CHAT_IMAGE_PARTS)
    .map((row) => sanitizeChatAttachmentMetadata(row))
    .filter((row) => row.id || row.path || row.thumbnailDataUrl || (row.kind === 'text' && row.name && (row.textLength || row.preview)));
}

function compactLogField(value, maxChars = 96) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '-';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3))}...`;
}

function eventTextField(value, maxChars = 1200) {
  const text = String(value || '');
  if (text.length <= maxChars) return text;
  return text.slice(0, Math.max(1, maxChars));
}

function collectRetrievalWarnings(hits) {
  return [...new Set((Array.isArray(hits) ? hits : []).map((hit) => String(hit?.retrieval_warning || '').trim()).filter(Boolean))];
}

function summarizeRagHit(kind, hits) {
  const rows = Array.isArray(hits) ? hits : [];
  if (!rows.length) {
    return `${kind}_hits=0`;
  }

  const top = rows[0] || {};
  const warnings = collectRetrievalWarnings(rows);
  const denseBackend = String(top?.dense_backend || '-');
  const sparseBackend = String(top?.sparse_backend || '-');
  const topRef =
    kind === 'doc' || kind === 'wiki'
      ? compactLogField(top?.title || top?.source_uri || top?.matched_child_id || '')
      : compactLogField(top?.repo_rel_path || top?.path || '');
  const topScore = Number(top?.score ?? 0);
  const topClass = compactLogField(top?.query_class || '', 24);
  const expansionProvider = compactLogField(top?.query_expansion_effective_provider || top?.query_expansion_provider || '', 24);
  return [
    `${kind}_hits=${rows.length}`,
    `${kind}_backend=${denseBackend}+${sparseBackend}`,
    `${kind}_degraded=${Boolean(rows.some((row) => row?.degraded_mode))}`,
    `${kind}_warn=${compactLogField(warnings.join(','), 64)}`,
    `${kind}_class=${topClass}`,
    `${kind}_expand=${expansionProvider}`,
    `${kind}_top=${topRef}`,
    `${kind}_score=${topScore.toFixed(3)}`
  ].join(' ');
}

function summarizeRagTrace(trace: any = {}) {
  if (!trace || typeof trace !== 'object') return 'rag_trace=-';
  const timings = trace.timings && typeof trace.timings === 'object' ? trace.timings : {};
  return [
    `retrieved=${Number(trace.retrieved_count || 0)}`,
    `selected=${Number(trace.selected_before_budget_count || 0)}`,
    `included=${Number(trace.included_count || 0)}`,
    `compacted=${Number(trace.compacted_count || 0)}`,
    `clipped=${Number(trace.clipped_count || 0)}`,
    `omitted=${Number(trace.omitted_count || 0)}`,
    `chars=${Number(trace.context_chars || 0)}`,
    `docs_budget=${Number(trace.context_docs_budget || 0)}`,
    `total_ms=${Number(timings.provider_worker_total_ms || timings.total_ms || 0)}`,
    `pre_search_ms=${Number(timings.pre_search_ms || 0)}`,
    `search_ms=${Number(timings.search_ms || timings.search_total_ms || 0)}`,
    `post_search_ms=${Number(timings.post_search_ms || 0)}`,
    `bm25_ms=${Number(timings.search_bm25_ms || timings.search_fts_ms || 0)}`,
    `fts_ms=${Number(timings.search_fts_ms || 0)}`,
    `semantic_ms=${Number(timings.search_semantic_ms || 0)}`,
    `graph_ms=${Number(timings.search_graph_ms || 0)}`,
    `ranking_ms=${Number(timings.search_ranking_ms || 0)}`,
    `hydrate_ms=${Number(timings.search_hydrate_ms || 0)}`,
    `map_ms=${Number(timings.map_docs_ms || 0)}`,
    `budget_ms=${Number(timings.adaptive_budget_ms || 0)}`,
    `pack_ms=${Number(timings.context_pack_ms || 0)}`,
    `compact_ms=${Number(timings.compaction_ms || 0)}`,
    `repack_ms=${Number(timings.context_repack_ms || 0)}`,
    `trace_ms=${Number(timings.trace_finalize_ms || 0)}`,
    `inject_ms=${Number(timings.inject_ms || 0)}`,
    `worker_overhead_ms=${Number(timings.provider_worker_overhead_ms || 0)}`,
    `ctx_window=${Number(trace.model_context_tokens || 0)}`,
    `ctx_fit=${Boolean(trace.context_window_fit)}`,
    `compact_attempted=${Boolean(trace.compaction_attempted)}`,
    `compact_strategy=${compactLogField(trace.compaction_strategy || '', 32)}`,
    `compact_target=${Number(trace.compaction_target_chars || 0)}`,
    `upstream_budget=${Boolean(trace.upstream_prompt_budget_applied)}`,
    `upstream_bytes=${Number(trace.upstream_prompt_estimated_bytes || 0)}`,
    `history_compact=${Boolean(trace.history_compaction_applied)}`,
    `history_msgs=${Number(trace.history_compaction_preserved_message_count || 0)}/${Number(trace.history_compaction_original_message_count || 0)}`,
    `history_summary_chars=${Number(trace.history_compaction_summary_chars || 0)}`,
    `stream_mode=${compactLogField(trace.large_rag_stream_mode || '', 32)}`,
    `err_fallback=${Boolean(trace.rag_error_fallback_attempted)}`,
    `err_strategy=${compactLogField(trace.rag_error_fallback_strategy || '', 32)}`,
    `err_ok=${trace.rag_error_fallback_success === true}`
  ].join(' ');
}

function compactMcpSearchTrace(value: any = {}) {
  const trace = value && typeof value === 'object' ? value : {};
  const safeText = (input, maxLength = 240) => String(input || '')
    .replace(/((?:token|key|secret|password)[^=:\s]{0,40}[=:])[^\s,;]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .slice(0, maxLength);
  return {
    enabled: trace.enabled === true,
    skipped: trace.skipped === true,
    skip_reason: safeText(trace.skip_reason, 120),
    attempted_server_count: Number(trace.attempted_server_count || 0),
    searched_server_count: Number(trace.searched_server_count || 0),
    retrieved_count: Number(trace.retrieved_count || 0),
    error_count: Number(trace.error_count || 0),
    duration_ms: Number(trace.duration_ms || 0),
    servers: Array.isArray(trace.servers) ? trace.servers.slice(0, 10).map((row) => ({
      id: safeText(row?.id, 160),
      title: safeText(row?.title, 160),
      tool: safeText(row?.tool, 160),
      retrieved_count: Number(row?.retrieved_count || 0),
      connection_reused: row?.connection_reused === true,
      wait_ms: Math.max(0, Number(row?.wait_ms || 0)),
      discovery_ms: Math.max(0, Number(row?.discovery_ms || 0)),
      tool_ms: Math.max(0, Number(row?.tool_ms || 0)),
      restart_count: Math.max(0, Number(row?.restart_count || 0)),
      skipped: safeText(row?.skipped, 160),
      error: safeText(row?.error, 240)
    })) : [],
    errors: Array.isArray(trace.errors) ? trace.errors.slice(0, 10).map((row) => safeText(row, 240)) : []
  };
}

function compactRagTraceForHeader(trace: any = {}) {
  if (!trace || typeof trace !== 'object') return {};
  return {
    requested_top_k: Number(trace.requested_top_k || 0),
    retrieved_count: Number(trace.retrieved_count || 0),
    selected_before_budget_count: Number(trace.selected_before_budget_count || 0),
    included_count: Number(trace.included_count || 0),
    compacted_count: Number(trace.compacted_count || 0),
    clipped_count: Number(trace.clipped_count || 0),
    omitted_count: Number(trace.omitted_count || 0),
    context_chars: Number(trace.context_chars || 0),
    context_docs_budget: Number(trace.context_docs_budget || 0),
    context_total_budget: Number(trace.context_total_budget || 0),
    upstream_prompt_budget_bytes: Number(trace.upstream_prompt_budget_bytes || 0),
    upstream_prompt_budget_target_bytes: Number(trace.upstream_prompt_budget_target_bytes || 0),
    upstream_prompt_original_estimated_bytes: Number(trace.upstream_prompt_original_estimated_bytes || 0),
    upstream_prompt_estimated_bytes: Number(trace.upstream_prompt_estimated_bytes || 0),
    upstream_prompt_budget_applied: trace.upstream_prompt_budget_applied === true,
    upstream_prompt_compacted_count: Number(trace.upstream_prompt_compacted_count || 0),
    upstream_prompt_omitted_count: Number(trace.upstream_prompt_omitted_count || 0),
    history_compaction_applied: trace.history_compaction_applied === true,
    history_compaction_original_message_count: Number(trace.history_compaction_original_message_count || 0),
    history_compaction_preserved_message_count: Number(trace.history_compaction_preserved_message_count || 0),
    history_compaction_summary_chars: Number(trace.history_compaction_summary_chars || 0),
    large_rag_stream_mode: String(trace.large_rag_stream_mode || ''),
    search_candidate_limit: Number(trace.search_candidate_limit || 0),
    search_candidate_counts: trace.search_candidate_counts && typeof trace.search_candidate_counts === 'object'
      ? trace.search_candidate_counts
      : {},
    mcp_search: compactMcpSearchTrace(trace.mcp_search),
    timings: trace.timings && typeof trace.timings === 'object' ? trace.timings : {},
    adaptive_context_window: Boolean(trace.adaptive_context_window),
    context_window_fit: Boolean(trace.context_window_fit),
    model_context_tokens: Number(trace.model_context_tokens || 0),
    input_budget_tokens: Number(trace.input_budget_tokens || 0),
    non_rag_prompt_tokens: Number(trace.non_rag_prompt_tokens || 0),
    rag_budget_tokens: Number(trace.rag_budget_tokens || 0),
    estimated_total_input_tokens: Number(trace.estimated_total_input_tokens || 0),
    compaction_attempted: Boolean(trace.compaction_attempted),
    compaction_strategy: String(trace.compaction_strategy || ''),
    balanced_compaction: Boolean(trace.balanced_compaction),
    compaction_target_chars: Number(trace.compaction_target_chars || 0),
    compaction_candidate_count: Number(trace.compaction_candidate_count || 0),
    compaction_compacted_hit_count: Number(trace.compaction_compacted_hit_count || 0),
    compaction_doc_limit: Number(trace.compaction_doc_limit || 0),
    compaction_requested_tokens: Number(trace.compaction_requested_tokens || 0),
    compaction_available_context_tokens: Number(trace.compaction_available_context_tokens || 0),
    compaction_estimated_input_tokens: Number(trace.compaction_estimated_input_tokens || 0),
    compaction_reduced_included_count: Boolean(trace.compaction_reduced_included_count),
    rag_error_fallback_attempted: Boolean(trace.rag_error_fallback_attempted),
    rag_error_fallback_reason: String(trace.rag_error_fallback_reason || ''),
    rag_error_fallback_status: Number(trace.rag_error_fallback_status || 0),
    rag_error_fallback_strategy: String(trace.rag_error_fallback_strategy || ''),
    rag_error_fallback_success: trace.rag_error_fallback_success === true,
    rag_error_fallback_status_after_retry: Number(trace.rag_error_fallback_status_after_retry || 0),
    rag_error_fallback_included_count: Number(trace.rag_error_fallback_included_count || 0),
    rag_error_fallback_context_chars: Number(trace.rag_error_fallback_context_chars || 0),
    rag_error_fallback_long_context: trace.rag_error_fallback_long_context && typeof trace.rag_error_fallback_long_context === 'object'
      ? {
          group_count: Number(trace.rag_error_fallback_long_context.groupCount || trace.rag_error_fallback_long_context.group_count || 0),
          group_size: Number(trace.rag_error_fallback_long_context.groupSize || trace.rag_error_fallback_long_context.group_size || 0),
          partial_count: Number(trace.rag_error_fallback_long_context.partialCount || trace.rag_error_fallback_long_context.partial_count || 0)
        }
      : null,
    included_hits: Array.isArray(trace.included_hits)
      ? trace.included_hits.slice(0, 20).map((row) => ({
          citation_id: String(row?.citation_id || ''),
          source_uri: String(row?.source_uri || ''),
          title: String(row?.title || ''),
          section_path: String(row?.section_path || ''),
          matched_child_id: String(row?.matched_child_id || ''),
          start_line: Number(row?.start_line || 0),
          end_line: Number(row?.end_line || 0),
          pack: String(row?.pack || ''),
          score: Number(row?.score || 0)
        }))
      : [],
    omitted_hits: Array.isArray(trace.omitted_hits) ? trace.omitted_hits.slice(0, 8) : []
  };
}

function ragTraceHeaderValue(trace: any = {}) {
  try {
    return Buffer.from(JSON.stringify(compactRagTraceForHeader(trace)), 'utf8').toString('base64');
  } catch {
    return '';
  }
}

function validateRequestBody(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, status: 400, message: 'Invalid JSON body', code: 'invalid_json' };
  }
  if (typeof body.model !== 'string' || body.model.trim() === '') {
    return { ok: false, status: 400, message: 'model is required', code: 'invalid_model' };
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return { ok: false, status: 400, message: 'messages is required', code: 'invalid_messages' };
  }
  let imagePartCount = 0;
  for (const msg of body.messages) {
    if (!msg || !['system', 'user', 'assistant', 'tool'].includes(msg.role)) {
      return { ok: false, status: 400, message: 'invalid role', code: 'invalid_role' };
    }
    const assistantToolCallWithNullContent = msg.role === 'assistant' && msg.content == null && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0;
    if (!assistantToolCallWithNullContent && typeof msg.content !== 'string' && !Array.isArray(msg.content)) {
      return { ok: false, status: 400, message: 'invalid content', code: 'invalid_messages' };
    }
    if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        const valid = validateChatContentPart(part);
        if (!valid.ok) {
          return { ok: false, status: 400, message: 'invalid content-part array', code: 'invalid_messages' };
        }
        if (valid.image) imagePartCount += 1;
      }
      if (imagePartCount > MAX_CHAT_IMAGE_PARTS) {
        return { ok: false, status: 400, message: 'invalid content-part array', code: 'invalid_messages' };
      }
    }
  }
  if (body.stream != null && typeof body.stream !== 'boolean') {
    return { ok: false, status: 400, message: 'stream must be boolean', code: 'invalid_stream' };
  }
  if (body.n != null) {
    const n = Number(body.n);
    if (!Number.isInteger(n) || n <= 0) {
      return { ok: false, status: 400, message: 'n must be positive integer', code: 'invalid_messages' };
    }
    if (n > 1) {
      return { ok: false, status: 400, message: 'n>1 is not supported in MVP', code: 'unsupported_n' };
    }
  }
  if (body.temperature != null && (typeof body.temperature !== 'number' || Number.isNaN(body.temperature))) {
    return { ok: false, status: 400, message: 'temperature must be number', code: 'invalid_messages' };
  }
  if (body.temperature != null && (body.temperature < 0 || body.temperature > 2)) {
    return { ok: false, status: 400, message: 'temperature out of range', code: 'invalid_messages' };
  }
  if (body.top_p != null && (typeof body.top_p !== 'number' || Number.isNaN(body.top_p))) {
    return { ok: false, status: 400, message: 'top_p must be number', code: 'invalid_messages' };
  }
  if (body.top_p != null && (body.top_p <= 0 || body.top_p > 1)) {
    return { ok: false, status: 400, message: 'top_p out of range', code: 'invalid_messages' };
  }
  if (body.max_tokens != null) {
    const maxTokens = Number(body.max_tokens);
    if (!Number.isInteger(maxTokens) || maxTokens <= 0) {
      return { ok: false, status: 400, message: 'max_tokens must be positive integer', code: 'invalid_messages' };
    }
  }
  if (body.stop != null) {
    const isString = typeof body.stop === 'string';
    const isStringArray = Array.isArray(body.stop) && body.stop.every((v) => typeof v === 'string');
    if (!isString && !isStringArray) {
      return { ok: false, status: 400, message: 'stop must be string|string[]', code: 'invalid_messages' };
    }
  }
  const docTopKRaw = body?.metadata?.rag?.doc_top_k;
  if (docTopKRaw != null) {
    const docTopK = Number(docTopKRaw);
    if (!Number.isInteger(docTopK) || docTopK <= 0) {
      return { ok: false, status: 400, message: 'metadata.rag.doc_top_k must be positive integer', code: 'invalid_messages' };
    }
  }
  return { ok: true };
}

function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let rejected = false;
    const chunks = [];

    req.on('data', (chunk) => {
      if (rejected) return;
      size += chunk.length;
      if (size > maxBytes) {
        rejected = true;
        chunks.length = 0;
        reject({ status: 413, message: 'Request entity too large', code: 'request_too_large' });
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (rejected) return;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw));
      } catch {
        reject({ status: 400, message: 'Invalid JSON', code: 'invalid_json' });
      }
    });

    req.on('error', (err) => {
      if (rejected) return;
      reject({ status: 500, message: err.message, code: 'internal_error' });
    });
  });
}

function isLoopbackAddress(address) {
  const raw = String(address || '').trim().toLowerCase();
  const clean = raw.startsWith('::ffff:') ? raw.slice('::ffff:'.length) : raw;
  return clean === '::1' || clean === '0:0:0:0:0:0:0:1' || clean === 'localhost' || /^127\./.test(clean);
}

function assertLocalRestRequest(req) {
  if (req.headers.authorization) {
    return {
      ok: false,
      status: 400,
      message: 'Authorization header is not supported for local wiki REST APIs',
      code: 'auth_header_not_supported'
    };
  }
  if (!isLoopbackAddress(req.socket?.remoteAddress)) {
    return {
      ok: false,
      status: 403,
      message: 'Wiki REST APIs are local-only',
      code: 'local_only'
    };
  }
  return { ok: true };
}

const FORBIDDEN_REST_INPUT_KEYS = new Set([
  'token',
  'apikey',
  'api_key',
  'authorization',
  'auth',
  'bearer',
  'baseurl',
  'base_url',
  'headers',
  'upstream',
  'model'
]);

function findForbiddenRestInputKey(value, prefix = '') {
  if (!value || typeof value !== 'object') return '';
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findForbiddenRestInputKey(value[index], `${prefix}[${index}]`);
      if (found) return found;
    }
    return '';
  }
  for (const [key, child] of Object.entries(value)) {
    const normalized = String(key || '').replace(/[-_\s]/g, '').toLowerCase();
    const childPath = prefix ? `${prefix}.${key}` : key;
    if (FORBIDDEN_REST_INPUT_KEYS.has(normalized) || FORBIDDEN_REST_INPUT_KEYS.has(String(key || '').toLowerCase())) {
      return childPath;
    }
    const found = findForbiddenRestInputKey(child, childPath);
    if (found) return found;
  }
  return '';
}

function validateNoExternalRuntimeInput(body) {
  const found = findForbiddenRestInputKey(body);
  if (!found) return { ok: true };
  return {
    ok: false,
    status: 400,
    message: `Runtime connection values are managed by the app and cannot be supplied in this API: ${found}`,
    code: 'external_runtime_input_not_allowed'
  };
}

function normalizeTagsInput(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 32);
  if (typeof value === 'string') return value.split(/[,\n]/).map((item) => item.trim()).filter(Boolean).slice(0, 32);
  return [];
}

function validateWikiRestDocBody(body): any {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, message: 'Invalid JSON body', code: 'invalid_json' };
  }
  const forbidden = validateNoExternalRuntimeInput(body);
  if (!forbidden.ok) return forbidden;
  const mode = String(body.mode || 'upsert').trim().toLowerCase();
  if (!new Set(['create', 'update', 'upsert', 'skip']).has(mode)) {
    return { ok: false, status: 400, message: 'mode must be create|update|upsert|skip', code: 'invalid_mode' };
  }
  const docPath = String(body.path || '').trim().replaceAll('\\', '/');
  if (!docPath || !docPath.startsWith('wiki/') || !docPath.endsWith('.md')) {
    return { ok: false, status: 400, message: 'path must be a wiki/*.md path', code: 'invalid_wiki_path' };
  }
  if (docPath.includes('/../') || docPath.includes('/./') || docPath.startsWith('/') || /^[A-Za-z]:/.test(docPath)) {
    return { ok: false, status: 400, message: 'path contains unsafe segments', code: 'invalid_wiki_path' };
  }
  const hasBody = Object.prototype.hasOwnProperty.call(body, 'bodyMarkdown')
    || Object.prototype.hasOwnProperty.call(body, 'body_markdown')
    || Object.prototype.hasOwnProperty.call(body, 'markdown');
  if (!hasBody) {
    return { ok: false, status: 400, message: 'bodyMarkdown is required', code: 'body_required' };
  }
  const docInput: any = {
    layer: 'wiki',
    path: docPath,
    bodyMarkdown: String(body.bodyMarkdown ?? body.body_markdown ?? body.markdown ?? '')
  };
  if (body.type != null) docInput.type = String(body.type || '').trim();
  if (body.title != null) docInput.title = String(body.title || '').trim();
  if (body.summary != null) docInput.summary = String(body.summary || '').trim();
  if (body.category != null) docInput.category = String(body.category || '').trim();
  if (body.tags != null) docInput.tags = normalizeTagsInput(body.tags);
  if (body.sourceUri != null || body.source_uri != null) {
    docInput.sourceUri = String(body.sourceUri || body.source_uri || '').trim();
  }
  if (body.sourcePath != null || body.source_path != null) {
    docInput.sourcePath = String(body.sourcePath || body.source_path || '').trim();
  }
  if (body.sourceRevision != null || body.source_revision != null) {
    const sourceRevision = Number(body.sourceRevision ?? body.source_revision);
    if (!Number.isInteger(sourceRevision) || sourceRevision <= 0) {
      return { ok: false, status: 400, message: 'sourceRevision must be a positive integer', code: 'invalid_source_revision' };
    }
    docInput.sourceRevision = sourceRevision;
  }
  if (body.sourceHash != null || body.source_hash != null) {
    docInput.sourceHash = String(body.sourceHash || body.source_hash || '').trim().slice(0, 128);
  }
  if (body.managementMode != null || body.management_mode != null) {
    docInput.managementMode = String(body.managementMode || body.management_mode || '').trim().slice(0, 64);
  }
  if (body.claims != null || body.wiki_claims != null) {
    const claims = body.claims ?? body.wiki_claims;
    if (!Array.isArray(claims)) {
      return { ok: false, status: 400, message: 'claims must be an array', code: 'invalid_claims' };
    }
    docInput.claims = claims.slice(0, 2000).map((row) => ({ ...(row && typeof row === 'object' ? row : {}) }));
  }
  if (body.evidence != null || body.wiki_evidence != null) {
    const evidence = body.evidence ?? body.wiki_evidence;
    if (!Array.isArray(evidence)) {
      return { ok: false, status: 400, message: 'evidence must be an array', code: 'invalid_evidence' };
    }
    docInput.evidence = evidence.slice(0, 4000).map((row) => ({ ...(row && typeof row === 'object' ? row : {}) }));
  }
  if (body.sourceLinks != null || body.source_links != null) {
    const sourceLinks = body.sourceLinks ?? body.source_links;
    if (!Array.isArray(sourceLinks)) {
      return { ok: false, status: 400, message: 'sourceLinks must be an array', code: 'invalid_source_links' };
    }
    docInput.sourceLinks = sourceLinks.slice(0, 1000).map((row) => ({ ...(row && typeof row === 'object' ? row : {}) }));
  }
  docInput.editOrigin = 'api';
  docInput.changeSummary = String(body.changeSummary || body.change_summary || 'REST Wiki write').trim().slice(0, 1024);
  return {
    ok: true,
    mode,
    docPath,
    docInput
  };
}

function validateWikiRestQueryBody(body, live): any {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, status: 400, message: 'Invalid JSON body', code: 'invalid_json' };
  }
  const forbidden = validateNoExternalRuntimeInput(body);
  if (!forbidden.ok) return forbidden;
  const query = String(body.query || body.question || '').trim();
  if (!query) return { ok: false, status: 400, message: 'query is required', code: 'query_required' };
  if (query.length > 16000) {
    return { ok: false, status: 400, message: 'query is too long', code: 'query_too_long' };
  }
  const topKRaw = body.topK ?? body.top_k ?? body.limit;
  if (topKRaw != null) {
    const topK = Number(topKRaw);
    if (!Number.isInteger(topK) || topK <= 0) {
      return { ok: false, status: 400, message: 'topK must be a positive integer', code: 'invalid_top_k' };
    }
  }
  const { safeDocTopK } = resolveTopK({ doc_top_k: topKRaw }, live.ragDefaults);
  return { ok: true, query, topK: safeDocTopK };
}

function decodeRagTraceHeader(value) {
  const text = String(value || '').trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(Buffer.from(text, 'base64').toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function citationPathFromSourceUri(sourceUri, fallback = '') {
  const text = String(sourceUri || '').trim();
  if (text.startsWith('wiki:')) return text.slice('wiki:'.length);
  return String(fallback || text || '').trim();
}

function citationsFromRagTrace(trace: any = {}) {
  const rows = Array.isArray(trace?.included_hits) ? trace.included_hits : [];
  return rows.map((row, index) => ({
    citationId: String(row?.citation_id || `D${index + 1}`),
    path: citationPathFromSourceUri(row?.source_uri, row?.section_path || row?.matched_child_id || ''),
    sourceUri: String(row?.source_uri || ''),
    title: String(row?.title || ''),
    sectionPath: String(row?.section_path || ''),
    startLine: Number(row?.start_line || 0),
    endLine: Number(row?.end_line || 0),
    score: Number(row?.score || 0)
  })).filter((row) => row.path || row.sourceUri || row.title);
}

function selfCallHostForProvider(host) {
  const value = String(host || '').trim();
  if (value === '::1' || value === '::') return '[::1]';
  return '127.0.0.1';
}

async function runInternalWikiQuery({ server, host, providerKey, live, query, topK, signal }) {
  const address = server.address();
  const effectivePort = address && typeof address === 'object' ? address.port : live.port;
  const url = `http://${selfCallHostForProvider(host)}:${effectivePort}${live.apiPaths.providerChatCompletionsPath}`;
  const body = {
    model: live.defaultModelId || 'local-mvp-model',
    messages: [{ role: 'user', content: query }],
    stream: false,
    metadata: {
      thread_id: 'wiki-rest-api',
      rag: {
        enabled: true,
        doc_top_k: topK
      }
    }
  };
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${providerKey}`
    },
    body: JSON.stringify(body),
    signal
  });
  const text = await resp.text();
  const payload = parseJsonSafe(text);
  if (!resp.ok) {
    const message = payload?.error?.message || text || `Internal query failed with status ${resp.status}`;
    const err: any = new Error(message);
    err.status = resp.status;
    err.code = payload?.error?.code || 'internal_query_failed';
    throw err;
  }
  const ragTrace = decodeRagTraceHeader(resp.headers.get('x-rag-trace'));
  const answer = extractAssistantTextFromCompletionPayload(payload);
  const citations = citationsFromRagTrace(ragTrace);
  return {
    payload,
    answer,
    ragTrace,
    citations,
    citationAudit: auditCitations(answer, { ragTrace, citations })
  };
}

function writeSseHeaders(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
}

function startSseHeartbeat(res, options: any = {}) {
  const intervalMs = Math.max(10, Math.floor(Number(options.intervalMs || 15_000)));
  let timer: any = null;
  let stopped = false;
  const onClose = () => stop();
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    timer = null;
    res.removeListener?.('close', onClose);
  };
  const writeHeartbeat = () => {
    if (stopped || res.writableEnded || res.destroyed) {
      stop();
      return;
    }
    try {
      if (!res.headersSent) writeSseHeaders(res);
      res.write(': agentic-heartbeat\n\n');
    } catch {
      stop();
    }
  };
  res.once?.('close', onClose);
  writeHeartbeat();
  if (!stopped) {
    timer = setInterval(writeHeartbeat, intervalMs);
    timer.unref?.();
  }
  return stop;
}

function createChunk(model, delta, finishReason = null) {
  return {
    id: `chatcmpl-${cryptoRandomId()}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        delta,
        finish_reason: finishReason
      }
    ]
  };
}

function cryptoRandomId() {
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}

function createAbortError(reason = 'aborted') {
  const err: any = new Error(String(reason || 'aborted'));
  err.name = 'AbortError';
  err.reason = reason;
  return err;
}

function createContinuationSentinel(reqId) {
  const safeReqId = String(reqId || '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 48);
  const nonce = crypto.randomBytes(8).toString('hex');
  return `<<<LOCAL_RAG_CONTINUE:${safeReqId || 'req'}:${nonce}>>>`;
}

function continuationProtocolMessage(sentinel) {
  return {
    role: 'system',
    content: formatPrompt('provider/continuation-protocol.system.md', { sentinel })
  };
}

function shouldUseContinuationProtocol(body, agenticEnabled) {
  if (agenticEnabled) return false;
  const metadata = body?.metadata?.continuation_protocol || body?.metadata?.continuationProtocol || {};
  if (metadata?.enabled === false) return false;
  if (body?.tool_choice != null || body?.toolChoice != null) return false;
  if (Array.isArray(body?.tools) && body.tools.length > 0) return false;
  const formatType = String(body?.response_format?.type || body?.responseFormat?.type || '').trim();
  if (formatType && formatType !== 'text') return false;
  return true;
}

function withContinuationProtocolMessages(messages, continuationSpec: any = null) {
  const baseMessages = Array.isArray(messages) ? messages : [];
  const sentinel = String(continuationSpec?.sentinel || '').trim();
  if (!sentinel) return [...baseMessages];
  if (baseMessages.some((msg) => msg?.role === 'system' && String(msg?.content || '').includes(sentinel))) {
    return [...baseMessages];
  }
  return injectAfterFirstSystem(baseMessages, continuationProtocolMessage(sentinel));
}

function stripContinuationSentinel(text, sentinel) {
  const marker = String(sentinel || '').trim();
  let raw = String(text || '');
  if (!marker) return { text: raw, found: false };

  let found = false;
  let idx = raw.indexOf(marker);
  while (idx >= 0) {
    found = true;
    let before = raw.slice(0, idx).replace(/[ \t]*$/, '');
    let after = raw.slice(idx + marker.length).replace(/^[ \t]*/, '');
    before = before.replace(/\r?\n[ \t]*$/, '');
    after = after.replace(/^\r?\n[ \t]*/, '');
    const joiner = before && after && !/\s$/.test(before) && !/^\s/.test(after) ? '\n' : '';
    raw = `${before}${joiner}${after}`;
    idx = raw.indexOf(marker);
  }
  return { text: raw, found };
}

function createSentinelTextFilter(sentinel) {
  const marker = String(sentinel || '').trim();
  let pending = '';
  let found = false;

  const prefixTailLength = (text) => {
    const max = Math.min(String(text || '').length, Math.max(0, marker.length - 1));
    for (let len = max; len > 0; len -= 1) {
      if (text.endsWith(marker.slice(0, len))) return len;
    }
    return 0;
  };

  return {
    push(text) {
      const chunk = String(text || '');
      if (!marker) return { text: chunk, found: false };
      pending += chunk;

      let out = '';
      let idx = pending.indexOf(marker);
      while (idx >= 0) {
        found = true;
        out += pending.slice(0, idx).replace(/[ \t]*$/, '').replace(/\r?\n[ \t]*$/, '');
        pending = pending.slice(idx + marker.length).replace(/^[ \t]*(?:\r?\n[ \t]*)?/, '');
        idx = pending.indexOf(marker);
      }

      if (found) {
        out += pending;
        pending = '';
        return { text: out, found };
      }

      const keepChars = prefixTailLength(pending);
      const emitChars = pending.length - keepChars;
      out = pending.slice(0, emitChars);
      pending = pending.slice(emitChars);
      return { text: out, found };
    },
    flush() {
      if (!marker || !pending) return { text: '', found };
      const stripped = stripContinuationSentinel(pending, marker);
      found = found || stripped.found;
      pending = '';
      return { text: stripped.text, found };
    },
    get found() {
      return found;
    }
  };
}

function clampAgenticInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function agenticRunIdFromClientRequest(clientRequestId) {
  const value = String(clientRequestId || '').trim();
  return /^[A-Za-z0-9_.:-]{1,160}$/.test(value) ? value : '';
}

function compactAgenticEvent(event: any = {}) {
  const out: any = {
    type: String(event.type || ''),
    step: Number(event.step || 0)
  };
  if (event.tool) out.tool = String(event.tool || '');
  if (event.callId) out.callId = String(event.callId || '');
  if (event.finishReason) out.finishReason = String(event.finishReason || '');
  if (event.message) out.message = compactLogField(event.message, 240);
  if (event.text) out.text = eventTextField(event.text, 1200);
  if (event.reasoning) out.reasoning = eventTextField(event.reasoning, 1200);
  if (event.input != null) out.input = event.input;
  if (event.output != null) out.output = event.output;
  return out;
}

function agenticEventLogLabel(event: any = {}) {
  const type = String(event.type || '');
  const step = String(event.step || '');
  if (type === 'context_compression') {
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    return `${type}:${String(output.strategy || 'deterministic')}:${String(output.phase || 'completed')}:${step}`;
  }
  if ((type === 'recovery' || type === 'recovery_limit') && event.output?.reason) {
    return `${type}:${String(event.output.reason || '')}:${step}`;
  }
  return `${type}:${event.tool || ''}:${step}`;
}

function logAgenticRecoveryDetail(onLog, reqId, event: any = {}) {
  const type = String(event.type || '');
  if (type === 'context_compression') {
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    onLog([
      `req_id=${reqId}`,
      'agentic_context_compaction=1',
      `strategy=${compactLogField(output.strategy || 'deterministic', 32)}`,
      `phase=${compactLogField(output.phase || 'completed', 24)}`,
      `request_attempt=${Math.max(0, Number(output.requestAttempt || 0))}`,
      `recovery_attempt=${Math.max(0, Number(output.recoveryAttempt || 0))}`,
      `before_messages=${Math.max(0, Number(output.beforeMessageCount || 0))}`,
      `after_messages=${Math.max(0, Number(output.afterMessageCount || 0))}`,
      `before_estimated_tokens=${Math.max(0, Number(output.beforeEstimatedTokens || 0))}`,
      `after_estimated_tokens=${Math.max(0, Number(output.afterEstimatedTokens || 0))}`,
      `reason=${compactLogField(output.reason || 'upstream_input_too_large', 80)}`
    ].join(' '));
    return;
  }
  if (type !== 'recovery' && type !== 'recovery_limit') return;
  const output = event.output && typeof event.output === 'object' ? event.output : {};
  const reason = String(output.reason || '').trim() || 'unknown';
  const count = Number(output.count || 0);
  const max = Number(output.max || 0);
  const countLabel = count > 0 && max > 0 ? `${count}/${max}` : '-';
  const message = String(output.message || '').trim();
  onLog(`req_id=${reqId} agentic_${type} reason=${compactLogField(reason, 80)} step=${event.step || 0} count=${countLabel}${message ? ` message=${compactLogField(message, 180)}` : ''}`);
}

function writeAgenticProgressEvent(res, model, event, onStreamEvent) {
  if (res.destroyed || res.writableEnded) return;
  if (!res.headersSent) writeSseHeaders(res);
  const compact = compactAgenticEvent(event);
  const payload: any = createChunk(model, { agentic_event: compact }, null);
  payload.agentic_event = compact;
  const raw = `data: ${JSON.stringify(payload)}\n\n`;
  res.write(raw);
  onStreamEvent?.(raw);
}

function splitStreamText(text, chunkSize = 180) {
  const raw = String(text || '');
  if (!raw) return [];
  const chunks = [];
  for (let index = 0; index < raw.length; index += chunkSize) {
    chunks.push(raw.slice(index, index + chunkSize));
  }
  return chunks;
}

function agenticErrorCauseDetails(cause: any) {
  if (cause == null) return null;
  if (typeof cause !== 'object') {
    const message = compactLogField(String(cause), 1000);
    return message ? { message } : null;
  }
  const details: any = {};
  for (const field of ['name', 'message', 'code', 'syscall', 'address']) {
    const value = String(cause?.[field] ?? '').trim();
    if (value) details[field] = compactLogField(value, field === 'message' ? 1000 : 240);
  }
  for (const field of ['errno', 'port']) {
    const value = cause?.[field];
    if (typeof value === 'number' && Number.isFinite(value)) details[field] = value;
    else if (typeof value === 'string' && value.trim()) details[field] = compactLogField(value, 120);
  }
  const stack = String(cause?.stack || '').trim();
  if (stack) details.stack = compactLogField(stack, 2000);
  if (Object.keys(details).length) return details;
  const message = compactLogField(String(cause), 1000);
  return message ? { message } : null;
}

function agenticErrorCauseLabel(cause: any) {
  if (!cause || typeof cause !== 'object') return '';
  const code = String(cause.code || cause.name || '').trim();
  const message = String(cause.message || '').trim();
  const label = code && message && code !== message
    ? `${code}: ${message}`
    : code || message;
  return compactLogField(label, 500);
}

function agenticRuntimeErrorEvent(err, step = 0) {
  const baseMessage = String(err?.message || err || 'agentic_runtime_failed').trim() || 'agentic_runtime_failed';
  const cause = agenticErrorCauseDetails(err?.cause);
  const causeLabel = agenticErrorCauseLabel(cause);
  const message = causeLabel && causeLabel !== baseMessage
    ? `${baseMessage} | cause: ${causeLabel}`
    : baseMessage;
  const code = String(err?.code || err?.name || '').trim();
  const timeoutMs = Number(err?.timeoutMs || 0);
  const stack = String(err?.stack || '').trim();
  return {
    type: 'runtime_error',
    step,
    message,
    output: {
      ok: false,
      status: 'failed',
      error: message,
      ...(code ? { code } : {}),
      ...(Number.isFinite(timeoutMs) && timeoutMs > 0 ? { timeoutMs } : {}),
      ...(stack ? { stack: compactLogField(stack, 2000) } : {}),
      ...(cause ? { cause } : {})
    }
  };
}

async function writeAgenticTextStream(res, model, text, onStreamEvent) {
  if (res.destroyed || res.writableEnded) return;
  if (!res.headersSent) writeSseHeaders(res);
  const roleRaw = `data: ${JSON.stringify(createChunk(model, { role: 'assistant' }, null))}\n\n`;
  res.write(roleRaw);
  onStreamEvent?.(roleRaw);
  for (const part of splitStreamText(text)) {
    if (res.destroyed || res.writableEnded) return;
    const raw = `data: ${JSON.stringify(createChunk(model, { content: part }, null))}\n\n`;
    res.write(raw);
    onStreamEvent?.(raw);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const finishRaw = `data: ${JSON.stringify(createChunk(model, {}, 'stop'))}\n\n`;
  res.write(finishRaw);
  onStreamEvent?.(finishRaw);
  res.write('data: [DONE]\n\n');
  res.end();
}

async function writeAgenticErrorStream(res, model, event, onStreamEvent) {
  if (res.destroyed || res.writableEnded) return;
  writeAgenticProgressEvent(res, model, event, onStreamEvent);
  if (res.destroyed || res.writableEnded) return;
  res.write('data: [DONE]\n\n');
  onStreamEvent?.('data: [DONE]\n\n');
  res.end();
}

async function writeCompletionTextStream(res, model, text, onStreamEvent, options: any = {}) {
  if (res.destroyed || res.writableEnded) return;
  if (!res.headersSent) writeSseHeaders(res);
  const roleRaw = `data: ${JSON.stringify(createChunk(model, { role: 'assistant' }, null))}\n\n`;
  res.write(roleRaw);
  onStreamEvent?.(roleRaw);
  for (const part of splitStreamText(options.reasoningText || '')) {
    if (res.destroyed || res.writableEnded) return;
    const raw = `data: ${JSON.stringify(createChunk(model, { reasoning_content: part }, null))}\n\n`;
    res.write(raw);
    onStreamEvent?.(raw);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  for (const part of splitStreamText(text)) {
    if (res.destroyed || res.writableEnded) return;
    const raw = `data: ${JSON.stringify(createChunk(model, { content: part }, null))}\n\n`;
    res.write(raw);
    onStreamEvent?.(raw);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const finishRaw = `data: ${JSON.stringify(createChunk(model, {}, 'stop'))}\n\n`;
  res.write(finishRaw);
  onStreamEvent?.(finishRaw);
  res.write('data: [DONE]\n\n');
  res.end();
}

function relayJsonCompletionTextAsSse(text, res, onStreamEvent, options: any = {}) {
  const payload = parseJsonSafe(text);
  if (!payload || typeof payload !== 'object') {
    const err: any = new Error('invalid_upstream_json_completion');
    err.code = 'invalid_upstream_json_completion';
    throw err;
  }
  const model = String(payload?.model || options.model || 'model');
  const parts = extractAssistantPartsFromCompletionPayload(payload, { preserveWhitespace: true });
  const sentinel = String(options.continuationSentinel || '').trim();
  const stripped = stripContinuationSentinel(parts.content, sentinel);
  const finishReason = completionFinishReason(payload);
  const message = payload?.choices?.[0]?.message || {};
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  if (!res.headersSent) writeSseHeaders(res);
  const writePayload = (value) => {
    const raw = `data: ${JSON.stringify(value)}\n\n`;
    res.write(raw);
    onStreamEvent?.(raw);
  };
  writePayload(createChunk(model, { role: 'assistant' }, null));
  if (parts.reasoning) writePayload(createChunk(model, { reasoning_content: parts.reasoning }, null));
  if (stripped.text) writePayload(createChunk(model, { content: stripped.text }, null));
  if (toolCalls.length) writePayload(createChunk(model, { tool_calls: toolCalls }, null));
  if (finishReason && !(options.suppressLengthFinish && isLengthFinishReason(finishReason)) && !stripped.found) {
    writePayload(createChunk(model, {}, finishReason));
  }
  if (!options.suppressDone) {
    const doneRaw = 'data: [DONE]\n\n';
    res.write(doneRaw);
    onStreamEvent?.(doneRaw);
  }
  if (options.end !== false) res.end();
  return {
    doneSeen: true,
    assistantText: stripped.text,
    reasoningText: parts.reasoning,
    finishReason,
    sentinelFound: stripped.found,
    transportMode: 'json_sse_compat'
  };
}

async function relayJsonCompletionAsSse(upstreamResp, res, onStreamEvent, options: any = {}) {
  return relayJsonCompletionTextAsSse(await upstreamResp.text(), res, onStreamEvent, options);
}

async function relayUpstreamStream(upstreamResp, res, onStreamEvent, options: any = {}) {
  if (!upstreamResp.body) {
    throw new Error('upstream_stream_missing_body');
  }
  const contentType = String(upstreamResp?.headers?.get?.('content-type') || '').toLowerCase();
  if (contentType && !contentType.includes('event-stream')) {
    return relayJsonCompletionAsSse(upstreamResp, res, onStreamEvent, options);
  }
  const onActivity = typeof options.onActivity === 'function' ? options.onActivity : null;
  const suppressDone = Boolean(options.suppressDone);
  const suppressLengthFinish = Boolean(options.suppressLengthFinish);
  const continuationSentinel = String(options.continuationSentinel || '').trim();
  const sentinelFilter = createSentinelTextFilter(continuationSentinel);
  const defaultModel = String(options.model || 'model');
  const reader = upstreamResp.body.getReader();
  const decoder = new TextDecoder();
  let prefetchedText = '';
  let prefetchDone = false;
  if (!contentType) {
    try {
      while (!prefetchDone && !prefetchedText.trimStart()) {
        const { done, value } = await reader.read();
        prefetchDone = done;
        if (!done && value) {
          onActivity?.();
          prefetchedText += decoder.decode(value, { stream: true });
        }
      }
      const firstBodyChar = prefetchedText.trimStart().charAt(0);
      if (firstBodyChar === '{' || firstBodyChar === '[') {
        while (!prefetchDone) {
          const { done, value } = await reader.read();
          prefetchDone = done;
          if (!done && value) {
            onActivity?.();
            prefetchedText += decoder.decode(value, { stream: true });
          }
        }
        prefetchedText += decoder.decode();
        try {
          return relayJsonCompletionTextAsSse(prefetchedText, res, onStreamEvent, options);
        } finally {
          try {
            reader.releaseLock?.();
          } catch {
            // Ignore release races after EOF/error.
          }
        }
      }
    } catch (err) {
      try {
        await reader.cancel(err);
      } catch {
        // Ignore cancellation failures on an already errored stream.
      }
      try {
        reader.releaseLock?.();
      } catch {
        // Ignore release races after cancel/error.
      }
      throw err;
    }
  }
  if (!res.headersSent) writeSseHeaders(res);
  let doneSeen = false;
  let carry = prefetchedText;
  let assistantText = '';
  let reasoningText = '';
  let finishReason = '';
  let sentinelFound = false;
  let terminalSeen = false;

  const writeRaw = (raw) => {
    res.write(raw);
    onStreamEvent?.(raw);
  };
  const payloadModel = (payload) => String(payload?.model || options.model || defaultModel || 'model');
  const writePayload = (payload) => {
    writeRaw(`data: ${JSON.stringify(payload)}\n\n`);
  };
  const writeContent = (text, sourcePayload = null) => {
    const content = String(text || '');
    if (!content) return;
    assistantText += content;
    const choices = Array.isArray(sourcePayload?.choices) ? [...sourcePayload.choices] : null;
    if (choices?.length) {
      const choice = choices[0] && typeof choices[0] === 'object' ? { ...choices[0] } : {};
      const sourceDelta = choice.delta && typeof choice.delta === 'object' ? choice.delta : {};
      choice.delta = { content };
      const sourceReasoning = reasoningTextFromDelta(sourceDelta);
      if (typeof sourceDelta.content === 'string' && sourceReasoning) {
        choice.delta.reasoning_content = sourceReasoning;
      }
      choice.finish_reason = null;
      choices[0] = choice;
      writePayload({ ...(sourcePayload || {}), choices });
      return;
    }
    writePayload(createChunk(payloadModel(sourcePayload), { content }, null));
  };
  const flushSentinelFilter = (sourcePayload = null) => {
    if (!continuationSentinel) return;
    const flushed = sentinelFilter.flush();
    sentinelFound = sentinelFound || flushed.found;
    if (flushed.found) terminalSeen = true;
    writeContent(flushed.text, sourcePayload);
  };
  const writeNonContentDelta = (payload, choice, delta) => {
    const rest = { ...(delta || {}) };
    delete rest.content;
    delete rest.reasoning_content;
    if (!Object.keys(rest).length) return;
    const choices = Array.isArray(payload?.choices) ? [...payload.choices] : [];
    choices[0] = { ...(choice || {}), delta: rest, finish_reason: null };
    writePayload({ ...(payload || {}), choices });
  };
  const writeFinish = (reason, sourcePayload = null) => {
    const normalized = String(reason || '').trim();
    if (!normalized) return;
    const choices = Array.isArray(sourcePayload?.choices) ? [...sourcePayload.choices] : null;
    if (choices?.length) {
      const choice = choices[0] && typeof choices[0] === 'object' ? { ...choices[0] } : {};
      choice.delta = {};
      choice.finish_reason = normalized;
      choices[0] = choice;
      writePayload({ ...(sourcePayload || {}), choices });
      return;
    }
    writePayload(createChunk(payloadModel(sourcePayload), {}, normalized));
  };

  const handleFrame = (frame) => {
    if (!frame.trim()) return false;
    const dataLines = extractSseDataLines(frame);
    if (dataLines.length === 0) {
      writeRaw(`${frame}\n\n`);
      return false;
    }

    const data = dataLines.join('\n');
    if (data === '[DONE]') {
      doneSeen = true;
      terminalSeen = true;
      flushSentinelFilter();
      if (!suppressDone) writeRaw(`${frame}\n\n`);
      return true;
    }

    const parsed = parseJsonSafe(data);
    if (!parsed) {
      throw new Error('invalid_upstream_sse_json');
    }
    const choice = parsed?.choices?.[0] || {};
    const delta = choice.delta && typeof choice.delta === 'object' ? choice.delta : {};
    const contentDelta = typeof delta.content === 'string' ? delta.content : '';
    const reasoningDelta = reasoningTextFromDelta(delta);
    const deltaText = visibleDeltaText(delta);
    const reason = String(choice.finish_reason || choice.finishReason || '').trim();
    if (reason) {
      finishReason = reason;
      terminalSeen = true;
    }

    if (!continuationSentinel) {
      if (contentDelta) assistantText += contentDelta;
      if (reasoningDelta) reasoningText += reasoningDelta;
      if (suppressLengthFinish && isLengthFinishReason(reason) && !deltaText) return terminalSeen;
      writeRaw(`${frame}\n\n`);
      return terminalSeen;
    }

    if (reasoningDelta) reasoningText += reasoningDelta;
    if (typeof deltaText === 'string') {
      writeNonContentDelta(parsed, choice, delta);
      const filtered = sentinelFilter.push(deltaText);
      sentinelFound = sentinelFound || filtered.found;
      if (filtered.found) terminalSeen = true;
      writeContent(filtered.text, normalizeVisibleDeltaPayload(parsed, choice, delta, deltaText));
    } else {
      flushSentinelFilter(parsed);
    }

    if (!reason) {
      if (typeof deltaText !== 'string') writeRaw(`${frame}\n\n`);
      return terminalSeen;
    }

    flushSentinelFilter(parsed);
    if (suppressLengthFinish && isLengthFinishReason(reason)) return true;
    if (sentinelFound) return true;
    writeFinish(reason, parsed);
    return true;
  };

  const attachPartialStreamState = (err) => {
    if (err && typeof err === 'object') {
      err.partialAssistantText = String(assistantText || '');
      err.partialReasoningText = String(reasoningText || '');
      err.streamDoneSeen = doneSeen;
      err.streamFinishReason = finishReason;
    }
    return err;
  };

  try {
    readLoop: while (true) {
      if (carry) {
        const shifted = shiftSseFrames(carry);
        carry = shifted.remaining;
        for (const frame of shifted.frames) {
          if (handleFrame(frame)) break readLoop;
        }
      }
      if (prefetchDone) break;
      const { done, value } = await reader.read();
      if (done) break;
      onActivity?.();
      carry += decoder.decode(value, { stream: true });
      const shifted = shiftSseFrames(carry);
      carry = shifted.remaining;
      for (const frame of shifted.frames) {
        if (handleFrame(frame)) break readLoop;
      }
    }

    if (terminalSeen) {
      try {
        await reader.cancel(doneSeen ? 'sse_done' : 'sse_finish_reason');
      } catch {
        // The upstream may have already closed after the terminal frame.
      }
    } else {
      carry += decoder.decode();
      const flushed = shiftSseFrames(carry);
      carry = flushed.remaining;
      for (const frame of flushed.frames) {
        if (handleFrame(frame)) break;
      }
      const tail = carry.trim();
      if (tail && !terminalSeen) handleFrame(tail);
    }
    flushSentinelFilter();

    if (!terminalSeen) {
      onStreamEvent('stream_truncated');
      const err: any = new Error('provider_stream_terminated');
      err.code = 'provider_stream_terminated';
      throw err;
    }
    if (options.end !== false) res.end();
    return {
      doneSeen,
      assistantText,
      reasoningText,
      finishReason,
      sentinelFound,
      transportMode: 'upstream_stream'
    };
  } catch (err) {
    try {
      await reader.cancel(err);
    } catch {
      // Ignore cancellation failures on an already errored stream.
    }
    throw attachPartialStreamState(err);
  } finally {
    try {
      reader.releaseLock?.();
    } catch {
      // Ignore release races after cancel/error.
    }
  }
}

async function writeMockStream(res, model, answer, onStreamEvent) {
  writeSseHeaders(res);
  const chunks = [
    createChunk(model, { role: 'assistant' }, null),
    ...answer
      .split(/(\s+)/)
      .filter(Boolean)
      .map((part) => createChunk(model, { content: part }, null)),
    createChunk(model, {}, 'stop')
  ];

  for (const chunk of chunks) {
    if (res.destroyed || res.writableEnded) {
      onStreamEvent('mock_stream_client_disconnected');
      return;
    }
    const line = `data: ${JSON.stringify(chunk)}\n\n`;
    res.write(line);
    onStreamEvent(line);
    await new Promise((r) => setTimeout(r, 10));
  }
  res.write('data: [DONE]\n\n');
  res.end();
}

function visibleDeltaText(delta) {
  if (typeof delta?.content === 'string') {
    const reasoning = reasoningTextFromDelta(delta);
    return reasoning && delta.content === reasoning
      ? undefined
      : delta.content;
  }
  return undefined;
}

function normalizeVisibleDeltaPayload(payload, choice, delta, content) {
  const choices = Array.isArray(payload?.choices) ? [...payload.choices] : [];
  const nextChoice = choice && typeof choice === 'object' ? { ...choice } : {};
  const nextDelta = delta && typeof delta === 'object' ? { ...delta } : {};
  if (typeof nextDelta.reasoning_content === 'string' && typeof delta?.content !== 'string') {
    delete nextDelta.reasoning_content;
  }
  nextDelta.content = String(content || '');
  nextChoice.delta = nextDelta;
  choices[0] = nextChoice;
  return {
    ...(payload || {}),
    choices
  };
}

async function forwardNonStream(upstreamResp, res) {
  const text = await upstreamResp.text();
  const payload = parseJsonSafe(text) || upstreamErrorPayload(upstreamResp.status, text);
  res.writeHead(upstreamResp.status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
  return {
    status: upstreamResp.status,
    payload
  };
}

function upstreamErrorPayload(status, text) {
  return {
    error: {
      message: String(text || `Upstream HTTP ${status}`).slice(0, 4096),
      type: 'api_error',
      param: null,
      code: 'upstream_bad_response'
    }
  };
}

function completionPayloadWithText(payload, text, finishReason = 'stop') {
  const out = payload && typeof payload === 'object' ? { ...payload } : {};
  const choices = Array.isArray(out.choices) && out.choices.length ? [...out.choices] : [{ index: 0, message: { role: 'assistant', content: '' }, finish_reason: 'stop' }];
  const first = choices[0] && typeof choices[0] === 'object' ? { ...choices[0] } : {};
  const message = first.message && typeof first.message === 'object' ? { ...first.message } : { role: 'assistant' };
  message.role = message.role || 'assistant';
  message.content = String(text || '');
  first.message = message;
  first.finish_reason = finishReason || first.finish_reason || 'stop';
  choices[0] = first;
  out.choices = choices;
  return out;
}

function normalizedCompletionPayload(completion, model = '') {
  const payload = completionPayloadWithText(
    completion?.payload,
    completion?.content,
    completion?.finishReason || 'stop'
  );
  if (!payload.model && model) payload.model = String(model);
  const choice = payload?.choices?.[0];
  const message = choice?.message;
  if (message && completion?.reasoningContent) {
    message.reasoning_content = String(completion.reasoningContent);
  }
  if (message && Array.isArray(completion?.toolCalls) && completion.toolCalls.length) {
    message.tool_calls = completion.toolCalls;
  }
  if (completion?.usage && !payload.usage) payload.usage = completion.usage;
  return payload;
}

function countRegexMatches(text, re) {
  return (String(text || '').match(re) || []).length;
}

function looksLikeIncompleteStructuredText(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  if (countRegexMatches(raw, /```/g) % 2 === 1) return true;
  if (/^[\[{]/.test(raw) && !parseJsonSafe(raw)) {
    const openCurly = countRegexMatches(raw, /\{/g);
    const closeCurly = countRegexMatches(raw, /\}/g);
    const openSquare = countRegexMatches(raw, /\[/g);
    const closeSquare = countRegexMatches(raw, /\]/g);
    if (openCurly > closeCurly || openSquare > closeSquare) return true;
  }
  if (/[,:|([{]\s*$/.test(raw)) return true;
  if (/\n\s*[-*]\s*$/.test(raw)) return true;
  return false;
}

function emptyResponseRetryMessages(baseMessages) {
  return [
    ...baseMessages,
    {
      role: 'assistant',
      content: ''
    },
    {
      role: 'user',
      content: formatPrompt('provider/empty-response-retry.user.md')
    }
  ];
}

async function fetchCompletionPayload({
  baseUrl,
  token,
  upstreamBody,
  modelProfile,
  signal,
  onAttempt,
  apiPaths = null,
  ragConfig = null
}) {
  const upstreamResult = await fetchUpstreamChatCompletion({
    baseUrl,
    token,
    upstreamBody,
    modelProfile,
    signal,
    onAttempt,
    apiPaths,
    ragConfig
  });
  const completion = upstreamResult.completion;
  return {
    completion,
    text: String(completion.errorText || ''),
    payload: completion.ok
      ? normalizedCompletionPayload(completion, upstreamBody?.model)
      : completion.payload,
    url: upstreamResult.url
  };
}

function localUpstreamInputTooLarge(error) {
  const err: any = new Error(String(error?.message || 'Request body exceeds upstream input hard cap'));
  err.code = 'upstream_input_too_large';
  err.status = Number(error?.status || 413);
  return err;
}

function prepareBudgetedAttemptBody(requestBody, { modelProfile, ragConfig }: any = {}) {
  const transformed = transformChatBodyForModel(requestBody, {
    profile: modelProfile,
    includeDefaultExtraBody: true
  }).body;
  const budgeted = fitChatBodyToByteBudget({
    body: transformed,
    ragConfig: ragConfig || {},
    trace: {}
  });
  if (budgeted.error) throw localUpstreamInputTooLarge(budgeted.error);
  const contextState = contextWindowState({
    body: budgeted.body,
    model: budgeted.body?.model,
    modelProfile,
    autoCompactThreshold: ragConfig?.autoCompactThreshold
  });
  if (contextState.hard) throw contextWindowTooLargeError(contextState);
  return budgeted.body;
}

async function completeNonStreamWithContinuation({
  baseUrl,
  token,
  upstreamBody,
  modelProfile,
  signal,
  onAttempt,
  onContinue,
  continuationSpec = null,
  ragConfig = null,
  apiPaths = null
}) {
  const sentinel = String(continuationSpec?.sentinel || '').trim();
  const baseMessages = withContinuationProtocolMessages(upstreamBody?.messages, continuationSpec);
  let requestBody = { ...upstreamBody, stream: false, messages: baseMessages };
  let accumulated = '';
  let accumulatedReasoning = '';
  let lastPayload = null;
  let continuationCount = 0;
  let emptyRetryCount = 0;

  for (let attempt = 0; attempt <= MAX_CHAT_CONTINUATIONS + MAX_EMPTY_CHAT_RETRIES; attempt += 1) {
    const out = await fetchCompletionPayload({
      baseUrl,
      token,
      upstreamBody: prepareBudgetedAttemptBody(requestBody, { modelProfile, ragConfig }),
      modelProfile,
      signal,
      onAttempt,
      apiPaths,
      ragConfig
    });
    if (!out.completion.ok) {
      return {
        ok: false,
        status: out.completion.status,
        text: out.text,
        payload: out.payload,
        continuationCount
      };
    }
    lastPayload = out.payload || {};
    const rawChunk = String(out.completion.content || '');
    const reasoningChunk = String(out.completion.reasoningContent || '');
    if (reasoningChunk) accumulatedReasoning += reasoningChunk;
    const strippedChunk = stripContinuationSentinel(rawChunk, sentinel);
    const chunk = strippedChunk.text;
    accumulated += chunk;
    const finishReason = String(out.completion.finishReason || completionFinishReason(lastPayload));
    const hasReasoningOnlyFinal = !String(rawChunk || '').trim() && Boolean(reasoningChunk.trim());
    const emptyFinal = !String(accumulated || '').trim() && !String(chunk || '').trim() && !hasReasoningOnlyFinal && !isLengthFinishReason(finishReason);
    if (emptyFinal && emptyRetryCount < MAX_EMPTY_CHAT_RETRIES) {
      emptyRetryCount += 1;
      onContinue?.(continuationCount, 'empty_response_retry');
      requestBody = {
        ...upstreamBody,
        stream: false,
        messages: emptyResponseRetryMessages(baseMessages)
      };
      continue;
    }

    const incompleteStop = !isLengthFinishReason(finishReason) && looksLikeIncompleteStructuredText(accumulated);
    const sentinelStop = strippedChunk.found;
    const needsContinuation = isLengthFinishReason(finishReason) || incompleteStop || sentinelStop;
    if (!needsContinuation || continuationCount >= MAX_CHAT_CONTINUATIONS) {
      return {
        ok: true,
        status: out.completion.status,
        payload: completionPayloadWithText(
          lastPayload,
          accumulated,
          needsContinuation ? (isLengthFinishReason(finishReason) ? finishReason || 'length' : 'length') : 'stop'
        ),
        continuationCount,
        emptyRetryCount,
        reasoningText: accumulatedReasoning
      };
    }
    continuationCount += 1;
    onContinue?.(continuationCount, sentinelStop ? 'continuation_sentinel' : incompleteStop ? 'incomplete_response' : finishReason);
    requestBody = {
      ...upstreamBody,
      stream: false,
      messages: textContinuationMessages(baseMessages, accumulated, { sentinel })
    };
  }

  return {
    ok: true,
    status: 200,
    payload: completionPayloadWithText(lastPayload, accumulated, 'length'),
    continuationCount,
    emptyRetryCount,
    reasoningText: accumulatedReasoning
  };
}

function createSingletonStreamRelay(res, onStreamEvent, options: any = {}) {
  const suppressDone = Boolean(options.suppressDone);
  const suppressLengthFinish = Boolean(options.suppressLengthFinish);
  const continuationSentinel = String(options.continuationSentinel || '').trim();
  const sentinelFilter = createSentinelTextFilter(continuationSentinel);
  const defaultModel = String(options.model || 'model');
  let doneSeen = false;
  let assistantText = '';
  let reasoningText = '';
  let finishReason = '';
  let sentinelFound = false;

  const writeRaw = (raw) => {
    if (res.destroyed || res.writableEnded) return;
    res.write(raw);
    onStreamEvent?.(raw);
  };
  const payloadModel = (payload) => String(payload?.model || defaultModel || 'model');
  const writePayload = (payload) => writeRaw(`data: ${JSON.stringify(payload)}\n\n`);
  const writeContent = (text, sourcePayload = null) => {
    const content = String(text || '');
    if (!content) return;
    assistantText += content;
    const choices = Array.isArray(sourcePayload?.choices) ? [...sourcePayload.choices] : null;
    if (choices?.length) {
      const choice = choices[0] && typeof choices[0] === 'object' ? { ...choices[0] } : {};
      const sourceDelta = choice.delta && typeof choice.delta === 'object' ? choice.delta : {};
      choice.delta = { content };
      const sourceReasoning = reasoningTextFromDelta(sourceDelta);
      if (typeof sourceDelta.content === 'string' && sourceReasoning) {
        choice.delta.reasoning_content = sourceReasoning;
      }
      choice.finish_reason = null;
      choices[0] = choice;
      writePayload({ ...(sourcePayload || {}), choices });
      return;
    }
    writePayload(createChunk(payloadModel(sourcePayload), { content }, null));
  };
  const flushSentinelFilter = (sourcePayload = null) => {
    if (!continuationSentinel) return;
    const flushed = sentinelFilter.flush();
    sentinelFound = sentinelFound || flushed.found;
    writeContent(flushed.text, sourcePayload);
  };
  const writeNonContentDelta = (payload, choice, delta) => {
    const rest = { ...(delta || {}) };
    delete rest.content;
    delete rest.reasoning_content;
    if (!Object.keys(rest).length) return;
    const choices = Array.isArray(payload?.choices) ? [...payload.choices] : [];
    choices[0] = { ...(choice || {}), delta: rest, finish_reason: null };
    writePayload({ ...(payload || {}), choices });
  };
  const writeFinish = (reason, sourcePayload = null) => {
    const normalized = String(reason || '').trim();
    if (!normalized) return;
    const choices = Array.isArray(sourcePayload?.choices) ? [...sourcePayload.choices] : null;
    if (choices?.length) {
      const choice = choices[0] && typeof choices[0] === 'object' ? { ...choices[0] } : {};
      choice.delta = {};
      choice.finish_reason = normalized;
      choices[0] = choice;
      writePayload({ ...(sourcePayload || {}), choices });
      return;
    }
    writePayload(createChunk(payloadModel(sourcePayload), {}, normalized));
  };

  const onEvent = (event) => {
    if (!res.headersSent) writeSseHeaders(res);
    if (event.done) {
      doneSeen = true;
      flushSentinelFilter();
      if (!suppressDone) writeRaw('data: [DONE]\n\n');
      return;
    }
    const payload = event.payload || {};
    const choice = payload?.choices?.[0] || {};
    const delta = choice.delta && typeof choice.delta === 'object' ? choice.delta : {};
    const contentDelta = String(event.contentDelta || '');
    const reasoningDelta = String(event.reasoningDelta || '');
    const deltaText = visibleDeltaText(delta);
    const reason = String(event.finishReason || choice.finish_reason || choice.finishReason || '').trim();
    if (reason) finishReason = reason;

    if (!continuationSentinel) {
      if (contentDelta) assistantText += contentDelta;
      if (reasoningDelta) reasoningText += reasoningDelta;
      if (suppressLengthFinish && isLengthFinishReason(reason) && typeof deltaText !== 'string') return;
      writeRaw(`data: ${event.data}\n\n`);
      return;
    }

    if (reasoningDelta) reasoningText += reasoningDelta;
    if (typeof deltaText === 'string') {
      writeNonContentDelta(payload, choice, delta);
      const filtered = sentinelFilter.push(deltaText);
      sentinelFound = sentinelFound || filtered.found;
      writeContent(filtered.text, normalizeVisibleDeltaPayload(payload, choice, delta, deltaText));
    } else {
      flushSentinelFilter(payload);
    }
    if (!reason) {
      if (typeof deltaText !== 'string') writeRaw(`data: ${event.data}\n\n`);
      return;
    }
    flushSentinelFilter(payload);
    if (suppressLengthFinish && isLengthFinishReason(reason)) return;
    if (!sentinelFound) writeFinish(reason, payload);
  };

  const finish = async (completion) => {
    if (completion.transportMode === 'json') {
      return await relayJsonCompletionTextAsSse(
        JSON.stringify(normalizedCompletionPayload(completion, defaultModel)),
        res,
        onStreamEvent,
        options
      );
    }
    flushSentinelFilter(completion?.payload);
    return {
      doneSeen: doneSeen || completion.doneSeen === true,
      assistantText,
      reasoningText,
      finishReason: finishReason || String(completion.finishReason || ''),
      sentinelFound,
      transportMode: 'upstream_stream'
    };
  };

  const attachError = (error) => {
    if (error && typeof error === 'object') {
      error.partialAssistantText = String(assistantText || error.partialAssistantText || '');
      error.partialReasoningText = String(reasoningText || error.partialReasoningText || '');
      error.streamDoneSeen = doneSeen;
      error.streamFinishReason = finishReason;
    }
    return error;
  };

  return { attachError, finish, onEvent };
}

async function relayStreamWithContinuation({
  baseUrl,
  token,
  upstreamBody,
  modelProfile,
  signal,
  res,
  onAttempt,
  onStreamEvent,
  onContinue,
  onStreamActivity,
  continuationSpec = null,
  deferEnd = false,
  ragConfig = null,
  apiPaths = null
}) {
  const sentinel = String(continuationSpec?.sentinel || '').trim();
  const baseMessages = withContinuationProtocolMessages(upstreamBody?.messages, continuationSpec);
  let requestBody = { ...upstreamBody, stream: true, messages: baseMessages };
  let accumulated = '';
  let accumulatedReasoning = '';
  let continuationCount = 0;
  let transportMode = 'upstream_stream';
  const writeDone = () => {
    if (res.destroyed || res.writableEnded) return;
    res.write('data: [DONE]\n\n');
    if (!deferEnd) res.end();
  };

  for (let attempt = 0; attempt <= MAX_CHAT_CONTINUATIONS; attempt += 1) {
    const relay = createSingletonStreamRelay(res, onStreamEvent, {
      model: String(upstreamBody?.model || 'model'),
      continuationSentinel: sentinel,
      suppressDone: true,
      suppressLengthFinish: true,
      end: false
    });
    let completion;
    try {
      const upstreamResult = await fetchUpstreamChatCompletion({
        baseUrl,
        token,
        upstreamBody: prepareBudgetedAttemptBody(requestBody, { modelProfile, ragConfig }),
        modelProfile,
        signal,
        onAttempt,
        onEvent: relay.onEvent,
        onActivity: onStreamActivity,
        apiPaths,
        ragConfig
      });
      completion = upstreamResult.completion;
    } catch (err) {
      const attached = relay.attachError(err);
      const partialAssistantText = String(attached?.partialAssistantText || '');
      const partialReasoningText = String(attached?.partialReasoningText || '');
      if (partialAssistantText) accumulated += partialAssistantText;
      if (partialReasoningText) accumulatedReasoning += partialReasoningText;
      if (attached && typeof attached === 'object') {
        attached.assistantText = accumulated;
        attached.reasoningText = accumulatedReasoning;
      }
      throw attached;
    }
    if (!completion.ok) {
      if (!res.headersSent) {
        const payload = completion.payload || upstreamErrorPayload(completion.status, completion.errorText);
        res.writeHead(completion.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(payload));
        return { assistantText: accumulated, doneSeen: false, continuationCount };
      }
      const text = String(completion.errorText || '');
      const chunk = createChunk(String(upstreamBody?.model || 'model'), { content: `\n\n[Continuation failed: HTTP ${completion.status}]` }, 'stop');
      const raw = `data: ${JSON.stringify(chunk)}\n\n`;
      res.write(raw);
      onStreamEvent(raw);
      onStreamEvent(`continuation_error=${compactLogField(text, 128)}`);
      writeDone();
      return { assistantText: accumulated, reasoningText: accumulatedReasoning, doneSeen: true, continuationCount };
    }

    const streamed = await relay.finish(completion);
    if (streamed.transportMode === 'json_sse_compat') transportMode = 'json_sse_compat';
    accumulated += streamed.assistantText;
    accumulatedReasoning += String(streamed.reasoningText || '');
    const finishReason = streamed.finishReason;
    const needsContinuation = isLengthFinishReason(finishReason) || streamed.sentinelFound;
    if (!needsContinuation || attempt >= MAX_CHAT_CONTINUATIONS) {
      if (needsContinuation) {
        const raw = `data: ${JSON.stringify(createChunk(String(upstreamBody?.model || 'model'), {}, 'length'))}\n\n`;
        res.write(raw);
        onStreamEvent?.(raw);
      }
      writeDone();
      return {
        ...streamed,
        assistantText: accumulated,
        reasoningText: accumulatedReasoning,
        doneSeen: true,
        continuationCount,
        transportMode
      };
    }
    continuationCount += 1;
    onContinue?.(continuationCount, streamed.sentinelFound ? 'continuation_sentinel' : finishReason);
    requestBody = {
      ...upstreamBody,
      stream: true,
      messages: textContinuationMessages(baseMessages, accumulated, { sentinel })
    };
  }

  writeDone();
  return {
    assistantText: accumulated,
    reasoningText: accumulatedReasoning,
    doneSeen: true,
    continuationCount,
    transportMode
  };
}

async function fetchUpstreamChatCompletion({
  baseUrl,
  token,
  upstreamBody,
  modelProfile = null,
  signal,
  onAttempt,
  onEvent = null,
  onActivity = null,
  apiPaths = null,
  ragConfig = null
}) {
  const urls = buildChatCompletionUrls(baseUrl, apiPaths);
  if (!urls.length) {
    throw new Error('upstream_chat_url_missing');
  }

  const url = urls[0];
  onAttempt?.(url);
  const budget = normalizeUpstreamMaxBudget(ragConfig || {});
  const prepared = prepareUpstreamJsonBody({
    ...(upstreamBody && typeof upstreamBody === 'object' ? upstreamBody : {}),
    stream: true
  }, { maxBytes: budget.maxBytes });
  const completion = await getUpstreamLlmClient().request({
    url,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.parse(prepared.json),
    signal,
    idleTimeoutMs: 2147483647,
    overallTimeoutMs: 2147483647,
    timeoutCode: 'upstream_timeout',
    profile: modelProfile,
    reasoningAsContent: false,
    onEvent,
    onActivity
  });
  return { completion, url };
}

function buildUpstreamBody(body, ragEnabled, opts: any = {}) {
  const forwarded = {
    model: body.model,
    messages: body.messages,
    stream: Boolean(body.stream)
  };

  const forwardKeys = [
    'temperature',
    'top_p',
    'max_tokens',
    'max_completion_tokens',
    'stop',
    'n',
    'presence_penalty',
    'frequency_penalty',
    'logit_bias',
    'user',
    'seed',
    'response_format',
    'tools',
    'tool_choice',
    'parallel_tool_calls',
    'logprobs',
    'top_logprobs',
    'service_tier',
    'stream_options'
  ];
  for (const key of forwardKeys) {
    if (body[key] != null) forwarded[key] = body[key];
  }

  if (!ragEnabled) {
    return forwarded;
  }

  const budgeted = fitRagBodyToByteBudget({
    baseBody: forwarded,
    docHits: opts.docHits || [],
    budgets: {
      contextMaxCharsTotal: Number(opts.contextMaxCharsTotal || 64000),
      contextDocsMaxChars: Number(opts.contextDocsMaxChars || 52000)
    },
    ragConfig: opts.ragConfig || {},
    trace: opts.trace || {}
  });
  if (opts.trace && typeof opts.trace === 'object') {
    Object.assign(opts.trace, budgeted.trace || {});
  }
  return budgeted.body;
}

function safeInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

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
  return Math.ceil((ascii / 4) + (cjk / 1.7) + (other / 2) + 4);
}

function estimateMessagesTokens(messages) {
  const rows = Array.isArray(messages) ? messages : [];
  return rows.reduce((sum, message) => {
    const roleTokens = message?.role ? 2 : 0;
    return sum + roleTokens + estimateTextTokens(extractTextContent(message?.content));
  }, 8);
}

function estimateDocCharsPerToken(docHits) {
  const rows = Array.isArray(docHits) ? docHits : [];
  const totalChars = rows.reduce((sum, hit) => sum + String(hit?.text || hit?.retrieval_text || '').length, 0);
  const totalTokens = rows.reduce((sum, hit) => sum + estimateTextTokens(hit?.text || hit?.retrieval_text || ''), 0);
  const ratio = totalTokens > 0 ? totalChars / totalTokens : 2.5;
  return Math.max(1.6, Math.min(4.2, ratio || 2.5));
}

function longContextSynthesisOptions(ragConfig: any = {}, metadata: any = {}) {
  const ragMeta = metadata?.rag && typeof metadata.rag === 'object' ? metadata.rag : {};
  const enabled = ragMeta.long_context_synthesis_enabled ?? ragConfig.longContextSynthesisEnabled;
  return {
    enabled: enabled !== false,
    minDocs: safeInt(ragMeta.long_context_synthesis_min_docs ?? ragConfig.longContextSynthesisMinDocs, 24, 2, 100),
    groupSize: safeInt(ragMeta.long_context_synthesis_group_size ?? ragConfig.longContextSynthesisGroupSize, 10, 2, 25),
    groupMaxTokens: safeInt(ragMeta.long_context_synthesis_group_max_tokens ?? ragConfig.longContextSynthesisGroupMaxTokens, 4096, 256, 32768),
    finalMaxTokens: safeInt(ragMeta.long_context_synthesis_final_max_tokens ?? ragConfig.longContextSynthesisFinalMaxTokens, 8192, 256, 65536)
  };
}

function shouldUseLongContextSynthesis({ agenticEnabled, docHits, ragTrace, ragConfig, metadata }) {
  if (agenticEnabled) return false;
  if (ragTrace?.adaptive_context_window === true && ragTrace?.context_window_fit !== false) return false;
  const opts = longContextSynthesisOptions(ragConfig, metadata);
  if (!opts.enabled) return false;
  const included = Number(ragTrace?.included_count || (Array.isArray(docHits) ? docHits.length : 0));
  return included >= opts.minDocs;
}

function completedErrorText(completed) {
  const payloadMessage = String(completed?.payload?.error?.message || completed?.payload?.message || '').trim();
  return [payloadMessage, String(completed?.text || '')].filter(Boolean).join('\n');
}

function parseContextCapacityTokens(text) {
  const message = String(text || '');
  if (!message) return null;
  const requestedMatch = message.match(/request\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i);
  const availableMatch =
    message.match(/available\s+context\s+size\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i) ||
    message.match(/(?:context\s+(?:size|window|length)|token\s+limit)[^0-9]{0,40}([0-9][0-9,]*)\s*tokens?/i);
  const requestedTokens = requestedMatch ? Number(requestedMatch[1].replace(/,/g, '')) : 0;
  const availableContextTokens = availableMatch ? Number(availableMatch[1].replace(/,/g, '')) : 0;
  if (!Number.isFinite(requestedTokens) && !Number.isFinite(availableContextTokens)) return null;
  return {
    requestedTokens: Number.isFinite(requestedTokens) && requestedTokens > 0 ? Math.floor(requestedTokens) : 0,
    availableContextTokens: Number.isFinite(availableContextTokens) && availableContextTokens > 0 ? Math.floor(availableContextTokens) : 0
  };
}

function contextCapacityFromCompleted(completed) {
  return parseContextCapacityTokens(completedErrorText(completed));
}

function looksLikeContextCapacityError(completed) {
  const text = completedErrorText(completed);
  return /(available context size|context (?:length|window|size)|maximum context|too many tokens|token limit|prompt is too long|request\s*\(\s*\d+\s*tokens\)\s*exceeds|exceeds?[\s\S]{0,80}(?:context|token))/i.test(text);
}

function shouldAttemptRagErrorFallback({ completed, preRagEnabled, isStream, agenticEnabled, docHits, ragTrace, ragConfig }) {
  if (!preRagEnabled || isStream || agenticEnabled) return false;
  if (normalizeCompactionSettings(ragConfig || {}).enabled === false) return false;
  if (ragTrace?.rag_error_fallback_attempted === true) return false;
  const included = Number(ragTrace?.included_count || (Array.isArray(docHits) ? docHits.length : 0));
  if (included <= 0) return false;
  const status = Number(completed?.status || 0);
  return [400, 413].includes(status) && looksLikeContextCapacityError(completed);
}

function annotateRagErrorFallback(trace: any = {}, details: any = {}) {
  const fallbackTrace = details.fallbackTrace && typeof details.fallbackTrace === 'object' ? details.fallbackTrace : {};
  return {
    ...trace,
    rag_error_fallback_attempted: true,
    rag_error_fallback_reason: String(details.reason || trace.rag_error_fallback_reason || ''),
    rag_error_fallback_status: Number(details.status || trace.rag_error_fallback_status || 0),
    rag_error_fallback_strategy: String(details.strategy || trace.rag_error_fallback_strategy || ''),
    rag_error_fallback_success: details.success === true,
    rag_error_fallback_status_after_retry: Number(details.retryStatus || trace.rag_error_fallback_status_after_retry || 0),
    rag_error_fallback_included_count: Number(
      details.includedCount ?? fallbackTrace.included_count ?? trace.rag_error_fallback_included_count ?? 0
    ),
    rag_error_fallback_context_chars: Number(
      details.contextChars ?? fallbackTrace.context_chars ?? trace.rag_error_fallback_context_chars ?? 0
    ),
    compaction_attempted: fallbackTrace.compaction_attempted ?? trace.compaction_attempted,
    compaction_strategy: String(fallbackTrace.compaction_strategy || trace.compaction_strategy || ''),
    balanced_compaction: fallbackTrace.balanced_compaction ?? trace.balanced_compaction,
    compaction_target_chars: Number(fallbackTrace.compaction_target_chars || trace.compaction_target_chars || 0),
    compaction_candidate_count: Number(fallbackTrace.compaction_candidate_count || trace.compaction_candidate_count || 0),
    compaction_compacted_hit_count: Number(
      fallbackTrace.compaction_compacted_hit_count || trace.compaction_compacted_hit_count || 0
    ),
    compaction_doc_limit: Number(fallbackTrace.compaction_doc_limit || trace.compaction_doc_limit || 0),
    compaction_requested_tokens: Number(fallbackTrace.compaction_requested_tokens || trace.compaction_requested_tokens || 0),
    compaction_available_context_tokens: Number(
      fallbackTrace.compaction_available_context_tokens || trace.compaction_available_context_tokens || 0
    ),
    compaction_estimated_input_tokens: Number(
      fallbackTrace.compaction_estimated_input_tokens || trace.compaction_estimated_input_tokens || 0
    ),
    rag_error_fallback_long_context: details.longContextSynthesis || trace.rag_error_fallback_long_context || null
  };
}

async function completeCompactRagErrorFallback({
  baseUrl,
  token,
  upstreamBody,
  originalMessages,
  docHits,
  ragTrace,
  ragConfig,
  budgets,
  metadata,
  modelProfile,
  signal,
  userText,
  onAttempt,
  onContinue,
  continuationSpec,
  contextCapacity,
  apiPaths = null
}) {
  const compactionSettings = normalizeCompactionSettings(ragConfig || {});
  if (!compactionSettings.enabled) return null;
  const requestedTokens = safeInt(contextCapacity?.requestedTokens, 0, 0, Number.MAX_SAFE_INTEGER);
  const availableContextTokens = safeInt(contextCapacity?.availableContextTokens, 0, 0, Number.MAX_SAFE_INTEGER);
  const rows = Array.isArray(docHits) ? docHits : [];
  const docLimit = rows.length;
  const charsPerToken = estimateDocCharsPerToken(rows);
  const basePromptTokens = estimateMessagesTokens(originalMessages);
  const availableForRagTokens = availableContextTokens
    ? Math.max(128, Math.floor((availableContextTokens - basePromptTokens - 260) * 0.88))
    : 0;
  const totalDocChars = rows.reduce((sum, hit) => sum + String(hit?.text || '').length, 0);
  const averageDocChars = Math.floor(Math.max(1, totalDocChars) / Math.max(1, docLimit));
  const maxTargetChars = Math.max(160, Math.min(8000, averageDocChars || 8000));
  const dynamicTargetChars = availableForRagTokens
    ? Math.floor((availableForRagTokens * charsPerToken) / Math.max(1, docLimit)) - 120
    : maxTargetChars;
  let targetChars = safeInt(
    dynamicTargetChars,
    maxTargetChars,
    160,
    maxTargetChars
  );
  let bestCandidate: any = null;
  let bestEstimatedInputTokens = Number.MAX_SAFE_INTEGER;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const sourceHits = rows.slice(0, docLimit);
    const compactedHits = await compactHitsForContext(sourceHits, {
      query: userText,
      ragConfig: {
        ...(ragConfig || {}),
        contextCompactionEnabled: compactionSettings.enabled
      },
      upstreamConfig: {
        baseUrl,
        token,
        model: upstreamBody?.model || '',
        timeoutMs: Number(ragConfig?.contextCompactionTimeoutMs || 20000),
        upstreamMaxBytes: Number(ragConfig?.upstreamMaxBytes || 0) || undefined,
        maxBodyBytes: Number(ragConfig?.upstreamMaxBytes || 0) || undefined
      },
      targetChars,
      compactAll: true
    });
    const docsBudget = Math.max(
      3000,
      Math.min(
        Number(budgets?.contextDocsMaxChars || 52000),
        (Math.max(1, compactedHits.length) * (targetChars + 120))
      )
    );
    const totalBudget = Math.max(
      4000,
      Math.min(
        Number(budgets?.contextMaxCharsTotal || 64000),
        docsBudget + 2500
      )
    );
    const fallbackPackage = buildContextPackage({
      docHits: compactedHits,
      budgets: {
        contextMaxCharsTotal: totalBudget,
        contextDocsMaxChars: docsBudget
      },
      ragConfig: {
        ...(ragConfig || {}),
        finalContextChunkCount: compactedHits.length,
        reversePacking: false,
        contextCompactionEnabled: false
      },
      trace: {
        requested_top_k: Number(ragTrace?.requested_top_k || compactedHits.length),
        retrieved_count: Number(ragTrace?.retrieved_count || compactedHits.length),
        search_candidate_limit: Number(ragTrace?.search_candidate_limit || 0),
        search_candidate_counts: ragTrace?.search_candidate_counts || {}
      }
    });
    const retryBody = {
      ...upstreamBody,
      stream: false,
      messages: injectAfterFirstSystem(originalMessages, fallbackPackage.message)
    };
    const estimatedInputTokens = estimateMessagesTokens(retryBody.messages);
    const candidate = {
      sourceHits,
      compactedHits,
      fallbackPackage,
      retryBody,
      targetChars,
      docLimit,
      estimatedInputTokens
    };
    if (estimatedInputTokens < bestEstimatedInputTokens) {
      bestEstimatedInputTokens = estimatedInputTokens;
      bestCandidate = candidate;
    }
    if (!availableContextTokens || estimatedInputTokens < availableContextTokens) {
      bestCandidate = candidate;
      break;
    }
    if (targetChars > 160) {
      targetChars = Math.max(160, Math.floor(targetChars * 0.68));
    } else {
      break;
    }
  }

  const selectedCandidate = bestCandidate || {
    sourceHits: [],
    compactedHits: [],
    fallbackPackage: buildContextPackage({
      docHits: [],
      budgets,
      ragConfig,
      trace: {}
    }),
    retryBody: { ...upstreamBody, stream: false, messages: originalMessages },
    targetChars,
    docLimit,
    estimatedInputTokens: estimateMessagesTokens(originalMessages)
  };
  const completed = await completeNonStreamWithContinuation({
    baseUrl,
    token,
    upstreamBody: selectedCandidate.retryBody,
    modelProfile,
    signal,
    onAttempt,
    onContinue,
    continuationSpec,
    ragConfig,
    apiPaths
  });
  return {
    ...completed,
    fallbackTrace: {
      ...selectedCandidate.fallbackPackage.trace,
      compaction_attempted: true,
      compaction_strategy: 'upstream_error_compact_retry',
      balanced_compaction: true,
      compaction_target_chars: selectedCandidate.targetChars,
      compaction_candidate_count: rows.length,
      compaction_compacted_hit_count: selectedCandidate.compactedHits.filter((hit) => hit?.context_compacted === true).length,
      compaction_doc_limit: selectedCandidate.docLimit,
      compaction_requested_tokens: requestedTokens,
      compaction_available_context_tokens: availableContextTokens,
      compaction_estimated_input_tokens: selectedCandidate.estimatedInputTokens
    }
  };
}

function chunkRows(rows, size) {
  const out = [];
  for (let index = 0; index < rows.length; index += size) {
    out.push(rows.slice(index, index + size));
  }
  return out;
}

function withDefaultMaxTokens(upstreamBody, maxTokens) {
  if (upstreamBody?.max_tokens != null) return { ...upstreamBody, stream: false };
  return { ...upstreamBody, stream: false, max_tokens: maxTokens };
}

function groupContextMessage(groupHits, groupIndex, groupCount, budgets, ragConfig) {
  const groupConfig = {
    ...(ragConfig || {}),
    finalContextChunkCount: groupHits.length,
    reversePacking: false,
    contextCompactionEnabled: false
  };
  const contextPackage = buildContextPackage({
    docHits: groupHits,
    budgets: {
      contextMaxCharsTotal: Math.max(4000, Math.floor(Number(budgets.contextMaxCharsTotal || 64000) / Math.max(1, Math.min(groupCount, 3)))),
      contextDocsMaxChars: Math.max(3000, Math.floor(Number(budgets.contextDocsMaxChars || 52000) / Math.max(1, Math.min(groupCount, 3))))
    },
    ragConfig: groupConfig,
    trace: {
      requestedTopK: groupHits.length,
      retrievedCount: groupHits.length
    }
  });
  if (!contextPackage.message) return null;
  return {
    ...contextPackage.message,
    content: formatPrompt('provider/group-context-prefix.system.md', {
      groupNumber: groupIndex + 1,
      groupCount,
      contextContent: contextPackage.message.content
    })
  };
}

function groupSynthesisMessages(originalMessages, contextMessage, userText, groupIndex, groupCount) {
  const withContext = injectAfterFirstSystem(originalMessages, contextMessage);
  return [
    ...withContext,
    {
      role: 'user',
      content: formatPrompt('provider/group-synthesis.user.md', {
        groupNumber: groupIndex + 1,
        groupCount,
        userText
      })
    }
  ];
}

function fallbackGroupDraft(groupHits, groupIndex, groupCount) {
  const lines = [`Partial answer ${groupIndex + 1}/${groupCount} fallback evidence draft:`];
  groupHits.forEach((hit, index) => {
    lines.push(
      [
        `- [G${groupIndex + 1}.${index + 1}] ${String(hit.title || hit.source_uri || '').trim()}`,
        String(hit.text || hit.retrieval_text || '').trim().slice(0, 1800)
      ].filter(Boolean).join('\n')
    );
  });
  return lines.join('\n\n');
}

function normalizeGroupDraft(text) {
  const parsed = extractJsonObjectFromText(text);
  if (!parsed) return { text: String(text || '').trim(), structured: false };
  const answer = String(parsed.answerMarkdown || parsed.answer_markdown || parsed.markdown || parsed.answer || '').trim();
  if (!answer) return { text: String(text || '').trim(), structured: false, error: 'answer_required' };
  return {
    text: answer,
    structured: true,
    coveredSources: Array.isArray(parsed.coveredSources || parsed.covered_sources)
      ? (parsed.coveredSources || parsed.covered_sources).map((item) => String(item || '').trim()).filter(Boolean)
      : []
  };
}

function finalSynthesisMessages(originalMessages, userText, partials) {
  const partialContent = partials.map((partial, index) => [
    `[PARTIAL ANSWER ${index + 1}/${partials.length}]`,
    partial
  ].join('\n')).join('\n\n');
  const partialMessage = {
    role: 'system',
    content: formatPrompt('provider/final-synthesis.system.md', {
      partialAnswers: partialContent
    })
  };
  return [
    ...injectAfterFirstSystem(originalMessages, partialMessage),
    {
      role: 'user',
      content: formatPrompt('provider/final-synthesis.user.md', { userText })
    }
  ];
}

async function completeLongContextRagSynthesis({
  baseUrl,
  token,
  body,
  docHits,
  ragConfig,
  budgets,
  modelProfile,
  signal,
  userText,
  onAttempt,
  onContinue,
  onLog,
  continuationSpec,
  apiPaths = null
}) {
  const opts = longContextSynthesisOptions(ragConfig, body?.metadata);
  const originalMessages = Array.isArray(body?.messages) ? body.messages : [];
  const groups = chunkRows(docHits, opts.groupSize);
  const partials = [];
  let continuationCount = 0;
  let emptyRetryCount = 0;

  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    const contextMessage = groupContextMessage(group, index, groups.length, budgets, ragConfig);
    let partialText = '';
    if (contextMessage) {
      const groupBody = withDefaultMaxTokens({
        model: body.model,
        messages: groupSynthesisMessages(originalMessages, contextMessage, userText, index, groups.length),
        stream: false,
        ...(body.temperature != null ? { temperature: body.temperature } : {}),
        ...(body.top_p != null ? { top_p: body.top_p } : {}),
        ...(body.stop != null ? { stop: body.stop } : {})
      }, opts.groupMaxTokens);
      const groupResult = await completeNonStreamWithContinuation({
        baseUrl,
        token,
        upstreamBody: groupBody,
        modelProfile,
        signal,
        onAttempt,
        onContinue: (count, reason) => onContinue?.(`group-${index + 1}:${count}`, reason),
        ragConfig,
        apiPaths
      });
      if (!groupResult.ok) return groupResult;
      continuationCount += Number(groupResult.continuationCount || 0);
      emptyRetryCount += Number(groupResult.emptyRetryCount || 0);
      const rawPartialText = extractAssistantTextFromCompletionPayload(groupResult.payload);
      const normalized = normalizeGroupDraft(rawPartialText);
      if (normalized.error) onLog?.(`long_context_group_structured_error group=${index + 1} error=${normalized.error}`);
      partialText = normalized.text;
    }
    if (!partialText.trim()) {
      onLog?.(`long_context_group_empty group=${index + 1}`);
      partialText = fallbackGroupDraft(group, index, groups.length);
    }
    partials.push(partialText);
  }

  const finalBody = withDefaultMaxTokens({
    model: body.model,
    messages: finalSynthesisMessages(originalMessages, userText, partials),
    stream: false,
    ...(body.temperature != null ? { temperature: body.temperature } : {}),
    ...(body.top_p != null ? { top_p: body.top_p } : {}),
    ...(body.stop != null ? { stop: body.stop } : {})
  }, opts.finalMaxTokens);
  const finalResult = await completeNonStreamWithContinuation({
    baseUrl,
    token,
    upstreamBody: finalBody,
    modelProfile,
    signal,
    onAttempt,
    onContinue: (count, reason) => onContinue?.(`final:${count}`, reason),
    continuationSpec,
    ragConfig,
    apiPaths
  });
  if (!finalResult.ok) return finalResult;
  return {
    ...finalResult,
    continuationCount: continuationCount + Number(finalResult.continuationCount || 0),
    emptyRetryCount: emptyRetryCount + Number(finalResult.emptyRetryCount || 0),
    longContextSynthesis: {
      enabled: true,
      groupCount: groups.length,
      groupSize: opts.groupSize,
      partialCount: partials.length
    }
  };
}

function addProviderWorkerTimings(result, startedAt, mode = 'worker') {
  if (result?.ragTrace && typeof result.ragTrace === 'object') {
    const workerTotalMs = Date.now() - startedAt;
    const timings = result.ragTrace.timings && typeof result.ragTrace.timings === 'object'
      ? result.ragTrace.timings
      : {};
    result.ragTrace = {
      ...result.ragTrace,
      timings: {
        ...timings,
        provider_worker_mode: mode,
        provider_worker_total_ms: workerTotalMs,
        provider_worker_overhead_ms: Math.max(0, workerTotalMs - Number(timings.total_ms || 0))
      }
    };
  }
  return result;
}

function runRagWorkerOnce(workerData, signal) {
  return runRagWorkerOnceBase({
    workerData,
    signal,
    abortReason: 'rag_worker_aborted',
    applyTimings: addProviderWorkerTimings
  });
}

function clearReusableRagWorkerIdleTimer(state) {
  if (state?.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
}

function rejectReusableRagWorkerPending(state, err) {
  const pending = state?.pending;
  if (!pending) return;
  state.pending = null;
  state.busy = false;
  pending.cleanup?.();
  pending.reject(err);
}

function terminateReusableRagWorker() {
  const state = reusableRagWorkerState;
  if (!state) return;
  reusableRagWorkerState = null;
  clearReusableRagWorkerIdleTimer(state);
  rejectReusableRagWorkerPending(state, createAbortError('rag_worker_terminated'));
  void state.worker?.terminate?.();
}

function isMemoryWikiConfig(wikiConfig: any = {}) {
  return false;
}

async function runRagInProviderProcess(workerData, signal, options: any = {}) {
  if (signal?.aborted) throw createAbortError(signal.reason || 'rag_worker_aborted');
  const startedAt = Date.now();
  const result = await buildRagResult(workerData, options);
  if (signal?.aborted) throw createAbortError(signal.reason || 'rag_worker_aborted');
  return addProviderWorkerTimings(result, startedAt, 'inline_memory');
}

function scheduleReusableRagWorkerIdle(state) {
  clearReusableRagWorkerIdleTimer(state);
  if (RAG_WORKER_KEEP_ALIVE) return;
  state.idleTimer = setTimeout(() => {
    if (reusableRagWorkerState !== state || state.busy) return;
    reusableRagWorkerState = null;
    void state.worker?.terminate?.();
  }, 5 * 60 * 1000);
  state.idleTimer.unref?.();
}

function handleReusableRagWorkerMessage(state, msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'ready') return;
  const pending = state.pending;
  if (!pending || String(msg.requestId || '') !== pending.requestId) return;
  pending.cleanup?.();
  state.pending = null;
  state.busy = false;
  scheduleReusableRagWorkerIdle(state);
  if (pending.aborted) return;
  if (msg.type === 'result') {
    pending.resolve(addProviderWorkerTimings(msg.result || null, pending.startedAt));
    return;
  }
  if (msg.type === 'error') {
    const e = normalizeError(msg.error, 'rag_worker_failed');
    pending.reject(new Error(`${e.code}:${e.message}`));
    return;
  }
  pending.reject(new Error('rag_worker_unknown_message'));
}

function ensureReusableRagWorker() {
  if (reusableRagWorkerState) return reusableRagWorkerState;
  const worker = new Worker(path.join(__dirname, 'workers', 'ragWorker.js'), {
    workerData: { persistent: true, keepRagModulesAlive: RAG_WORKER_KEEP_ALIVE },
    env: {
      ...process.env,
      LOCAL_RAG_KEEP_RAG_MODULES_ALIVE: RAG_WORKER_KEEP_ALIVE ? '1' : ''
    }
  });
  if (!RAG_WORKER_KEEP_ALIVE) worker.unref?.();
  const state: any = {
    worker,
    pending: null,
    busy: false,
    idleTimer: null
  };
  reusableRagWorkerState = state;
  worker.on('message', (msg) => handleReusableRagWorkerMessage(state, msg));
  worker.on('error', (err) => {
    if (reusableRagWorkerState === state) reusableRagWorkerState = null;
    clearReusableRagWorkerIdleTimer(state);
    rejectReusableRagWorkerPending(state, new Error(err && err.message ? err.message : 'rag_worker_error'));
  });
  worker.on('exit', () => {
    if (reusableRagWorkerState === state) reusableRagWorkerState = null;
    clearReusableRagWorkerIdleTimer(state);
    rejectReusableRagWorkerPending(state, new Error('rag_worker_exited_without_result'));
  });
  return state;
}

function runReusableRagWorker(workerData, signal) {
  const state = ensureReusableRagWorker();
  if (state.busy) {
    return runRagWorkerOnce(workerData, signal);
  }
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const requestId = `rag_${++reusableRagRequestSeq}`;
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener?.('abort', handleAbort);
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const handleAbort = () => {
      if (settled) return;
      if (state.pending?.requestId === requestId) {
        state.pending.aborted = true;
        if (!RAG_WORKER_KEEP_ALIVE) {
          state.pending = null;
          state.busy = false;
        }
      }
      if (!RAG_WORKER_KEEP_ALIVE) terminateReusableRagWorker();
      settleReject(createAbortError(signal?.reason || 'rag_worker_aborted'));
    };

    if (signal?.aborted) {
      settleReject(createAbortError(signal.reason || 'rag_worker_aborted'));
      return;
    }

    clearReusableRagWorkerIdleTimer(state);
    state.busy = true;
    state.pending = {
      requestId,
      startedAt,
      cleanup,
      resolve: (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      },
      reject: settleReject
    };
    signal?.addEventListener?.('abort', handleAbort, { once: true });
    try {
      state.worker.postMessage({ type: 'run', requestId, payload: workerData });
    } catch (err) {
      if (state.pending?.requestId === requestId) {
        state.pending = null;
        state.busy = false;
      }
      settleReject(new Error(err && err.message ? err.message : 'rag_worker_post_failed'));
    }
  });
}

async function runRagWorker(workerData, signal, options: any = {}) {
  const externalPayloadPromise = prepareMcpRagPayload(workerData, {
    signal,
    createMcpClient: options.createMcpClient
  });
  return runRagInProviderProcess(workerData, signal, { externalPayloadPromise });
}

function normalizeRateLimit(value) {
  const limit = Number(value || 0);
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  return Math.floor(limit);
}

function createRateLimiter(maxPerMinute = 240) {
  const defaultLimit = normalizeRateLimit(maxPerMinute);
  const windows = new Map();
  return {
    allow(key, overrideLimit) {
      const limit = normalizeRateLimit(overrideLimit == null ? defaultLimit : overrideLimit);
      if (limit <= 0) {
        return true;
      }
      const now = Date.now();
      const windowStart = now - (now % 60000);
      const k = String(key || 'default');
      const current = windows.get(k);
      if (!current || current.windowStart !== windowStart) {
        windows.set(k, { windowStart, count: 1 });
        return true;
      }
      if (current.count >= limit) {
        return false;
      }
      current.count += 1;
      return true;
    }
  };
}

function startProviderServer(options) {
  installEmbeddingHost();
  installWikiVectorDrainHost();
  const {
    host,
    port,
    providerKey,
    getRuntimeState,
    onLog,
    historyStore,
    dataRoot
  } = options;
  const rateLimiter = createRateLimiter();
  const log = typeof onLog === 'function' ? onLog : () => {};
  const preload = preloadRagModules();
  log(`rag_modules_preloaded loaded=${preload.loaded.length} errors=${preload.errors.length}`);
  if (preload.errors.length) {
    log(`rag_modules_preload_errors ${preload.errors.join(' | ')}`);
  }

  function getLiveSettings() {
    const runtimeState = getRuntimeState?.() || {};
    const config = runtimeState.appliedConfig || {};
    const upstreamTimeoutMs = Number(config?.provider?.upstreamTimeoutMs || 900000);
    const apiPaths = normalizeApiPaths(config?.apiPaths);
    return {
      maxBodyBytes: Number(config?.provider?.requestBodyMaxBytes || 8 * 1024 * 1024),
      upstreamTimeoutMs,
      rateLimitRpm: Number(config?.provider?.rateLimitRpm || 0),
      upstreamBaseUrl: String(config?.upstream?.baseUrl || '').trim(),
      upstreamToken: String(runtimeState?.upstreamToken || '').trim(),
      ragEnabledDefault: Object.prototype.hasOwnProperty.call(config?.rag || {}, 'enabledDefault')
        ? Boolean(config.rag.enabledDefault)
        : true,
      ragBudgets: {
        contextMaxCharsTotal: Number(config?.rag?.contextMaxCharsTotal || 64000),
        contextDocsMaxChars: Number(config?.rag?.contextDocsMaxChars || 52000)
      },
      ragDefaults: {
        docTopKDefault: Number(config?.rag?.docTopKDefault || 20)
      },
      ragConfig: config?.rag || {},
      agenticConfig: config?.agentic || {},
      wikiConfig: config?.wiki || {},
      apiPaths,
      port,
      upstreamConfig: {
        baseUrl: String(config?.upstream?.baseUrl || '').trim(),
        model: String(config?.upstream?.model || '').trim(),
        modelMeta: config?.upstream?.modelMeta || {},
        modelOverrides: config?.upstream?.modelOverrides || {},
        apiPaths,
        token: String(runtimeState?.upstreamToken || '').trim(),
        timeoutMs: upstreamTimeoutMs,
        upstreamMaxBytes: Number(config?.rag?.upstreamMaxBytes || 0) || undefined,
        maxBodyBytes: Number(config?.rag?.upstreamMaxBytes || 0) || undefined
      },
      modelOverrides: config?.upstream?.modelOverrides || {},
      modelMeta: config?.upstream?.modelMeta || {},
      defaultModelId: String(config?.upstream?.model || '').trim()
    };
  }

  const server = http.createServer(async (req, res) => {
    const reqId = requestId();
    const live = getLiveSettings();
    const pathname = requestPathname(req.url);
    res.setHeader('X-Request-Id', reqId);

    if (req.method === 'GET' && sameApiPath(pathname, live.apiPaths.providerModelsPath)) {
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${providerKey}`) {
        onLog(`req_id=${reqId} auth_failed`);
        jsonError(res, 401, 'Invalid API key', 'invalid_api_key');
        return;
      }

      if (!live.upstreamBaseUrl) {
        writeJson(res, 200, modelCatalogPayload(fallbackModelCatalog(live.defaultModelId), live.defaultModelId));
        return;
      }

      try {
        const result = await fetchModelCatalog({
          baseUrl: live.upstreamBaseUrl,
          token: live.upstreamToken,
          timeoutMs: live.upstreamTimeoutMs,
          apiPaths: live.apiPaths
        });
        writeJson(res, 200, modelCatalogPayload(result.models, live.defaultModelId));
      } catch (err) {
        onLog(`req_id=${reqId} models_error=${err.message}`);
        if (String(err?.message || '') === 'upstream_timeout') {
          jsonError(res, 504, 'Upstream timeout', 'upstream_timeout', 'api_error');
          return;
        }
        jsonError(res, 502, 'Upstream error', 'upstream_bad_response', 'api_error');
      }
      return;
    }

    if (req.method === 'POST' && sameApiPath(pathname, live.apiPaths.providerWikiDocsPath)) {
      const local = assertLocalRestRequest(req);
      if (!local.ok) {
        onLog(`req_id=${reqId} wiki_rest_rejected code=${local.code}`);
        jsonError(res, local.status, local.message, local.code);
        return;
      }
      let body;
      try {
        body = await readBody(req, live.maxBodyBytes);
      } catch (err) {
        onLog(`req_id=${reqId} wiki_docs_parse_error code=${err.code || 'internal_error'}`);
        jsonError(res, err.status || 500, err.message || 'Internal error', err.code || 'internal_error');
        return;
      }
      const validation = validateWikiRestDocBody(body);
      if (!validation.ok) {
        onLog(`req_id=${reqId} wiki_docs_validation_error code=${validation.code}`);
        jsonError(res, validation.status, validation.message, validation.code);
        return;
      }
      try {
        const existing = getWikiDoc(dataRoot, validation.docPath, { wiki: live.wikiConfig });
        if (existing && existing.layer !== 'wiki') {
          jsonError(res, 409, 'Existing path is not a wiki document', 'wiki_path_conflict');
          return;
        }
        if (validation.mode === 'create' && existing) {
          jsonError(res, 409, 'Wiki document already exists', 'wiki_doc_exists');
          return;
        }
        if (validation.mode === 'update' && !existing) {
          jsonError(res, 404, 'Wiki document not found', 'wiki_doc_not_found');
          return;
        }
        if (validation.mode === 'skip' && existing) {
          writeJson(res, 200, { ok: true, action: 'skipped', doc: existing });
          return;
        }
        const doc = existing
          ? updateWikiDoc(dataRoot, validation.docPath, validation.docInput, { wiki: live.wikiConfig })
          : createWikiDoc(dataRoot, validation.docInput, { wiki: live.wikiConfig });
        if (doc?.status === 'split_required') {
          writeJson(res, 413, { ok: false, status: 'split_required', candidates: doc.candidates || [] });
          return;
        }
        writeJson(res, existing ? 200 : 201, {
          ok: true,
          action: existing ? 'updated' : 'created',
          doc
        });
      } catch (err) {
        onLog(`req_id=${reqId} wiki_docs_error=${err.message}`);
        jsonError(res, 400, err.message || 'Wiki document write failed', 'wiki_doc_write_failed');
      }
      return;
    }

    if (req.method === 'POST' && sameApiPath(pathname, live.apiPaths.providerWikiQueryPath)) {
      const local = assertLocalRestRequest(req);
      if (!local.ok) {
        onLog(`req_id=${reqId} wiki_rest_rejected code=${local.code}`);
        jsonError(res, local.status, local.message, local.code);
        return;
      }
      let body;
      try {
        body = await readBody(req, live.maxBodyBytes);
      } catch (err) {
        onLog(`req_id=${reqId} wiki_query_parse_error code=${err.code || 'internal_error'}`);
        jsonError(res, err.status || 500, err.message || 'Internal error', err.code || 'internal_error');
        return;
      }
      const validation = validateWikiRestQueryBody(body, live);
      if (!validation.ok) {
        onLog(`req_id=${reqId} wiki_query_validation_error code=${validation.code}`);
        jsonError(res, validation.status, validation.message, validation.code);
        return;
      }
      const controller = new AbortController();
      const abortByClient = () => {
        if (!controller.signal.aborted) controller.abort('client_disconnected');
      };
      req.on('aborted', abortByClient);
      res.on('close', () => {
        if (!res.writableEnded) abortByClient();
      });
      try {
        const result = await runInternalWikiQuery({
          server,
          host,
          providerKey,
          live,
          query: validation.query,
          topK: validation.topK,
          signal: controller.signal
        });
        writeJson(res, 200, {
          ok: true,
          answer: result.answer,
          citations: result.citations,
          citationAudit: result.citationAudit,
          ragTrace: result.ragTrace,
          completionId: String(result.payload?.id || ''),
          model: String(result.payload?.model || live.defaultModelId || ''),
          usage: result.payload?.usage || null
        });
      } catch (err) {
        onLog(`req_id=${reqId} wiki_query_error=${err.message}`);
        if (err?.name === 'AbortError' || String(err?.message || '').includes('client_disconnected')) {
          return;
        }
        jsonError(res, err.status || 502, err.message || 'Wiki query failed', err.code || 'wiki_query_failed', 'api_error');
      }
      return;
    }

    if (req.method !== 'POST' || !sameApiPath(pathname, live.apiPaths.providerChatCompletionsPath)) {
      jsonError(res, 404, 'Not found', 'not_found');
      return;
    }

    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${providerKey}`) {
      onLog(`req_id=${reqId} auth_failed`);
      jsonError(res, 401, 'Invalid API key', 'invalid_api_key');
      return;
    }

    let body;
    try {
      body = await readBody(req, live.maxBodyBytes);
    } catch (err) {
      onLog(`req_id=${reqId} parse_error code=${err.code || 'internal_error'}`);
      jsonError(res, err.status || 500, err.message || 'Internal error', err.code || 'internal_error');
      return;
    }

    const validation = validateRequestBody(body);
    if (!validation.ok) {
      onLog(`req_id=${reqId} validation_error code=${validation.code}`);
      jsonError(res, validation.status, validation.message, validation.code);
      return;
    }

    const rateLimitKey = `${req.socket?.remoteAddress || 'local'}:${providerKey.slice(0, 8)}`;
    if (!rateLimiter.allow(rateLimitKey, live.rateLimitRpm)) {
      onLog(`req_id=${reqId} rate_limited key=${rateLimitKey}`);
      jsonError(res, 429, 'Rate limit exceeded', 'rate_limited');
      return;
    }

    const { selectedKbId, explicitDocKb, ignoredLegacyKbId } = resolveKbSelection(req.headers, body?.metadata, {});
    const threadId = String(body?.metadata?.thread_id || 'default').trim() || 'default';
    const clientRequestId = String(body?.metadata?.client_request_id || '').trim().slice(0, 128);
    const requestAttachments = sanitizeChatAttachmentList(body?.metadata?.attachments);
    const ragEnabled = body?.metadata?.rag?.enabled ?? live.ragEnabledDefault;
    const ragAlreadyApplied = body?.metadata?.rag?.applied === true;
    const preparedRagTrace = body?.metadata?.rag_trace && typeof body.metadata.rag_trace === 'object'
      ? body.metadata.rag_trace
      : {};
    const agenticMetadata = body?.metadata?.agentic && typeof body.metadata.agentic === 'object' ? body.metadata.agentic : {};
    const agenticEnabled = agenticMetadata.enabled === true;
    const persistChatHistory = !agenticEnabled || agenticMetadata.include_chat_history === true || agenticMetadata.includeChatHistory === true;
    let agenticWorkspaceContext = null;
    if (agenticEnabled) {
      const workspaceId = String(agenticMetadata.workspace_id || agenticMetadata.workspaceId || '').trim();
      if (!workspaceId) {
        jsonError(res, 400, 'Agentic workspace required', 'agentic_workspace_required');
        return;
      }
      const workspace = getAgenticWorkspace(dataRoot, workspaceId);
      if (!workspace) {
        jsonError(res, 400, 'Agentic workspace not found', 'agentic_workspace_not_found');
        return;
      }
      agenticWorkspaceContext = {
        workspaceId: workspace.id,
        workspaceRoot: workspace.root,
        rootLabel: workspace.rootLabel,
        displayName: workspace.displayName,
        policy: workspace.policy,
        policyHash: workspace.policyHash
      };
      body.stream = true;
    }
    const preRagEnabled = Boolean(ragEnabled && !agenticEnabled && !ragAlreadyApplied);
    const continuationSpec = shouldUseContinuationProtocol(body, agenticEnabled)
      ? { sentinel: createContinuationSentinel(reqId) }
      : null;
    const agenticMaxSteps = clampAgenticInt(agenticMetadata.max_steps || agenticMetadata.maxSteps, 60, 1, 90);
    const agenticToolTimeoutMs = clampAgenticInt(
      agenticMetadata.tool_timeout_ms || agenticMetadata.toolTimeoutMs,
      live.agenticConfig?.terminal?.defaultTimeoutMs || 300000,
      1000,
      1800000
    );
    const agenticToolOutputMaxChars = clampAgenticInt(
      agenticMetadata.tool_output_max_chars || agenticMetadata.toolOutputMaxChars,
      live.agenticConfig?.toolOutput?.maxBytes || 12000,
      1000,
      10 * 1024 * 1024
    );
    const { safeDocTopK } = resolveTopK(body?.metadata?.rag, live.ragDefaults);
    const lastUserMessage = [...body.messages].reverse().find((m) => m.role === 'user');
    const userText = extractTextContent(lastUserMessage?.content).trim();
    const queryForRetrieval = userText;
    const modelProfile = resolveOpenAiModelProfile(body.model, live.modelMeta, live.modelOverrides);
    const buildHistoryMetadata = (extra = {}) => ({
      req_id: reqId,
      ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
      ...extra
    });
    let historyUserRecorded = false;
    const appendSubmittedHistoryUser = (extra = {}) => {
      if (!persistChatHistory) return false;
      if (!userText || typeof historyStore?.appendMessage !== 'function') return false;
      try {
        historyStore.appendMessage({
          threadId,
          role: 'user',
          content: userText,
          model: body.model,
          ragEnabled,
          kbId: selectedKbId,
          metadata: buildHistoryMetadata({
            status: 'submitted',
            ...extra
          })
        });
        historyUserRecorded = true;
        return true;
      } catch (err) {
        log(`req_id=${reqId} history_submit_error=${compactLogField(err?.message || err, 240)}`);
        return false;
      }
    };
    const appendCompletedHistoryTurn = (assistantText, extra = {}) => {
      if (!persistChatHistory) return;
      const answerText = String(assistantText || '').trim();
      const metadata: any = buildHistoryMetadata(extra);
      const hasReasoning = Boolean(String(metadata.reasoning_content || metadata.thinking_content || '').trim());
      if (!userText || (!answerText && !hasReasoning)) return;
      if (answerText && metadata.rag_trace && !metadata.citation_audit) {
        metadata.citation_audit = auditCitations(answerText, {
          ragTrace: metadata.rag_trace,
          citations: citationsFromRagTrace(metadata.rag_trace)
        });
      }
      try {
        if (historyUserRecorded && typeof historyStore?.appendMessage === 'function') {
          historyStore.appendMessage({
            threadId,
            role: 'assistant',
            content: answerText,
            model: body.model,
            ragEnabled,
            kbId: selectedKbId,
            metadata
          });
          return;
        }
        if (typeof historyStore?.appendTurn === 'function') {
          historyStore.appendTurn({
            threadId,
            userContent: userText,
            assistantContent: answerText,
            model: body.model,
            ragEnabled,
            kbId: selectedKbId,
            metadata
          });
          return;
        }
        historyStore?.appendMessage({
          threadId,
          role: 'user',
          content: userText,
          model: body.model,
          ragEnabled,
          kbId: selectedKbId,
          metadata
        });
        historyStore?.appendMessage({
          threadId,
          role: 'assistant',
          content: answerText,
          model: body.model,
          ragEnabled,
          kbId: selectedKbId,
          metadata
        });
      } catch (err) {
        log(`req_id=${reqId} history_complete_error=${compactLogField(err?.message || err, 240)}`);
      }
    };
    const reasoningMetadata = (text) => {
      const value = String(text || '').trim();
      return value ? { reasoning_content: value } : {};
    };
    const streamHistoryPartial = { assistantText: '', reasoningText: '' };
    const rememberStreamHistoryPartial = (raw) => {
      if (!body?.stream) return;
      const frames = String(raw || '')
        .split(/\n\n+/)
        .map((frame) => frame.trim())
        .filter(Boolean);
      for (const frame of frames) {
        const dataLines = extractSseDataLines(frame);
        if (!dataLines.length) continue;
        const data = dataLines.join('\n');
        if (data === '[DONE]') continue;
        const parsed = parseJsonSafe(data);
        const delta = parsed?.choices?.[0]?.delta;
        if (!delta || typeof delta !== 'object') continue;
        const visible = visibleDeltaText(delta);
        if (typeof visible === 'string') {
          streamHistoryPartial.assistantText += visible;
        }
        const reasoning = reasoningTextFromDelta(delta);
        if (reasoning) {
          streamHistoryPartial.reasoningText += reasoning;
        }
      }
    };
    appendSubmittedHistoryUser(requestAttachments.length ? { attachments: requestAttachments } : {});
    if (explicitDocKb) {
      onLog(`req_id=${reqId} legacy_kb_metadata_ignored kb_id=${ignoredLegacyKbId || '-'}`);
    }
    let abortReason = '';
    const requestAbortController = new AbortController();
    const requestSignal = requestAbortController.signal;
    const abortByClient = () => {
      if (!requestSignal.aborted) {
        abortReason = 'client_disconnected';
        requestAbortController.abort('client_disconnected');
      }
    };
    req.on('aborted', abortByClient);
    req.on('close', abortByClient);
    res.on('close', () => {
      if (!res.writableEnded) abortByClient();
    });

    let ragTrace: any = {};
    try {
      const ragResult: any = preRagEnabled
        ? await (async () => {
            return runRagWorker(
              {
                dataRoot,
                queryForRetrieval,
                safeDocTopK,
                ragConfig: live.ragConfig,
                agenticConfig: live.agenticConfig,
                wikiConfig: live.wikiConfig,
                upstreamConfig: live.upstreamConfig,
                modelProfile,
                maxOutputTokens: body.max_tokens,
                model: body.model,
                stream: body.stream,
                messages: body.messages,
                budgets: live.ragBudgets
              },
              requestSignal,
              { createMcpClient: options.createMcpClient }
            );
          })()
        : { docHits: [], messages: body.messages, ragTrace: preparedRagTrace };
      const docHits = Array.isArray(ragResult?.docHits) ? ragResult.docHits : [];
      ragTrace = ragResult?.ragTrace && typeof ragResult.ragTrace === 'object' ? ragResult.ragTrace : {};
      const ragTraceHeader = ragTraceHeaderValue(ragTrace);
      if (ragEnabled && ragTraceHeader) {
        res.setHeader('X-Rag-Trace', ragTraceHeader);
      }
      if (ragResult?.error) {
        const status = Number(ragResult.error.status || 413);
        const code = String(ragResult.error.code || 'upstream_body_too_large');
        const message = String(ragResult.error.message || 'Request body exceeds upstream prompt budget');
        jsonError(res, status, message, code, 'invalid_request_error');
        return;
      }
      let upstreamBody = {
        ...buildUpstreamBody(body, false),
        messages: Array.isArray(ragResult?.messages) ? ragResult.messages : body.messages
      };
      const budgetedUpstreamBody = agenticEnabled
        ? { body: upstreamBody, trace: ragTrace, error: null }
        : fitChatBodyToByteBudget({
            body: upstreamBody,
            ragConfig: live.ragConfig,
            trace: ragTrace
          });
      upstreamBody = budgetedUpstreamBody.body;
      ragTrace = budgetedUpstreamBody.trace && typeof budgetedUpstreamBody.trace === 'object'
        ? budgetedUpstreamBody.trace
        : ragTrace;
      if (ragEnabled) {
        const updatedTraceHeader = ragTraceHeaderValue(ragTrace);
        if (updatedTraceHeader) res.setHeader('X-Rag-Trace', updatedTraceHeader);
      }
      if (budgetedUpstreamBody.error) {
        const status = Number(budgetedUpstreamBody.error.status || 413);
        const code = String(budgetedUpstreamBody.error.code || 'upstream_body_too_large');
        const message = String(budgetedUpstreamBody.error.message || 'Request body exceeds upstream input hard cap');
        jsonError(res, status, message, code, 'invalid_request_error');
        return;
      }
      const isStream = Boolean(body.stream);
      let streamLogChunks = 0;
      const logStreamEvent = (line) => {
        streamLogChunks += 1;
        if (String(line || '').includes('[DONE]')) {
          onLog(`req_id=${reqId} stream_done chunks=${streamLogChunks}`);
        }
      };
      onLog(
        `req_id=${reqId} rag=${ragEnabled} rag_applied=${ragAlreadyApplied} pre_rag=${preRagEnabled} agentic=${agenticEnabled} stream=${isStream} wiki_top_k=${safeDocTopK}`
      );
      if (preRagEnabled) {
        onLog(`req_id=${reqId} rag_result ${summarizeRagHit('wiki', docHits)}`);
        onLog(`req_id=${reqId} rag_trace ${summarizeRagTrace(ragTrace)}`);
      }

      if (agenticEnabled && live.upstreamBaseUrl) {
        const runId = agenticRunIdFromClientRequest(clientRequestId) || createAgenticRunId();
        const runStartedAt = Date.now();
        const streamEvents = [];
        const stopAgenticHeartbeat = startSseHeartbeat(res);
        try {
          const onAgenticEvent = (event) => {
            const compact = compactAgenticEvent(event);
            streamEvents.push(compact);
            onLog(`req_id=${reqId} agentic_event=${compactLogField(agenticEventLogLabel(compact), 96)}`);
            logAgenticRecoveryDetail(onLog, reqId, compact);
            if (isStream && compact.type !== 'final_text' && compact.type !== 'done') {
              writeAgenticProgressEvent(res, body.model, compact, logStreamEvent);
            }
          };
          const result = await executeAgenticRun({
            runtime: {
              ...live.upstreamConfig,
              model: body.model,
              modelProfile,
              modelMeta: live.modelMeta
            },
            modelProfile,
            dataRoot,
            wikiConfig: live.wikiConfig,
            historyStore,
            threadId,
            sessionId: runId,
            runId,
            messages: upstreamBody.messages,
            approvalResume: body?.metadata?.approval_resume || agenticMetadata.approval_resume || null,
            workspaceContext: agenticWorkspaceContext,
            agenticCommand: agenticMetadata.command || agenticMetadata.slash_command || agenticMetadata.slashCommand || null,
            longForm: agenticMetadata.long_form === true || agenticMetadata.longForm === true,
            maxSteps: agenticMaxSteps,
            toolTimeoutMs: agenticToolTimeoutMs,
            toolOutputMaxChars: agenticToolOutputMaxChars,
            agenticConfig: live.agenticConfig,
            ragConfig: live.ragConfig,
            temperature: body.temperature,
            maxTokens: body.max_tokens,
            extraBody: {
              ...(body.top_p != null ? { top_p: body.top_p } : {}),
              ...(body.stop != null ? { stop: body.stop } : {})
            },
            signal: requestSignal,
            onEvent: onAgenticEvent,
            createMcpClient: options.createMcpClient
          });
          const finalText = String(result.finalText || '').trim();
          const stats = result.stats || summarizeAgenticEvents(result.events);
          const agenticStatus = String(result.status || stats.status || 'completed');
          try {
            createAgenticSessionStore(dataRoot).appendRun({
              runId,
              threadId,
              workspaceId: agenticWorkspaceContext?.workspaceId || '',
              requestId: reqId,
              model: body.model,
              status: agenticStatus,
              createdAt: runStartedAt,
              completedAt: Date.now(),
              finalText,
              events: streamEvents,
              messages: result.messages,
              systemMessage: result.systemMessage,
              systemPrompt: result.systemPrompt,
              sessionId: result.sessionId || runId,
              persistedIncrementally: result.persistedIncrementally === true,
              keepSessionOpen: result.keepSessionOpen === true || result.longLivedSession === true,
              stats
            });
            if (agenticWorkspaceContext?.workspaceRoot) {
              saveWorkspaceAgenticRun(agenticWorkspaceContext.workspaceRoot, {
                runId,
                threadId,
                workspaceId: agenticWorkspaceContext.workspaceId || '',
                requestId: reqId,
                model: body.model,
                status: agenticStatus,
                prompt: userText,
                finalText,
                events: streamEvents,
                messages: result.messages,
                startedAt: new Date(runStartedAt).toISOString(),
                completedAt: new Date().toISOString(),
                stats
              });
            }
          } catch (storeErr) {
            onLog(`req_id=${reqId} agentic_store_error=${storeErr.message}`);
          }

          appendCompletedHistoryTurn(finalText, {
            streamed: isStream,
            source: 'agentic',
            rag_trace: ragTrace,
            agentic_trace: {
              run_id: runId,
              ...stats,
              events: streamEvents.slice(0, 80)
            }
          });

          if (isStream) {
            await writeAgenticTextStream(res, body.model, finalText, logStreamEvent);
            return;
          }

          writeJson(res, 200, completionPayloadWithText({
            id: `chatcmpl-${cryptoRandomId()}`,
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: body.model,
            agentic: {
              run_id: runId,
              status: agenticStatus,
              approval_required_count: Number(stats.approval_required_count || 0)
            },
            usage: {
              prompt_tokens: 0,
              completion_tokens: 0,
              total_tokens: 0
            }
          }, finalText, result.finishReason || 'stop'));
          return;
        } catch (err) {
          if (requestSignal.aborted) {
            onLog(`req_id=${reqId} agentic_cancelled reason=${compactLogField(abortReason || requestSignal.reason || err?.message || 'aborted', 120)}`);
            throw err;
          }
          const errorEvent = compactAgenticEvent(agenticRuntimeErrorEvent(err));
          streamEvents.push(errorEvent);
          const finalText = `Agentic 오류: ${String(errorEvent.message || errorEvent.output?.error || 'agentic_runtime_failed')}`;
          const stats = {
            ...summarizeAgenticEvents(streamEvents),
            status: 'failed',
            error_count: 1
          };
          try {
            createAgenticSessionStore(dataRoot).appendRun({
              runId,
              threadId,
              workspaceId: agenticWorkspaceContext?.workspaceId || '',
              requestId: reqId,
              model: body.model,
              status: 'failed',
              createdAt: runStartedAt,
              completedAt: Date.now(),
              finalText,
              events: streamEvents,
              messages: [],
              sessionId: runId,
              persistedIncrementally: false,
              stats
            });
            if (agenticWorkspaceContext?.workspaceRoot) {
              saveWorkspaceAgenticRun(agenticWorkspaceContext.workspaceRoot, {
                runId,
                threadId,
                workspaceId: agenticWorkspaceContext.workspaceId || '',
                requestId: reqId,
                model: body.model,
                status: 'failed',
                prompt: userText,
                finalText,
                events: streamEvents,
                startedAt: new Date(runStartedAt).toISOString(),
                completedAt: new Date().toISOString(),
                error: String(errorEvent.message || errorEvent.output?.error || 'agentic_runtime_failed'),
                statusDetail: String(errorEvent.message || errorEvent.output?.error || 'agentic_runtime_failed'),
                errorLog: [{
                  type: 'runtime_error',
                  step: Number(errorEvent.step || 0) || 0,
                  status: 'failed',
                  message: String(errorEvent.message || errorEvent.output?.error || 'agentic_runtime_failed'),
                  error: String(errorEvent.output?.error || errorEvent.message || 'agentic_runtime_failed'),
                  output: errorEvent.output || {}
                }],
                stats
              });
            }
          } catch (storeErr) {
            onLog(`req_id=${reqId} agentic_store_error=${storeErr.message}`);
          }
          appendCompletedHistoryTurn(finalText, {
            streamed: isStream,
            source: 'agentic_error',
            rag_trace: ragTrace,
            agentic_trace: {
              run_id: runId,
              ...stats,
              events: streamEvents.slice(0, 80)
            }
          });
          onLog(`req_id=${reqId} agentic_runtime_error=${compactLogField(finalText, 240)}`);
          if (isStream) {
            await writeAgenticErrorStream(res, body.model, errorEvent, logStreamEvent);
            return;
          }
          const responseErrorCode = String(errorEvent.output?.code || '').trim() === 'upstream_input_too_large_after_history_reset'
            ? 'upstream_input_too_large_after_history_reset'
            : 'agentic_runtime_failed';
          writeJson(res, 502, {
            error: {
              message: finalText,
              type: 'api_error',
              param: null,
              code: responseErrorCode
            },
            agentic: {
              run_id: runId,
              status: 'failed'
            }
          });
          return;
        } finally {
          stopAgenticHeartbeat();
        }
      }

      if (live.upstreamBaseUrl) {
        const controller = new AbortController();
        let timer: any = null;
        const armUpstreamTimeout = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            abortReason = 'upstream_timeout';
            controller.abort('upstream_timeout');
          }, live.upstreamTimeoutMs);
        };
        armUpstreamTimeout();
        const abortByRequest = () => {
          const reason = String(requestSignal.reason || '').trim() || 'client_disconnected';
          if (!controller.signal.aborted) {
            abortReason = abortReason || reason;
            controller.abort(reason);
          }
        };
        if (requestSignal.aborted) {
          abortByRequest();
        } else {
          requestSignal.addEventListener('abort', abortByRequest, { once: true });
        }

        try {
          const onAttempt = (url) => onLog(`req_id=${reqId} upstream_chat_attempt=${url}`);
          const onContinue = (count, reason) => onLog(`req_id=${reqId} continuation=${count} reason=${reason || '-'}`);
          if (
            preRagEnabled &&
            shouldUseLongContextSynthesis({
              agenticEnabled,
              docHits,
              ragTrace,
              ragConfig: live.ragConfig,
              metadata: body?.metadata
            })
          ) {
            onLog(`req_id=${reqId} long_context_synthesis_start docs=${docHits.length}`);
            const completed = await completeLongContextRagSynthesis({
              baseUrl: live.upstreamBaseUrl,
              token: live.upstreamToken,
              body,
              docHits,
              ragConfig: live.ragConfig,
              budgets: live.ragBudgets,
              modelProfile,
              signal: controller.signal,
              userText,
              onAttempt,
              onContinue,
              onLog: (line) => onLog(`req_id=${reqId} ${line}`),
              continuationSpec,
              apiPaths: live.apiPaths
            });
            if (!completed.ok) {
              const payload = completed.payload || upstreamErrorPayload(completed.status, completed.text);
              res.writeHead(completed.status, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify(payload));
              return;
            }
            const assistant = extractAssistantTextFromCompletionPayload(completed.payload);
            appendCompletedHistoryTurn(assistant, {
              streamed: isStream,
              source: isStream ? 'upstream_long_context_stream' : 'upstream_long_context',
              continuation_count: completed.continuationCount,
              empty_retry_count: completed.emptyRetryCount,
              ...reasoningMetadata((completed as any).reasoningText),
              rag_trace: ragTrace,
              long_context_synthesis: (completed as any).longContextSynthesis
            });
            if (isStream) {
              await writeCompletionTextStream(res, body.model, assistant, logStreamEvent, {
                reasoningText: (completed as any).reasoningText
              });
              return;
            }
            writeJson(res, completed.status || 200, completed.payload);
            return;
          }
          if (isStream) {
            const budgetedRagStream = ragEnabled && ragTrace?.upstream_prompt_budget_applied === true;
            if (budgetedRagStream) {
              ragTrace = {
                ...ragTrace,
                large_rag_stream_mode: 'upstream_stream'
              };
              const updatedTraceHeader = ragTraceHeaderValue(ragTrace);
              if (updatedTraceHeader) res.setHeader('X-Rag-Trace', updatedTraceHeader);
              onLog(
                `req_id=${reqId} large_rag_stream_mode=upstream_stream upstream_prompt_estimated_bytes=${Number(ragTrace.upstream_prompt_estimated_bytes || 0)}`
              );
            }
            const streamed = await relayStreamWithContinuation({
              baseUrl: live.upstreamBaseUrl,
              token: live.upstreamToken,
              upstreamBody,
              modelProfile,
              signal: controller.signal,
              res,
              onAttempt,
              onStreamEvent: (line) => {
                rememberStreamHistoryPartial(line);
                logStreamEvent(line);
              },
              onContinue,
              onStreamActivity: armUpstreamTimeout,
              continuationSpec,
              deferEnd: true,
              ragConfig: live.ragConfig,
              apiPaths: live.apiPaths
            });
            const completedStreamMode = streamed.transportMode === 'json_sse_compat'
              ? 'json_sse_compat'
              : 'upstream_stream';
            if (budgetedRagStream && ragTrace.large_rag_stream_mode !== completedStreamMode) {
              ragTrace = {
                ...ragTrace,
                large_rag_stream_mode: completedStreamMode
              };
              onLog(
                `req_id=${reqId} large_rag_stream_mode=${completedStreamMode} upstream_prompt_estimated_bytes=${Number(ragTrace.upstream_prompt_estimated_bytes || 0)}`
              );
            }
            appendCompletedHistoryTurn(streamed.assistantText, {
              streamed: true,
              source: 'upstream',
              done_seen: streamed.doneSeen,
              continuation_count: streamed.continuationCount,
              ...reasoningMetadata((streamed as any).reasoningText),
              rag_trace: ragTrace
            });
            if (!res.writableEnded) res.end();
            return;
          }

          const completed = await completeNonStreamWithContinuation({
            baseUrl: live.upstreamBaseUrl,
            token: live.upstreamToken,
            upstreamBody,
            modelProfile,
            signal: controller.signal,
            onAttempt,
            onContinue,
            continuationSpec,
            ragConfig: live.ragConfig,
            apiPaths: live.apiPaths
          });
          if (!completed.ok) {
            if (
              shouldAttemptRagErrorFallback({
                completed,
                preRagEnabled,
                isStream,
                agenticEnabled,
                docHits,
                ragTrace,
                ragConfig: live.ragConfig
              })
            ) {
              const strategy = 'compact_retry_on_upstream_error';
              const contextCapacity = contextCapacityFromCompleted(completed);
              onLog(`req_id=${reqId} rag_upstream_error_fallback_start status=${completed.status} strategy=${strategy}`);
              ragTrace = annotateRagErrorFallback(ragTrace, {
                reason: `upstream_${completed.status || 'error'}`,
                status: completed.status,
                strategy,
                success: false
              });
              const fallbackCompleted = await completeCompactRagErrorFallback({
                baseUrl: live.upstreamBaseUrl,
                token: live.upstreamToken,
                upstreamBody,
                originalMessages: body.messages,
                docHits,
                ragTrace,
                ragConfig: live.ragConfig,
                budgets: live.ragBudgets,
                metadata: body?.metadata,
                modelProfile,
                signal: controller.signal,
                userText,
                onAttempt,
                onContinue,
                continuationSpec,
                contextCapacity,
                apiPaths: live.apiPaths
              });
              ragTrace = annotateRagErrorFallback(ragTrace, {
                reason: `upstream_${completed.status || 'error'}`,
                status: completed.status,
                retryStatus: fallbackCompleted.status,
                strategy,
                success: fallbackCompleted.ok === true,
                fallbackTrace: (fallbackCompleted as any).fallbackTrace,
                longContextSynthesis: (fallbackCompleted as any).longContextSynthesis
              });
              const updatedTraceHeader = ragTraceHeaderValue(ragTrace);
              if (preRagEnabled && updatedTraceHeader) {
                res.setHeader('X-Rag-Trace', updatedTraceHeader);
              }
              if (fallbackCompleted.ok) {
                onLog(`req_id=${reqId} rag_upstream_error_fallback_success status=${completed.status} strategy=${strategy}`);
                writeJson(res, fallbackCompleted.status || 200, fallbackCompleted.payload);
                const assistant = extractAssistantTextFromCompletionPayload(fallbackCompleted.payload);
                appendCompletedHistoryTurn(assistant, {
                  streamed: false,
                  source: 'upstream_compact_fallback',
                  continuation_count: fallbackCompleted.continuationCount,
                  empty_retry_count: fallbackCompleted.emptyRetryCount,
                  ...reasoningMetadata((fallbackCompleted as any).reasoningText),
                  rag_trace: ragTrace
                });
                return;
              }
              onLog(
                `req_id=${reqId} rag_upstream_error_fallback_failed status=${completed.status} retry_status=${fallbackCompleted.status || 0} strategy=${strategy}`
              );
            }
            const payload = completed.payload || upstreamErrorPayload(completed.status, completed.text);
            res.writeHead(completed.status, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(payload));
            return;
          }
          writeJson(res, completed.status || 200, completed.payload);
          const assistant = extractAssistantTextFromCompletionPayload(completed.payload);
          appendCompletedHistoryTurn(assistant, {
            streamed: false,
            source: 'upstream',
            continuation_count: completed.continuationCount,
            ...reasoningMetadata((completed as any).reasoningText),
            rag_trace: ragTrace
          });
          return;
        } finally {
          clearTimeout(timer);
          requestSignal.removeEventListener?.('abort', abortByRequest);
        }
      }

      const answer = 'MVP 로컬 응답입니다. 현재 upstream 미설정 상태입니다.';
      if (isStream) {
        await writeMockStream(res, body.model, answer, logStreamEvent);
        appendCompletedHistoryTurn(answer, { streamed: true, source: 'mock', rag_trace: ragTrace });
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          id: `chatcmpl-${cryptoRandomId()}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: body.model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: answer },
              finish_reason: 'stop'
            }
          ],
          usage: {
            prompt_tokens: 0,
            completion_tokens: 0,
            total_tokens: 0
          }
        })
      );
      appendCompletedHistoryTurn(answer, { streamed: false, source: 'mock', rag_trace: ragTrace });
    } catch (err) {
      const errorMessage = String(err?.message || err || 'unknown_error');
      onLog(`req_id=${reqId} provider_error=${errorMessage}`);
      const partialAssistantText = String(err?.assistantText || err?.partialAssistantText || streamHistoryPartial.assistantText || '').trim();
      const partialReasoningText = String(err?.reasoningText || err?.partialReasoningText || streamHistoryPartial.reasoningText || '').trim();
      const persistPartialStreamHistory = (extra = {}) => {
        if (!body?.stream || (!partialAssistantText && !partialReasoningText)) return;
        appendCompletedHistoryTurn(partialAssistantText, {
          streamed: true,
          source: 'upstream_partial',
          stream_error: errorMessage.slice(0, 500),
          done_seen: err?.streamDoneSeen === true,
          ...reasoningMetadata(partialReasoningText),
          rag_trace: ragTrace,
          ...extra
        });
      };
      const isAbortLike = err?.name === 'AbortError' || requestSignal.aborted || abortReason === 'upstream_timeout' || /(client_disconnected|upstream_timeout)/.test(String(err?.message || ''));
      if (isAbortLike) {
        const reason = String(err?.cause || '').trim() || String(err?.reason || '').trim() || '';
        const normalized = reason ? reason : (String(err?.message || '').includes('client_disconnected') ? 'client_disconnected' : '');
        const finalReason = abortReason || normalized;
        const streamFinishReason = String(err?.streamFinishReason || '').trim();
        persistPartialStreamHistory({
          source: finalReason === 'client_disconnected' ? 'upstream_canceled' : 'upstream_partial',
          canceled: true,
          abort_reason: finalReason || 'aborted',
          ...(streamFinishReason ? { stream_finish_reason: streamFinishReason } : {})
        });
        if (finalReason === 'client_disconnected') {
          onLog(`req_id=${reqId} client_disconnected`);
          return;
        }
        if (!res.headersSent) {
          jsonError(res, 504, 'Upstream timeout', 'upstream_timeout', 'api_error');
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      if (err?.code === 'upstream_input_too_large' || String(err?.message || '').includes('upstream_input_too_large')) {
        if (!res.headersSent) {
          jsonError(res, 413, err?.message || 'Request body exceeds upstream input hard cap', 'upstream_input_too_large', 'invalid_request_error');
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      if (err?.code === 'context_window_input_too_large' || String(err?.message || '').includes('context_window_input_too_large')) {
        if (!res.headersSent) {
          jsonError(res, 413, err?.message || 'Request exceeds model context window', 'context_window_input_too_large', 'invalid_request_error');
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      if (res.headersSent && (partialAssistantText || partialReasoningText)) {
        persistPartialStreamHistory();
      }
      if (!res.headersSent) {
        jsonError(res, 502, 'Upstream error', 'upstream_bad_response', 'api_error');
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  const activeSockets = new Set<any>();
  server.on('connection', (socket) => {
    activeSockets.add(socket);
    socket.once('close', () => activeSockets.delete(socket));
  });

  server.on('close', () => {
    terminateReusableRagWorker();
  });

  if (RAG_WORKER_KEEP_ALIVE && !isMemoryWikiConfig(getLiveSettings().wikiConfig)) {
    try {
      ensureReusableRagWorker();
      log('rag_worker_keepalive_started');
    } catch (err) {
      log(`rag_worker_keepalive_start_failed ${err?.message || String(err)}`);
    }
  }

  let resolveReady: any = null;
  let rejectReady: any = null;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const handleListenError = (err) => {
    server.removeListener('listening', handleListening);
    rejectReady(err);
  };
  const handleListening = () => {
    server.removeListener('error', handleListenError);
    onLog(`provider_listen ${host}:${port}`);
    resolveReady(server);
  };
  server.once('error', handleListenError);
  server.once('listening', handleListening);
  server.ready = ready;
  const requestedShutdownGraceMs = Number(options?.shutdownGraceMs);
  const shutdownGraceMs = Number.isFinite(requestedShutdownGraceMs) && requestedShutdownGraceMs >= 0
    ? Math.min(5000, Math.floor(requestedShutdownGraceMs))
    : PROVIDER_SHUTDOWN_GRACE_MS;
  let closePromise: Promise<void> | null = null;
  server.closeAsync = () => {
    if (closePromise) return closePromise;
    closePromise = new Promise<void>((resolve, reject) => {
      if (!server.listening) {
        for (const socket of activeSockets) socket.destroy();
        resolve();
        return;
      }

      let settled = false;
      let forceTimer: any = null;
      let forceSettleTimer: any = null;
      const settle = (err = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(forceTimer);
        clearTimeout(forceSettleTimer);
        if (err) reject(err);
        else resolve();
      };
      const forceClose = () => {
        forceSettleTimer = setTimeout(() => settle(), PROVIDER_SHUTDOWN_FORCE_SETTLE_MS);
        server.closeAllConnections?.();
        for (const socket of activeSockets) socket.destroy();
      };

      forceTimer = setTimeout(forceClose, shutdownGraceMs);
      try {
        server.close((err) => settle(err || null));
        server.closeIdleConnections?.();
      } catch (err) {
        if (err?.code === 'ERR_SERVER_NOT_RUNNING') settle();
        else settle(err);
      }
    });
    return closePromise;
  };
  void ready.catch(() => {});

  server.listen(port, host);

  return server;
}

module.exports = {
  startProviderServer,
  __test: {
    validateRequestBody,
    readBody,
    buildUpstreamBody,
    extractTextContent,
    sanitizeChatAttachmentList,
    resolveKbSelection,
    resolveTopK,
    compactAgenticEvent,
    agenticEventLogLabel,
    logAgenticRecoveryDetail,
    createRateLimiter,
    compactRagTraceForHeader,
    preloadRagModules,
    startSseHeartbeat,
    isRagWorkerKeepAliveEnabled: () => RAG_WORKER_KEEP_ALIVE
  }
};
