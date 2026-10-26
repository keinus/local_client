const { randomBytes } = require('node:crypto');
const { prepareRag, createRagAbortError } = require('../ragPreparationService');
const { resolveRagDocTopK, MAX_PAGINATED_RAG_DOCS } = require('../ragOptions');
const { fitRagBodyToContextWindow } = require('../ragContextBudget');
const { resolveAuthoritativeContextWindowTokens } = require('./runtime/contextRecovery');
const { estimateBudgetInputTokens } = require('./runtime/contextBudget');
const { buildToolRequest } = require('./openAiToolClient');
const { isAgenticRagEnabled } = require('./agenticConfig');

function fitAgenticRagMessages(context, messages, options: any = {}, tools = [], params: any = {}) {
  if (!isAgenticRagEnabled(options.agenticConfig) || !context?.docHits?.length) return messages;
  const runtime = params.runtime || options.runtime || {};
  const maxTokens = params.maxTokens ?? options.maxTokens;
  const profile = params.profile || options.modelProfile || runtime.modelProfile || {};
  const contextTokens = resolveAuthoritativeContextWindowTokens({ runtime, modelProfile: profile });
  const result = fitRagBodyToContextWindow({
    baseBody: { model: runtime.model, messages, tools: params.tools || tools, stream: true,
      ...(maxTokens != null ? { max_tokens: maxTokens } : {}) },
    docHits: context.docHits,
    modelProfile: contextTokens > 0 ? { ...profile, limit: { ...profile.limit, context: contextTokens }, contextWindow: contextTokens } : profile,
    ragConfig: { ...options.ragConfig, finalContextChunkCount: context.trace?.requested_top_k || 25 },
    trace: context.trace || {},
    fitsBody: contextTokens > 0 ? (body) => {
      const request = buildToolRequest({ ...params, runtime, profile,
        messages: body.messages, tools: params.tools || tools, maxTokens }).body;
      const requestedOutput = Number(request.max_completion_tokens ?? request.max_tokens ?? maxTokens);
      const reserve = Math.max(1024, Math.min(Math.floor(contextTokens * 0.25), requestedOutput > 0 ? requestedOutput : 8192));
      return estimateBudgetInputTokens(request, runtime) <= Math.max(1, contextTokens - reserve);
    } : null
  });
  // The runtime handles an oversized base conversation through its normal compactor.
  // Repack the cached hits as history/tools grow; never repeat the search per model step.
  return result.body.messages;
}

function agenticRagPayload(options: any = {}, query = '', topK?: number) {
  const agenticConfig = options.agenticConfig || {};
  const scope = options.mcpServerScope || options.mcp_server_scope;
  const scopedConfig = scope?.restricted === true
    ? { ...agenticConfig, mcp: { ...agenticConfig.mcp, servers: (agenticConfig.mcp?.servers || [])
        .filter((server) => (scope.serverIds || []).includes(server.id)) } }
    : agenticConfig;
  return {
    dataRoot: options.dataRoot,
    queryForRetrieval: query,
    safeDocTopK: resolveRagDocTopK(topK, options.ragConfig),
    ragConfig: options.ragConfig || {},
    wikiConfig: options.wikiConfig || {},
    agenticConfig: scopedConfig
  };
}

async function searchAgenticRag(options: any = {}, input: any = {}, ctx: any = {}, paginated = false) {
  if (!isAgenticRagEnabled(options.agenticConfig)) throw new Error('agentic_rag_disabled');
  const query = String(input.query || '').trim();
  if (!query) throw new Error('query_required');
  const result = await prepareRag({
    ...agenticRagPayload(options, query, input.topK),
    ...(paginated ? { safeDocTopK: input.topK, paginatedRetrieval: true } : {}),
    retrievalOnly: true
  }, { signal: ctx.signal, createMcpClient: options.createMcpClient, mode: 'agentic_tool' });
  const trace = result.ragTrace || {};
  return {
    query,
    partial: Boolean(trace.retrieval_partial),
    warnings: trace.search_source_warnings || [],
    ragTrace: trace,
    results: (result.retrievedDocHits || []).map((hit) => ({
      path: String(hit.source_uri || '').replace(/^wiki:/, ''),
      source_uri: hit.source_uri,
      title: hit.title,
      summary: hit.excerpt || '',
      score: hit.score,
      content_scope: 'retrieved_excerpt',
      full_document_available: String(hit.source_uri || '').startsWith('wiki:'),
      read_hint: String(hit.source_uri || '').startsWith('wiki:')
        ? 'Use wiki_get_doc and follow nextOffset/contentHash to read the full approved document.'
        : 'MCP search evidence may be partial. Use an available MCP read tool; do not claim full-source coverage from this excerpt.',
      body: String(hit.retrieval_text || hit.text || ''),
      matched_chunks: hit.matched_chunks || []
    }))
  };
}

async function retrieveAgenticRag(options: any = {}, input: any = {}, ctx: any = {}) {
  return searchAgenticRag(options, input, ctx);
}

const MAX_RAG_PAGE_SIZE = 50;
const RAG_SNAPSHOT_TTL_MS = 15 * 60 * 1000;
const MAX_RAG_SNAPSHOTS = 3;

function paginationInteger(value, fallback, max, name) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`invalid_rag_pagination:${name}`);
  return value;
}

function createAgenticRagPager(options: any = {}) {
  // Registry-local snapshots keep cursors isolated from other runs and scopes.
  // A cursor never reruns ranking, even if the index changes between pages.
  const snapshots = new Map<string, any>();
  return async function retrievePage(input: any = {}, ctx: any = {}) {
    if (ctx.signal?.aborted) throw createRagAbortError(ctx.signal.reason);
    const query = String(input.query || '').trim();
    if (!query) throw new Error('query_required');
    const now = Date.now();
    for (const [id, snapshot] of snapshots) {
      if (now - snapshot.createdAt >= RAG_SNAPSHOT_TTL_MS) snapshots.delete(id);
    }

    let snapshot;
    let snapshotId;
    let offset = 0;
    if (input.cursor !== undefined) {
      const match = typeof input.cursor === 'string' && input.cursor.match(/^(rag_[a-f0-9]{24}):([1-9][0-9]{0,3})$/);
      if (!match) throw new Error('invalid_rag_cursor');
      snapshotId = match[1];
      snapshot = snapshots.get(snapshotId);
      if (!snapshot) throw new Error('rag_cursor_expired:restart_without_cursor');
      offset = Number(match[2]);
      if (query !== snapshot.result.query || (input.topK !== undefined && input.topK !== snapshot.topK)) {
        throw new Error('rag_cursor_query_mismatch:reuse_original_query_and_topK');
      }
      if (offset >= snapshot.result.results.length) throw new Error('invalid_rag_cursor_offset');
    }
    const pageSize = paginationInteger(input.pageSize, snapshot?.pageSize || 20, MAX_RAG_PAGE_SIZE, 'pageSize');
    if (!snapshot) {
      const topK = paginationInteger(input.topK, MAX_PAGINATED_RAG_DOCS, MAX_PAGINATED_RAG_DOCS, 'topK');
      const result = await searchAgenticRag(options, { query, topK }, ctx, true);
      if (ctx.signal?.aborted) throw createRagAbortError(ctx.signal.reason);
      const seen = new Set();
      result.results = result.results.filter((hit) => {
        const key = hit.source_uri || hit.path;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).slice(0, topK);
      snapshotId = `rag_${randomBytes(12).toString('hex')}`;
      snapshot = { result, topK, pageSize, createdAt: Date.now() };
      while (snapshots.size >= MAX_RAG_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value);
      snapshots.set(snapshotId, snapshot);
    }
    const results = snapshot.result.results.slice(offset, offset + pageSize);
    const nextOffset = offset + results.length;
    const hasMore = nextOffset < snapshot.result.results.length;
    return {
      query,
      // Put continuation metadata before evidence so it survives output previews.
      pagination: {
        offset, pageSize, returned: results.length,
        totalResults: snapshot.result.results.length,
        topK: snapshot.topK,
        hasMore,
        nextCursor: hasMore ? `${snapshotId}:${nextOffset}` : null
      },
      partial: snapshot.result.partial,
      warnings: snapshot.result.warnings,
      ragTrace: snapshot.result.ragTrace,
      results
    };
  };
}

module.exports = { agenticRagPayload, retrieveAgenticRag, createAgenticRagPager, MAX_RAG_PAGE_SIZE, fitAgenticRagMessages };
