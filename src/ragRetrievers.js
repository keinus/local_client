const fs = require('node:fs');
const path = require('node:path');
const { queryCodeHits } = require('./codeKbStore');
const { embedQuery, cosineSimilarity } = require('./embedder');
const { queryDenseDocHits, querySparseDocHits } = require('./docKbStore');
const { normalizeError } = require('./errors');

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

function ensureKbSeed(dataRoot, kbId = 'default', codeKbId = 'default') {
  const docDir = path.join(dataRoot, 'doc_kb', kbId);
  const codeDir = path.join(dataRoot, 'code_kb', codeKbId);
  fs.mkdirSync(docDir, { recursive: true });
  fs.mkdirSync(codeDir, { recursive: true });

  const docPath = docChunksPath(dataRoot, kbId);
  const docParents = docParentsPath(dataRoot, kbId);
  const codePath = path.join(codeDir, 'chunks.json');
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
  const filePath = path.join(dataRoot, 'code_kb', codeKbId, 'chunks.json');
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
  writeJsonArrayAtomic(path.join(dir, 'chunks.json'), []);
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
    body_text: String(row?.body_text || row?.text || ''),
    contextual_text: String(row?.contextual_text || row?.text || row?.body_text || ''),
    excerpt: String(row?.excerpt || ''),
    prev_chunk_id: row?.prev_chunk_id == null ? null : String(row.prev_chunk_id),
    next_chunk_id: row?.next_chunk_id == null ? null : String(row.next_chunk_id),
    vector: Array.isArray(row?.vector) ? row.vector : null
  };
}

function classifyDocQuery(query) {
  const text = String(query || '').trim();
  if (!text) return 'semantic';
  const terms = text.split(/\s+/).filter(Boolean);
  const hasSpecial = /[./_:#()[\]"'`-]/.test(text);
  if (hasSpecial) return 'keyword';
  if (terms.length <= 4 && text.length <= 40) return 'keyword';
  return 'semantic';
}

function dynamicDocWeights(query) {
  const style = classifyDocQuery(query);
  if (style === 'keyword') {
    return { dense: 0.85, sparse: 1.25, style };
  }
  return { dense: 1.15, sparse: 0.95, style };
}

function rrfFuseLists(denseRows, sparseRows, weights, topK) {
  const fused = new Map();
  const rrfK = 60;

  denseRows.forEach((row, index) => {
    const key = String(row.chunk_id || '');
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
    const key = String(row.chunk_id || '');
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
    .sort((a, b) => b.score - a.score || a.chunk_id.localeCompare(b.chunk_id))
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

  if (parent) {
    return {
      source_uri: String(parent.source_uri || child.source_uri || ''),
      title: String(parent.title || child.title || ''),
      section_path: String(parent.section_path || child.section_path || ''),
      text: String(parent.contextual_text || parent.body_text || child.contextual_text || child.body_text || ''),
      excerpt: String(child.excerpt || parent.excerpt || ''),
      matched_chunk_ids: [String(child.chunk_id || '')],
      parent_id: String(parent.parent_id || child.parent_id || ''),
      score: Number(candidate.score || 0),
      dense_rank: candidate.dense_rank,
      sparse_rank: candidate.sparse_rank,
      dense_score: candidate.dense_score,
      sparse_score: candidate.sparse_score
    };
  }

  const chain = [];
  const prev = child.prev_chunk_id ? childById.get(String(child.prev_chunk_id)) : null;
  const next = child.next_chunk_id ? childById.get(String(child.next_chunk_id)) : null;
  if (prev) chain.push(prev);
  chain.push(child);
  if (next) chain.push(next);

  const text = chain
    .map((row) => String(row.contextual_text || row.body_text || row.text || ''))
    .filter(Boolean)
    .join('\n\n');

  return {
    source_uri: String(child.source_uri || ''),
    title: String(child.title || ''),
    section_path: String(child.section_path || ''),
    text,
    excerpt: String(child.excerpt || ''),
    matched_chunk_ids: chain.map((row) => String(row.chunk_id || '')).filter(Boolean),
    parent_id: String(child.parent_id || ''),
    score: Number(candidate.score || 0),
    dense_rank: candidate.dense_rank,
    sparse_rank: candidate.sparse_rank,
    dense_score: candidate.dense_score,
    sparse_score: candidate.sparse_score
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
    prev.excerpts = mergeDocExcerpts([...(prev.excerpts || []), row.excerpt]);
    prev.matched_chunk_ids = [...new Set([...(prev.matched_chunk_ids || []), ...(row.matched_chunk_ids || [])])];
    if (!prev.text && row.text) prev.text = row.text;
  }

  return [...grouped.values()]
    .sort(
      (a, b) =>
        Number(b.score || 0) - Number(a.score || 0) ||
        String(a.source_uri || '').localeCompare(String(b.source_uri || '')) ||
        String(a.section_path || '').localeCompare(String(b.section_path || ''))
    )
    .slice(0, topK)
    .map((row) => ({
      source_uri: row.source_uri,
      title: row.title,
      section_path: row.section_path,
      text: row.text,
      excerpt: String((row.excerpts || [])[0] || row.excerpt || ''),
      matched_chunk_ids: row.matched_chunk_ids,
      score: Number(row.score || 0)
    }));
}

function buildDocFallbackDense(rows, queryVector, topK) {
  return rows
    .map((row, index) => {
      const normalized = normalizeDocJsonRow(row, `row:${index}`);
      const vecScore = normalized.vector ? cosineSimilarity(queryVector, normalized.vector) : 0;
      return {
        ...normalized,
        raw_score: vecScore
      };
    })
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
      const bodyScore = scoreText(normalized.body_text || normalized.contextual_text, query) * 1;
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
        contextual_text: String(row?.contextual_text || row?.body_text || row?.text || ''),
        body_text: String(row?.body_text || row?.text || '')
      }
    ])
  );

  const denseTopK = Math.max(20, Math.min(50, Number(topK || 8) * 4));
  const sparseTopK = Math.max(20, Math.min(50, Number(topK || 8) * 4));
  const qv = embedQuery(q);
  const weights = dynamicDocWeights(q);

  let denseRows = await queryDenseDocHits(dataRoot, kbId, qv, denseTopK, options);
  if (!Array.isArray(denseRows) || denseRows.length === 0) {
    denseRows = buildDocFallbackDense(childRows, qv, denseTopK);
  }

  let sparseRows = querySparseDocHits(dataRoot, kbId, q, sparseTopK, options);
  if (!Array.isArray(sparseRows) || sparseRows.length === 0) {
    sparseRows = buildDocFallbackSparse(childRows, q, sparseTopK);
  }

  const fusedChildren = rrfFuseLists(denseRows, sparseRows, weights, Math.max(topK * 3, topK));
  const expanded = fusedChildren.map((row) => expandDocHit(row, childById, parentById));
  return collapseExpandedDocHits(expanded, topK);
}

function getCodeHits(dataRoot, codeKbId, query, topK) {
  const sqliteRows = queryCodeHits(dataRoot, codeKbId, query, topK);
  if (Array.isArray(sqliteRows) && sqliteRows.length > 0) {
    return sqliteRows;
  }

  const filePath = path.join(dataRoot, 'code_kb', codeKbId, 'chunks.json');
  const rows = loadJsonArray(filePath);
  const mapped = rows.map((row, idx) => {
    const pathText = String(row.path || '');
    const symbolsText = String(row.symbols || '');
    const snippetText = String(row.snippet || '');
    const body = `${pathText}\n${symbolsText}\n${snippetText}`;
    return {
      idx,
      path: pathText,
      start_line: Number(row.start_line || 1),
      end_line: Number(row.end_line || 1),
      language: String(row.language || 'text'),
      snippet: snippetText,
      symbols: symbolsText,
      body
    };
  });

  const qTerms = tokenizeQuery(query);
  const qRaw = String(query || '').trim().toLowerCase();

  const keywordRanked = mapped
    .map((item) => {
      let score = 0;
      for (const term of qTerms) {
        if (item.path.toLowerCase().includes(term)) score += 2.0;
        if (item.symbols.toLowerCase().includes(term)) score += 6.0;
        if (item.snippet.toLowerCase().includes(term)) score += 1.0;
      }
      return { item, score };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 50);

  let trigramRanked = [];
  if (qRaw.length >= 3) {
    const qTri = trigramSet(qRaw);
    trigramRanked = mapped
      .map((item) => {
        const srcTri = trigramSet(`${item.path}\n${item.symbols}`);
        let common = 0;
        for (const tri of qTri) {
          if (srcTri.has(tri)) common += 1;
        }
        return { item, score: common };
      })
      .filter((row) => row.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 50);
  }

  const rrfK = 60;
  const wKw = 1.0;
  const wTri = 0.7;
  const combined = new Map();

  keywordRanked.forEach((row, index) => {
    const prev = combined.get(row.item.idx) || 0;
    combined.set(row.item.idx, prev + wKw / (rrfK + index + 1));
  });
  trigramRanked.forEach((row, index) => {
    const prev = combined.get(row.item.idx) || 0;
    combined.set(row.item.idx, prev + wTri / (rrfK + index + 1));
  });

  return [...combined.entries()]
    .map(([idx, score]) => ({ item: mapped[idx], score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((row) => ({
      path: row.item.path,
      start_line: row.item.start_line,
      end_line: row.item.end_line,
      language: row.item.language,
      snippet: row.item.snippet,
      score: row.score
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
    const filePath =
      kind === 'doc' ? docChunksPath(path.dirname(root), kbId) : path.join(root, kbId, 'chunks.json');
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

function getCodeHitsResult(dataRoot, codeKbId, query, topK) {
  try {
    return { ok: true, value: getCodeHits(dataRoot, codeKbId, query, topK) };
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
