const fs = require('node:fs');
const path = require('node:path');
const { queryCodeHits } = require('./codeKbStore');
const { embedQuery, cosineSimilarity } = require('./embedder');
const { queryDenseDocHits, querySparseDocHits } = require('./docKbStore');
const { normalizeError } = require('./errors');
const {
  classifyQuery,
  resolveCandidateCounts,
  resolveDocWeights,
  resolveCodeWeights,
  assessConfidence,
  shouldUseExpansion
} = require('./queryRouter');
const { expandQuery } = require('./queryExpansion');
const { rerankCandidates } = require('./reranker');
const { normalizeRagSettings } = require('./ragOptions');

function scoreText(text, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return 0;
  const source = String(text || '').toLowerCase();
  if (!source) return 0;

  const terms = q.split(/\s+/).filter(Boolean);
  let score = 0;
  for (const term of terms) {
    if (!term) continue;
    if (source.includes(term)) score += 1;
  }
  return score;
}

function tokenizeQuery(query) {
  return String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/i)
    .filter(Boolean);
}

function trigramSet(input) {
  const s = String(input || '').toLowerCase();
  const out = new Set();
  for (let i = 0; i + 3 <= s.length; i += 1) {
    out.add(s.slice(i, i + 3));
  }
  return out;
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
  const startLine = Number(row?.start_line || 1);
  const endLine = Number(row?.end_line || startLine);
  const candidateId = fallbackId || `${pathText}:${startLine}-${endLine}`;
  return {
    candidate_id: candidateId,
    path: pathText,
    repo_rel_path: String(row?.repo_rel_path || ''),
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

function expandDocHit(candidate, childById, parentById) {
  const child = childById.get(String(candidate.chunk_id || '')) || candidate;
  const parent = parentById.get(String(child.parent_id || ''));
  const sourceGroup = String(parent?.source_uri || child.source_uri || child.parent_id || child.chunk_id || '');

  if (parent) {
    return {
      source_uri: String(parent.source_uri || child.source_uri || ''),
      title: String(parent.title || child.title || ''),
      section_path: String(parent.section_path || child.section_path || ''),
      text: String(parent.retrieval_text || parent.contextual_text || parent.body_text || child.retrieval_text || child.body_text || ''),
      raw_body_text: String(parent.raw_body_text || parent.body_text || ''),
      excerpt: String(child.excerpt || parent.excerpt || ''),
      matched_chunk_ids: [String(child.chunk_id || '')],
      parent_id: String(parent.parent_id || child.parent_id || ''),
      score: Number(candidate.score || 0),
      dense_rank: candidate.dense_rank,
      sparse_rank: candidate.sparse_rank,
      dense_score: candidate.dense_score,
      sparse_score: candidate.sparse_score,
      retrieval_text: String(parent.retrieval_text || parent.contextual_text || parent.body_text || ''),
      source_diversity_group: sourceGroup,
      start_line: Number(child.start_line || parent.start_line || 0),
      end_line: Number(child.end_line || parent.end_line || 0)
    };
  }

  const chain = [];
  const prev = child.prev_chunk_id ? childById.get(String(child.prev_chunk_id)) : null;
  const next = child.next_chunk_id ? childById.get(String(child.next_chunk_id)) : null;
  if (prev) chain.push(prev);
  chain.push(child);
  if (next) chain.push(next);

  const text = chain.map((row) => String(row.retrieval_text || row.contextual_text || row.body_text || row.text || '')).filter(Boolean).join('\n\n');
  const rawBody = chain.map((row) => String(row.raw_body_text || row.body_text || '')).filter(Boolean).join('\n\n');

  return {
    source_uri: String(child.source_uri || ''),
    title: String(child.title || ''),
    section_path: String(child.section_path || ''),
    text,
    raw_body_text: rawBody,
    retrieval_text: text,
    excerpt: String(child.excerpt || ''),
    matched_chunk_ids: chain.map((row) => String(row.chunk_id || '')).filter(Boolean),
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
        excerpts: mergeDocExcerpts([row.excerpt]),
        matched_chunk_ids: Array.isArray(row.matched_chunk_ids) ? [...row.matched_chunk_ids] : []
      });
      continue;
    }
    prev.score = Math.max(Number(prev.score || 0), Number(row.score || 0));
    prev.dense_rank = Math.min(Number(prev.dense_rank || Infinity), Number(row.dense_rank || Infinity));
    prev.sparse_rank = Math.min(Number(prev.sparse_rank || Infinity), Number(row.sparse_rank || Infinity));
    prev.excerpts = mergeDocExcerpts([...(prev.excerpts || []), row.excerpt]);
    prev.matched_chunk_ids = [...new Set([...(prev.matched_chunk_ids || []), ...(row.matched_chunk_ids || [])])];
    if (!prev.text && row.text) prev.text = row.text;
    if (!prev.raw_body_text && row.raw_body_text) prev.raw_body_text = row.raw_body_text;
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
  return rows
    .map((row, index) => {
      const normalized = normalizeDocJsonRow(row, `row:${index}`);
      const titleScore = scoreText(normalized.title, query) * 8;
      const headingScore = scoreText(normalized.headings_text || normalized.section_path, query) * 4;
      const bodyScore = scoreText(normalized.retrieval_text || normalized.body_text, query) * 1;
      return {
        ...normalized,
        raw_score: titleScore + headingScore + bodyScore,
        excerpt: normalized.excerpt || normalized.body_text.slice(0, 240)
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

  let denseRows = await queryDenseDocHits(dataRoot, kbId, qv, counts.dense, options);
  if (!Array.isArray(denseRows) || denseRows.length === 0) {
    denseRows = buildDocFallbackDense(childRows, qv, counts.dense, providerModelId);
  }
  let sparseRows = querySparseDocHits(dataRoot, kbId, q, counts.sparse, options);
  if (!Array.isArray(sparseRows) || sparseRows.length === 0) {
    sparseRows = buildDocFallbackSparse(childRows, q, counts.sparse);
  }

  let mergedDense = denseRows;
  let mergedSparse = sparseRows;
  const weights = resolveDocWeights(route);
  let fusedChildren = rrfFuseLists(mergedDense, mergedSparse, weights, Math.max(topK * 6, ragConfig.rerankCandidateCount));
  const confidence = assessConfidence(fusedChildren, mergedDense, mergedSparse);
  if (shouldUseExpansion(route, confidence, ragConfig)) {
    const expansions = await expandQuery(q, route, ragConfig);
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

  const expanded = fusedChildren.map((row) => expandDocHit(row, childById, parentById));
  const collapsed = collapseExpandedDocHits(expanded, Math.max(ragConfig.rerankCandidateCount, topK * 3));
  const reranked = await rerankCandidates({
    query: q,
    candidates: collapsed,
    ragConfig,
    upstreamConfig: options.upstreamConfig
  });

  return reranked.slice(0, Math.max(topK, ragConfig.finalContextChunkCount)).map((row) => ({
    ...row,
    query_class: route.queryClass,
    source_diversity_group: row.source_diversity_group || row.source_uri
  }));
}

function buildCodeDenseCandidates(rows, queryVector, topK, providerModelId = '') {
  return rows
    .map((row, index) => {
      const normalized = normalizeCodeJsonRow(row, `code:${index}`);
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
  const qTerms = tokenizeQuery(query);
  const qRaw = String(query || '').trim().toLowerCase();
  return rows
    .map((row, index) => {
      const item = normalizeCodeJsonRow(row, `code:${index}`);
      let score = 0;
      for (const term of qTerms) {
        if (item.path.toLowerCase().includes(term)) score += 2.4;
        if (item.repo_rel_path.toLowerCase().includes(term)) score += 2.6;
        if (item.symbols.toLowerCase().includes(term)) score += 6.5;
        if (item.snippet.toLowerCase().includes(term)) score += 1.3;
      }
      if (qRaw.length >= 3) {
        const qTri = trigramSet(qRaw);
        const srcTri = trigramSet(`${item.path}\n${item.repo_rel_path}\n${item.symbols}`);
        let common = 0;
        for (const tri of qTri) {
          if (srcTri.has(tri)) common += 1;
        }
        score += common * 0.05;
      }
      return {
        ...item,
        raw_score: score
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
  let sparseRows = queryCodeHits(dataRoot, codeKbId, q, counts.sparse);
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
  if (shouldUseExpansion(route, confidence, ragConfig)) {
    const expansions = await expandQuery(q, route, ragConfig);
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
    query: q,
    candidates: fused.map((row) => ({
      ...row,
      source_diversity_group: String(row.repo_rel_path || row.path || ''),
      text: row.snippet
    })),
    ragConfig,
    upstreamConfig: options.upstreamConfig
  });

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
    source_diversity_group: row.source_diversity_group,
    query_class: route.queryClass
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
