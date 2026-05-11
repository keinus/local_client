const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { initWiki, searchWikiDocs } = require('../wikiStore');
const { buildContextPackage, injectAfterFirstSystem } = require('../contextAssembler');
const { compactHitsForContext, normalizeCompactionSettings } = require('../contextCompactor');
const { normalizeError } = require('../errors');

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function wikiDatabasePath(dataRoot, wikiConfig: any = {}) {
  const databaseFile = String(wikiConfig.databaseFile || 'llm_wiki.sqlite').trim() || 'llm_wiki.sqlite';
  return path.join(String(dataRoot || ''), databaseFile);
}

function shouldInitializeWiki(dataRoot, wikiConfig: any = {}) {
  if (!dataRoot) return true;
  return !fs.existsSync(wikiDatabasePath(dataRoot, wikiConfig));
}

function wikiDocToDocHit(row, index) {
  const body = String(row?.body_markdown || row?.body_text || row?.summary || '').trim();
  const path = String(row?.path || '').trim();
  const summary = String(row?.summary || '').trim();
  const tags = String(row?.tags_text || '').trim();
  const score = Number(row?.search_score || Math.max(1, 100 - index));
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
    rerank_score: score,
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

async function buildRagResult(inputPayload) {
  const startedAt = Date.now();
  const payload = inputPayload && typeof inputPayload === 'object' ? inputPayload : {};
  const dataRoot = String(payload.dataRoot || '');
  const queryForRetrieval = String(payload.queryForRetrieval || '');
  const safeDocTopK = Number(payload.safeDocTopK || 20);
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  const budgets = payload.budgets && typeof payload.budgets === 'object' ? payload.budgets : {};
  const ragConfig = payload.ragConfig && typeof payload.ragConfig === 'object' ? payload.ragConfig : {};
  const wikiConfig = payload.wikiConfig && typeof payload.wikiConfig === 'object' ? payload.wikiConfig : {};
  const upstreamConfig = payload.upstreamConfig && typeof payload.upstreamConfig === 'object' ? payload.upstreamConfig : {};
  const normalizedBudgets = {
    contextMaxCharsTotal: Number(budgets.contextMaxCharsTotal || 64000),
    contextDocsMaxChars: Number(budgets.contextDocsMaxChars || 52000)
  };
  const timings: any = {};

  const initStartedAt = Date.now();
  if (shouldInitializeWiki(dataRoot, wikiConfig)) {
    initWiki(dataRoot, { wiki: wikiConfig });
    timings.init_mode = 'created';
  } else {
    timings.init_mode = 'skipped_existing_db';
  }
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
  timings.search_total_ms = Number(searchTimings.total_ms || timings.search_ms);
  timings.search_fts_ms = Number(searchTimings.fts_ms || 0);
  timings.search_trigram_ms = Number(searchTimings.trigram_ms || 0);
  timings.search_semantic_ms = Number(searchTimings.semantic_ms || 0);
  timings.search_merge_ms = Number(searchTimings.merge_ms || 0);
  timings.search_db_total_ms = Number(searchTimings.db_total_ms || 0);
  const mapStartedAt = Date.now();
  const docHits = wikiRows.map(wikiDocToDocHit).filter((hit) => hit.text);
  timings.map_docs_ms = Date.now() - mapStartedAt;
  const traceBase = {
    requestedTopK: safeDocTopK,
    retrievedCount: docHits.length,
    searchCandidateLimit: Number(searchDebug?.candidateLimit || 0),
    searchCandidateCounts: searchDebug?.candidateCounts || {}
  };
  const packStartedAt = Date.now();
  let contextPackage = buildContextPackage({
    docHits,
    budgets: normalizedBudgets,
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
      normalizedBudgets,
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
      budgets: normalizedBudgets,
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
  contextPackage = {
    ...contextPackage,
    trace: {
      ...contextPackage.trace,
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

if (workerData && typeof workerData === 'object' && workerData.persistent === true) {
  parentPort?.on('message', (msg) => {
    if (!msg || typeof msg !== 'object' || msg.type !== 'run') return;
    void postRagResult(msg.payload, String(msg.requestId || ''));
  });
  parentPort?.postMessage({ type: 'ready' });
} else {
  void postRagResult(workerData);
}
