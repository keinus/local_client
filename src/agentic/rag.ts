const { prepareRag } = require('../ragPreparationService');
const { resolveRagDocTopK } = require('../ragOptions');
const { fitRagBodyToContextWindow } = require('../ragContextBudget');
const { resolveAuthoritativeContextWindowTokens } = require('./runtime/contextRecovery');
const { estimateBudgetInputTokens } = require('./runtime/contextBudget');
const { buildToolRequest } = require('./openAiToolClient');

function fitAgenticRagMessages(context, messages, options: any = {}, tools = [], params: any = {}) {
  if (!context?.docHits?.length) return messages;
  const runtime = params.runtime || options.runtime || {};
  const maxTokens = params.maxTokens ?? options.maxTokens;
  const profile = params.profile || options.modelProfile || runtime.modelProfile || {};
  const contextTokens = resolveAuthoritativeContextWindowTokens({ runtime, modelProfile: profile });
  const result = fitRagBodyToContextWindow({
    baseBody: { model: runtime.model, messages, tools: params.tools || tools, stream: true,
      ...(maxTokens != null ? { max_tokens: maxTokens } : {}) },
    docHits: context.docHits,
    modelProfile: contextTokens > 0 ? { ...profile, limit: { ...profile.limit, context: contextTokens }, contextWindow: contextTokens } : profile,
    ragConfig: { ...options.ragConfig, finalContextChunkCount: context.trace?.requested_top_k || 20 },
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

async function retrieveAgenticRag(options: any = {}, input: any = {}, ctx: any = {}) {
  const query = String(input.query || '').trim();
  if (!query) throw new Error('query_required');
  const result = await prepareRag({
    ...agenticRagPayload(options, query, input.topK),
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
      body: String(hit.retrieval_text || hit.text || ''),
      matched_chunks: hit.matched_chunks || []
    }))
  };
}

module.exports = { agenticRagPayload, retrieveAgenticRag, fitAgenticRagMessages };
