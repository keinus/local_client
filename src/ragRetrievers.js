const fs = require('node:fs');
const path = require('node:path');
const { queryCodeHits, getCodeSqliteSupportStatus } = require('./codeKbStore');
const { embedQuery, cosineSimilarity } = require('./embedder');
const { queryDenseDocHits, querySparseDocHits, getDocSqliteSupportStatus } = require('./docKbStore');
const { normalizeError } = require('./errors');
const {
  classifyQuery,
  resolveCandidateCounts,
  resolveDocWeights,
  resolveCodeWeights,
  assessConfidence,
  shouldUseExpansion
} = require('./queryRouter');
const { expandQueryDetailed } = require('./queryExpansion');
const { rerankCandidates } = require('./reranker');
const { normalizeRagSettings } = require('./ragOptions');
const {
  buildSearchFingerprint,
  scoreTextQuery,
  findBestMatchOffsets,
  buildCenteredExcerpt,
  compactWhitespace,
  unique
} = require('./textNormalization');

function loadJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJsonArrayAtomic(filePath, rows) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(rows, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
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

function ensureKbSeed(dataRoot, kbId = 'default', codeKbId = 'default') {
  const docDir = path.join(dataRoot, 'doc_kb', kbId);
  const codeDir = path.join(dataRoot, 'code_kb', codeKbId);
  fs.mkdirSync(docDir, { recursive: true });
  fs.mkdirSync(codeDir, { recursive: true });

  const docPath = docChunksPath(dataRoot, kbId);
  const docParents = docParentsPath(dataRoot, kbId);
  const codePath = codeChunksPath(dataRoot, codeKbId);
  if (!fs.existsSync(docPath)) fs.writeFileSync(docPath, '[]', 'utf8');
  if (!fs.existsSync(docParents)) fs.writeFileSync(docParents, '[]', 'utf8');
  if (!fs.existsSync(codePath)) fs.writeFileSync(codePath, '[]', 'utf8');
}

function appendDocChunk(dataRoot, kbId, chunk) {
  appendDocChunks(dataRoot, kbId, [chunk]);
}

function appendDocChunks(dataRoot, kbId, chunks) {
  const filePath = docChunksPath(dataRoot, kbId);
  const rows = loadJsonArray(filePath);
  rows.push(...(Array.isArray(chunks) ? chunks : []));
  writeJsonArrayAtomic(filePath, rows);
}

function replaceDocChunksBySource(dataRoot, kbId, sourceUri, chunks) {
  const filePath = docChunksPath(dataRoot, kbId);
  const rows = loadJsonArray(filePath);
  const filtered = rows.filter((row) => String(row?.source_uri || '') !== String(sourceUri || ''));
  filtered.push(...(Array.isArray(chunks) ? chunks : []));
  writeJsonArrayAtomic(filePath, filtered);
}

function replaceDocParentsBySource(dataRoot, kbId, sourceUri, parents) {
  const filePath = docParentsPath(dataRoot, kbId);
  const rows = loadJsonArray(filePath);
  const filtered = rows.filter((row) => String(row?.source_uri || '') !== String(sourceUri || ''));
  filtered.push(...(Array.isArray(parents) ? parents : []));
  writeJsonArrayAtomic(filePath, filtered);
}

function appendCodeChunk(dataRoot, codeKbId, chunk) {
  appendCodeChunks(dataRoot, codeKbId, [chunk]);
}

function appendCodeChunks(dataRoot, codeKbId, chunks) {
  const filePath = codeChunksPath(dataRoot, codeKbId);
  const rows = loadJsonArray(filePath);
  rows.push(...(Array.isArray(chunks) ? chunks : []));
  writeJsonArrayAtomic(filePath, rows);
}

function resetDocChunks(dataRoot, kbId) {
  const dir = path.join(dataRoot, 'doc_kb', kbId);
  fs.mkdirSync(dir, { recursive: true });
  writeJsonArrayAtomic(docChunksPath(dataRoot, kbId), []);
  writeJsonArrayAtomic(docParentsPath(dataRoot, kbId), []);
  fs.rmSync(path.join(dir, 'index.sqlite'), { force: true });
  fs.rmSync(path.join(dir, 'index.sqlite-wal'), { force: true });
  fs.rmSync(path.join(dir, 'index.sqlite-shm'), { force: true });
  fs.rmSync(path.join(dir, 'lancedb'), { recursive: true, force: true });
}

function resetCodeChunks(dataRoot, codeKbId) {
  const dir = path.join(dataRoot, 'code_kb', codeKbId);
  fs.mkdirSync(dir, { recursive: true });
  writeJsonArrayAtomic(codeChunksPath(dataRoot, codeKbId), []);
  fs.rmSync(path.join(dir, 'index-manifest.json'), { force: true });
}

function normalizeDocJsonRow(row, fallbackChunkId = '') {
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
    contextual_text: String(row?.retrieval_text || row?.contextual_text || row?.text || row?.body_text || ''),
    excerpt: String(row?.excerpt || ''),
    prev_chunk_id: row?.prev_chunk_id == null ? null : String(row.prev_chunk_id),
    next_chunk_id: row?.next_chunk_id == null ? null : String(row.next_chunk_id),
    vector: Array.isArray(row?.vector) ? row.vector : null,
    start_line: Number(row?.start_line || 0),
    end_line: Number(row?.end_line || 0),
    embedding_model_id: String(row?.embedding_model_id || ''),
    embedding_version: String(row?.embedding_version || ''),
    contextualization_model_id: String(row?.contextualization_model_id || ''),
    contextualization_version: String(row?.contextualization_version || '')
  };
}

function normalizeCodeJsonRow(row, fallbackId = '') {
  const pathText = String(row?.path || '');
  const relPathText = String(row?.repo_rel_path || '');
  const startLine = Number(row?.start_line || 1);
  const endLine = Number(row?.end_line || startLine);
  const candidateId = fallbackId || `${pathText || relPathText}:${startLine}-${endLine}`;
  return {
    candidate_id: candidateId,
    path: pathText,
    repo_rel_path: relPathText,
    start_line: startLine,
    end_line: endLine,
    language: String(row?.language || 'text'),
    snippet: String(row?.snippet || row?.raw_body_text || ''),
    raw_body_text: String(row?.raw_body_text || row?.snippet || ''),
    retrieval_text: String(row?.retrieval_text || row?.contextual_text || row?.snippet || ''),
    contextual_text: String(row?.retrieval_text || row?.contextual_text || row?.snippet || ''),
    symbols: String(row?.symbols || ''),
    file_summary: String(row?.file_summary || ''),
    vector: Array.isArray(row?.vector) ? row.vector : null,
    embedding_model_id: String(row?.embedding_model_id || ''),
    embedding_version: String(row?.embedding_version || ''),
    contextualization_model_id: String(row?.contextualization_model_id || ''),
    contextualization_version: String(row?.contextualization_version || ''),
    source_type: String(row?.source_type || 'repo')
  };
}

function mergeRankedLists(lists, idField) {
  const merged = new Map();
  (Array.isArray(lists) ? lists : []).forEach((rows) => {
    (Array.isArray(rows) ? rows : []).forEach((row, index) => {
      const key = String(row?.[idField] || '');
      if (!key) return;
      const prev = merged.get(key);
      const nextRank = index + 1;
      if (!prev || nextRank < prev.rank) {
        merged.set(key, { ...row, rank: nextRank, raw_score: Math.max(Number(row.raw_score || 0), Number(prev?.raw_score || 0)) });
      }
    });
  });
  return [...merged.values()].sort((a, b) => Number(a.rank || 0) - Number(b.rank || 0));
}

function rrfFuseLists(denseRows, sparseRows, weights, topK, idField = 'chunk_id') {
  const fused = new Map();
  const rrfK = 60;

  denseRows.forEach((row, index) => {
    const key = String(row?.[idField] || '');
    if (!key) return;
    const prev = fused.get(key) || {
      row,
      score: 0,
      dense_rank: null,
      sparse_rank: null,
      dense_score: null,
      sparse_score: null
    };
    prev.row = prev.row || row;
    prev.dense_rank = index + 1;
    prev.dense_score = row.raw_score != null ? Number(row.raw_score) : null;
    prev.score += Number(weights.dense || 1) / (rrfK + index + 1);
    fused.set(key, prev);
  });

  sparseRows.forEach((row, index) => {
    const key = String(row?.[idField] || '');
    if (!key) return;
    const prev = fused.get(key) || {
      row,
      score: 0,
      dense_rank: null,
      sparse_rank: null,
      dense_score: null,
      sparse_score: null
    };
    prev.row = prev.row || row;
    prev.sparse_rank = index + 1;
    prev.sparse_score = row.raw_score != null ? Number(row.raw_score) : null;
    prev.score += Number(weights.sparse || 1) / (rrfK + index + 1);
    fused.set(key, prev);
  });

  return [...fused.values()]
    .map((entry) => ({
      ...entry.row,
      score: Number(entry.score || 0),
      dense_rank: entry.dense_rank,
      sparse_rank: entry.sparse_rank,
      dense_score: entry.dense_score,
      sparse_score: entry.sparse_score
    }))
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
    .slice(0, topK);
}

function mergeDocExcerpts(excerpts) {
  const seen = new Set();
  const out = [];
  for (const raw of excerpts) {
    const text = String(raw || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function siblingClip(text, queryFingerprint, maxChars = 180) {
  const source = compactWhitespace(text);
  if (!source) return '';
  return buildCenteredExcerpt(source, findBestMatchOffsets(source, queryFingerprint), maxChars);
}

function assembleDocPackingText(parts) {
  const blocks = [];
  if (parts.matched_child_excerpt) blocks.push(`Matched chunk:\n${parts.matched_child_excerpt}`);
  if (parts.sibling_before_text) blocks.push(`Previous sibling:\n${parts.sibling_before_text}`);
  if (parts.sibling_after_text) blocks.push(`Next sibling:\n${parts.sibling_after_text}`);
  if (parts.parent_summary) blocks.push(`Parent summary:\n${parts.parent_summary}`);
  return blocks.filter(Boolean).join('\n\n');
}

function retrievalWarningForBackend(kind, denseBackend, sparseBackend) {
  if (kind === 'doc') {
    if (denseBackend !== 'lancedb' && sparseBackend !== 'sqlite') return 'doc_dense_json_fallback_and_sparse_unavailable';
    if (denseBackend !== 'lancedb') return 'doc_dense_json_fallback';
    if (sparseBackend !== 'sqlite') return 'doc_sparse_backend_unavailable';
    return '';
  }

  if (denseBackend !== 'json' && sparseBackend !== 'sqlite') return 'code_dense_backend_unexpected_and_sparse_unavailable';
  if (sparseBackend !== 'sqlite') return 'code_sparse_backend_unavailable';
  return '';
}

function lexicalEvidenceCount(row) {
  return (
    (Array.isArray(row?.matched_terms) ? row.matched_terms.length : 0) +
    (Array.isArray(row?.matched_symbols) ? row.matched_symbols.length : 0) +
    (Array.isArray(row?.matched_path_tokens) ? row.matched_path_tokens.length : 0)
  );
}

function shouldSuppressAsNoAnswer(rows, kind) {
  const ranked = Array.isArray(rows) ? rows : [];
  if (!ranked.length) return false;
  const window = ranked.slice(0, 3);
  const allLowEvidence = window.every((row) => lexicalEvidenceCount(row) === 0);
  if (!allLowEvidence) return false;
  const top = window[0];
  const topScore = Number(top?.rerank_score ?? top?.score ?? 0);
  const rawScore = Number(top?.score ?? 0);
  const rerankThreshold = kind === 'code' ? 1.8 : 1.6;
  const rawThreshold = 0.04;
  return topScore < rerankThreshold && rawScore < rawThreshold;
}

function expandDocHit(candidate, childById, parentById, queryFingerprint) {
  const child = childById.get(String(candidate.chunk_id || '')) || candidate;
  const parent = parentById.get(String(child.parent_id || ''));
  const sourceGroup = String(parent?.source_uri || child.source_uri || child.parent_id || child.chunk_id || '');
  const prev = child.prev_chunk_id ? childById.get(String(child.prev_chunk_id)) : null;
  const next = child.next_chunk_id ? childById.get(String(child.next_chunk_id)) : null;
  const matchedChildText = String(child.raw_body_text || child.body_text || child.retrieval_text || child.text || '');
  const matchOffsets = findBestMatchOffsets(matchedChildText, queryFingerprint);
  const matchedChildExcerpt = buildCenteredExcerpt(matchedChildText, matchOffsets, 320);
  const siblingBeforeText = siblingClip(prev?.raw_body_text || prev?.body_text || prev?.retrieval_text || '', queryFingerprint, 180);
  const siblingAfterText = siblingClip(next?.raw_body_text || next?.body_text || next?.retrieval_text || '', queryFingerprint, 180);
  const parentSummary = parent
    ? buildCenteredExcerpt(
        String(parent.parent_summary || parent.raw_body_text || parent.body_text || parent.retrieval_text || ''),
        findBestMatchOffsets(String(parent.raw_body_text || parent.body_text || parent.retrieval_text || ''), queryFingerprint),
        220
      )
    : '';
  const packedText = assembleDocPackingText({
    matched_child_excerpt: matchedChildExcerpt,
    sibling_before_text: siblingBeforeText,
    sibling_after_text: siblingAfterText,
    parent_summary: parentSummary
  });
  const contextChunkIds = [prev, child, next].filter(Boolean).map((row) => String(row.chunk_id || '')).filter(Boolean);

  return {
    source_uri: String(parent?.source_uri || child.source_uri || ''),
    title: String(parent?.title || child.title || ''),
    section_path: String(parent?.section_path || child.section_path || ''),
    text: packedText || matchedChildExcerpt,
    raw_body_text: matchedChildText,
    retrieval_text: packedText || matchedChildExcerpt,
    excerpt: String(child.excerpt || matchedChildExcerpt || parent?.excerpt || ''),
    matched_chunk_ids: [String(child.chunk_id || '')].filter(Boolean),
    context_chunk_ids: contextChunkIds,
    matched_child_id: String(child.chunk_id || ''),
    matched_child_text: matchedChildText,
    matched_child_excerpt: matchedChildExcerpt,
    sibling_before_text: siblingBeforeText,
    sibling_after_text: siblingAfterText,
    parent_summary: parentSummary,
    match_offsets: matchOffsets,
    parent_id: String(child.parent_id || ''),
    score: Number(candidate.score || 0),
    dense_rank: candidate.dense_rank,
    sparse_rank: candidate.sparse_rank,
    dense_score: candidate.dense_score,
    sparse_score: candidate.sparse_score,
    source_diversity_group: sourceGroup,
    start_line: Number(child.start_line || 0),
    end_line: Number(child.end_line || 0)
  };
}

function collapseExpandedDocHits(expandedRows, topK) {
  const grouped = new Map();
  for (const row of expandedRows) {
    const key = String(row.parent_id || row.source_uri || row.matched_chunk_ids?.[0] || '');
    const prev = grouped.get(key);
    if (!prev) {
      grouped.set(key, {
        ...row,
        best_clip_score: Number(row.score || 0),
        excerpts: mergeDocExcerpts([row.excerpt]),
        matched_chunk_ids: Array.isArray(row.matched_chunk_ids) ? [...row.matched_chunk_ids] : [],
        context_chunk_ids: Array.isArray(row.context_chunk_ids) ? [...row.context_chunk_ids] : []
      });
      continue;
    }
    prev.score = Math.max(Number(prev.score || 0), Number(row.score || 0));
    prev.dense_rank = Math.min(Number(prev.dense_rank || Infinity), Number(row.dense_rank || Infinity));
    prev.sparse_rank = Math.min(Number(prev.sparse_rank || Infinity), Number(row.sparse_rank || Infinity));
    prev.excerpts = mergeDocExcerpts([...(prev.excerpts || []), row.excerpt]);
    prev.matched_chunk_ids = [...new Set([...(prev.matched_chunk_ids || []), ...(row.matched_chunk_ids || [])])];
    prev.context_chunk_ids = [...new Set([...(prev.context_chunk_ids || []), ...(row.context_chunk_ids || [])])];
    if (Number(row.score || 0) >= Number(prev.best_clip_score || 0)) {
      prev.best_clip_score = Number(row.score || 0);
      prev.text = row.text;
      prev.retrieval_text = row.retrieval_text;
      prev.raw_body_text = row.raw_body_text;
      prev.matched_child_id = row.matched_child_id;
      prev.matched_child_text = row.matched_child_text;
      prev.matched_child_excerpt = row.matched_child_excerpt;
      prev.sibling_before_text = row.sibling_before_text;
      prev.sibling_after_text = row.sibling_after_text;
      prev.parent_summary = row.parent_summary;
      prev.match_offsets = row.match_offsets;
    }
  }

  return [...grouped.values()]
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
    .slice(0, topK)
    .map((row) => ({
      source_uri: row.source_uri,
      title: row.title,
      section_path: row.section_path,
      text: row.text,
      retrieval_text: row.text,
      raw_body_text: row.raw_body_text,
      excerpt: String((row.excerpts || [])[0] || row.excerpt || ''),
      matched_chunk_ids: row.matched_chunk_ids,
      context_chunk_ids: row.context_chunk_ids || [],
      matched_child_id: row.matched_child_id || '',
      matched_child_text: row.matched_child_text || '',
      matched_child_excerpt: row.matched_child_excerpt || '',
      sibling_before_text: row.sibling_before_text || '',
      sibling_after_text: row.sibling_after_text || '',
      parent_summary: row.parent_summary || '',
      match_offsets: row.match_offsets || null,
      score: Number(row.score || 0),
      dense_rank: Number.isFinite(row.dense_rank) ? row.dense_rank : null,
      sparse_rank: Number.isFinite(row.sparse_rank) ? row.sparse_rank : null,
      source_diversity_group: row.source_diversity_group,
      start_line: Number(row.start_line || 0),
      end_line: Number(row.end_line || 0)
    }));
}

function buildDocFallbackDense(rows, queryVector, topK, providerModelId = '') {
  return rows
    .map((row, index) => {
      const normalized = normalizeDocJsonRow(row, `row:${index}`);
      if (!Array.isArray(normalized.vector) || normalized.vector.length !== queryVector.length) return null;
      if (providerModelId && normalized.embedding_model_id && normalized.embedding_model_id !== providerModelId) return null;
      const vecScore = cosineSimilarity(queryVector, normalized.vector);
      return {
        ...normalized,
        raw_score: vecScore
      };
    })
    .filter(Boolean)
    .filter((row) => Number(row.raw_score || 0) > 0)
    .sort((a, b) => Number(b.raw_score || 0) - Number(a.raw_score || 0))
    .slice(0, topK)
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

function buildDocFallbackSparse(rows, query, topK) {
  const queryFingerprint = buildSearchFingerprint(query, { maxTokens: 48, dropStopwords: true });
  return rows
    .map((row, index) => {
      const normalized = normalizeDocJsonRow(row, `row:${index}`);
      const titleScore = scoreTextQuery(normalized.title, queryFingerprint, { tokenWeight: 8, exactWeight: 2.4, ngramWeight: 0.12 });
      const headingScore = scoreTextQuery(normalized.headings_text || normalized.section_path, queryFingerprint, { tokenWeight: 4, exactWeight: 1.4, ngramWeight: 0.08 });
      const bodyScore = scoreTextQuery(normalized.retrieval_text || normalized.body_text, queryFingerprint, { tokenWeight: 1.3, exactWeight: 1.2, ngramWeight: 0.04 });
      return {
        ...normalized,
        raw_score: titleScore.score + headingScore.score + bodyScore.score,
        matched_terms: unique([...titleScore.matchedTokens, ...headingScore.matchedTokens, ...bodyScore.matchedTokens]),
        excerpt:
          normalized.excerpt ||
          buildCenteredExcerpt(
            normalized.raw_body_text || normalized.body_text || normalized.retrieval_text,
            findBestMatchOffsets(normalized.raw_body_text || normalized.body_text || normalized.retrieval_text, queryFingerprint),
            240
          )
      };
    })
    .filter((row) => Number(row.raw_score || 0) > 0)
    .sort((a, b) => Number(b.raw_score || 0) - Number(a.raw_score || 0))
    .slice(0, topK)
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

async function getDocHits(dataRoot, kbId, query, topK, options = {}) {
  const childRows = loadJsonArray(docChunksPath(dataRoot, kbId));
  const parentRows = loadJsonArray(docParentsPath(dataRoot, kbId));
  const q = String(query || '').trim();
  if (!q) return [];
  const ragConfig = normalizeRagSettings(options.ragConfig || {});
  const route = classifyQuery(q);
  const queryFingerprint = buildSearchFingerprint(q, { maxTokens: 64, dropStopwords: true });
  const counts = resolveCandidateCounts(topK, ragConfig);
  const queryEmbed = await embedQuery(q, { ragConfig, upstreamConfig: options.upstreamConfig });
  const qv = queryEmbed.vector;
  const providerModelId = queryEmbed.provider.modelId;

  const childById = new Map();
  childRows.forEach((row, index) => {
    const normalized = normalizeDocJsonRow(row, `row:${index}`);
    childById.set(normalized.chunk_id || `row:${index}`, normalized);
  });
  const parentById = new Map(
    parentRows.map((row) => [
      String(row?.parent_id || ''),
      {
        ...row,
        retrieval_text: String(row?.retrieval_text || row?.contextual_text || row?.body_text || row?.text || ''),
        raw_body_text: String(row?.raw_body_text || row?.body_text || row?.text || ''),
        body_text: String(row?.body_text || row?.raw_body_text || row?.text || '')
      }
    ])
  );

  const denseRowsRaw = await queryDenseDocHits(dataRoot, kbId, qv, counts.dense, options);
  const denseBackend = Array.isArray(denseRowsRaw) ? 'lancedb' : 'json';
  let denseRows = denseRowsRaw;
  if (!Array.isArray(denseRows) || denseRows.length === 0) {
    denseRows = buildDocFallbackDense(childRows, qv, counts.dense, providerModelId);
  }
  const sparseRowsRaw = querySparseDocHits(dataRoot, kbId, q, counts.sparse, options);
  const sparseBackend =
    Array.isArray(sparseRowsRaw) ? 'sqlite' : String(options.mode || 'lancedb_prefer') === 'json_only' ? 'json_disabled' : 'unavailable';
  const retrievalWarning = retrievalWarningForBackend('doc', denseBackend, sparseBackend);
  if (options.requireHybrid && sparseBackend !== 'sqlite') {
    const status = getDocSqliteSupportStatus();
    throw new Error(`doc_sparse_backend_unavailable:${status.reason || sparseBackend}`);
  }
  let sparseRows = sparseRowsRaw;
  if (!Array.isArray(sparseRows) || sparseRows.length === 0) {
    sparseRows = buildDocFallbackSparse(childRows, q, counts.sparse);
  }

  let mergedDense = denseRows;
  let mergedSparse = sparseRows;
  const weights = resolveDocWeights(route);
  let fusedChildren = rrfFuseLists(mergedDense, mergedSparse, weights, Math.max(topK * 6, ragConfig.rerankCandidateCount));
  const confidence = assessConfidence(fusedChildren, mergedDense, mergedSparse);
  let rerankQuery = q;
  let expansionMeta = {
    provider: ragConfig.queryExpansionProvider,
    effectiveProvider: 'none',
    fallbackUsed: false,
    fallbackReason: ''
  };
  if (shouldUseExpansion(route, confidence, ragConfig)) {
    const expansionResult = await expandQueryDetailed(q, route, ragConfig, options.upstreamConfig);
    const expansions = expansionResult.queries;
    expansionMeta = expansionResult.metadata;
    if (expansions.length) {
      rerankQuery = unique([q, ...expansions]).join(' ');
    }
    const denseVariants = [mergedDense];
    const sparseVariants = [mergedSparse];
    for (const variant of expansions) {
      const variantVector = (await embedQuery(variant, { ragConfig, upstreamConfig: options.upstreamConfig })).vector;
      const variantDense = await queryDenseDocHits(dataRoot, kbId, variantVector, counts.dense, options);
      denseVariants.push(
        Array.isArray(variantDense) && variantDense.length > 0
          ? variantDense
          : buildDocFallbackDense(childRows, variantVector, counts.dense, providerModelId)
      );
      const variantSparse = querySparseDocHits(dataRoot, kbId, variant, counts.sparse, options);
      sparseVariants.push(
        Array.isArray(variantSparse) && variantSparse.length > 0
          ? variantSparse
          : buildDocFallbackSparse(childRows, variant, counts.sparse)
      );
    }
    mergedDense = mergeRankedLists(denseVariants, 'chunk_id');
    mergedSparse = mergeRankedLists(sparseVariants, 'chunk_id');
    fusedChildren = rrfFuseLists(mergedDense, mergedSparse, weights, Math.max(topK * 6, ragConfig.rerankCandidateCount));
  }

  const expanded = fusedChildren.map((row) => expandDocHit(row, childById, parentById, queryFingerprint));
  const collapsed = collapseExpandedDocHits(expanded, Math.max(ragConfig.rerankCandidateCount, topK * 3));
  const reranked = await rerankCandidates({
    query: rerankQuery,
    candidates: collapsed,
    ragConfig,
    upstreamConfig: options.upstreamConfig
  });
  if (shouldSuppressAsNoAnswer(reranked, 'doc')) {
    return [];
  }

  return reranked.slice(0, Math.max(topK, ragConfig.finalContextChunkCount)).map((row) => ({
    ...row,
    query_class: route.queryClass,
    source_diversity_group: row.source_diversity_group || row.source_uri,
    dense_backend: denseBackend,
    sparse_backend: sparseBackend,
    degraded_mode: Boolean(retrievalWarning),
    retrieval_warning: retrievalWarning,
    query_expansion_provider: expansionMeta.provider,
    query_expansion_effective_provider: expansionMeta.effectiveProvider,
    query_expansion_fallback_used: Boolean(expansionMeta.fallbackUsed),
    query_expansion_fallback_reason: String(expansionMeta.fallbackReason || '')
  }));
}

function buildCodeDenseCandidates(rows, queryVector, topK, providerModelId = '') {
  return rows
    .map((row, index) => {
      const normalized = normalizeCodeJsonRow(
        row,
        String(row?.path || row?.repo_rel_path || '').trim() ? '' : `code:${index}`
      );
      if (!Array.isArray(normalized.vector) || normalized.vector.length !== queryVector.length) return null;
      if (providerModelId && normalized.embedding_model_id && normalized.embedding_model_id !== providerModelId) return null;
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
  const queryFingerprint = buildSearchFingerprint(query, { maxTokens: 48, dropStopwords: true });
  return rows
    .map((row, index) => {
      const item = normalizeCodeJsonRow(
        row,
        String(row?.path || row?.repo_rel_path || '').trim() ? '' : `code:${index}`
      );
      const pathStats = scoreTextQuery(`${item.path}\n${item.repo_rel_path}`, queryFingerprint, { tokenWeight: 2.5, exactWeight: 1.2, ngramWeight: 0.06 });
      const symbolStats = scoreTextQuery(item.symbols, queryFingerprint, { tokenWeight: 6.8, exactWeight: 1.6, ngramWeight: 0.08 });
      const snippetStats = scoreTextQuery(item.snippet, queryFingerprint, { tokenWeight: 1.4, exactWeight: 1.0, ngramWeight: 0.04 });
      return {
        ...item,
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

async function getCodeHits(dataRoot, codeKbId, query, topK, options = {}) {
  const rows = loadJsonArray(codeChunksPath(dataRoot, codeKbId));
  const q = String(query || '').trim();
  if (!q) return [];
  const ragConfig = normalizeRagSettings(options.ragConfig || {});
  const route = classifyQuery(q);
  const counts = resolveCandidateCounts(topK, ragConfig);
  const queryEmbed = await embedQuery(q, { ragConfig, upstreamConfig: options.upstreamConfig });
  const qv = queryEmbed.vector;
  const providerModelId = queryEmbed.provider.modelId;

  let denseRows = buildCodeDenseCandidates(rows, qv, counts.dense, providerModelId);
  const sparseRowsRaw = queryCodeHits(dataRoot, codeKbId, q, counts.sparse);
  const denseBackend = 'json';
  const sparseBackend = Array.isArray(sparseRowsRaw) ? 'sqlite' : 'unavailable';
  const retrievalWarning = retrievalWarningForBackend('code', denseBackend, sparseBackend);
  if (options.requireHybrid && sparseBackend !== 'sqlite') {
    const status = getCodeSqliteSupportStatus();
    throw new Error(`code_sparse_backend_unavailable:${status.reason || sparseBackend}`);
  }
  let sparseRows = sparseRowsRaw;
  if (Array.isArray(sparseRows) && sparseRows.length > 0) {
    sparseRows = sparseRows.map((row, index) => ({
      ...normalizeCodeJsonRow(row, `${row.path}:${row.start_line}-${row.end_line}`),
      raw_score: Number(row.score || 0),
      rank: index + 1
    }));
  } else {
    sparseRows = buildCodeFallbackSparse(rows, q, counts.sparse);
  }

  let mergedDense = denseRows;
  let mergedSparse = sparseRows;
  const weights = resolveCodeWeights(route);
  let fused = rrfFuseLists(mergedDense, mergedSparse, weights, Math.max(topK * 6, ragConfig.rerankCandidateCount), 'candidate_id');
  const confidence = assessConfidence(fused, mergedDense, mergedSparse);
  let rerankQuery = q;
  let expansionMeta = {
    provider: ragConfig.queryExpansionProvider,
    effectiveProvider: 'none',
    fallbackUsed: false,
    fallbackReason: ''
  };
  if (shouldUseExpansion(route, confidence, ragConfig)) {
    const expansionResult = await expandQueryDetailed(q, route, ragConfig, options.upstreamConfig);
    const expansions = expansionResult.queries;
    expansionMeta = expansionResult.metadata;
    if (expansions.length) {
      rerankQuery = unique([q, ...expansions]).join(' ');
    }
    const denseVariants = [mergedDense];
    const sparseVariants = [mergedSparse];
    for (const variant of expansions) {
      const variantVector = (await embedQuery(variant, { ragConfig, upstreamConfig: options.upstreamConfig })).vector;
      denseVariants.push(buildCodeDenseCandidates(rows, variantVector, counts.dense, providerModelId));
      const variantSparse = queryCodeHits(dataRoot, codeKbId, variant, counts.sparse);
      sparseVariants.push(
        Array.isArray(variantSparse) && variantSparse.length > 0
          ? variantSparse.map((row, index) => ({
              ...normalizeCodeJsonRow(row, `${row.path}:${row.start_line}-${row.end_line}`),
              raw_score: Number(row.score || 0),
              rank: index + 1
            }))
          : buildCodeFallbackSparse(rows, variant, counts.sparse)
      );
    }
    mergedDense = mergeRankedLists(denseVariants, 'candidate_id');
    mergedSparse = mergeRankedLists(sparseVariants, 'candidate_id');
    fused = rrfFuseLists(mergedDense, mergedSparse, weights, Math.max(topK * 6, ragConfig.rerankCandidateCount), 'candidate_id');
  }

  const reranked = await rerankCandidates({
    query: rerankQuery,
    candidates: fused.map((row) => ({
      ...row,
      source_diversity_group: String(row.repo_rel_path || row.path || ''),
      text: row.snippet
    })),
    ragConfig,
    upstreamConfig: options.upstreamConfig
  });
  if (shouldSuppressAsNoAnswer(reranked, 'code')) {
    return [];
  }

  return reranked.slice(0, Math.max(topK, ragConfig.finalContextChunkCount)).map((row) => ({
    path: row.path,
    repo_rel_path: row.repo_rel_path,
    start_line: row.start_line,
    end_line: row.end_line,
    language: row.language,
    snippet: row.snippet,
    raw_body_text: row.raw_body_text,
    retrieval_text: row.retrieval_text,
    file_summary: row.file_summary,
    symbols: row.symbols,
    score: Number(row.score || 0),
    rerank_score: Number(row.rerank_score || row.score || 0),
    dense_rank: row.dense_rank,
    sparse_rank: row.sparse_rank,
    matched_terms: row.matched_terms || [],
    matched_path_tokens: row.matched_path_tokens || [],
    matched_symbols: row.matched_symbols || [],
    retrieval_rationale: row.retrieval_rationale || '',
    reranker_provider: row.reranker_provider || '',
    reranker_effective_provider: row.reranker_effective_provider || '',
    reranker_fallback_used: Boolean(row.reranker_fallback_used),
    reranker_fallback_reason: row.reranker_fallback_reason || '',
    source_diversity_group: row.source_diversity_group,
    query_class: route.queryClass,
    dense_backend: denseBackend,
    sparse_backend: sparseBackend,
    degraded_mode: Boolean(retrievalWarning),
    retrieval_warning: retrievalWarning,
    query_expansion_provider: expansionMeta.provider,
    query_expansion_effective_provider: expansionMeta.effectiveProvider,
    query_expansion_fallback_used: Boolean(expansionMeta.fallbackUsed),
    query_expansion_fallback_reason: String(expansionMeta.fallbackReason || '')
  }));
}

function kbExists(dataRoot, kbId, isCodeKb = false) {
  const root = isCodeKb ? 'code_kb' : 'doc_kb';
  return fs.existsSync(path.join(dataRoot, root, kbId));
}

function listKbStats(dataRoot) {
  const docRoot = path.join(dataRoot, 'doc_kb');
  const codeRoot = path.join(dataRoot, 'code_kb');

  const doc = listKbType(docRoot, 'doc');
  const code = listKbType(codeRoot, 'code');
  return { doc, code };
}

function listKbType(root, kind) {
  if (!fs.existsSync(root)) return [];
  const entries = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  return entries.map((entry) => {
    const kbId = entry.name;
    const filePath = kind === 'doc' ? docChunksPath(path.dirname(root), kbId) : codeChunksPath(path.dirname(root), kbId);
    const rows = loadJsonArray(filePath);
    return { kb_id: kbId, chunks: rows.length };
  });
}

async function getDocHitsResult(dataRoot, kbId, query, topK, options = {}) {
  try {
    return { ok: true, value: await getDocHits(dataRoot, kbId, query, topK, options) };
  } catch (err) {
    return { ok: false, error: normalizeError(err, 'doc_retrieval_failed') };
  }
}

async function getCodeHitsResult(dataRoot, codeKbId, query, topK, options = {}) {
  try {
    return { ok: true, value: await getCodeHits(dataRoot, codeKbId, query, topK, options) };
  } catch (err) {
    return { ok: false, error: normalizeError(err, 'code_retrieval_failed') };
  }
}

module.exports = {
  ensureKbSeed,
  appendDocChunk,
  appendDocChunks,
  replaceDocChunksBySource,
  replaceDocParentsBySource,
  appendCodeChunk,
  appendCodeChunks,
  resetDocChunks,
  resetCodeChunks,
  getDocHits,
  getDocHitsResult,
  getCodeHits,
  getCodeHitsResult,
  kbExists,
  listKbStats
};
