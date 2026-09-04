const {
  esc,
  escAttr,
  formatNumber,
  formatCharsCompact,
  formatBytesCompact
} = require('../../shared/format');
const { chatAttachmentMetadataList } = require('../../shared/attachments');
const { agenticEventErrorMessage } = require('../../shared/agentic-events');

function createChatRag({
  state,
  showNotice: showChatNotice,
  renderStatus: renderStatusSummary
}) {
  let lastRagCompactionNoticeKey = '';

  function renderRagSearchDebugDetails() {
    const debug = state.ragSearchDebug && typeof state.ragSearchDebug === 'object' ? state.ragSearchDebug : null;
    if (!debug || !String(debug.query || '').trim()) return '';
    const hits = Array.isArray(debug.hits) ? debug.hits : [];
    const terms = Array.isArray(debug.terms) ? debug.terms : [];
    const bm25Query = String(debug.bm25Query || '').trim();
    const ragTrace = debug.ragTrace && typeof debug.ragTrace === 'object' ? debug.ragTrace : null;
    const status = String(debug.status || '').trim();
    const countLabel = status === 'searching' ? '검색 중' : `${formatNumber(hits.length)}개`;
    const ragTraceHtml = ragTrace ? renderRagTraceSummary(ragTrace) : '';
    const rowsHtml = hits.slice(0, 8).map((row, index) => {
      const pathValue = String(row?.path || row?.source_uri || '').trim();
      const title = String(row?.title || pathValue || 'Wiki').trim();
      const sources = Array.isArray(row?.search_sources)
        ? row.search_sources.join('+')
        : String(row?.search_match_type || 'search');
      const score = Number(row?.search_score || 0);
      const scoreText = score ? `score ${score.toFixed(2)}` : '';
      const summary = String(row?.summary || row?.body_text || '').replace(/\s+/g, ' ').trim().slice(0, 220);
      return `
        <li class="rag-debug-row">
          <button type="button" class="wiki-inspector-link" data-wiki-select-doc="${escAttr(pathValue)}">
            <strong>${esc(`${index + 1}. ${title}`)}</strong>
            <span>${esc([pathValue, sources ? `source ${sources}` : '', scoreText].filter(Boolean).join(' · '))}</span>
          </button>
          ${summary ? `<p>${esc(summary)}</p>` : ''}
        </li>
      `;
    }).join('');
    const body = status === 'error'
      ? `<p class="empty-note">검색 디버그 실패: ${esc(debug.error || 'unknown_error')}</p>`
      : hits.length
        ? `<ol class="rag-debug-list">${rowsHtml}</ol>`
        : `<p class="empty-note">${status === 'searching' ? '검색 후보를 가져오는 중입니다.' : '검색 후보가 없습니다.'}</p>`;
    return `
      <details class="details-block workspace-status-details rag-debug-details" open>
        <summary>최근 RAG 검색 결과 · ${esc(countLabel)}</summary>
        <div class="rag-debug-query">${esc(String(debug.query || '').trim())}</div>
        ${ragTraceHtml}
        ${terms.length ? `<div class="rag-debug-terms">${terms.map((term) => `<span>${esc(term)}</span>`).join('')}</div>` : ''}
        ${bm25Query ? `<pre class="rag-debug-fts-query">${esc(bm25Query)}</pre>` : ''}
        ${body}
      </details>
    `;
  }

  function renderRagTraceSummary(trace) {
    const requested = Number(trace.requested_top_k || 0);
    const retrieved = Number(trace.retrieved_count || 0);
    const included = Number(trace.included_count || 0);
    const compacted = Number(trace.compacted_count || 0);
    const omitted = Number(trace.omitted_count || 0);
    const clipped = Number(trace.clipped_count || 0);
    const chars = Number(trace.context_chars || 0);
    const budget = Number(trace.context_docs_budget || 0);
    const upstreamBudgetApplied = trace.upstream_prompt_budget_applied === true;
    const upstreamPromptBytes = Number(trace.upstream_prompt_estimated_bytes || 0);
    const upstreamPromptBudget = Number(trace.upstream_prompt_budget_bytes || 0);
    const historyCompactionApplied = trace.history_compaction_applied === true;
    const historyOriginalCount = Number(trace.history_compaction_original_message_count || 0);
    const historyPreservedCount = Number(trace.history_compaction_preserved_message_count || 0);
    const historySummaryChars = Number(trace.history_compaction_summary_chars || 0);
    const largeStreamMode = String(trace.large_rag_stream_mode || '').trim();
    const strategy = String(trace.compaction_strategy || '');
    const targetChars = Number(trace.compaction_target_chars || 0);
    const omittedHits = Array.isArray(trace.omitted_hits) ? trace.omitted_hits : [];
    const timings = trace.timings && typeof trace.timings === 'object' ? trace.timings : {};
    const hasTiming = (key) => Object.prototype.hasOwnProperty.call(timings, key);
    const firstTiming = (...keys) => {
      for (const key of keys) {
        if (hasTiming(key)) {
          const value = Number(timings[key]);
          return { found: true, value: Number.isFinite(value) ? value : 0 };
        }
      }
      return { found: false, value: 0 };
    };
    const timingLabel = (label, timing) => timing.found ? `${label} ${formatNumber(Math.trunc(timing.value))}ms` : '';
    const totalMs = firstTiming('provider_worker_total_ms', 'total_ms');
    const preSearchMs = firstTiming('pre_search_ms');
    const searchMs = firstTiming('search_ms', 'search_total_ms');
    const mcpSearchMs = firstTiming('mcp_search_ms');
    const postSearchMs = firstTiming('post_search_ms');
    const bm25Ms = firstTiming('search_bm25_ms');
    const ngramMs = firstTiming('search_ngram_ms', 'search_trigram_ms');
    const embeddingMs = firstTiming('search_embedding_ms');
    const annMs = firstTiming('search_ann_ms', 'search_semantic_ms');
    const graphMs = firstTiming('search_graph_ms');
    const seedRrfMs = firstTiming('search_seed_rrf_ms');
    const finalRrfMs = firstTiming('search_final_rrf_ms', 'search_ranking_ms');
    const headMs = firstTiming('search_head_validate_ms');
    const fetchMs = firstTiming('search_fetch_ms');
    const mapMs = firstTiming('map_docs_ms');
    const budgetMs = firstTiming('adaptive_budget_ms');
    const packMs = firstTiming('context_pack_ms');
    const compactMs = firstTiming('compaction_ms');
    const repackMs = firstTiming('context_repack_ms');
    const traceMs = firstTiming('trace_finalize_ms');
    const injectMs = firstTiming('inject_ms');
    const workerOverheadMs = firstTiming('provider_worker_overhead_ms');
    const mcpRetrieved = Number(trace?.mcp_search?.retrieved_count || 0);
    const mcpState = mcpSearchStateLabel(trace);
    const summary = [
      requested ? `통합 근거 ${formatNumber(requested)} 요청` : '통합 근거',
      `검색 ${formatNumber(retrieved)}`,
      mcpRetrieved ? `MCP ${formatNumber(mcpRetrieved)}` : '',
      mcpState,
      `포함 ${formatNumber(included)}`,
      timingLabel('전체', totalMs),
      timingLabel('검색전', preSearchMs),
      timingLabel('검색', searchMs),
      timingLabel(mcpState || 'MCP', mcpSearchMs),
      timingLabel('검색후', postSearchMs),
      timingLabel('BM25', bm25Ms),
      timingLabel('n-gram', ngramMs),
      timingLabel('Embed', embeddingMs),
      timingLabel('ANN', annMs),
      timingLabel('Graph', graphMs),
      timingLabel('Seed RRF', seedRrfMs),
      timingLabel('RRF', finalRrfMs),
      timingLabel('Head', headMs),
      timingLabel('Fetch', fetchMs),
      timingLabel('Map', mapMs),
      timingLabel('Budget', budgetMs),
      timingLabel('Pack', packMs),
      timingLabel('Compact', compactMs),
      timingLabel('Repack', repackMs),
      timingLabel('Trace', traceMs),
      timingLabel('Inject', injectMs),
      timingLabel('Worker', workerOverheadMs),
      upstreamBudgetApplied ? 'upstream budget applied' : '',
      upstreamPromptBytes ? `upstream ${formatBytesCompact(upstreamPromptBytes)}${upstreamPromptBudget ? ` / ${formatBytesCompact(upstreamPromptBudget)}` : ''}` : '',
      historyCompactionApplied ? `history compact ${formatNumber(historyPreservedCount)} / ${formatNumber(historyOriginalCount)}${historySummaryChars ? ` ${formatCharsCompact(historySummaryChars)}` : ''}` : '',
      largeStreamMode ? `stream ${largeStreamMode}` : '',
      compacted ? `compact ${formatNumber(compacted)}${strategy === 'balanced_all' ? ' 균등' : ''}${targetChars ? ` ${formatNumber(targetChars)}자` : ''}` : '',
      clipped ? `clip ${formatNumber(clipped)}` : '',
      omitted ? `누락 ${formatNumber(omitted)}` : '',
      chars ? `${formatCharsCompact(chars)} / ${formatCharsCompact(budget)}` : ''
    ].filter(Boolean).join(' · ');
    const omittedHtml = omittedHits.length
      ? `<ul class="rag-debug-omitted">${omittedHits.slice(0, 6).map((row) => {
          const title = String(row?.title || row?.source_uri || 'Wiki').trim();
          const reason = String(row?.reason || 'context_budget').trim();
          const score = Number(row?.score || 0);
          return `<li>${esc(title)}<span>${esc(`${reason}${score ? ` · score ${score.toFixed(2)}` : ''}`)}</span></li>`;
        }).join('')}</ul>`
      : '';
    return `
      <div class="rag-debug-trace">
        <strong>${esc(summary)}</strong>
        ${omittedHtml}
      </div>
    `;
  }

  function ragTraceCompactionNoticeKey(trace) {
    if (!trace || typeof trace !== 'object') return '';
    const upstreamApplied = trace.upstream_prompt_budget_applied === true;
    const historyApplied = trace.history_compaction_applied === true;
    if (!upstreamApplied && !historyApplied) return '';
    return [
      upstreamApplied ? 'upstream' : '',
      historyApplied ? 'history' : '',
      Number(trace.upstream_prompt_original_estimated_bytes || 0),
      Number(trace.upstream_prompt_estimated_bytes || 0),
      Number(trace.history_compaction_summary_chars || 0)
    ].join(':');
  }

  function maybeShowRagCompactionNotice(trace) {
    const key = ragTraceCompactionNoticeKey(trace);
    if (!key || key === lastRagCompactionNoticeKey) return;
    lastRagCompactionNoticeKey = key;
    const historyApplied = trace.history_compaction_applied === true;
    const upstreamApplied = trace.upstream_prompt_budget_applied === true;
    if (historyApplied && upstreamApplied) {
      showChatNotice('요청이 커서 RAG 문서와 이전 대화를 압축해 보냈습니다.', 'warning');
      return;
    }
    if (historyApplied) {
      showChatNotice('요청이 커서 이전 대화를 압축해 보냈습니다.', 'warning');
      return;
    }
    showChatNotice('요청이 커서 RAG 문서를 압축해 보냈습니다.', 'warning');
  }

  function applyRagTraceToDebug(ragTrace) {
    if (!ragTrace || typeof ragTrace !== 'object') return;
    maybeShowRagCompactionNotice(ragTrace);
    if (!state.ragSearchDebug || typeof state.ragSearchDebug !== 'object') return;
    state.ragSearchDebug = {
      ...state.ragSearchDebug,
      ragTrace
    };
    renderStatusSummary();
  }

  function messageRagTrace(message) {
    const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
      ? message.metadata_json
      : message?.metadata && typeof message.metadata === 'object'
        ? message.metadata
        : {};
    return metadata?.rag_trace && typeof metadata.rag_trace === 'object'
      ? metadata.rag_trace
      : message?.rag_trace && typeof message.rag_trace === 'object'
        ? message.rag_trace
        : null;
  }

  function messageThinkingContent(message) {
    const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
      ? message.metadata_json
      : message?.metadata && typeof message.metadata === 'object'
        ? message.metadata
        : {};
    return String(
      metadata?.reasoning_content ||
        metadata?.reasoning ||
        metadata?.thinking_content ||
        metadata?.thinking ||
        message?.reasoning_content ||
        message?.reasoning ||
        message?.thinking_content ||
        message?.thinking ||
        ''
    ).trim();
  }

  function messageAttachments(message) {
    const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
      ? message.metadata_json
      : message?.metadata && typeof message.metadata === 'object'
        ? message.metadata
        : {};
    return chatAttachmentMetadataList(metadata?.attachments || message?.attachments);
  }

  function stripDuplicateThinkingContent(content, thinking) {
    const text = String(content || '');
    const thought = String(thinking || '').trim();
    if (!thought) return text;
    const trimmedText = text.trim();
    if (trimmedText === thought) return '';
    if (trimmedText.startsWith(thought)) {
      return trimmedText.slice(thought.length).replace(/^\s+/, '');
    }
    return text;
  }

  function messageCitationAudit(message) {
    const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
      ? message.metadata_json
      : message?.metadata && typeof message.metadata === 'object'
        ? message.metadata
        : {};
    return metadata?.citation_audit && typeof metadata.citation_audit === 'object'
      ? metadata.citation_audit
      : message?.citation_audit && typeof message.citation_audit === 'object'
        ? message.citation_audit
        : null;
  }

  function messageAgenticEvents(message) {
    const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
      ? message.metadata_json
      : message?.metadata && typeof message.metadata === 'object'
        ? message.metadata
        : {};
    const traceEvents = Array.isArray(metadata?.agentic_trace?.events) ? metadata.agentic_trace.events : [];
    const metadataEvents = Array.isArray(metadata?.agentic_events) ? metadata.agentic_events : [];
    const directEvents = Array.isArray(message?.agentic_events) ? message.agentic_events : [];
    const seen = new Set();
    return [...traceEvents, ...metadataEvents, ...directEvents].filter((event) => {
      const key = [
        String(event?.type || ''),
        String(event?.step || ''),
        String(event?.tool || ''),
        String(event?.callId || ''),
        String(event?.finishReason || ''),
        String(event?.text || event?.message || '')
      ].join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 12);
  }

  function agenticPreludeEventLabel(event) {
    const error = agenticEventErrorMessage(event);
    if (error) return `Agentic 오류: ${error}`;
    const type = String(event?.type || '');
    const tool = String(event?.tool || '').trim();
    const cleanLabels = {
      tool_batch_start: '도구 batch 실행',
      tool_call_delta: '도구 호출 준비',
      tool_delta: '도구 출력 수신',
      model_step: 'LLM 응답 수신',
      plan_start: '계획 작성 시작',
      plan_ready: '계획 준비 완료',
      approval_required: '승인 필요',
      approval_approving: '승인 처리 중',
      approval_rejecting: '거절 처리 중',
      approval_approved: '승인 완료',
      approval_rejected: '거절 완료',
      approval_error: '승인 오류',
      approval_continuation: '승인 후 재개 완료',
      approval_continuation_error: '승인 후 재개 오류',
      context_compression: 'context 압축',
      private_runtime_done: 'agent 실행 완료',
      recovery: '복구 재시도',
      recovery_limit: '복구 반복 중단',
      recovery_partial_final: '부분 결과 반환',
      run_start: '실행 시작',
      run_completed: '실행 완료',
      run_failed: '실행 실패',
      run_error: '실행 오류',
      run_cancel: '실행 취소',
      run_cancel_error: '실행 취소 오류',
      run_waiting_approval: '승인 대기',
      stream_error: 'stream 오류',
      workspace_selected: 'workspace 선택',
      workspace_opened: 'workspace 열기',
      workspace_open_error: 'workspace 열기 오류',
      workspace_error: 'workspace 오류',
      conversation_new: '새 대화'
    };
    if (type === 'tool_start') return `${tool || 'tool'} 실행`;
    if (type === 'tool_result') return `${tool || 'tool'} ${event?.output?.ok === false ? '실패' : '완료'}`;
    if (type === 'section_start') return `Section 시작: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
    if (type === 'section_finish') return `Section 완료: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
    if (type === 'step_start') return `Step ${Number(event?.step || 0)} 시작`;
    if (type === 'step_finish') return `Step ${Number(event?.step || 0)} 완료`;
    if (cleanLabels[type]) return cleanLabels[type];
    if (type === 'tool_start') return `${tool || 'tool'} 실행`;
    if (type === 'tool_result') return `${tool || 'tool'} ${event?.output?.ok === false ? '실패' : '완료'}`;
    if (type === 'plan_start') return '보고서 계획 수립';
    if (type === 'plan_ready') return '보고서 계획 완료';
    if (type === 'section_start') return `섹션 작성 시작: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
    if (type === 'section_finish') return `섹션 작성 완료: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
    if (type === 'step_start') return `step ${Number(event?.step || 0)} 시작`;
    if (type === 'step_finish') return `step ${Number(event?.step || 0)} 종료`;
    return '';
  }

  function agenticPrelude(message) {
    const rows = [...new Set(messageAgenticEvents(message).map(agenticPreludeEventLabel).filter(Boolean))].slice(0, 6);
    return rows.length ? `> Agentic: ${rows.join(' · ')}\n\n` : '';
  }

  function ragTraceTimingParts(trace) {
    const timings = trace?.timings && typeof trace.timings === 'object' ? trace.timings : {};
    const hasTiming = (key) => Object.prototype.hasOwnProperty.call(timings, key);
    const firstTiming = (...keys) => {
      for (const key of keys) {
        if (hasTiming(key)) {
          const value = Number(timings[key]);
          return { found: true, value: Number.isFinite(value) ? value : 0 };
        }
      }
      return { found: false, value: 0 };
    };
    const timingPart = (label, timing) => timing.found ? `${label} ${formatNumber(Math.trunc(timing.value))}ms` : '';
    const mcpState = mcpSearchStateLabel(trace);
    return [
      timingPart('전체', firstTiming('provider_worker_total_ms', 'total_ms')),
      timingPart('검색전', firstTiming('pre_search_ms')),
      timingPart('검색', firstTiming('search_ms', 'search_total_ms')),
      timingPart(mcpState || 'MCP', firstTiming('mcp_search_ms')),
      timingPart('검색후', firstTiming('post_search_ms')),
      timingPart('BM25', firstTiming('search_bm25_ms')),
      timingPart('n-gram', firstTiming('search_ngram_ms', 'search_trigram_ms')),
      timingPart('Embed', firstTiming('search_embedding_ms')),
      timingPart('ANN', firstTiming('search_ann_ms', 'search_semantic_ms')),
      timingPart('Graph', firstTiming('search_graph_ms')),
      timingPart('Seed RRF', firstTiming('search_seed_rrf_ms')),
      timingPart('RRF', firstTiming('search_final_rrf_ms', 'search_ranking_ms')),
      timingPart('Head', firstTiming('search_head_validate_ms')),
      timingPart('Fetch', firstTiming('search_fetch_ms')),
      timingPart('Map', firstTiming('map_docs_ms')),
      timingPart('Budget', firstTiming('adaptive_budget_ms')),
      timingPart('Pack', firstTiming('context_pack_ms')),
      timingPart('Compact', firstTiming('compaction_ms')),
      timingPart('Repack', firstTiming('context_repack_ms')),
      timingPart('Trace', firstTiming('trace_finalize_ms')),
      timingPart('Inject', firstTiming('inject_ms')),
      timingPart('Worker', firstTiming('provider_worker_overhead_ms'))
    ].filter(Boolean);
  }

  function mcpSearchStateLabel(trace) {
    const mcpSearch = trace?.mcp_search && typeof trace.mcp_search === 'object' ? trace.mcp_search : {};
    const errors = Array.isArray(mcpSearch.errors) ? mcpSearch.errors : [];
    const servers = Array.isArray(mcpSearch.servers) ? mcpSearch.servers : [];
    if (errors.some((error) => /timeout/i.test(String(error || '')))) return 'MCP timeout';
    if (!servers.length) return '';
    if (servers.some((server) => server?.connection_reused !== true)) return 'MCP cold';
    return 'MCP warm';
  }

  function ragTracePrelude(message) {
    const trace = messageRagTrace(message);
    if (!trace || typeof trace !== 'object') return '';
    const requested = Number(trace.requested_top_k || 0);
    const retrieved = Number(trace.retrieved_count || 0);
    const included = Number(trace.included_count || 0);
    const mcpRetrieved = Number(trace?.mcp_search?.retrieved_count || 0);
    const timingParts = ragTraceTimingParts(trace);
    if (!requested && !retrieved && !included && !timingParts.length) return '';
    const parts = [
      requested ? `통합 근거 ${formatNumber(requested)} 요청` : '통합 근거',
      `검색 ${formatNumber(retrieved)}`,
      mcpRetrieved ? `MCP ${formatNumber(mcpRetrieved)}` : '',
      `포함 ${formatNumber(included)}`,
      ...timingParts
    ].filter(Boolean);
    return `> RAG 검색: ${parts.join(' · ')}\n\n`;
  }

  function citationAuditTimingParts(audit) {
    const timings = audit?.ragSearchTimings && typeof audit.ragSearchTimings === 'object'
      ? audit.ragSearchTimings
      : {};
    const parts = [];
    const timingPart = (key, label) => {
      if (!Object.prototype.hasOwnProperty.call(timings, key)) return;
      const value = Number(timings[key]);
      if (Number.isFinite(value) && value >= 0) parts.push(`${label} ${formatNumber(Math.trunc(value))}ms`);
    };
    timingPart('bm25Ms', 'BM25');
    timingPart('annMs', 'ANN');
    timingPart('ngramMs', 'n-gram');
    timingPart('graphMs', 'Graph');
    timingPart('rrfMs', 'RRF');
    timingPart('fetchMs', 'Fetch');
    return parts;
  }

  function citationAuditPrelude(message) {
    const audit = messageCitationAudit(message);
    const timingParts = citationAuditTimingParts(audit);
    if (!audit?.enabled || (audit.ok && !timingParts.length)) return '';
    const parts = [];
    const missing = Number(audit.missingCitationCount || audit.uncitedFactualSentences?.length || 0);
    if (missing > 0) parts.push(`미인용 문장 ${missing}`);
    const unsupported = Array.isArray(audit.unsupportedCitationIds) ? audit.unsupportedCitationIds.filter(Boolean) : [];
    if (unsupported.length) parts.push(`미지원 ID ${unsupported.slice(0, 4).join(', ')}`);
    const used = Array.isArray(audit.usedCitationIds) ? audit.usedCitationIds.length : 0;
    const available = Array.isArray(audit.availableCitationIds) ? audit.availableCitationIds.length : 0;
    if (used || available) parts.push(`사용 ${used}/${available}`);
    parts.push(...timingParts);
    return parts.length ? `> Citation audit: ${parts.join(' · ')}\n\n` : '';
  }

  function resetCompactionNotice() {
    lastRagCompactionNoticeKey = '';
  }

  return {
    renderRagSearchDebugDetails,
    renderRagTraceSummary,
    ragTraceCompactionNoticeKey,
    resetCompactionNotice,
    maybeShowRagCompactionNotice,
    applyRagTraceToDebug,
    messageRagTrace,
    messageThinkingContent,
    messageAttachments,
    stripDuplicateThinkingContent,
    messageCitationAudit,
    messageAgenticEvents,
    agenticPreludeEventLabel,
    agenticPrelude,
    ragTraceTimingParts,
    mcpSearchStateLabel,
    ragTracePrelude,
    citationAuditTimingParts,
    citationAuditPrelude
  };
}

module.exports = { createChatRag };
