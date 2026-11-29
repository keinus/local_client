function compactLogField(value, maxChars = 96) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '-';
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 3))}...`;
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
    `ngram_ms=${Number(timings.search_ngram_ms || timings.search_trigram_ms || 0)}`,
    `embed_ms=${Number(timings.search_embedding_ms || 0)}`,
    `ann_ms=${Number(timings.search_ann_ms || timings.search_semantic_ms || 0)}`,
    `graph_ms=${Number(timings.search_graph_ms || 0)}`,
    `seed_rrf_ms=${Number(timings.search_seed_rrf_ms || 0)}`,
    `rrf_ms=${Number(timings.search_final_rrf_ms || timings.search_ranking_ms || 0)}`,
    `head_ms=${Number(timings.search_head_validate_ms || 0)}`,
    `fetch_ms=${Number(timings.search_fetch_ms || 0)}`,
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

const MAX_AIRGAP_SELECTED_ROWS_INSPECTED = 16;
const PUBLIC_AIRGAP_LIBRARY_CATEGORIES = new Set([
  'languages',
  'stdlib',
  'dotnet',
  'frameworks',
  'markup',
  'diagrams',
  'standards',
  'databases',
  'tools'
]);
const PUBLIC_MCP_ERROR_CODES = new Set([
  'mcp_discovery_failed',
  'mcp_discovery_unavailable',
  'mcp_list_libraries_failed',
  'mcp_process_client_initialization_failed',
  'mcp_process_client_unavailable',
  'mcp_query_docs_failed',
  'mcp_rag_search_failed',
  'mcp_rag_timeout',
  'mcp_search_docs_failed',
  'mcp_search_tool_failed',
  'private_airgap_docs_timeout'
]);

function compactMcpSearchTrace(value: any = {}) {
  const trace = value && typeof value === 'object' ? value : {};
  const safeText = (input, maxLength = 240) => String(input || '')
    .replace(/((?:token|key|secret|password)[^=:\s]{0,40}[=:])[^\s,;]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .slice(0, maxLength);
  const safeNumber = (input, integer = false) => {
    if (typeof input !== 'number' || !Number.isFinite(input) || input < 0) return 0;
    return integer ? Math.floor(input) : input;
  };
  const safeLibraryId = (input) => {
    if (typeof input !== 'string') return '';
    if (input === '/local') return input;
    if (input.length > 160 || !input.startsWith('/')) return '';
    const segments = input.slice(1).split('/');
    if (segments.length < 2 || !PUBLIC_AIRGAP_LIBRARY_CATEGORIES.has(segments[0])) return '';
    if (segments.some((segment) => !/^[A-Za-z0-9._-]+$/.test(segment) || segment === '.' || segment === '..')) return '';
    return input;
  };
  const safeScopeId = (input) => typeof input === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/.test(input)
    ? input
    : '';
  const safeError = (input) => {
    if (typeof input !== 'string') return '';
    const value = input.trim();
    if (PUBLIC_MCP_ERROR_CODES.has(value)) return value;
    const separator = value.indexOf(':');
    if (separator <= 0 || value.indexOf(':', separator + 1) >= 0) return '';
    const sourceId = value.slice(0, separator);
    const code = value.slice(separator + 1);
    return safeScopeId(sourceId) && PUBLIC_MCP_ERROR_CODES.has(code) ? `${sourceId}:${code}` : '';
  };
  const compactAirgap = (input) => {
    const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const timing = source.timing_ms && typeof source.timing_ms === 'object' && !Array.isArray(source.timing_ms)
      ? source.timing_ms
      : {};
    const sourceSelected = Array.isArray(source.selected) ? source.selected : [];
    const selected = [];
    const inspectedCount = Math.min(sourceSelected.length, MAX_AIRGAP_SELECTED_ROWS_INSPECTED);
    for (let index = 0; index < inspectedCount && selected.length < 2; index += 1) {
      const item = sourceSelected[index];
      const libraryId = safeLibraryId(item?.library_id);
      const scopeId = safeScopeId(item?.scope_id);
      if (!libraryId || !scopeId) continue;
      selected.push({ library_id: libraryId, scope_id: scopeId });
    }
    return {
      mode: source.mode === 'legacy' ? 'legacy' : 'fast',
      partial: source.partial === true,
      timed_out: source.timed_out === true,
      fallback_used: source.fallback_used === true,
      recovery_scheduled: source.recovery_scheduled === true,
      result_count: safeNumber(source.result_count, true),
      candidate_count: safeNumber(source.candidate_count, true),
      documents_read: safeNumber(source.documents_read, true),
      estimated_document_count: safeNumber(source.estimated_document_count, true),
      considered_postings: safeNumber(source.considered_postings, true),
      target_count: safeNumber(source.target_count, true),
      selected,
      timing_ms: {
        route: safeNumber(timing.route),
        ripgrep: safeNumber(timing.ripgrep),
        hydrate: safeNumber(timing.hydrate),
        rank: safeNumber(timing.rank),
        total: safeNumber(timing.total)
      }
    };
  };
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
      ...(row?.airgap && typeof row.airgap === 'object' ? { airgap: compactAirgap(row.airgap) } : {}),
      skipped: safeText(row?.skipped, 160),
      error: safeError(row?.error)
    })) : [],
    errors: Array.isArray(trace.errors) ? trace.errors.slice(0, 10).map(safeError).filter(Boolean) : []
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
    context_docs_budget: trace.upstream_prompt_budget_policy === 'context_window_tokens' ? null : Number(trace.context_docs_budget || 0),
    context_total_budget: trace.upstream_prompt_budget_policy === 'context_window_tokens' ? null : Number(trace.context_total_budget || 0),
    upstream_prompt_budget_bytes: trace.upstream_prompt_budget_policy === 'context_window_tokens' ? null : Number(trace.upstream_prompt_budget_bytes || 0),
    upstream_prompt_budget_target_bytes: trace.upstream_prompt_budget_policy === 'context_window_tokens' ? null : Number(trace.upstream_prompt_budget_target_bytes || 0),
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
    context_selection_policy: String(trace.context_selection_policy || ''),
    context_window_policy: String(trace.context_window_policy || ''),
    upstream_prompt_budget_policy: String(trace.upstream_prompt_budget_policy || ''),
    context_window_hard_tokens: Number(trace.context_window_hard_tokens || 0),
    context_window_output_reserve_tokens: Number(trace.context_window_output_reserve_tokens || 0),
    estimated_input_tokens: Number(trace.estimated_input_tokens || 0),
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

module.exports = { compactLogField, summarizeRagHit, summarizeRagTrace, ragTraceHeaderValue, compactRagTraceForHeader };
