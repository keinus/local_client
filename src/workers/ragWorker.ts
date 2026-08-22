const { isMainThread, parentPort, workerData } = require('node:worker_threads');
if (workerData?.keepRagModulesAlive === true) {
  process.env.LOCAL_RAG_KEEP_RAG_MODULES_ALIVE = '1';
}
const { searchWikiDocs } = require('../wikiStore');
const { closeWikiSearchDbs } = require('../wikiSearchStore');
const { buildContextPackage, injectAfterFirstSystem } = require('../contextAssembler');
const { fitRagBodyToByteBudget } = require('../ragPromptBudget');
const { compactHitsForContext, normalizeCompactionSettings } = require('../contextCompactor');
const { normalizeError } = require('../errors');
const { textFromContentValue: contentToText } = require('../thinkingContent');

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function wikiDocToDocHit(row, index) {
  const matchedChunks = Array.isArray(row?.matched_chunks) ? row.matched_chunks : [];
  const body = String(row?.retrieval_text || row?.body_markdown || row?.body_text || row?.summary || '').trim();
  const path = String(row?.path || '').trim();
  const summary = String(row?.summary || '').trim();
  const tags = Array.isArray(row?.tags)
    ? row.tags.map((tag) => String(tag || '').trim()).filter(Boolean).join(', ')
    : String(row?.tags_text || '').trim();
  const score = Number(row?.search_score ?? Math.max(1, 100 - index));
  const rankDetails = row?.search_rank_details && typeof row.search_rank_details === 'object' ? row.search_rank_details : {};
  const primaryChunk = matchedChunks[0] || null;
  const primaryChunkText = String(primaryChunk?.chunk_text || primaryChunk?.text || '').trim();
  const primaryChunkStart = primaryChunkText && body ? Math.max(0, body.indexOf(primaryChunkText)) : 0;
  const matchOffsets = primaryChunkText
    ? { start: primaryChunkStart, end: primaryChunkStart + primaryChunkText.length }
    : null;
  const semanticChunkId = String(primaryChunk?.chunk_id || row?.semantic_chunk_id || '').trim();
  return {
    source_uri: path ? `wiki:${path}` : 'wiki',
    title: String(row?.title || path || 'Wiki').trim(),
    section_path: path,
    excerpt: summary,
    text: body,
    raw_body_text: body,
    retrieval_text: body,
    matched_chunks: matchedChunks,
    matched_child_id: semanticChunkId,
    matched_child_text: body,
    matched_child_excerpt: body,
    parent_summary: [summary, tags ? `Tags: ${tags}` : ''].filter(Boolean).join('\n'),
    preserve_line_breaks: true,
    match_offsets: matchOffsets,
    score,
    dense_rank: Number.isFinite(Number(rankDetails.ann ?? rankDetails.semantic)) ? Number(rankDetails.ann ?? rankDetails.semantic) : null,
    sparse_rank: Number.isFinite(Number(rankDetails.bm25 ?? rankDetails.ngram ?? rankDetails.exact ?? rankDetails.trigram))
      ? Number(rankDetails.bm25 ?? rankDetails.ngram ?? rankDetails.exact ?? rankDetails.trigram)
      : index + 1,
    retrieval_rationale: `wiki-doc:${Array.isArray(row?.search_sources) ? row.search_sources.join('+') : 'search'}${semanticChunkId ? ` matched-chunk:${semanticChunkId}` : ''}`,
    context_unit: 'chunk_group',
    start_line: Math.max(1, Number(primaryChunk?.start_line || 1)),
    end_line: Math.max(1, Number(primaryChunk?.end_line || body.split(/\r?\n/).length))
  };
}

function docHitScore(hit) {
  const value = Number(hit?.score ?? 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function mergeExternalDocHits(wikiDocHits, externalDocHits, safeDocTopK, ragConfig: any = {}) {
  const wiki = Array.isArray(wikiDocHits) ? wikiDocHits : [];
  const external = (Array.isArray(externalDocHits) ? externalDocHits : [])
    .filter((hit) => String(hit?.text || hit?.retrieval_text || '').trim())
    .slice(0, clampInt(ragConfig.mcpSearchMaxHits, 8, 1, 30));
  const limit = Math.max(1, Math.min(100, Math.floor(Number(safeDocTopK || 20))));
  if (!external.length) return wiki.slice(0, limit);

  const externalQuota = wiki.length
    ? Math.min(external.length, Math.max(0, limit - 1), Math.max(1, Math.floor(limit / 3)))
    : Math.min(external.length, limit);
  if (!externalQuota) return wiki.slice(0, limit);
  const selectedWiki = wiki.slice(0, Math.max(0, limit - externalQuota));
  const topWikiScore = selectedWiki.reduce((max, hit) => Math.max(max, docHitScore(hit)), 0);
  const selectedExternal = external.slice(0, externalQuota).map((hit, index) => {
    const relative = Math.max(0.62, 0.9 - index * 0.035);
    const score = topWikiScore > 0 ? Math.max(0.012, topWikiScore * relative) : Math.max(0.1, 1 - index * 0.035);
    return {
      ...hit,
      score
    };
  });
  return [...selectedWiki, ...selectedExternal];
}

const DEFAULT_CONTEXT_WINDOW_TOKENS = 128000;
const DEFAULT_OUTPUT_RESERVE_TOKENS = 8192;
const MAX_ADAPTIVE_CONTEXT_CHARS = 1000000;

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

function normalizeContextError(value) {
  const row = value && typeof value === 'object' ? value : {};
  const status = Number(row.status || 0);
  const availableContextTokens = positiveInt(row.availableContextTokens || row.available_context_tokens, 0);
  if (![400, 413].includes(status) || !availableContextTokens) return null;
  return {
    status,
    requestedTokens: positiveInt(row.requestedTokens || row.requested_tokens, 0),
    availableContextTokens,
    message: String(row.message || '').slice(0, 500)
  };
}

function modelProfileWithContextLimit(modelProfile, contextTokens) {
  const context = positiveInt(contextTokens, 0);
  if (!context) return modelProfile;
  return {
    ...(modelProfile || {}),
    limit: {
      ...((modelProfile && modelProfile.limit) || {}),
      context
    },
    contextWindow: context
  };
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

function estimateInjectedTokens(messages, contextMessage) {
  return estimateMessagesTokens(contextMessage ? injectAfterFirstSystem(messages, contextMessage) : messages);
}

async function buildContextErrorCompactedPackage({
  selectedHits,
  effectiveBudgets,
  ragConfig,
  upstreamConfig,
  traceBase,
  messages,
  queryForRetrieval,
  contextError
}) {
  const rows = Array.isArray(selectedHits) ? selectedHits : [];
  const availableTokens = positiveInt(contextError?.availableContextTokens, 0);
  if (!rows.length || !availableTokens) return null;

  const compactionSettings = normalizeCompactionSettings(ragConfig || {});
  if (!compactionSettings.enabled) return null;
  const basePromptTokens = estimateMessagesTokens(messages);
  const docStats = estimateDocTextStats(rows);
  const docLimit = rows.length;
  const availableForRagTokens = Math.max(128, Math.floor((availableTokens - basePromptTokens - 260) * 0.88));
  const averageDocChars = Math.floor(Math.max(1, docStats.totalChars) / Math.max(1, docLimit));
  const maxTargetChars = Math.max(160, Math.min(8000, averageDocChars || 8000));
  const baseTargetChars = Math.floor((availableForRagTokens * docStats.charsPerToken) / Math.max(1, docLimit)) - 120;
  let targetChars = clampInt(
    baseTargetChars,
    maxTargetChars,
    160,
    maxTargetChars
  );
  let bestPackage = null;
  let bestTokens = Number.MAX_SAFE_INTEGER;
  let compactedHits = [];

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const sourceHits = rows.slice(0, docLimit);
    compactedHits = await compactHitsForContext(sourceHits, {
      query: queryForRetrieval,
      ragConfig: {
        ...(ragConfig || {}),
        contextCompactionEnabled: compactionSettings.enabled
      },
      upstreamConfig,
      targetChars,
      compactAll: true
    });
    const docsBudget = Math.max(800, Math.min(
      Number(effectiveBudgets.contextDocsMaxChars || 52000),
      compactedHits.length * (targetChars + 160)
    ));
    const totalBudget = Math.max(1200, Math.min(
      Number(effectiveBudgets.contextMaxCharsTotal || 64000),
      docsBudget + 1800
    ));
    const candidatePackage = buildContextPackage({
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
      trace: traceBase
    });
    const estimatedInputTokens = estimateInjectedTokens(messages, candidatePackage.message);
    if (estimatedInputTokens < bestTokens) {
      bestPackage = candidatePackage;
      bestTokens = estimatedInputTokens;
    }
    if (estimatedInputTokens < availableTokens) {
      return {
        package: candidatePackage,
        targetChars,
        candidateCount: rows.length,
        docLimit,
        compactedCount: compactedHits.filter((hit) => hit?.context_compacted === true).length,
        estimatedInputTokens
      };
    }
    if (targetChars > 160) {
      targetChars = Math.max(160, Math.floor(targetChars * 0.68));
    } else {
      break;
    }
  }

  return bestPackage
    ? {
        package: bestPackage,
        targetChars,
        candidateCount: rows.length,
        docLimit,
        compactedCount: compactedHits.filter((hit) => hit?.context_compacted === true).length,
        estimatedInputTokens: bestTokens
      }
    : null;
}

async function buildRagResult(inputPayload, options: any = {}) {
  const startedAt = Date.now();
  const payload = inputPayload && typeof inputPayload === 'object' ? inputPayload : {};
  const dataRoot = String(payload.dataRoot || '');
  const queryForRetrieval = String(payload.queryForRetrieval || '');
  const safeDocTopK = Number(payload.safeDocTopK || 20);
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  const budgets = payload.budgets && typeof payload.budgets === 'object' ? payload.budgets : {};
  const ragConfig = payload.ragConfig && typeof payload.ragConfig === 'object' ? payload.ragConfig : {};
  const contextRagConfig = {
    ...ragConfig,
    finalContextChunkCount: Math.max(1, Math.min(100, Math.floor(safeDocTopK || 20)))
  };
  const hasWikiConfig = payload.wikiConfig && typeof payload.wikiConfig === 'object';
  const wikiConfig = {
    ...(hasWikiConfig ? payload.wikiConfig : {
      annEnabled: false,
      semanticSearchEnabled: false,
      embeddingProvider: 'disabled'
    }),
    databaseMode: 'file'
  };
  const upstreamConfig = payload.upstreamConfig && typeof payload.upstreamConfig === 'object' ? payload.upstreamConfig : {};
  const modelProfile = payload.modelProfile && typeof payload.modelProfile === 'object' ? payload.modelProfile : {};
  const maxOutputTokens = payload.maxOutputTokens;
  const contextError = normalizeContextError(payload.contextError);
  const budgetModelProfile = contextError
    ? modelProfileWithContextLimit(modelProfile, contextError.availableContextTokens)
    : modelProfile;
  const normalizedBudgets = {
    contextMaxCharsTotal: Number(budgets.contextMaxCharsTotal || 64000),
    contextDocsMaxChars: Number(budgets.contextDocsMaxChars || 52000)
  };
  const timings: any = {};

  const initStartedAt = Date.now();
  timings.init_mode = 'app_lifecycle';
  timings.init_ms = Date.now() - initStartedAt;
  const searchStartedAt = Date.now();
  timings.pre_search_ms = Math.max(0, searchStartedAt - startedAt);
  const searchWikiDocsImpl = typeof options.searchWikiDocs === 'function'
    ? options.searchWikiDocs
    : searchWikiDocs;
  const wikiSearchPromise = Promise.resolve().then(() => queryForRetrieval
    ? searchWikiDocsImpl(dataRoot, {
        query: queryForRetrieval,
        limit: safeDocTopK,
        includeRaw: false,
        includeSystem: false,
        debug: true
      }, { wiki: wikiConfig })
    : []
  ).then((output) => {
    timings.search_ms = Date.now() - searchStartedAt;
    return output;
  });
  const externalPayloadPromise = options.externalPayloadPromise
    ? Promise.resolve(options.externalPayloadPromise)
    : Promise.resolve(payload);
  const [searchOutput, resolvedExternalPayload] = await Promise.all([
    wikiSearchPromise,
    externalPayloadPromise
  ]);
  const externalPayload = resolvedExternalPayload && typeof resolvedExternalPayload === 'object'
    ? resolvedExternalPayload
    : payload;
  const postSearchStartedAt = Date.now();
  const wikiRows = Array.isArray(searchOutput)
    ? searchOutput
    : Array.isArray(searchOutput?.hits)
      ? searchOutput.hits
      : [];
  const searchDebug = searchOutput && typeof searchOutput === 'object' && !Array.isArray(searchOutput)
    ? searchOutput.debug || {}
    : {};
  const searchTimings = searchDebug?.timings && typeof searchDebug.timings === 'object' ? searchDebug.timings : {};
  timings.search_total_ms = Number(searchTimings.total_ms || timings.search_ms);
  timings.search_manifest_ms = Number(searchTimings.manifest_ms || 0);
  timings.search_query_prepare_ms = Number(searchTimings.query_prepare_ms || 0);
  timings.search_embedding_ms = Number(searchTimings.embedding_ms || 0);
  timings.search_ann_ms = Number(searchTimings.ann_ms || 0);
  timings.search_bm25_ms = Number(searchTimings.bm25_ms ?? searchTimings.bm25_total_ms ?? searchTimings.fts_ms ?? 0);
  timings.search_fts_ms = Number(searchTimings.bm25_ms ?? searchTimings.fts_ms ?? 0);
  timings.search_ngram_ms = Number(searchTimings.ngram_ms ?? searchTimings.trigram_ms ?? 0);
  timings.search_trigram_ms = timings.search_ngram_ms;
  timings.search_semantic_ms = Number(searchTimings.semantic_ms || 0);
  timings.search_graph_ms = Number(searchTimings.graph_ms || 0);
  timings.search_seed_rrf_ms = Number(searchTimings.seed_rrf_ms || 0);
  timings.search_final_rrf_ms = Number(searchTimings.final_rrf_ms || searchTimings.ranking_ms || 0);
  timings.search_ranking_ms = timings.search_final_rrf_ms;
  timings.search_head_validate_ms = Number(searchTimings.head_validate_ms || 0);
  timings.search_fetch_ms = Number(searchTimings.fetch_ms || 0);
  timings.search_backend = String(searchDebug?.backend || '');
  const mapStartedAt = Date.now();
  const wikiDocHits = wikiRows.map(wikiDocToDocHit).filter((hit) => hit.text);
  const externalDocHits = Array.isArray(externalPayload.externalDocHits) ? externalPayload.externalDocHits : [];
  const docHits = mergeExternalDocHits(wikiDocHits, externalDocHits, safeDocTopK, ragConfig);
  const mcpSearchTrace = externalPayload.mcpSearchTrace && typeof externalPayload.mcpSearchTrace === 'object'
    ? externalPayload.mcpSearchTrace
    : {};
  timings.mcp_search_ms = Number(mcpSearchTrace.duration_ms || 0);
  timings.map_docs_ms = Date.now() - mapStartedAt;
  const adaptiveStartedAt = Date.now();
  const adaptiveBudget = resolveAdaptiveBudgets({
    baseBudgets: normalizedBudgets,
    messages,
    docHits,
    modelProfile: budgetModelProfile,
    maxOutputTokens
  });
  timings.adaptive_budget_ms = Date.now() - adaptiveStartedAt;
  const effectiveBudgets = adaptiveBudget.budgets;
  const traceBase = {
    requestedTopK: safeDocTopK,
    retrievedCount: wikiDocHits.length + externalDocHits.length,
    searchCandidateLimit: Number(searchDebug?.candidateLimit || 0),
    searchCandidateCounts: {
      ...(searchDebug?.candidateCounts || {}),
      wiki: wikiDocHits.length,
      mcp: externalDocHits.length
    }
  };
  const packStartedAt = Date.now();
  let contextPackage = buildContextPackage({
    docHits,
    budgets: effectiveBudgets,
    ragConfig: contextRagConfig,
    trace: traceBase
  });
  timings.context_pack_ms = Date.now() - packStartedAt;
  timings.compaction_ms = 0;
  timings.context_repack_ms = 0;
  if (contextError && contextPackage.selectedHits.length > 0) {
    const compactionStartedAt = Date.now();
    const compactedPackage = await buildContextErrorCompactedPackage({
      selectedHits: contextPackage.selectedHits,
      effectiveBudgets,
      ragConfig: contextRagConfig,
      upstreamConfig,
      traceBase,
      messages,
      queryForRetrieval,
      contextError
    });
    timings.compaction_ms = Date.now() - compactionStartedAt;
    if (compactedPackage?.package) {
      contextPackage = {
        ...compactedPackage.package,
        trace: {
          ...compactedPackage.package.trace,
          compaction_attempted: true,
          compaction_strategy: 'context_error_retry',
          balanced_compaction: true,
          compaction_error_status: contextError.status,
          compaction_requested_tokens: contextError.requestedTokens,
          compaction_available_context_tokens: contextError.availableContextTokens,
          compaction_estimated_input_tokens: compactedPackage.estimatedInputTokens,
          compaction_target_chars: compactedPackage.targetChars,
          compaction_candidate_count: compactedPackage.candidateCount,
          compaction_doc_limit: compactedPackage.docLimit,
          compaction_compacted_hit_count: compactedPackage.compactedCount
        }
      };
    } else {
      contextPackage = {
        ...contextPackage,
        trace: {
          ...contextPackage.trace,
          compaction_attempted: false,
          compaction_candidate_count: 0
        }
      };
    }
  } else {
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
  const traceFinalizeStartedAt = Date.now();
  const adaptiveTrace = finalizeAdaptiveTrace(adaptiveBudget.trace, contextPackage.content, messages);
  contextPackage = {
    ...contextPackage,
    trace: {
      ...contextPackage.trace,
      ...adaptiveTrace,
      search_candidate_limit: Number(searchDebug?.candidateLimit || 0),
      search_candidate_counts: traceBase.searchCandidateCounts,
      mcp_search: mcpSearchTrace,
      timings
    }
  };
  contextPackage.trace.timings.trace_finalize_ms = Date.now() - traceFinalizeStartedAt;
  const injectStartedAt = Date.now();
  const budgeted = fitRagBodyToByteBudget({
    baseBody: {
      model: String(inputPayload?.model || ''),
      messages,
      stream: Boolean(inputPayload?.stream)
    },
    docHits: contextPackage.packedHits.length ? contextPackage.packedHits : docHits,
    budgets: effectiveBudgets,
    ragConfig: contextRagConfig,
    trace: contextPackage.trace
  });
  contextPackage = {
    ...contextPackage,
    packedHits: Array.isArray(budgeted.packedHits) ? budgeted.packedHits : contextPackage.packedHits,
    omittedHits: Array.isArray(budgeted.omittedHits) ? budgeted.omittedHits : contextPackage.omittedHits,
    trace: budgeted.trace
  };
  if (budgeted.error) {
    contextPackage.trace.timings.inject_ms = Date.now() - injectStartedAt;
    contextPackage.trace.timings.post_search_ms = Date.now() - postSearchStartedAt;
    contextPackage.trace.timings.total_ms = Date.now() - startedAt;
    return {
      docHits: contextPackage.packedHits,
      retrievedDocHits: docHits,
      messages: Array.isArray(budgeted?.body?.messages) ? budgeted.body.messages : messages,
      ragTrace: contextPackage.trace,
      error: budgeted.error
    };
  }
  const injected = Array.isArray(budgeted?.body?.messages)
    ? budgeted.body.messages
    : injectAfterFirstSystem(messages, contextPackage.message);
  contextPackage.trace.timings.inject_ms = Date.now() - injectStartedAt;
  contextPackage.trace.timings.post_search_ms = Date.now() - postSearchStartedAt;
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
    if (workerData?.persistent !== true) {
      await closeWikiSearchDbs(String(payload?.dataRoot || '')).catch(() => {});
    }
    parentPort?.postMessage({ type: 'result', requestId, result });
  } catch (err) {
    if (workerData?.persistent !== true) {
      await closeWikiSearchDbs(String(payload?.dataRoot || '')).catch(() => {});
    }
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
