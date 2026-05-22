const { isMainThread, parentPort, workerData } = require('node:worker_threads');
if (workerData?.keepRagModulesAlive === true) {
  process.env.LOCAL_RAG_KEEP_RAG_MODULES_ALIVE = '1';
}
const { searchWikiDocs } = require('../wikiStore');
const { estimateAppDbMemory } = require('../sqliteDb');
const { buildContextPackage, injectAfterFirstSystem } = require('../contextAssembler');
const { compactHitsForContext, normalizeCompactionSettings } = require('../contextCompactor');
const { normalizeError } = require('../errors');

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function wikiDocToDocHit(row, index) {
  const body = String(row?.body_markdown || row?.body_text || row?.summary || '').trim();
  const path = String(row?.path || '').trim();
  const summary = String(row?.summary || '').trim();
  const tags = String(row?.tags_text || '').trim();
  const score = Number(row?.search_score || Math.max(1, 100 - index));
  const rerankScore = row?.rerank_score == null ? score : Number(row.rerank_score);
  const rankDetails = row?.search_rank_details && typeof row.search_rank_details === 'object' ? row.search_rank_details : {};
  const sourceUri = String(row?.source_uri || '').trim();
  const contextText = [
    summary ? `Summary:\n${summary}` : '',
    tags ? `Tags:\n${tags}` : '',
    body ? `Body:\n${body}` : ''
  ].filter(Boolean).join('\n\n');
  const sourceGroup = sourceUri || path || String(row?.id || '');
  return {
    source_uri: path ? `wiki:${path}` : 'wiki',
    title: String(row?.title || path || 'Wiki').trim(),
    section_path: path,
    excerpt: summary,
    text: contextText || body,
    raw_body_text: body,
    retrieval_text: body,
    matched_child_id: '',
    matched_child_text: '',
    matched_child_excerpt: '',
    preserve_line_breaks: true,
    score,
    rerank_score: Number.isFinite(rerankScore) ? rerankScore : score,
    dense_rank: Number.isFinite(Number(rankDetails.semantic)) ? Number(rankDetails.semantic) : null,
    sparse_rank: Number.isFinite(Number(rankDetails.bm25 || rankDetails.trigram)) ? Number(rankDetails.bm25 || rankDetails.trigram) : index + 1,
    retrieval_rationale: `wiki-doc:${Array.isArray(row?.search_sources) ? row.search_sources.join('+') : 'search'}`,
    source_diversity_group: sourceGroup,
    context_unit: 'document',
    start_line: 1,
    end_line: Math.max(1, body.split(/\r?\n/).length)
  };
}

function estimateCompactedHitOverhead(hit, index) {
  const ref = `[D${index + 1}] `;
  const meta = [
    `source=${hit.source_uri || ''}`,
    `title=${hit.title || '-'}`,
    hit.section_path ? `section=${hit.section_path}` : '',
    hit.matched_child_id ? `child=${hit.matched_child_id}` : '',
    hit.start_line && hit.end_line ? `lines=${hit.start_line}-${hit.end_line}` : '',
    'pack=compacted',
    hit.retrieval_rationale ? `why=${hit.retrieval_rationale}` : ''
  ].filter(Boolean).join(' ');
  return ref.length + meta.length + 8;
}

function estimateBalancedCompactionTarget(hits, budgets, compactionSettings) {
  const rows = Array.isArray(hits) ? hits : [];
  if (rows.length === 0) return compactionSettings.targetChars;
  const contextTotal = Math.max(0, Number(budgets.contextMaxCharsTotal || 64000));
  const contextDocs = Math.max(0, Number(budgets.contextDocsMaxChars || 52000));
  const introReserve = 96;
  const usableBudget = Math.max(0, Math.min(contextDocs, contextTotal - introReserve));
  const overhead = rows.reduce((sum, hit, index) => sum + estimateCompactedHitOverhead(hit, index), 0);
  const evenTarget = Math.floor(Math.max(0, usableBudget - overhead) / rows.length);
  return clampInt(
    evenTarget,
    compactionSettings.targetChars,
    600,
    Math.min(3000, compactionSettings.targetChars)
  );
}

const DEFAULT_CONTEXT_WINDOW_TOKENS = 128000;
const DEFAULT_OUTPUT_RESERVE_TOKENS = 8192;
const MAX_ADAPTIVE_CONTEXT_CHARS = 1000000;

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (part == null) return '';
      if (typeof part === 'string') return part;
      if (typeof part.text === 'string') return part.text;
      if (part.text && typeof part.text.value === 'string') return part.text.value;
      if (typeof part.content === 'string') return part.content;
      return '';
    })
    .filter(Boolean)
    .join('\n');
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
    return sum + roleTokens + estimateTextTokens(contentToText(message?.content));
  }, 8);
}

function estimateDocTextStats(docHits) {
  const rows = Array.isArray(docHits) ? docHits : [];
  const totalChars = rows.reduce((sum, hit) => sum + String(hit?.text || hit?.retrieval_text || '').length, 0);
  const totalTokens = rows.reduce((sum, hit) => sum + estimateTextTokens(hit?.text || hit?.retrieval_text || ''), 0);
  const ratio = totalTokens > 0 ? totalChars / totalTokens : 2.5;
  return {
    totalChars,
    totalTokens,
    charsPerToken: Math.max(1.6, Math.min(4.2, ratio || 2.5))
  };
}

function positiveInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function resolveAdaptiveBudgets({ baseBudgets, messages, docHits, modelProfile, maxOutputTokens }) {
  const modelContextTokens = positiveInt(
    modelProfile?.limit?.context ||
      modelProfile?.contextWindow ||
      modelProfile?.context_window,
    DEFAULT_CONTEXT_WINDOW_TOKENS
  );
  if (!modelContextTokens) {
    return {
      budgets: baseBudgets,
      trace: {
        adaptive_context_window: false
      }
    };
  }

  const modelOutputLimit = positiveInt(modelProfile?.limit?.output, DEFAULT_OUTPUT_RESERVE_TOKENS);
  const requestedOutput = positiveInt(maxOutputTokens, modelOutputLimit || DEFAULT_OUTPUT_RESERVE_TOKENS);
  const outputReserveTokens = Math.max(512, Math.min(requestedOutput, Math.floor(modelContextTokens * 0.5)));
  const safetyMarginTokens = Math.max(1024, Math.ceil(modelContextTokens * 0.08));
  const inputBudgetTokens = Math.max(0, modelContextTokens - outputReserveTokens - safetyMarginTokens);
  const nonRagPromptTokens = estimateMessagesTokens(messages);
  const ragIntroTokens = 220;
  const ragBudgetTokens = Math.max(0, inputBudgetTokens - nonRagPromptTokens - ragIntroTokens);
  const docStats = estimateDocTextStats(docHits);
  const estimatedFullRagTokens = docStats.totalTokens + ragIntroTokens + ((Array.isArray(docHits) ? docHits.length : 0) * 40);
  const estimatedFullInputTokens = nonRagPromptTokens + estimatedFullRagTokens;
  const fullContextFits = estimatedFullInputTokens <= inputBudgetTokens;
  const metadataChars = Math.min(50000, 1200 + ((Array.isArray(docHits) ? docHits.length : 0) * 220));
  let docsBudgetChars = Math.floor(ragBudgetTokens * docStats.charsPerToken);
  let totalBudgetChars = docsBudgetChars + metadataChars;

  if (fullContextFits) {
    docsBudgetChars = Math.max(docsBudgetChars, docStats.totalChars + 1);
    totalBudgetChars = Math.max(totalBudgetChars, docStats.totalChars + metadataChars);
  }

  docsBudgetChars = clampInt(docsBudgetChars, Number(baseBudgets.contextDocsMaxChars || 52000), 1000, MAX_ADAPTIVE_CONTEXT_CHARS);
  totalBudgetChars = clampInt(totalBudgetChars, Number(baseBudgets.contextMaxCharsTotal || 64000), 1000, MAX_ADAPTIVE_CONTEXT_CHARS);
  if (totalBudgetChars < docsBudgetChars) totalBudgetChars = docsBudgetChars;

  return {
    budgets: {
      contextMaxCharsTotal: totalBudgetChars,
      contextDocsMaxChars: docsBudgetChars
    },
    trace: {
      adaptive_context_window: true,
      model_context_tokens: modelContextTokens,
      output_reserve_tokens: outputReserveTokens,
      safety_margin_tokens: safetyMarginTokens,
      input_budget_tokens: inputBudgetTokens,
      non_rag_prompt_tokens: nonRagPromptTokens,
      rag_budget_tokens: ragBudgetTokens,
      estimated_full_rag_tokens: estimatedFullRagTokens,
      estimated_full_input_tokens: estimatedFullInputTokens,
      estimated_doc_chars: docStats.totalChars,
      estimated_doc_tokens: docStats.totalTokens,
      estimated_doc_chars_per_token: Number(docStats.charsPerToken.toFixed(3)),
      full_context_fits_before_budget: fullContextFits,
      adaptive_context_max_chars_total: totalBudgetChars,
      adaptive_context_docs_max_chars: docsBudgetChars
    }
  };
}

function finalizeAdaptiveTrace(trace, contextContent, messages) {
  if (!trace?.adaptive_context_window) return trace || {};
  const contextTokens = estimateTextTokens(contextContent);
  const estimatedTotalInputTokens = Number(trace.non_rag_prompt_tokens || 0) + contextTokens;
  return {
    ...trace,
    estimated_rag_context_tokens: contextTokens,
    estimated_total_input_tokens: estimatedTotalInputTokens,
    context_window_fit: estimatedTotalInputTokens <= Number(trace.input_budget_tokens || 0)
  };
}

async function buildRagResult(inputPayload) {
  const startedAt = Date.now();
  const payload = inputPayload && typeof inputPayload === 'object' ? inputPayload : {};
  const dataRoot = String(payload.dataRoot || '');
  const queryForRetrieval = String(payload.queryForRetrieval || '');
  const safeDocTopK = Number(payload.safeDocTopK || 20);
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  const budgets = payload.budgets && typeof payload.budgets === 'object' ? payload.budgets : {};
  const ragConfig = payload.ragConfig && typeof payload.ragConfig === 'object' ? payload.ragConfig : {};
  const wikiConfig = {
    databaseMode: 'memory',
    ...(payload.wikiConfig && typeof payload.wikiConfig === 'object' ? payload.wikiConfig : {})
  };
  const upstreamConfig = payload.upstreamConfig && typeof payload.upstreamConfig === 'object' ? payload.upstreamConfig : {};
  const modelProfile = payload.modelProfile && typeof payload.modelProfile === 'object' ? payload.modelProfile : {};
  const maxOutputTokens = payload.maxOutputTokens;
  const normalizedBudgets = {
    contextMaxCharsTotal: Number(budgets.contextMaxCharsTotal || 64000),
    contextDocsMaxChars: Number(budgets.contextDocsMaxChars || 52000)
  };
  const timings: any = {};

  const initStartedAt = Date.now();
  timings.init_mode = 'app_lifecycle';
  timings.init_ms = Date.now() - initStartedAt;
  const searchStartedAt = Date.now();
  const searchOutput = queryForRetrieval
    ? await searchWikiDocs(dataRoot, {
        query: queryForRetrieval,
        limit: safeDocTopK,
        includeRaw: false,
        includeSystem: false,
        debug: true
      }, { wiki: wikiConfig })
    : [];
  timings.search_ms = Date.now() - searchStartedAt;
  const wikiRows = Array.isArray(searchOutput)
    ? searchOutput
    : Array.isArray(searchOutput?.hits)
      ? searchOutput.hits
      : [];
  const searchDebug = searchOutput && typeof searchOutput === 'object' && !Array.isArray(searchOutput)
    ? searchOutput.debug || {}
    : {};
  const searchTimings = searchDebug?.timings && typeof searchDebug.timings === 'object' ? searchDebug.timings : {};
  const dbEstimate = estimateAppDbMemory(dataRoot, { wiki: wikiConfig });
  timings.search_total_ms = Number(searchTimings.total_ms || timings.search_ms);
  timings.search_bm25_ms = Number(searchTimings.bm25_total_ms ?? searchTimings.fts_ms ?? 0);
  timings.search_fts_ms = Number(searchTimings.fts_ms || 0);
  timings.search_trigram_ms = Number(searchTimings.trigram_ms || 0);
  timings.search_semantic_ms = Number(searchTimings.semantic_ms || 0);
  timings.search_rerank_ms = Number(searchTimings.rerank_ms || 0);
  timings.search_merge_ms = Number(searchTimings.merge_ms || 0);
  timings.search_db_total_ms = Number(searchTimings.db_total_ms || 0);
  timings.sqlite_db_mode = String(dbEstimate.mode || '');
  timings.sqlite_db_memory = dbEstimate.mode === 'memory';
  timings.sqlite_db_loaded_bytes = Number(dbEstimate.loadedBytes || 0);
  timings.sqlite_db_estimated_resident_bytes = Number(dbEstimate.estimatedResidentBytes || 0);
  const mapStartedAt = Date.now();
  const docHits = wikiRows.map(wikiDocToDocHit).filter((hit) => hit.text);
  timings.map_docs_ms = Date.now() - mapStartedAt;
  const adaptiveBudget = resolveAdaptiveBudgets({
    baseBudgets: normalizedBudgets,
    messages,
    docHits,
    modelProfile,
    maxOutputTokens
  });
  const effectiveBudgets = adaptiveBudget.budgets;
  const traceBase = {
    requestedTopK: safeDocTopK,
    retrievedCount: docHits.length,
    searchCandidateLimit: Number(searchDebug?.candidateLimit || 0),
    searchCandidateCounts: searchDebug?.candidateCounts || {}
  };
  const packStartedAt = Date.now();
  let contextPackage = buildContextPackage({
    docHits,
    budgets: effectiveBudgets,
    ragConfig,
    trace: traceBase
  });
  timings.context_pack_ms = Date.now() - packStartedAt;
  const compactionSettings = normalizeCompactionSettings(ragConfig);
  const shouldCompact =
    compactionSettings.enabled &&
    contextPackage.selectedHits.length > 0 &&
    (Number(contextPackage.trace.omitted_count || 0) > 0 || Number(contextPackage.trace.clipped_count || 0) > 0);

  if (shouldCompact) {
    const compactionStartedAt = Date.now();
    const balancedTargetChars = estimateBalancedCompactionTarget(
      contextPackage.selectedHits,
      effectiveBudgets,
      compactionSettings
    );
    const compactedHits = await compactHitsForContext(contextPackage.selectedHits, {
      query: queryForRetrieval,
      ragConfig,
      upstreamConfig,
      targetChars: balancedTargetChars,
      compactAll: true
    });
    timings.compaction_ms = Date.now() - compactionStartedAt;
    const repackStartedAt = Date.now();
    const compactedPackage = buildContextPackage({
      docHits: compactedHits,
      budgets: effectiveBudgets,
      ragConfig,
      trace: traceBase
    });
    timings.context_repack_ms = Date.now() - repackStartedAt;
    const initialIncluded = Number(contextPackage.trace.included_count || 0);
    const compactedIncluded = Number(compactedPackage.trace.included_count || 0);
    const compactedCount = Number(compactedPackage.trace.compacted_count || 0);
    if (compactedCount > 0) {
      contextPackage = {
        ...compactedPackage,
        trace: {
          ...compactedPackage.trace,
          compaction_attempted: true,
          compaction_strategy: 'balanced_all',
          balanced_compaction: true,
          compaction_target_chars: balancedTargetChars,
          compaction_candidate_count: contextPackage.selectedHits.length,
          compaction_compacted_hit_count: compactedHits.filter((hit) => hit.context_compacted === true).length,
          compaction_reduced_included_count: compactedIncluded < initialIncluded
        }
      };
    } else {
      contextPackage = {
        ...contextPackage,
        trace: {
          ...contextPackage.trace,
          compaction_attempted: true,
          compaction_discarded: true,
          compaction_strategy: 'balanced_all',
          balanced_compaction: true,
          compaction_target_chars: balancedTargetChars,
          compaction_candidate_count: contextPackage.selectedHits.length,
          compaction_compacted_hit_count: compactedHits.filter((hit) => hit.context_compacted === true).length
        }
      };
    }
  } else {
    timings.compaction_ms = 0;
    timings.context_repack_ms = 0;
    contextPackage = {
      ...contextPackage,
      trace: {
        ...contextPackage.trace,
        compaction_attempted: false,
        compaction_candidate_count: 0
      }
    };
  }

  timings.total_ms = Date.now() - startedAt;
  const adaptiveTrace = finalizeAdaptiveTrace(adaptiveBudget.trace, contextPackage.content, messages);
  contextPackage = {
    ...contextPackage,
    trace: {
      ...contextPackage.trace,
      ...adaptiveTrace,
      search_candidate_limit: Number(searchDebug?.candidateLimit || 0),
      search_candidate_counts: searchDebug?.candidateCounts || {},
      timings
    }
  };
  const injectStartedAt = Date.now();
  const injected = injectAfterFirstSystem(messages, contextPackage.message);
  contextPackage.trace.timings.inject_ms = Date.now() - injectStartedAt;
  contextPackage.trace.timings.total_ms = Date.now() - startedAt;
  return {
    docHits: contextPackage.packedHits,
    retrievedDocHits: docHits,
    messages: injected,
    ragTrace: contextPackage.trace
  };
}

async function postRagResult(payload, requestId = '') {
  try {
    const result = await buildRagResult(payload);
    parentPort?.postMessage({ type: 'result', requestId, result });
  } catch (err) {
    parentPort?.postMessage({ type: 'error', requestId, error: normalizeError(err, 'rag_worker_failed') });
  }
}

module.exports = {
  buildRagResult
};

if (!isMainThread) {
  if (workerData && typeof workerData === 'object' && workerData.persistent === true) {
    parentPort?.on('message', (msg) => {
      if (!msg || typeof msg !== 'object' || msg.type !== 'run') return;
      void postRagResult(msg.payload, String(msg.requestId || ''));
    });
    parentPort?.postMessage({ type: 'ready' });
  } else {
    void postRagResult(workerData);
  }
}
