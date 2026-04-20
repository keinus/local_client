/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { resolveDataRoot, ensureDataLayout } = require('../src/paths');
const { defaultConfig, loadRuntimeConfig } = require('../src/config');
const { loadOpenWebUiToken } = require('../src/secretStore');
const {
  normalizeDocStoreMode,
  getLanceSupportStatus,
  getDocSqliteSupportStatus,
  docSqlitePath,
  queryDenseDocHits,
  querySparseDocHits
} = require('../src/docKbStore');
const {
  getCodeSqliteSupportStatus,
  dbPath: codeSqlitePath,
  queryCodeHits
} = require('../src/codeKbStore');
const { getDocHits, getCodeHits } = require('../src/ragRetrievers');
const { embedQuery, cosineSimilarity } = require('../src/embedder');
const {
  classifyQuery,
  resolveCandidateCounts,
  resolveDocWeights,
  resolveCodeWeights,
  assessConfidence,
  shouldUseExpansion
} = require('../src/queryRouter');
const { expandQueryDetailed } = require('../src/queryExpansion');
const {
  buildSearchFingerprint,
  scoreTextQuery,
  findBestMatchOffsets,
  buildCenteredExcerpt,
  compactWhitespace,
  unique
} = require('../src/textNormalization');
const { offlineRagConfig } = require('./testRagConfig');

function printUsage() {
  console.log(
    [
      'Usage:',
      '  node scripts/debug-rag-query.js --query "token file location" [options]',
      '',
      'Options:',
      '  --data-root <path>      Data root to inspect. Defaults to $DATA_ROOT or runtime default.',
      '  --kind <doc|code|both>  Retrieval kind to inspect. Default: both',
      '  --kb-id <id>            Document KB id. Default: default',
      '  --code-kb-id <id>       Code KB id. Default: default',
      '  --top-k <n>             Final top-k to inspect. Default: 5',
      '  --candidate-limit <n>   How many dense/sparse candidates to print. Default: 5',
      '  --doc-store-mode <m>    Override doc store mode. Default: config value',
      '  --offline               Force builtin lexical embedding + heuristic rerank/expansion',
      '  --json                  Print full JSON payload instead of text summary',
      '  --help                  Show this message'
    ].join('\n')
  );
}

function parseArgs(argv) {
  const out = {
    kind: 'both',
    kbId: 'default',
    codeKbId: 'default',
    topK: 5,
    candidateLimit: 5,
    json: false,
    offline: false,
    help: false,
    query: '',
    dataRoot: '',
    docStoreMode: ''
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = String(argv[index] || '');
    const next = argv[index + 1];
    switch (token) {
      case '--help':
      case '-h':
        out.help = true;
        break;
      case '--json':
        out.json = true;
        break;
      case '--offline':
        out.offline = true;
        break;
      case '--query':
      case '-q':
        out.query = String(next || '');
        index += 1;
        break;
      case '--data-root':
        out.dataRoot = String(next || '');
        index += 1;
        break;
      case '--kind':
        out.kind = String(next || 'both').trim().toLowerCase();
        index += 1;
        break;
      case '--kb-id':
        out.kbId = String(next || 'default').trim() || 'default';
        index += 1;
        break;
      case '--code-kb-id':
        out.codeKbId = String(next || 'default').trim() || 'default';
        index += 1;
        break;
      case '--top-k':
        out.topK = Math.max(1, Math.min(20, Number(next || 5) || 5));
        index += 1;
        break;
      case '--candidate-limit':
        out.candidateLimit = Math.max(1, Math.min(20, Number(next || 5) || 5));
        index += 1;
        break;
      case '--doc-store-mode':
        out.docStoreMode = String(next || '').trim();
        index += 1;
        break;
      default:
        if (!token.startsWith('-') && !out.query) {
          out.query = token;
        }
        break;
    }
  }

  return out;
}

function rerunUnderElectronIfNeeded(rawArgs) {
  if (process.versions?.electron) return;
  const electronBin = path.join(__dirname, '..', 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron');
  if (!fs.existsSync(electronBin)) return;
  const out = spawnSync(electronBin, [__filename, ...rawArgs], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1'
    },
    stdio: 'inherit'
  });
  process.exit(out.status == null ? 1 : out.status);
}

function buildOfflineDebugRagConfig(baseConfig = {}) {
  return {
    ...offlineRagConfig(),
    ...(baseConfig || {}),
    embeddingProvider: 'builtin_lexical',
    embeddingModel: offlineRagConfig().embeddingModel,
    embeddingVersion: offlineRagConfig().embeddingVersion,
    embeddingFallbackPolicy: 'strict',
    contextualizationProvider: 'heuristic',
    contextualizationModel: offlineRagConfig().contextualizationModel,
    contextualizationVersion: offlineRagConfig().contextualizationVersion,
    rerankerProvider: 'heuristic',
    rerankerModel: offlineRagConfig().rerankerModel,
    rerankerFallbackPolicy: 'fallback_to_heuristic',
    queryExpansionProvider: 'heuristic',
    queryExpansionModel: offlineRagConfig().queryExpansionModel,
    queryExpansionFallbackPolicy: 'fallback_to_heuristic'
  };
}

function loadJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function docChunksPath(dataRoot, kbId) {
  return path.join(dataRoot, 'doc_kb', kbId, 'chunks.json');
}

function docParentsPath(dataRoot, kbId) {
  return path.join(dataRoot, 'doc_kb', kbId, 'parents.json');
}

function codeChunksPath(dataRoot, codeKbId) {
  return path.join(dataRoot, 'code_kb', codeKbId, 'chunks.json');
}

function normalizeDocRow(row, fallbackChunkId = '') {
  return {
    chunk_id: String(row?.chunk_id || fallbackChunkId || ''),
    parent_id: String(row?.parent_id || ''),
    source_uri: String(row?.source_uri || ''),
    title: String(row?.title || ''),
    section_path: String(row?.section_path || row?.headings_text || ''),
    headings_text: String(row?.headings_text || row?.section_path || ''),
    body_text: String(row?.body_text || row?.raw_body_text || row?.text || ''),
    raw_body_text: String(row?.raw_body_text || row?.body_text || row?.text || ''),
    retrieval_text: String(row?.retrieval_text || row?.contextual_text || row?.text || row?.body_text || ''),
    excerpt: String(row?.excerpt || ''),
    vector: Array.isArray(row?.vector) ? row.vector : null,
    start_line: Number(row?.start_line || 0),
    end_line: Number(row?.end_line || 0)
  };
}

function normalizeCodeRow(row, fallbackId = '') {
  const pathText = String(row?.path || '');
  const relPathText = String(row?.repo_rel_path || '');
  const startLine = Number(row?.start_line || 1);
  const endLine = Number(row?.end_line || startLine);
  return {
    candidate_id: String(fallbackId || `${pathText || relPathText}:${startLine}-${endLine}`),
    path: pathText,
    repo_rel_path: relPathText,
    start_line: startLine,
    end_line: endLine,
    language: String(row?.language || 'text'),
    snippet: String(row?.snippet || row?.raw_body_text || ''),
    raw_body_text: String(row?.raw_body_text || row?.snippet || ''),
    retrieval_text: String(row?.retrieval_text || row?.contextual_text || row?.snippet || ''),
    symbols: String(row?.symbols || ''),
    file_summary: String(row?.file_summary || ''),
    vector: Array.isArray(row?.vector) ? row.vector : null
  };
}

function mergeRankedLists(lists, idField) {
  const merged = new Map();
  for (const rows of Array.isArray(lists) ? lists : []) {
    for (const [index, row] of (Array.isArray(rows) ? rows : []).entries()) {
      const key = String(row?.[idField] || '');
      if (!key) continue;
      const rank = index + 1;
      const prev = merged.get(key);
      if (!prev || rank < prev.rank) {
        merged.set(key, {
          ...row,
          rank,
          raw_score: Math.max(Number(row?.raw_score || 0), Number(prev?.raw_score || 0))
        });
      }
    }
  }
  return [...merged.values()].sort((a, b) => Number(a.rank || 0) - Number(b.rank || 0));
}

function rrfFuseLists(denseRows, sparseRows, weights, topK, idField) {
  const fused = new Map();
  const rrfK = 60;

  for (const [index, row] of (Array.isArray(denseRows) ? denseRows : []).entries()) {
    const key = String(row?.[idField] || '');
    if (!key) continue;
    const prev = fused.get(key) || { row, score: 0, dense_rank: null, sparse_rank: null };
    prev.row = prev.row || row;
    prev.dense_rank = index + 1;
    prev.score += Number(weights?.dense || 1) / (rrfK + index + 1);
    fused.set(key, prev);
  }

  for (const [index, row] of (Array.isArray(sparseRows) ? sparseRows : []).entries()) {
    const key = String(row?.[idField] || '');
    if (!key) continue;
    const prev = fused.get(key) || { row, score: 0, dense_rank: null, sparse_rank: null };
    prev.row = prev.row || row;
    prev.sparse_rank = index + 1;
    prev.score += Number(weights?.sparse || 1) / (rrfK + index + 1);
    fused.set(key, prev);
  }

  return [...fused.values()]
    .map((entry) => ({
      ...entry.row,
      score: Number(entry.score || 0),
      dense_rank: entry.dense_rank,
      sparse_rank: entry.sparse_rank
    }))
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
    .slice(0, topK);
}

function buildDocFallbackDense(rows, queryVector, topK) {
  return rows
    .map((row, index) => {
      const normalized = normalizeDocRow(row, `doc:${index}`);
      if (!Array.isArray(normalized.vector) || normalized.vector.length !== queryVector.length) return null;
      return {
        ...normalized,
        raw_score: cosineSimilarity(queryVector, normalized.vector)
      };
    })
    .filter(Boolean)
    .filter((row) => Number(row.raw_score || 0) > 0)
    .sort((a, b) => Number(b.raw_score || 0) - Number(a.raw_score || 0))
    .slice(0, topK)
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

function buildDocFallbackSparse(rows, query, topK) {
  const fingerprint = buildSearchFingerprint(query, { maxTokens: 48, dropStopwords: true });
  return rows
    .map((row, index) => {
      const normalized = normalizeDocRow(row, `doc:${index}`);
      const titleScore = scoreTextQuery(normalized.title, fingerprint, { tokenWeight: 8, exactWeight: 2.4, ngramWeight: 0.12 });
      const headingScore = scoreTextQuery(normalized.headings_text || normalized.section_path, fingerprint, { tokenWeight: 4, exactWeight: 1.4, ngramWeight: 0.08 });
      const bodyScore = scoreTextQuery(normalized.retrieval_text || normalized.body_text, fingerprint, { tokenWeight: 1.3, exactWeight: 1.2, ngramWeight: 0.04 });
      const excerpt = normalized.excerpt || buildCenteredExcerpt(
        normalized.raw_body_text || normalized.body_text || normalized.retrieval_text,
        findBestMatchOffsets(normalized.raw_body_text || normalized.body_text || normalized.retrieval_text, fingerprint),
        240
      );
      return {
        ...normalized,
        raw_score: titleScore.score + headingScore.score + bodyScore.score,
        matched_terms: unique([...titleScore.matchedTokens, ...headingScore.matchedTokens, ...bodyScore.matchedTokens]),
        excerpt
      };
    })
    .filter((row) => Number(row.raw_score || 0) > 0)
    .sort((a, b) => Number(b.raw_score || 0) - Number(a.raw_score || 0))
    .slice(0, topK)
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

function buildCodeDenseCandidates(rows, queryVector, topK) {
  return rows
    .map((row, index) => {
      const normalized = normalizeCodeRow(
        row,
        String(row?.path || row?.repo_rel_path || '').trim() ? '' : `code:${index}`
      );
      if (!Array.isArray(normalized.vector) || normalized.vector.length !== queryVector.length) return null;
      return {
        ...normalized,
        raw_score: cosineSimilarity(queryVector, normalized.vector)
      };
    })
    .filter(Boolean)
    .filter((row) => Number(row.raw_score || 0) > 0)
    .sort((a, b) => Number(b.raw_score || 0) - Number(a.raw_score || 0))
    .slice(0, topK)
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

function buildCodeFallbackSparse(rows, query, topK) {
  const fingerprint = buildSearchFingerprint(query, { maxTokens: 48, dropStopwords: true });
  return rows
    .map((row, index) => {
      const normalized = normalizeCodeRow(
        row,
        String(row?.path || row?.repo_rel_path || '').trim() ? '' : `code:${index}`
      );
      const pathStats = scoreTextQuery(`${normalized.path}\n${normalized.repo_rel_path}`, fingerprint, {
        tokenWeight: 2.5,
        exactWeight: 1.2,
        ngramWeight: 0.06
      });
      const symbolStats = scoreTextQuery(normalized.symbols, fingerprint, {
        tokenWeight: 6.8,
        exactWeight: 1.6,
        ngramWeight: 0.08
      });
      const snippetStats = scoreTextQuery(normalized.snippet, fingerprint, {
        tokenWeight: 1.4,
        exactWeight: 1.0,
        ngramWeight: 0.04
      });
      return {
        ...normalized,
        raw_score: pathStats.score + symbolStats.score + snippetStats.score,
        matched_terms: unique([...snippetStats.matchedTokens]),
        matched_path_tokens: unique([...pathStats.matchedTokens]),
        matched_symbols: unique([...symbolStats.matchedTokens])
      };
    })
    .filter((row) => Number(row.raw_score || 0) > 0)
    .sort((a, b) => Number(b.raw_score || 0) - Number(a.raw_score || 0))
    .slice(0, topK)
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

function summarizeText(value, maxChars = 160) {
  const normalized = compactWhitespace(value);
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd()}...`;
}

function describeDocCandidates(rows, limit = 5) {
  return (Array.isArray(rows) ? rows : []).slice(0, limit).map((row) => ({
    chunk_id: String(row?.chunk_id || ''),
    parent_id: String(row?.parent_id || ''),
    title: String(row?.title || ''),
    section_path: String(row?.section_path || ''),
    raw_score: Number(row?.raw_score || 0),
    excerpt: summarizeText(row?.excerpt || row?.retrieval_text || row?.body_text || '')
  }));
}

function describeCodeCandidates(rows, limit = 5) {
  return (Array.isArray(rows) ? rows : []).slice(0, limit).map((row) => ({
    candidate_id: String(row?.candidate_id || ''),
    path: String(row?.path || ''),
    repo_rel_path: String(row?.repo_rel_path || ''),
    start_line: Number(row?.start_line || 0),
    end_line: Number(row?.end_line || 0),
    raw_score: Number(row?.raw_score || 0),
    symbols: String(row?.symbols || ''),
    excerpt: summarizeText(row?.snippet || row?.retrieval_text || '')
  }));
}

function describeFinalDocHits(rows, limit = 5) {
  return (Array.isArray(rows) ? rows : []).slice(0, limit).map((row) => ({
    source_uri: String(row?.source_uri || ''),
    title: String(row?.title || ''),
    section_path: String(row?.section_path || ''),
    score: Number(row?.score || 0),
    rerank_score: Number(row?.rerank_score || row?.score || 0),
    dense_rank: row?.dense_rank ?? null,
    sparse_rank: row?.sparse_rank ?? null,
    retrieval_warning: String(row?.retrieval_warning || ''),
    matched_terms: Array.isArray(row?.matched_terms) ? row.matched_terms : [],
    excerpt: summarizeText(row?.matched_child_excerpt || row?.excerpt || row?.text || '')
  }));
}

function describeFinalCodeHits(rows, limit = 5) {
  return (Array.isArray(rows) ? rows : []).slice(0, limit).map((row) => ({
    path: String(row?.path || ''),
    repo_rel_path: String(row?.repo_rel_path || ''),
    start_line: Number(row?.start_line || 0),
    end_line: Number(row?.end_line || 0),
    score: Number(row?.score || 0),
    rerank_score: Number(row?.rerank_score || row?.score || 0),
    dense_rank: row?.dense_rank ?? null,
    sparse_rank: row?.sparse_rank ?? null,
    retrieval_warning: String(row?.retrieval_warning || ''),
    matched_terms: Array.isArray(row?.matched_terms) ? row.matched_terms : [],
    matched_path_tokens: Array.isArray(row?.matched_path_tokens) ? row.matched_path_tokens : [],
    matched_symbols: Array.isArray(row?.matched_symbols) ? row.matched_symbols : [],
    excerpt: summarizeText(row?.snippet || row?.retrieval_text || '')
  }));
}

async function inspectDocRetrieval(context) {
  const {
    dataRoot,
    kbId,
    query,
    topK,
    candidateLimit,
    ragConfig,
    upstreamConfig,
    docStoreMode
  } = context;
  const childRows = loadJsonArray(docChunksPath(dataRoot, kbId));
  const parentRows = loadJsonArray(docParentsPath(dataRoot, kbId));
  const route = classifyQuery(query);
  const counts = resolveCandidateCounts(topK, ragConfig);
  const embed = await embedQuery(query, { ragConfig, upstreamConfig });
  const denseNative = await queryDenseDocHits(dataRoot, kbId, embed.vector, counts.dense, {
    mode: docStoreMode,
    ragConfig,
    upstreamConfig
  });
  const sparseNative = querySparseDocHits(dataRoot, kbId, query, counts.sparse, {
    mode: docStoreMode,
    ragConfig,
    upstreamConfig
  });

  const denseCandidates = Array.isArray(denseNative) && denseNative.length > 0
    ? denseNative
    : buildDocFallbackDense(childRows, embed.vector, counts.dense);
  const sparseCandidates = Array.isArray(sparseNative) && sparseNative.length > 0
    ? sparseNative
    : buildDocFallbackSparse(childRows, query, counts.sparse);
  const fused = rrfFuseLists(denseCandidates, sparseCandidates, resolveDocWeights(route), Math.max(topK * 6, candidateLimit * 2), 'chunk_id');
  const confidence = assessConfidence(fused, denseCandidates, sparseCandidates);
  const expansion = shouldUseExpansion(route, confidence, ragConfig)
    ? await expandQueryDetailed(query, route, ragConfig, upstreamConfig)
    : {
        queries: [],
        metadata: {
          provider: ragConfig.queryExpansionProvider,
          effectiveProvider: 'skipped',
          fallbackUsed: false,
          fallbackReason: ''
        }
      };
  const finalHits = await getDocHits(dataRoot, kbId, query, topK, {
    mode: docStoreMode,
    ragConfig,
    upstreamConfig
  });

  return {
    kbId,
    docStoreMode,
    chunk_count: childRows.length,
    parent_count: parentRows.length,
    sqlite_path: docSqlitePath(dataRoot, kbId),
    sqlite_exists: fs.existsSync(docSqlitePath(dataRoot, kbId)),
    dense_backend: Array.isArray(denseNative) && denseNative.length > 0 ? 'lancedb' : 'json_fallback',
    sparse_backend: Array.isArray(sparseNative) && sparseNative.length > 0 ? 'sqlite' : 'json_fallback',
    route,
    candidate_counts: counts,
    embedding_provider: embed.provider,
    confidence,
    expansion,
    dense_candidates: describeDocCandidates(denseCandidates, candidateLimit),
    sparse_candidates: describeDocCandidates(sparseCandidates, candidateLimit),
    fused_candidates: describeDocCandidates(fused, candidateLimit),
    final_hits: describeFinalDocHits(finalHits, candidateLimit)
  };
}

async function inspectCodeRetrieval(context) {
  const {
    dataRoot,
    codeKbId,
    query,
    topK,
    candidateLimit,
    ragConfig,
    upstreamConfig
  } = context;
  const rows = loadJsonArray(codeChunksPath(dataRoot, codeKbId));
  const route = classifyQuery(query);
  const counts = resolveCandidateCounts(topK, ragConfig);
  const embed = await embedQuery(query, { ragConfig, upstreamConfig });
  const denseCandidates = buildCodeDenseCandidates(rows, embed.vector, counts.dense);
  const sparseNative = queryCodeHits(dataRoot, codeKbId, query, counts.sparse);
  const sparseCandidates = Array.isArray(sparseNative) && sparseNative.length > 0
    ? sparseNative.map((row, index) => ({
        ...normalizeCodeRow(row, `${row.path}:${row.start_line}-${row.end_line}`),
        raw_score: Number(row?.score || 0),
        rank: index + 1
      }))
    : buildCodeFallbackSparse(rows, query, counts.sparse);
  const fused = rrfFuseLists(denseCandidates, sparseCandidates, resolveCodeWeights(route), Math.max(topK * 6, candidateLimit * 2), 'candidate_id');
  const confidence = assessConfidence(fused, denseCandidates, sparseCandidates);
  const expansion = shouldUseExpansion(route, confidence, ragConfig)
    ? await expandQueryDetailed(query, route, ragConfig, upstreamConfig)
    : {
        queries: [],
        metadata: {
          provider: ragConfig.queryExpansionProvider,
          effectiveProvider: 'skipped',
          fallbackUsed: false,
          fallbackReason: ''
        }
      };
  const finalHits = await getCodeHits(dataRoot, codeKbId, query, topK, {
    ragConfig,
    upstreamConfig
  });

  return {
    codeKbId,
    chunk_count: rows.length,
    sqlite_path: codeSqlitePath(dataRoot, codeKbId),
    sqlite_exists: fs.existsSync(codeSqlitePath(dataRoot, codeKbId)),
    dense_backend: 'json',
    sparse_backend: Array.isArray(sparseNative) && sparseNative.length > 0 ? 'sqlite' : 'json_fallback',
    route,
    candidate_counts: counts,
    embedding_provider: embed.provider,
    confidence,
    expansion,
    dense_candidates: describeCodeCandidates(denseCandidates, candidateLimit),
    sparse_candidates: describeCodeCandidates(sparseCandidates, candidateLimit),
    fused_candidates: describeCodeCandidates(fused, candidateLimit),
    final_hits: describeFinalCodeHits(finalHits, candidateLimit)
  };
}

function printTextSummary(payload) {
  console.log(`Data root: ${payload.runtime.dataRoot}`);
  console.log(`Doc sqlite: ${payload.backends.doc_sqlite.ok ? 'ok' : `off (${payload.backends.doc_sqlite.reason || 'unknown'})`}`);
  console.log(`Code sqlite: ${payload.backends.code_sqlite.ok ? 'ok' : `off (${payload.backends.code_sqlite.reason || 'unknown'})`}`);
  console.log(`LanceDB: ${payload.backends.lancedb.ok ? 'ok' : `off (${(payload.backends.lancedb.errors || []).slice(0, 1).join('') || 'unknown'})`}`);
  console.log('');
  console.log(`Query: ${payload.query.text}`);
  console.log(`Class: ${payload.query.route.queryClass}`);
  console.log(`Tokens: ${(payload.query.fingerprint.tokens || []).join(', ') || '-'}`);
  console.log('');

  if (payload.doc) {
    console.log(`[DOC] kb=${payload.doc.kbId} chunks=${payload.doc.chunk_count} parents=${payload.doc.parent_count}`);
    console.log(`  backends: dense=${payload.doc.dense_backend} sparse=${payload.doc.sparse_backend}`);
    console.log(`  confidence: top=${payload.doc.confidence.topScore.toFixed(6)} margin=${payload.doc.confidence.margin.toFixed(6)} disagreement=${payload.doc.confidence.disagreement}`);
    console.log(`  expansion: ${(payload.doc.expansion.queries || []).join(' | ') || '-'}`);
    console.log('  dense top:');
    for (const row of payload.doc.dense_candidates || []) {
      console.log(`    - ${row.chunk_id} score=${row.raw_score.toFixed(6)} ${row.section_path || row.title}`);
    }
    console.log('  sparse top:');
    for (const row of payload.doc.sparse_candidates || []) {
      console.log(`    - ${row.chunk_id} score=${row.raw_score.toFixed(6)} ${row.section_path || row.title}`);
    }
    console.log('  final hits:');
    for (const row of payload.doc.final_hits || []) {
      console.log(`    - score=${row.rerank_score.toFixed(4)} ${row.section_path || row.title} warning=${row.retrieval_warning || '-'} excerpt=${row.excerpt || '-'}`);
    }
    console.log('');
  }

  if (payload.code) {
    console.log(`[CODE] kb=${payload.code.codeKbId} chunks=${payload.code.chunk_count}`);
    console.log(`  backends: dense=${payload.code.dense_backend} sparse=${payload.code.sparse_backend}`);
    console.log(`  confidence: top=${payload.code.confidence.topScore.toFixed(6)} margin=${payload.code.confidence.margin.toFixed(6)} disagreement=${payload.code.confidence.disagreement}`);
    console.log(`  expansion: ${(payload.code.expansion.queries || []).join(' | ') || '-'}`);
    console.log('  dense top:');
    for (const row of payload.code.dense_candidates || []) {
      console.log(`    - ${row.candidate_id} score=${row.raw_score.toFixed(6)} ${row.repo_rel_path || row.path}`);
    }
    console.log('  sparse top:');
    for (const row of payload.code.sparse_candidates || []) {
      console.log(`    - ${row.candidate_id} score=${row.raw_score.toFixed(6)} ${row.repo_rel_path || row.path}`);
    }
    console.log('  final hits:');
    for (const row of payload.code.final_hits || []) {
      console.log(`    - score=${row.rerank_score.toFixed(4)} ${row.repo_rel_path || row.path} warning=${row.retrieval_warning || '-'} excerpt=${row.excerpt || '-'}`);
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.query) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }
  if (!new Set(['doc', 'code', 'both']).has(args.kind)) {
    throw new Error(`invalid_kind:${args.kind}`);
  }

  rerunUnderElectronIfNeeded(process.argv.slice(2));

  const dataRoot = path.resolve(String(args.dataRoot || process.env.DATA_ROOT || resolveDataRoot()));
  ensureDataLayout(dataRoot);
  const config = loadRuntimeConfig(dataRoot);
  const appliedConfig = {
    ...defaultConfig(),
    ...config,
    rag: { ...defaultConfig().rag, ...(config.rag || {}) },
    docIngest: { ...defaultConfig().docIngest, ...(config.docIngest || {}) },
    upstream: { ...defaultConfig().upstream, ...(config.upstream || {}) },
    provider: { ...defaultConfig().provider, ...(config.provider || {}) }
  };
  const profileId = String(appliedConfig.upstream?.profileId || 'default');
  const upstreamToken = String(appliedConfig.upstream?.token || loadOpenWebUiToken(dataRoot, profileId) || '');
  const ragConfig = args.offline ? buildOfflineDebugRagConfig(appliedConfig.rag || {}) : (appliedConfig.rag || {});
  const upstreamConfig = {
    baseUrl: String(appliedConfig.upstream?.baseUrl || ''),
    model: String(appliedConfig.upstream?.model || ''),
    token: upstreamToken,
    timeoutMs: Number(appliedConfig.provider?.upstreamTimeoutMs || 60000)
  };
  const docStoreMode = normalizeDocStoreMode(args.docStoreMode || appliedConfig.docIngest?.docStoreMode);

  const route = classifyQuery(args.query);
  const payload = {
    runtime: {
      dataRoot,
      docStoreMode,
      profileId
    },
    backends: {
      lancedb: getLanceSupportStatus(),
      doc_sqlite: getDocSqliteSupportStatus(),
      code_sqlite: getCodeSqliteSupportStatus()
    },
    query: {
      text: args.query,
      route,
      fingerprint: buildSearchFingerprint(args.query, { maxTokens: 48, dropStopwords: true })
    },
    rag: {
      embeddingProvider: ragConfig.embeddingProvider,
      embeddingModel: ragConfig.embeddingModel,
      contextualizationProvider: ragConfig.contextualizationProvider,
      rerankerProvider: ragConfig.rerankerProvider,
      queryExpansionProvider: ragConfig.queryExpansionProvider,
      queryExpansionMode: ragConfig.queryExpansionMode
    }
  };

  const context = {
    dataRoot,
    kbId: args.kbId,
    codeKbId: args.codeKbId,
    query: args.query,
    topK: args.topK,
    candidateLimit: args.candidateLimit,
    ragConfig,
    upstreamConfig,
    docStoreMode
  };

  if (args.kind === 'doc' || args.kind === 'both') {
    payload.doc = await inspectDocRetrieval(context);
  }
  if (args.kind === 'code' || args.kind === 'both') {
    payload.code = await inspectCodeRetrieval(context);
  }

  if (args.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  printTextSummary(payload);
}

main().catch((err) => {
  console.error(`DEBUG FAIL: ${err.message}`);
  process.exit(1);
});
