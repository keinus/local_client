const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const WIKI_VECTOR_DIMS = 64;
const WIKI_VECTOR_MODEL_ID = 'local-lexical-wiki-vector-v1';
const WIKI_VECTOR_SEARCH_CACHE_TTL_MS = 60 * 1000;
const WIKI_VECTOR_SEARCH_CACHE_MAX = 64;

let cachedLanceModuleResult: any = null;
const vectorDbCache = new Map();
const vectorTableCache = new Map();
const vectorSearchCache = new Map();

function escapeSqlString(value) {
  return String(value || '').replace(/'/g, "''");
}

function wikiVectorDir(dataRoot) {
  return path.join(String(dataRoot || ''), 'lancedb', 'wiki_vectors');
}

function tryLoadLanceModule() {
  if (cachedLanceModuleResult) return cachedLanceModuleResult;
  const candidates = ['@lancedb/lancedb', 'vectordb'];
  const errors = [];
  for (const name of candidates) {
    try {
      // eslint-disable-next-line import/no-dynamic-require, global-require
      const mod = require(name);
      const connect = mod?.connect || mod?.default?.connect;
      if (typeof connect === 'function') {
        cachedLanceModuleResult = { loaded: { name, connect }, errors };
        return cachedLanceModuleResult;
      }
      errors.push(`${name}: connect export missing`);
    } catch (err) {
      errors.push(`${name}: ${err && err.message ? err.message : String(err)}`);
    }
  }
  cachedLanceModuleResult = { loaded: null, errors };
  return cachedLanceModuleResult;
}

function getWikiVectorSupportStatus() {
  const result = tryLoadLanceModule();
  return result.loaded
    ? { ok: true, loadedName: result.loaded.name, errors: [] }
    : { ok: false, loadedName: null, errors: result.errors };
}

function buildWikiVectorText(doc) {
  return [
    doc?.title,
    doc?.summary,
    doc?.tags_text,
    String(doc?.body_text || doc?.body_markdown || '').slice(0, 12000)
  ].map((value) => String(value || '').trim()).filter(Boolean).join('\n\n');
}

function wikiVectorHash(doc) {
  return crypto.createHash('sha256').update(`${WIKI_VECTOR_MODEL_ID}\n${buildWikiVectorText(doc)}`).digest('hex');
}

function hashToken(token) {
  const digest = crypto.createHash('sha256').update(String(token || '')).digest();
  return digest.readUInt32BE(0);
}

function lexicalVector(text, dims = WIKI_VECTOR_DIMS) {
  const vector = Array.from({ length: dims }, () => 0);
  const tokens = String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9가-힣_./-]+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .slice(0, 2000);
  for (const token of tokens) {
    const h = hashToken(token);
    const index = h % dims;
    vector[index] += (h & 1) ? 1 : -1;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => value / norm);
}

async function openWikiVectorDb(dataRoot) {
  const result = tryLoadLanceModule();
  if (!result.loaded) {
    const detail = result.errors.slice(0, 3).join(' | ');
    throw new Error(detail ? `wiki_lancedb_unavailable:${detail}` : 'wiki_lancedb_unavailable');
  }
  const dir = wikiVectorDir(dataRoot);
  fs.mkdirSync(dir, { recursive: true });
  const cached = vectorDbCache.get(dir);
  if (cached) return cached;
  const connectionPromise = result.loaded.connect(dir).catch((err) => {
    vectorDbCache.delete(dir);
    throw err;
  });
  vectorDbCache.set(dir, connectionPromise);
  return connectionPromise;
}

async function getOrCreateWikiTable(db) {
  const names = (await db.tableNames()) || [];
  if (names.includes('wiki_docs')) {
    return db.openTable('wiki_docs');
  }
  const seed = [{
    doc_id: '__seed__',
    path: '__seed__',
    layer: 'system',
    type: 'seed',
    output_format: 'markdown',
    title: '',
    summary: '',
    text: '',
    content_hash: '',
    vector_hash: '',
    updated_at: '',
    vector: lexicalVector('__seed__')
  }];
  const table = await db.createTable('wiki_docs', seed);
  if (typeof table.delete === 'function') {
    await table.delete("doc_id = '__seed__'");
  }
  return table;
}

async function openWikiVectorTable(dataRoot) {
  const dir = wikiVectorDir(dataRoot);
  const cached = vectorTableCache.get(dir);
  if (cached) return cached;
  const tablePromise = (async () => {
    const db = await openWikiVectorDb(dataRoot);
    return getOrCreateWikiTable(db);
  })().catch((err) => {
    vectorTableCache.delete(dir);
    throw err;
  });
  vectorTableCache.set(dir, tablePromise);
  return tablePromise;
}

function wikiVectorSearchCacheKey(dataRoot, query, limit, cacheVersion = '') {
  return [
    wikiVectorDir(dataRoot),
    String(cacheVersion || ''),
    Math.max(1, Math.min(100, Number(limit || 20))),
    String(query || '').trim()
  ].join('\n');
}

function cloneVectorRows(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({ ...row }));
}

function getCachedWikiVectorSearch(key) {
  const cached = vectorSearchCache.get(key);
  if (!cached) return null;
  if (Date.now() - Number(cached.createdAt || 0) > WIKI_VECTOR_SEARCH_CACHE_TTL_MS) {
    vectorSearchCache.delete(key);
    return null;
  }
  return cloneVectorRows(cached.rows);
}

function setCachedWikiVectorSearch(key, rows) {
  vectorSearchCache.set(key, {
    createdAt: Date.now(),
    rows: cloneVectorRows(rows)
  });
  while (vectorSearchCache.size > WIKI_VECTOR_SEARCH_CACHE_MAX) {
    const firstKey = vectorSearchCache.keys().next().value;
    if (!firstKey) break;
    vectorSearchCache.delete(firstKey);
  }
}

function clearWikiVectorSearchCache(dataRoot) {
  const prefix = `${wikiVectorDir(dataRoot)}\n`;
  for (const key of Array.from(vectorSearchCache.keys())) {
    if (String(key).startsWith(prefix)) vectorSearchCache.delete(key);
  }
}

function rowForDoc(doc) {
  const text = buildWikiVectorText(doc);
  return {
    doc_id: String(doc.id || ''),
    path: String(doc.path || ''),
    layer: String(doc.layer || ''),
    type: String(doc.type || ''),
    output_format: String(doc.output_format || 'markdown'),
    title: String(doc.title || ''),
    summary: String(doc.summary || ''),
    text,
    content_hash: String(doc.content_hash || ''),
    vector_hash: wikiVectorHash(doc),
    updated_at: String(doc.updated_at || ''),
    vector: lexicalVector(text)
  };
}

async function upsertWikiVectorDoc(dataRoot, doc) {
  const table = await openWikiVectorTable(dataRoot);
  const row = rowForDoc(doc);
  if (typeof table.delete === 'function') {
    await table.delete(`doc_id = '${escapeSqlString(row.doc_id)}'`);
  }
  if (typeof table.add !== 'function') {
    throw new Error('wiki_lancedb_add_unavailable');
  }
  await table.add([row]);
  clearWikiVectorSearchCache(dataRoot);
  return { ok: true, doc_id: row.doc_id, vector_hash: row.vector_hash };
}

async function deleteWikiVectorDoc(dataRoot, docId) {
  const table = await openWikiVectorTable(dataRoot);
  if (typeof table.delete !== 'function') {
    throw new Error('wiki_lancedb_delete_unavailable');
  }
  await table.delete(`doc_id = '${escapeSqlString(docId)}'`);
  clearWikiVectorSearchCache(dataRoot);
  return { ok: true, doc_id: String(docId || '') };
}

async function searchWikiVectorDocs(dataRoot, query, options: any = {}) {
  const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
  const cacheKey = wikiVectorSearchCacheKey(dataRoot, query, limit, options.cacheVersion);
  const cachedRows = getCachedWikiVectorSearch(cacheKey);
  if (cachedRows) return cachedRows;
  const table = await openWikiVectorTable(dataRoot);
  if (typeof table.search !== 'function') {
    throw new Error('wiki_lancedb_search_unavailable');
  }
  const vector = lexicalVector(query);
  const rows = await table.search(vector).limit(limit).toArray();
  const out = rows
    .filter((row) => String(row?.doc_id || '') !== '__seed__')
    .map((row, index) => ({
      doc_id: String(row.doc_id || ''),
      path: String(row.path || ''),
      layer: String(row.layer || ''),
      type: String(row.type || ''),
      title: String(row.title || ''),
      summary: String(row.summary || ''),
      vector_hash: String(row.vector_hash || ''),
      score: Number.isFinite(Number(row._distance)) ? Number(row._distance) : index
    }));
  setCachedWikiVectorSearch(cacheKey, out);
  return cloneVectorRows(out);
}

module.exports = {
  WIKI_VECTOR_DIMS,
  WIKI_VECTOR_MODEL_ID,
  wikiVectorDir,
  getWikiVectorSupportStatus,
  buildWikiVectorText,
  wikiVectorHash,
  lexicalVector,
  upsertWikiVectorDoc,
  deleteWikiVectorDoc,
  searchWikiVectorDocs
};
