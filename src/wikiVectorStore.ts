const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const WIKI_VECTOR_SCHEMA_VERSION = 'wiki-embedding-v1';
const WIKI_VECTOR_TEXT_VERSION = 'title-summary-tags-body12000-v1';
const WIKI_VECTOR_DISTANCE_TYPE = 'cosine';
const WIKI_VECTOR_SEARCH_CACHE_TTL_MS = 60 * 1000;
const WIKI_VECTOR_SEARCH_CACHE_MAX = 64;
const DEFAULT_EMBEDDING_TIMEOUT_MS = 60000;
const SUPPORTED_EMBEDDING_PROVIDERS = new Set(['disabled', 'openai_compatible']);

let cachedLanceModuleResult: any = null;
const vectorDbCache = new Map();
const vectorTableCache = new Map();
const vectorSearchCache = new Map();

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function escapeSqlString(value) {
  return String(value || '').replace(/'/g, "''");
}

function wikiVectorDir(dataRoot) {
  return path.join(String(dataRoot || ''), 'lancedb', 'wiki_vectors');
}

function normalizeEmbeddingProvider(value) {
  const clean = String(value || '').trim().toLowerCase().replace(/-/g, '_');
  if (!clean || clean === 'off' || clean === 'none') return 'disabled';
  if (clean === 'openai' || clean === 'openai_compatible') return 'openai_compatible';
  return clean;
}

function normalizeWikiEmbeddingConfig(config: any = {}) {
  const root = asObject(config);
  const wiki = Object.prototype.hasOwnProperty.call(root, 'wiki') ? asObject(root.wiki) : root;
  const nested = asObject(wiki.embedding);
  const upstream = asObject(root.upstream);
  const semanticSearchEnabled = wiki.semanticSearchEnabled !== false;
  const provider = semanticSearchEnabled
    ? normalizeEmbeddingProvider(wiki.embeddingProvider ?? wiki.provider ?? nested.provider ?? 'disabled')
    : 'disabled';
  const dimensions = Math.max(0, Math.floor(Number(wiki.embeddingDimensions ?? wiki.dimensions ?? nested.dimensions ?? 0) || 0));
  const timeoutMs = Math.max(1000, Math.min(10 * 60 * 1000, Number(wiki.embeddingTimeoutMs ?? wiki.timeoutMs ?? nested.timeoutMs ?? DEFAULT_EMBEDDING_TIMEOUT_MS) || DEFAULT_EMBEDDING_TIMEOUT_MS));
  return {
    semanticSearchEnabled,
    provider,
    model: String(wiki.embeddingModel ?? wiki.model ?? nested.model ?? '').trim(),
    dimensions,
    baseUrl: String(wiki.embeddingBaseUrl ?? wiki.baseUrl ?? nested.baseUrl ?? upstream.baseUrl ?? process.env.UPSTREAM_BASE_URL ?? '').trim(),
    tokenEnv: String(wiki.embeddingTokenEnv ?? wiki.tokenEnv ?? nested.tokenEnv ?? 'UPSTREAM_BEARER_TOKEN').trim(),
    timeoutMs
  };
}

function getWikiEmbeddingRuntimeStatus(config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const base = {
    provider: cfg.provider,
    model: cfg.model,
    dimensions: cfg.dimensions,
    baseUrlConfigured: Boolean(cfg.baseUrl),
    tokenEnv: cfg.tokenEnv
  };
  if (!cfg.semanticSearchEnabled || cfg.provider === 'disabled') {
    return { ...base, enabled: false, reason: 'embedding_disabled', errors: [] };
  }
  if (!SUPPORTED_EMBEDDING_PROVIDERS.has(cfg.provider)) {
    return { ...base, enabled: false, reason: 'embedding_provider_unsupported', errors: [`unsupported embedding provider: ${cfg.provider}`] };
  }
  const errors = [];
  if (!cfg.model) errors.push('wiki.embeddingModel is required');
  if (!Number.isInteger(cfg.dimensions) || cfg.dimensions <= 0) errors.push('wiki.embeddingDimensions must be a positive integer');
  if (cfg.provider === 'openai_compatible' && !cfg.baseUrl) errors.push('wiki.embeddingBaseUrl is required');
  return errors.length
    ? { ...base, enabled: false, reason: 'embedding_config_incomplete', errors }
    : { ...base, enabled: true, reason: '', errors: [] };
}

function isWikiEmbeddingEnabled(config: any = {}) {
  return getWikiEmbeddingRuntimeStatus(config).enabled === true;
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

function getWikiVectorSupportStatus(config: any = {}) {
  const lance = tryLoadLanceModule();
  const embedding = getWikiEmbeddingRuntimeStatus(config);
  const lanceErrors = lance.loaded ? [] : lance.errors;
  return {
    ok: Boolean(lance.loaded && embedding.enabled),
    lanceOk: Boolean(lance.loaded),
    loadedName: lance.loaded?.name || null,
    embeddingEnabled: embedding.enabled,
    embeddingProvider: embedding.provider,
    embeddingModel: embedding.model,
    embeddingDimensions: embedding.dimensions,
    tableName: embedding.enabled ? wikiVectorTableName(config) : '',
    reason: embedding.enabled ? (lance.loaded ? '' : 'lancedb_unavailable') : embedding.reason,
    errors: [...(embedding.errors || []), ...lanceErrors]
  };
}

function buildWikiVectorText(doc) {
  return [
    doc?.title,
    doc?.summary,
    doc?.tags_text,
    String(doc?.body_text || doc?.body_markdown || '').slice(0, 12000)
  ].map((value) => String(value || '').trim()).filter(Boolean).join('\n\n');
}

function wikiEmbeddingFingerprint(config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  return JSON.stringify({
    schema: WIKI_VECTOR_SCHEMA_VERSION,
    text: WIKI_VECTOR_TEXT_VERSION,
    provider: cfg.provider,
    model: cfg.model,
    dimensions: cfg.dimensions,
    normalized: true
  });
}

function wikiVectorTableName(config: any = {}) {
  const suffix = crypto.createHash('sha256').update(wikiEmbeddingFingerprint(config)).digest('hex').slice(0, 16);
  return `wiki_docs_${suffix}`;
}

function wikiVectorHash(doc, config: any = {}) {
  return crypto
    .createHash('sha256')
    .update(`${wikiEmbeddingFingerprint(config)}\n${buildWikiVectorText(doc)}`)
    .digest('hex');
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

async function openWikiVectorTable(dataRoot, config: any = {}, createRows: any = null) {
  const dir = wikiVectorDir(dataRoot);
  const tableName = wikiVectorTableName(config);
  const cacheKey = `${dir}\n${tableName}`;
  const cached = vectorTableCache.get(cacheKey);
  if (cached) return cached;
  const tablePromise = (async () => {
    const db = await openWikiVectorDb(dataRoot);
    const names = (await db.tableNames()) || [];
    if (names.includes(tableName)) return db.openTable(tableName);
    if (!Array.isArray(createRows) || createRows.length === 0) return null;
    try {
      return await db.createTable(tableName, createRows);
    } catch (err) {
      const refreshed = (await db.tableNames()) || [];
      if (refreshed.includes(tableName)) return db.openTable(tableName);
      throw err;
    }
  })().then((table) => {
    if (!table) vectorTableCache.delete(cacheKey);
    return table;
  }).catch((err) => {
    vectorTableCache.delete(cacheKey);
    throw err;
  });
  vectorTableCache.set(cacheKey, tablePromise);
  return tablePromise;
}

function wikiVectorSearchCacheKey(dataRoot, query, limit, cacheVersion = '', config: any = {}) {
  return [
    wikiVectorDir(dataRoot),
    wikiVectorTableName(config),
    WIKI_VECTOR_DISTANCE_TYPE,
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

function normalizeEmbeddingVector(raw, expectedDimensions) {
  const vector = Array.isArray(raw) || ArrayBuffer.isView(raw) ? Array.from(raw as any) : [];
  if (!vector.length) throw new Error('embedding_empty_vector');
  if (expectedDimensions > 0 && vector.length !== expectedDimensions) {
    throw new Error(`embedding_dimension_mismatch:${expectedDimensions}:${vector.length}`);
  }
  const floats = vector.map((value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error('embedding_non_finite_value');
    return n;
  });
  const norm = Math.sqrt(floats.reduce((sum, value) => sum + value * value, 0)) || 1;
  return floats.map((value) => value / norm);
}

function normalizeEmbeddingResponse(payload, count, expectedDimensions) {
  if (Array.isArray(payload?.data)) {
    const sorted = [...payload.data].sort((a, b) => Number(a?.index || 0) - Number(b?.index || 0));
    const vectors = sorted.map((item) => normalizeEmbeddingVector(item?.embedding, expectedDimensions));
    if (vectors.length !== count) throw new Error(`embedding_count_mismatch:${count}:${vectors.length}`);
    return vectors;
  }
  if (Array.isArray(payload?.embeddings)) {
    const vectors = payload.embeddings.map((item) => normalizeEmbeddingVector(item, expectedDimensions));
    if (vectors.length !== count) throw new Error(`embedding_count_mismatch:${count}:${vectors.length}`);
    return vectors;
  }
  if (Array.isArray(payload?.embedding) && count === 1) {
    return [normalizeEmbeddingVector(payload.embedding, expectedDimensions)];
  }
  throw new Error('embedding_response_invalid');
}

function embeddingToken(config) {
  const tokenEnv = String(config.tokenEnv || '').trim();
  return tokenEnv ? String(process.env[tokenEnv] || '').trim() : '';
}

function appendUrlPath(url, suffix) {
  const next = new URL(url.toString());
  next.pathname = `${next.pathname.replace(/\/+$/g, '')}/${String(suffix || '').replace(/^\/+/g, '')}`;
  return next.toString();
}

function openAiEmbeddingUrls(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) return [];
  const base = new URL(raw);
  const lowerPath = base.pathname.replace(/\/+$/g, '').toLowerCase();
  if (lowerPath.endsWith('/embeddings')) return [base.toString()];
  if (lowerPath.endsWith('/api/v1') || lowerPath.endsWith('/v1')) return [appendUrlPath(base, 'embeddings')];
  if (lowerPath.endsWith('/api')) return [appendUrlPath(base, 'embeddings'), appendUrlPath(base, 'v1/embeddings')];
  return [
    appendUrlPath(base, 'api/v1/embeddings'),
    appendUrlPath(base, 'v1/embeddings'),
    appendUrlPath(base, 'api/embeddings')
  ];
}

async function postOpenAiEmbedding(url, texts, config) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  const headers: any = { 'Content-Type': 'application/json' };
  const token = embeddingToken(config);
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        input: texts,
        encoding_format: 'float'
      }),
      signal: controller.signal
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`embedding_http_${response.status}:${text.slice(0, 300)}`);
    }
    let payload: any;
    try {
      payload = JSON.parse(text || '{}');
    } catch {
      throw new Error('embedding_response_not_json');
    }
    return normalizeEmbeddingResponse(payload, texts.length, config.dimensions);
  } finally {
    clearTimeout(timer);
  }
}

async function embedOpenAiCompatible(texts, config) {
  const urls = openAiEmbeddingUrls(config.baseUrl);
  let lastError: any = null;
  for (const url of urls) {
    try {
      return await postOpenAiEmbedding(url, texts, config);
    } catch (err) {
      lastError = err;
      const message = String(err?.message || err || '');
      if (!message.includes('embedding_http_404')) break;
    }
  }
  throw lastError || new Error('embedding_request_failed');
}

async function embedTexts(texts, config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const status = getWikiEmbeddingRuntimeStatus(cfg);
  if (!status.enabled) {
    throw new Error(`${status.reason}:${(status.errors || []).join(' | ')}`);
  }
  const cleanTexts = (Array.isArray(texts) ? texts : [texts]).map((text) => String(text || ''));
  if (cfg.provider === 'openai_compatible') {
    return embedOpenAiCompatible(cleanTexts, cfg);
  }
  throw new Error(`embedding_provider_unsupported:${cfg.provider}`);
}

async function rowForDoc(doc, config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const text = buildWikiVectorText(doc);
  const [vector] = await embedTexts([text], cfg);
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
    vector_hash: wikiVectorHash(doc, cfg),
    embedding_provider: cfg.provider,
    embedding_model: cfg.model,
    embedding_dimensions: cfg.dimensions,
    updated_at: String(doc.updated_at || ''),
    vector
  };
}

async function upsertWikiVectorDoc(dataRoot, doc, config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  const row = await rowForDoc(doc, cfg);
  const existingTable = await openWikiVectorTable(dataRoot, cfg, null);
  if (!existingTable) {
    await openWikiVectorTable(dataRoot, cfg, [row]);
    clearWikiVectorSearchCache(dataRoot);
    return { ok: true, doc_id: row.doc_id, vector_hash: row.vector_hash };
  }
  if (typeof existingTable.delete === 'function') {
    await existingTable.delete(`doc_id = '${escapeSqlString(row.doc_id)}'`);
  }
  if (typeof existingTable.add !== 'function') {
    throw new Error('wiki_lancedb_add_unavailable');
  }
  await existingTable.add([row]);
  clearWikiVectorSearchCache(dataRoot);
  return { ok: true, doc_id: row.doc_id, vector_hash: row.vector_hash };
}

async function deleteWikiVectorDoc(dataRoot, docId, config: any = {}) {
  const cfg = normalizeWikiEmbeddingConfig(config);
  if (!isWikiEmbeddingEnabled(cfg)) {
    clearWikiVectorSearchCache(dataRoot);
    return { ok: true, skipped: true, doc_id: String(docId || '') };
  }
  const table = await openWikiVectorTable(dataRoot, cfg, null);
  if (!table) {
    clearWikiVectorSearchCache(dataRoot);
    return { ok: true, doc_id: String(docId || '') };
  }
  if (typeof table.delete !== 'function') {
    throw new Error('wiki_lancedb_delete_unavailable');
  }
  await table.delete(`doc_id = '${escapeSqlString(docId)}'`);
  clearWikiVectorSearchCache(dataRoot);
  return { ok: true, doc_id: String(docId || '') };
}

async function searchWikiVectorDocs(dataRoot, query, options: any = {}) {
  const config = options.embeddingConfig || options.config || options.wikiConfig || options;
  if (!isWikiEmbeddingEnabled(config)) return [];
  const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
  const cacheKey = wikiVectorSearchCacheKey(dataRoot, query, limit, options.cacheVersion, config);
  const cachedRows = getCachedWikiVectorSearch(cacheKey);
  if (cachedRows) return cachedRows;
  const table = await openWikiVectorTable(dataRoot, config, null);
  if (!table) return [];
  if (typeof table.search !== 'function') {
    throw new Error('wiki_lancedb_search_unavailable');
  }
  const [vector] = await embedTexts([query], config);
  const vectorQuery = table.search(vector);
  const metricQuery = typeof vectorQuery.distanceType === 'function'
    ? vectorQuery.distanceType(WIKI_VECTOR_DISTANCE_TYPE)
    : vectorQuery;
  const rows = await metricQuery.limit(limit).toArray();
  const out = rows.map((row, index) => ({
    doc_id: String(row.doc_id || ''),
    path: String(row.path || ''),
    layer: String(row.layer || ''),
    type: String(row.type || ''),
    title: String(row.title || ''),
    summary: String(row.summary || ''),
    vector_hash: String(row.vector_hash || ''),
    metric: WIKI_VECTOR_DISTANCE_TYPE,
    distance: Number.isFinite(Number(row._distance)) ? Number(row._distance) : index,
    score: Number.isFinite(Number(row._distance)) ? Number(row._distance) : index
  }));
  setCachedWikiVectorSearch(cacheKey, out);
  return cloneVectorRows(out);
}

module.exports = {
  WIKI_VECTOR_SCHEMA_VERSION,
  WIKI_VECTOR_TEXT_VERSION,
  WIKI_VECTOR_DISTANCE_TYPE,
  wikiVectorDir,
  wikiVectorTableName,
  getWikiVectorSupportStatus,
  getWikiEmbeddingRuntimeStatus,
  isWikiEmbeddingEnabled,
  normalizeWikiEmbeddingConfig,
  buildWikiVectorText,
  wikiEmbeddingFingerprint,
  wikiVectorHash,
  upsertWikiVectorDoc,
  deleteWikiVectorDoc,
  searchWikiVectorDocs
};
