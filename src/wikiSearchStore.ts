const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { MAX_PAGINATED_RAG_DOCS } = require('./ragOptions');
const { prepareWikiLexicalQuery } = require('./wikiSearchQuery');
const { createQueryEmbeddingCache } = require('./queryEmbeddingCache');
const {
  embedTexts,
  normalizeWikiEmbeddingConfig,
  isWikiEmbeddingEnabled
} = require('./wikiVectorStore');
const {
  groupWikiChunkCandidatesByDoc,
  mergeWikiDocumentCandidates,
  rankWikiCandidatesByWeightedRrf,
  selectWikiCandidatesVectorFirst
} = require('./wikiSearchFusion');

const WIKI_SEARCH_SCHEMA_VERSION = 2;
const WIKI_SEARCH_META_TABLE = 'wiki_search_meta_v2';
const WIKI_SEARCH_MANIFEST_CACHE_TTL_MS = 5000;
const WIKI_SEARCH_VECTOR_INDEX_MIN_ROWS = 4096;
const WIKI_EMBEDDING_CACHE_SCHEMA_VERSION = 1;
const WIKI_SEARCH_RESULT_COLUMNS = [
  'chunk_id', 'doc_id', 'revision', 'chunk_index', 'heading',
  'char_start', 'char_end', 'start_line', 'end_line',
  'title', 'path', 'summary', 'tags', 'tags_text', 'layer',
  'doc_type', 'status', 'freshness_status', 'source_kind', 'content_hash'
];
const WIKI_SEARCH_CHUNK_BODY_COLUMNS = [
  'chunk_id', 'doc_id', 'revision', 'chunk_index', 'heading', 'chunk_text',
  'char_start', 'char_end', 'start_line', 'end_line'
];

let cachedLanceModule: any = null;
const connectionCache = new Map();
const tableCache = new Map();
const manifestCache = new Map();
const queryEmbeddingCache = createQueryEmbeddingCache();

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function wikiConfig(config: any = {}) {
  return asObject(config.wiki || config);
}

function wikiSearchDir(dataRoot) {
  return path.join(String(dataRoot || ''), 'lancedb', 'wiki_vectors');
}

function wikiSearchDirKey(dataRoot) {
  return path.resolve(wikiSearchDir(dataRoot));
}

function loadLance() {
  if (cachedLanceModule) return cachedLanceModule;
  try {
    cachedLanceModule = { ok: true, module: require('@lancedb/lancedb'), error: '' };
  } catch (err) {
    cachedLanceModule = { ok: false, module: null, error: err?.message || String(err || '') };
  }
  return cachedLanceModule;
}

function searchIndexSupport() {
  const lance = loadLance();
  if (!lance.ok) return { ok: false, reason: 'lancedb_unavailable', errors: [lance.error].filter(Boolean) };
  const Index = lance.module?.Index;
  const missing = ['fts', 'btree', 'bitmap', 'labelList', 'ivfPq'].filter((name) => typeof Index?.[name] !== 'function');
  return {
    ok: missing.length === 0,
    reason: missing.length ? 'lancedb_index_api_missing' : '',
    errors: missing.map((name) => `Index.${name}_missing`),
    schemaVersion: WIKI_SEARCH_SCHEMA_VERSION,
    lanceOk: true
  };
}

function embeddingFingerprint(config: any = {}) {
  const cfg = wikiConfig(config);
  const { provider, model, dimensions, dtype } = normalizeWikiEmbeddingConfig(cfg);
  const source = JSON.stringify({
    provider,
    model: provider === 'disabled' ? '' : model,
    dimensions: dimensions || 384,
    dtype,
    chunkPolicyVersion: Math.max(1, Number(cfg.embeddingChunkPolicyVersion || 2))
  });
  return crypto.createHash('sha256').update(source).digest('hex').slice(0, 8);
}

function wikiSearchEmbeddingMatches(manifest, config: any = {}) {
  return manifest?.embedding_fingerprint === embeddingFingerprint(config);
}

function embeddingCacheTableName(config: any = {}) {
  return `wiki_embedding_cache_v${WIKI_EMBEDDING_CACHE_SCHEMA_VERSION}_${embeddingFingerprint(config)}`;
}

function normalizedEmbeddingCacheText(value) {
  return String(value || '').normalize('NFKC').replace(/\r\n?/g, '\n').trim();
}

function embeddingCacheKeyForText(value, config: any = {}) {
  const textHash = crypto.createHash('sha256').update(normalizedEmbeddingCacheText(value)).digest('hex');
  return {
    cacheKey: `${embeddingFingerprint(config)}:${textHash}`,
    textHash
  };
}

function embeddingCacheVectorValues(value) {
  if (Array.isArray(value) || ArrayBuffer.isView(value)) return Array.from(value as any, Number);
  if (value && typeof value.toArray === 'function') return Array.from(value.toArray(), Number);
  if (value && typeof value[Symbol.iterator] === 'function') return Array.from(value, Number);
  return [];
}

function wikiSearchTableNames(generation, config: any = {}) {
  const value = Math.max(1, Math.floor(Number(generation || 1)));
  const suffix = String(value).padStart(6, '0');
  return {
    generation: value,
    chunks: `wiki_search_chunks_v2_g${suffix}`,
    vectors: `wiki_search_vectors_v2_g${suffix}_${embeddingFingerprint(config)}`,
    edges: `wiki_search_edges_v2_g${suffix}`,
    heads: `wiki_search_heads_v2_g${suffix}`
  };
}

function validPhysicalTableName(value) {
  return /^wiki_search_(?:chunks|vectors|edges|heads)_v2_g\d{6}(?:_[a-f0-9]{8})?$/.test(String(value || ''));
}

async function openWikiSearchDb(dataRoot, options: any = {}) {
  const support = searchIndexSupport();
  if (!support.ok) throw new Error(`wiki_search_lancedb_unavailable:${support.errors.join('|')}`);
  const key = wikiSearchDirKey(dataRoot);
  if (connectionCache.has(key)) return connectionCache.get(key);
  if (options.create === true) fs.mkdirSync(key, { recursive: true });
  if (!fs.existsSync(key)) return null;
  const promise = support.lanceOk
    // Import/index workers commit through another connection/process. Cached
    // reader handles must observe those versions without restarting the app.
    ? loadLance().module.connect(key, {readConsistencyInterval:0}).catch((err) => {
        connectionCache.delete(key);
        throw err;
      })
    : null;
  connectionCache.set(key, promise);
  return promise;
}

function tableCacheKey(dataRoot, tableName) {
  return `${wikiSearchDirKey(dataRoot)}\n${String(tableName || '')}`;
}

async function openWikiSearchTable(dataRoot, tableName, options: any = {}) {
  const name = String(tableName || '').trim();
  if (!name) return null;
  const key = tableCacheKey(dataRoot, name);
  if (tableCache.has(key)) return tableCache.get(key);
  const promise = (async () => {
    const db = await openWikiSearchDb(dataRoot, { create: options.create === true });
    if (!db) return null;
    const names = await db.tableNames();
    if (names.includes(name)) return db.openTable(name);
    const rows = Array.isArray(options.createRows) ? options.createRows : [];
    if (!rows.length) return null;
    return db.createTable(name, rows);
  })().catch((err) => {
    tableCache.delete(key);
    throw err;
  });
  tableCache.set(key, promise);
  const table = await promise;
  if (!table) tableCache.delete(key);
  return table;
}

async function listIndices(table) {
  if (!table || typeof table.listIndices !== 'function') return [];
  return table.listIndices().catch(() => []);
}

function hasColumnIndex(indices, column) {
  return (Array.isArray(indices) ? indices : []).some((row) =>
    Array.isArray(row?.columns) && row.columns.map(String).includes(String(column || ''))
  );
}

async function ensureIndex(table, column, config) {
  const indices = await listIndices(table);
  if (hasColumnIndex(indices, column)) return { created: false, skipped: true, reason: 'already_exists' };
  try {
    await table.createIndex(column, config ? { config } : undefined);
    if (typeof table.waitForIndex === 'function') {
      await table.waitForIndex([`${column}_idx`], 120).catch(() => {});
    }
    return { created: true, skipped: false, reason: '' };
  } catch (err) {
    return { created: false, skipped: false, reason: err?.message || String(err || 'index_create_failed') };
  }
}

function generationSeedRows(generation, config: any = {}) {
  const embedding = normalizeWikiEmbeddingConfig(config);
  const dimensions = embedding.dimensions || 384;
  const common = {
    generation,
    chunk_id: '__seed__',
    doc_id: '__seed__',
    revision: 0,
    content_hash: '',
    updated_at: ''
  };
  return {
    chunks: [{
      ...common,
      chunk_index: 0,
      heading: '',
      char_start: 0,
      char_end: 0,
      start_line: 1,
      end_line: 1,
      title: '',
      path: '__seed__',
      summary: '',
      chunk_text: '',
      search_text: '__seed__',
      identifier_text: '__seed__',
      tags: ['__seed__'],
      tags_text: '__seed__',
      layer: 'system',
      doc_type: 'seed',
      status: 'archived',
      freshness_status: 'current',
      source_kind: 'seed'
    }],
    vectors: [{
      ...common,
      chunk_index: 0,
      heading: '',
      char_start: 0,
      char_end: 0,
      start_line: 1,
      end_line: 1,
      title: '',
      path: '__seed__',
      summary: '',
      tags: ['__seed__'],
      tags_text: '__seed__',
      layer: 'system',
      doc_type: 'seed',
      status: 'archived',
      freshness_status: 'current',
      source_kind: 'seed',
      embedding_provider: embedding.provider,
      embedding_model: embedding.model,
      embedding_dimensions: dimensions,
      vector: new Array(dimensions).fill(0)
    }],
    edges: [{
      generation,
      edge_id: '__seed__',
      owner_doc_id: '__seed__',
      from_doc_id: '__seed__',
      to_doc_id: '__seed__',
      from_revision: 0,
      to_revision: 0,
      from_path: '__seed__',
      to_path: '__seed__',
      relation_type: 'seed',
      relation_key: '__seed__',
      direction: 'outgoing',
      edge_score: 0,
      content_hash: '',
      updated_at: ''
    }],
    heads: [{
      generation,
      doc_id: '__seed__',
      current_revision: 0,
      path: '__seed__',
      title: '',
      summary: '',
      tags: ['__seed__'],
      tags_text: '__seed__',
      layer: 'system',
      doc_type: 'seed',
      status: 'archived',
      freshness_status: 'current',
      deleted: true,
      content_hash: '',
      committed_at: ''
    }]
  };
}

async function ensureWikiSearchGenerationIndexes(dataRoot, generation, config: any = {}) {
  const names = wikiSearchTableNames(generation, config);
  const db = await openWikiSearchDb(dataRoot, { create: false });
  if (!db) throw new Error('wiki_search_generation_missing');
  const tableNames = await db.tableNames();
  const missing = [names.chunks, names.edges, names.heads].filter((name) => !tableNames.includes(name));
  if (missing.length) throw new Error(`wiki_search_generation_missing:${missing.join(',')}`);
  const lance = loadLance().module;
  const chunks = await openWikiSearchTable(dataRoot, names.chunks);
  const edges = await openWikiSearchTable(dataRoot, names.edges);
  const heads = await openWikiSearchTable(dataRoot, names.heads);
  const out: any = { chunks: {}, edges: {}, heads: {}, vectors: {} };
  out.chunks.searchText = await ensureIndex(chunks, 'search_text', lance.Index.fts({ baseTokenizer: 'simple', lowercase: true }));
  out.chunks.identifierText = await ensureIndex(chunks, 'identifier_text', lance.Index.fts({
    baseTokenizer: 'ngram', ngramMinLength: 2, ngramMaxLength: 3, prefixOnly: false, lowercase: true
  }));
  for (const column of ['chunk_id', 'doc_id', 'revision', 'path']) out.chunks[column] = await ensureIndex(chunks, column, lance.Index.btree());
  for (const column of ['status', 'layer', 'doc_type', 'freshness_status', 'source_kind']) out.chunks[column] = await ensureIndex(chunks, column, lance.Index.bitmap());
  out.chunks.tags = await ensureIndex(chunks, 'tags', lance.Index.labelList());
  for (const column of ['owner_doc_id', 'from_doc_id', 'to_doc_id', 'from_path', 'to_path', 'relation_key']) {
    out.edges[column] = await ensureIndex(edges, column, lance.Index.btree());
  }
  for (const column of ['relation_type', 'direction']) out.edges[column] = await ensureIndex(edges, column, lance.Index.bitmap());
  for (const column of ['doc_id', 'path', 'current_revision']) out.heads[column] = await ensureIndex(heads, column, lance.Index.btree());
  for (const column of ['layer', 'doc_type', 'status', 'freshness_status', 'deleted']) out.heads[column] = await ensureIndex(heads, column, lance.Index.bitmap());
  out.heads.tags = await ensureIndex(heads, 'tags', lance.Index.labelList());
  if (tableNames.includes(names.vectors)) {
    const vectors = await openWikiSearchTable(dataRoot, names.vectors);
    for (const column of ['chunk_id', 'doc_id', 'revision', 'path']) {
      out.vectors[column] = await ensureIndex(vectors, column, lance.Index.btree());
    }
    for (const column of ['status', 'layer', 'doc_type', 'freshness_status', 'source_kind']) {
      out.vectors[column] = await ensureIndex(vectors, column, lance.Index.bitmap());
    }
    out.vectors.tags = await ensureIndex(vectors, 'tags', lance.Index.labelList());
    const rowCount = Number(await vectors.countRows()) || 0;
    out.vectors.rowCount = rowCount;
    if (rowCount >= WIKI_SEARCH_VECTOR_INDEX_MIN_ROWS) {
      const partitions = Math.max(64, Math.min(1024, Math.round(Math.sqrt(rowCount))));
      out.vectors.vector = await ensureIndex(vectors, 'vector', lance.Index.ivfPq({
        distanceType: 'cosine', numSubVectors: 24, numPartitions: partitions
      }));
    } else {
      out.vectors.vector = { created: false, skipped: true, reason: `row_count_below_${WIKI_SEARCH_VECTOR_INDEX_MIN_ROWS}` };
    }
  }
  return { generation, names, indices: out };
}

async function createWikiSearchGeneration(dataRoot, generation, config: any = {}, options: any = {}) {
  const names = wikiSearchTableNames(generation, config);
  const seeds = generationSeedRows(names.generation, config);
  const tables = {
    chunks: await openWikiSearchTable(dataRoot, names.chunks, { create: true, createRows: seeds.chunks }),
    vectors: await openWikiSearchTable(dataRoot, names.vectors, { create: true, createRows: seeds.vectors }),
    edges: await openWikiSearchTable(dataRoot, names.edges, { create: true, createRows: seeds.edges }),
    heads: await openWikiSearchTable(dataRoot, names.heads, { create: true, createRows: seeds.heads })
  };
  const indexResult = options.deferIndexes === true
    ? { indices: {}, deferred: true }
    : await ensureWikiSearchGenerationIndexes(dataRoot, names.generation, config);
  await Promise.all([
    tables.chunks.delete("doc_id = '__seed__'"),
    tables.vectors.delete("doc_id = '__seed__'"),
    tables.edges.delete("owner_doc_id = '__seed__'"),
    tables.heads.delete("doc_id = '__seed__'")
  ]);
  return { ok: true, generation: names.generation, names, indices: indexResult.indices };
}

function manifestCacheKey(dataRoot) {
  return wikiSearchDirKey(dataRoot);
}

function clearWikiSearchManifestCache(dataRoot = null) {
  if (!dataRoot) {
    manifestCache.clear();
    return;
  }
  manifestCache.delete(manifestCacheKey(dataRoot));
}

function normalizeManifest(row): any {
  if (!row) return null;
  const manifest = {
    manifest_id: 'active',
    schema_version: Number(row.schema_version || 0),
    generation: Number(row.generation || 0),
    chunks_table: String(row.chunks_table || ''),
    vectors_table: String(row.vectors_table || ''),
    edges_table: String(row.edges_table || ''),
    heads_table: String(row.heads_table || ''),
    embedding_fingerprint: String(row.embedding_fingerprint || ''),
    projection_hash: String(row.projection_hash || ''),
    activated_at: String(row.activated_at || '')
  };
  if (
    manifest.schema_version !== WIKI_SEARCH_SCHEMA_VERSION ||
    manifest.generation <= 0 ||
    !validPhysicalTableName(manifest.chunks_table) ||
    !validPhysicalTableName(manifest.edges_table) ||
    !validPhysicalTableName(manifest.heads_table) ||
    (manifest.vectors_table && !validPhysicalTableName(manifest.vectors_table))
  ) return null;
  return manifest;
}

async function readActiveWikiSearchManifest(dataRoot, config: any = {}, options: any = {}) {
  const key = manifestCacheKey(dataRoot);
  const ttl = Math.max(0, Math.min(60000, Number(wikiConfig(config).searchManifestCacheTtlMs ?? WIKI_SEARCH_MANIFEST_CACHE_TTL_MS)));
  const cached = manifestCache.get(key);
  if (options.fresh !== true && cached && Date.now() - cached.cachedAt <= ttl) return { ...cached.manifest };
  const db = await openWikiSearchDb(dataRoot, { create: false });
  if (!db) return null;
  const names = await db.tableNames();
  if (!names.includes(WIKI_SEARCH_META_TABLE)) return null;
  const table = await openWikiSearchTable(dataRoot, WIKI_SEARCH_META_TABLE);
  const rows = await table.query().where("manifest_id = 'active'").limit(2).toArray();
  const manifest = normalizeManifest(rows[0]);
  if (!manifest) return null;
  manifestCache.set(key, { manifest, cachedAt: Date.now() });
  return { ...manifest };
}

async function writeActiveWikiSearchManifest(dataRoot, generation, config: any = {}, options: any = {}) {
  const names = wikiSearchTableNames(generation, config);
  const row: any = {
    manifest_id: 'active',
    schema_version: WIKI_SEARCH_SCHEMA_VERSION,
    generation: names.generation,
    chunks_table: names.chunks,
    vectors_table: options.vectorsEnabled === false ? '' : names.vectors,
    edges_table: names.edges,
    heads_table: names.heads,
    embedding_fingerprint: embeddingFingerprint(config),
    projection_hash: String(options.projectionHash || ''),
    activated_at: new Date().toISOString()
  };
  const seed = { ...row, manifest_id: '__seed__', generation: 0 };
  const table = await openWikiSearchTable(dataRoot, WIKI_SEARCH_META_TABLE, { create: true, createRows: [seed] });
  await table.delete("manifest_id = 'active'");
  await table.add([row]);
  await table.delete("manifest_id = '__seed__'").catch(() => {});
  clearWikiSearchManifestCache(dataRoot);
  const verified = await readActiveWikiSearchManifest(dataRoot, config, { fresh: true });
  if (!verified || Number(verified.generation) !== names.generation) throw new Error('wiki_search_manifest_invalid');
  return verified;
}

function escapeLanceStringLiteral(value) {
  return String(value || '').replace(/'/g, "''");
}

function inPredicate(column, values) {
  const clean = [...new Set((Array.isArray(values) ? values : [values]).map((value) => String(value || '').trim()).filter(Boolean))];
  if (!clean.length) return 'FALSE';
  return `${column} IN (${clean.map((value) => `'${escapeLanceStringLiteral(value)}'`).join(', ')})`;
}

function docRevisionPredicate(rows) {
  const unique = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const docId = String(row?.doc_id || '').trim();
    const revision = Math.max(0, Number(row?.revision || 0));
    if (docId) unique.set(`${docId}\n${revision}`, { docId, revision });
  }
  const clauses = Array.from(unique.values()).map(({ docId, revision }) =>
    `(doc_id = '${escapeLanceStringLiteral(docId)}' AND revision = ${revision})`
  );
  return clauses.length ? clauses.join(' OR ') : 'FALSE';
}

async function addRowsBatched(table, rows, batchSize = 256, options: any = {}) {
  const clean = Array.isArray(rows) ? rows : [];
  const size = Math.max(1, Math.min(10000, Number(batchSize || 256)));
  const totalBatches = clean.length ? Math.ceil(clean.length / size) : 0;
  let completedBatches = 0;
  for (let offset = 0; offset < clean.length; offset += size) {
    const batch = clean.slice(offset, offset + size);
    await table.add(batch);
    completedBatches += 1;
    options.onProgress?.({
      current: Math.min(clean.length, offset + batch.length),
      total: clean.length,
      batchSize: batch.length,
      completedBatches,
      totalBatches
    });
  }
}

async function addReplacingRevision(table, rows, options: any = {}) {
  const clean = Array.isArray(rows) ? rows.filter((row) => row && String(row.doc_id || '').trim()) : [];
  if (!clean.length) return { ok: true, count: 0 };
  if (options.appendOnly !== true) await table.delete(docRevisionPredicate(clean));
  await addRowsBatched(table, clean, options.writeBatchSize || options.write_batch_size, options);
  return { ok: true, count: clean.length };
}

async function upsertWikiSearchChunks(dataRoot, rows, options: any = {}) {
  const table = await openWikiSearchTable(dataRoot, options.tableName, { create: false });
  if (!table) throw new Error('wiki_search_chunks_table_missing');
  return addReplacingRevision(table, rows, options);
}

async function upsertWikiSearchVectors(dataRoot, rows, options: any = {}) {
  const clean = Array.isArray(rows) ? rows : [];
  if (!clean.length) return { ok: true, count: 0, skipped: true };
  const table = await openWikiSearchTable(dataRoot, options.tableName, { create: false });
  if (!table) throw new Error('wiki_search_vectors_table_missing');
  return addReplacingRevision(table, clean, options);
}

async function readWikiEmbeddingCache(dataRoot, texts, config: any = {}) {
  const cfg = wikiConfig(config);
  if (cfg.embeddingCacheEnabled === false) return new Map();
  const keys = (Array.isArray(texts) ? texts : []).map((text) => embeddingCacheKeyForText(text, cfg));
  if (!keys.length) return new Map();
  const db = await openWikiSearchDb(dataRoot, { create: false });
  if (!db) return new Map();
  const tableName = embeddingCacheTableName(cfg);
  const names = await db.tableNames();
  if (!names.includes(tableName)) return new Map();
  const table = await openWikiSearchTable(dataRoot, tableName);
  const rows = await table.query()
    .where(inPredicate('cache_key', keys.map((row) => row.cacheKey)))
    .limit(Math.max(1, keys.length * 2))
    .toArray();
  return new Map(rows
    .map((row) => [String(row.cache_key || ''), embeddingCacheVectorValues(row.vector)] as const)
    .filter(([cacheKey, vector]) => cacheKey && vector.length));
}

async function pruneWikiEmbeddingCache(dataRoot, table, config: any = {}) {
  const cfg = wikiConfig(config);
  const maxEntries = Math.max(1000, Math.min(2000000, Number(cfg.embeddingCacheMaxEntries || 250000)));
  const rowCount = Number(await table.countRows()) || 0;
  if (rowCount <= Math.floor(maxEntries * 1.1)) return { pruned: 0, rowCount };
  const rows = await table.query().select(['cache_key', 'created_at']).limit(rowCount).toArray();
  const removable = rows
    .filter((row) => String(row.cache_key || '') !== '__seed__')
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
    .slice(0, Math.max(0, rows.length - maxEntries));
  for (let offset = 0; offset < removable.length; offset += 500) {
    await table.delete(inPredicate('cache_key', removable.slice(offset, offset + 500).map((row) => row.cache_key)));
  }
  return { pruned: removable.length, rowCount: Math.max(0, rowCount - removable.length) };
}

async function writeWikiEmbeddingCache(dataRoot, entries, config: any = {}) {
  const cfg = wikiConfig(config);
  if (cfg.embeddingCacheEnabled === false) return { ok: true, count: 0, skipped: true };
  const dimensions = normalizeWikiEmbeddingConfig(cfg).dimensions || 384;
  const clean = (Array.isArray(entries) ? entries : []).map((entry) => {
    const key = embeddingCacheKeyForText(entry?.text, cfg);
    const vector = Array.isArray(entry?.vector) || ArrayBuffer.isView(entry?.vector)
      ? Array.from(entry.vector as any)
      : [];
    return {
      cache_key: key.cacheKey,
      text_hash: key.textHash,
      embedding_fingerprint: embeddingFingerprint(cfg),
      vector,
      created_at: new Date().toISOString()
    };
  }).filter((entry) => entry.vector.length === dimensions);
  if (!clean.length) return { ok: true, count: 0, skipped: true };
  const tableName = embeddingCacheTableName(cfg);
  const seed = {
    cache_key: '__seed__',
    text_hash: '',
    embedding_fingerprint: embeddingFingerprint(cfg),
    vector: new Array(dimensions).fill(0),
    created_at: ''
  };
  const table = await openWikiSearchTable(dataRoot, tableName, { create: true, createRows: [seed] });
  const lance = loadLance().module;
  await ensureIndex(table, 'cache_key', lance.Index.btree());
  await table.delete(inPredicate('cache_key', clean.map((entry) => entry.cache_key)));
  await addRowsBatched(table, clean, 1000);
  await table.delete("cache_key = '__seed__'").catch(() => {});
  const cleanup = await pruneWikiEmbeddingCache(dataRoot, table, cfg);
  return { ok: true, count: clean.length, cleanup };
}

async function replaceWikiSearchEdges(dataRoot, ownerDocIds, rows, options: any = {}) {
  const table = await openWikiSearchTable(dataRoot, options.tableName, { create: false });
  if (!table) throw new Error('wiki_search_edges_table_missing');
  const ids = (Array.isArray(ownerDocIds) ? ownerDocIds : [ownerDocIds]).map(String).filter(Boolean);
  if (ids.length && options.appendOnly !== true) await table.delete(inPredicate('owner_doc_id', ids));
  const clean = Array.isArray(rows) ? rows : [];
  if (clean.length) await addRowsBatched(
    table,
    clean,
    options.writeBatchSize || options.write_batch_size,
    options
  );
  return { ok: true, count: clean.length };
}

async function commitWikiSearchHeads(dataRoot, rows, options: any = {}) {
  const clean = Array.isArray(rows) ? rows.filter((row) => row && String(row.doc_id || '').trim()) : [];
  if (!clean.length) return { ok: true, count: 0 };
  const table = await openWikiSearchTable(dataRoot, options.tableName, { create: false });
  if (!table) throw new Error('wiki_search_heads_table_missing');
  if (options.appendOnly === true) {
    await addRowsBatched(table, clean, options.writeBatchSize || options.write_batch_size);
    return {
      ok: true,
      count: clean.length,
      skipped: 0,
      committedDocIds: clean.map((row) => String(row.doc_id || ''))
    };
  }
  const existing = await table.query()
    .where(inPredicate('doc_id', clean.map((row) => row.doc_id)))
    .limit(Math.max(1, clean.length * 2))
    .toArray();
  const revisionById = new Map(existing.map((row) => [String(row.doc_id || ''), Number(row.current_revision || 0)]));
  const accepted = clean.filter((row) =>
    Number(row.current_revision || 0) >= Number(revisionById.get(String(row.doc_id || '')) || 0)
  );
  if (!accepted.length) return { ok: true, count: 0, skipped: clean.length, committedDocIds: [] };
  await table.delete(inPredicate('doc_id', accepted.map((row) => row.doc_id)));
  await table.add(accepted);
  return {
    ok: true,
    count: accepted.length,
    skipped: clean.length - accepted.length,
    committedDocIds: accepted.map((row) => String(row.doc_id || ''))
  };
}

async function markWikiSearchHeadsDeleted(dataRoot, docIds, options: any = {}) {
  const ids = (Array.isArray(docIds) ? docIds : [docIds]).map(String).filter(Boolean);
  if (!ids.length) return { ok: true, count: 0 };
  const table = await openWikiSearchTable(dataRoot, options.tableName, { create: false });
  if (!table) throw new Error('wiki_search_heads_table_missing');
  const existing = await table.query().where(inPredicate('doc_id', ids)).limit(ids.length * 2).toArray();
  const byId = new Map<any, any>(existing.map((row) => [String(row.doc_id || ''), row]));
  const rows = ids.map((docId) => ({
    ...(byId.get(docId) || {
      generation: Number(options.generation || 0),
      doc_id: docId,
      current_revision: Number(options.revisionById?.[docId] || 0),
      path: String(options.pathById?.[docId] || ''),
      title: '', summary: '', tags: [], tags_text: '', layer: String(options.layerById?.[docId] || ''),
      doc_type: '', status: 'deleted', freshness_status: 'current', content_hash: ''
    }),
    deleted: true,
    status: 'deleted',
    committed_at: new Date().toISOString()
  }));
  return commitWikiSearchHeads(dataRoot, rows, options);
}

async function deleteWikiSearchDocuments(dataRoot, docIds, options: any = {}) {
  const ids = (Array.isArray(docIds) ? docIds : [docIds]).map(String).filter(Boolean);
  if (!ids.length) return { ok: true, count: 0 };
  const predicate = inPredicate('doc_id', ids);
  const ownerPredicate = inPredicate('owner_doc_id', ids);
  const targetPredicate = inPredicate('to_doc_id', ids);
  const tables = await Promise.all([
    openWikiSearchTable(dataRoot, options.chunksTable),
    options.vectorsTable ? openWikiSearchTable(dataRoot, options.vectorsTable) : null,
    openWikiSearchTable(dataRoot, options.edgesTable)
  ]);
  await Promise.all([
    tables[0]?.delete(predicate),
    tables[1]?.delete(predicate),
    tables[2]?.delete(`(${ownerPredicate}) OR (${targetPredicate})`)
  ]);
  return { ok: true, count: ids.length };
}

async function cleanupWikiSearchRevisions(dataRoot, rows, options: any = {}) {
  const clauses = (Array.isArray(rows) ? rows : []).map((row) =>
    `(doc_id = '${escapeLanceStringLiteral(row.doc_id)}' AND revision != ${Math.max(0, Number(row.revision || 0))})`
  );
  if (!clauses.length) return { ok: true, count: 0 };
  const predicate = clauses.join(' OR ');
  const chunks = await openWikiSearchTable(dataRoot, options.chunksTable);
  const vectors = options.vectorsTable ? await openWikiSearchTable(dataRoot, options.vectorsTable) : null;
  await Promise.all([chunks?.delete(predicate), vectors?.delete(predicate)]);
  return { ok: true, count: clauses.length };
}

function selectIfSupported(query, columns) {
  return typeof query?.select === 'function' ? query.select(columns) : query;
}

function applyWhere(query, predicate) {
  const clean = String(predicate || '').trim();
  return clean && typeof query?.where === 'function' ? query.where(clean) : query;
}

// Candidate budgets count documents. Refill past repeated chunks instead of
// letting one large document occupy the entire channel. Bound both native
// reads and rows, and keep the caller's filters on every refill.
async function searchDiverseChunkRows(createQuery, options: any = {}, fallbackLimit = 40, scoreColumn = '_score') {
  const limit = Math.max(1, Math.min(1000, Number(options.limit || fallbackLimit)));
  const maxChunks = Math.max(1, Math.min(10, Number(options.maxChunksPerDoc || 3)));
  const seen = new Set<string>();
  const kept = [];
  let scanned = 0;
  for (let pass = 0; pass < 4 && seen.size < limit && scanned < 1000; pass += 1) {
    if (options.signal?.aborted) break;
    if (pass > 0 && Number(options.deadlineMs) - Date.now() < 100) break;
    const filters = [String(options.filter || '')];
    if (seen.size) filters.push(`NOT (${inPredicate('doc_id', [...seen])})`);
    const filter = filters.filter(Boolean).map((item) => `(${item})`).join(' AND ');
    const batchLimit = Math.min(1000 - scanned, (limit - seen.size) * (2 ** pass));
    const rows = await createQuery(filter).limit(batchLimit).toArray();
    scanned += rows.length;
    const counts = new Map<string, number>();
    for (const row of rows) {
      const id = String(row.doc_id || '');
      if (!id || (!seen.has(id) && seen.size >= limit)) continue;
      seen.add(id);
      const count = counts.get(id) || 0;
      if (count < maxChunks) kept.push(row);
      counts.set(id, count + 1);
    }
    if (rows.length < batchLimit) break;
  }
  return kept.sort((left, right) => scoreColumn === '_distance'
    ? Number(left[scoreColumn]) - Number(right[scoreColumn])
    : Number(right[scoreColumn]) - Number(left[scoreColumn]));
}

async function searchWikiBm25Chunks(dataRoot, queryText, options: any = {}) {
  const table = await openWikiSearchTable(dataRoot, options.tableName);
  if (!table) throw new Error('wiki_search_chunks_table_missing');
  const lexical = prepareWikiLexicalQuery(queryText);
  const { BooleanQuery, MatchQuery, Occur } = loadLance().module;
  // Surface and stem are alternatives for one concept, not two independent
  // votes. Equalize each group so expansion cannot double generic term weight.
  const text = lexical.expanded ? new BooleanQuery(lexical.termGroups.map((terms) => [
    Occur.Should, new MatchQuery(terms.join(' '), 'search_text', { boost: 1 / terms.length })
  ])) : lexical.text;
  const rows = await searchDiverseChunkRows((filter) => selectIfSupported(
    applyWhere(table.search(text, 'fts', ['search_text']), filter), [...WIKI_SEARCH_RESULT_COLUMNS, '_score']
  ), options);
  return rows.map((row, index) => ({
    ...row,
    channel: 'bm25',
    rank: index + 1,
    raw_score: Number(row._score || 0)
  }));
}

async function searchWikiNgramChunks(dataRoot, queryText, options: any = {}) {
  const table = await openWikiSearchTable(dataRoot, options.tableName);
  if (!table) throw new Error('wiki_search_chunks_table_missing');
  const lexicalQuery = prepareWikiLexicalQuery(queryText);
  const rows = await searchDiverseChunkRows((filter) => selectIfSupported(
    applyWhere(table.search(lexicalQuery.text, 'fts', ['identifier_text']), filter), [...WIKI_SEARCH_RESULT_COLUMNS, '_score']
  ), options);
  const normalizedQuery = String(queryText || '').normalize('NFKC').toLowerCase().trim();
  const queryTerms = normalizedQuery.split(/[\s\\/_\-.:@#%+~]+/).filter((term) => term.length >= 2);
  const compactQuery = normalizedQuery.replace(/[\s\\/_\-.:@#%+~]+/g, '');
  const relevant = rows.filter((row) => {
    const haystack = [row.title, row.path, row.heading, row.tags_text]
      .filter(Boolean).join(' ').normalize('NFKC').toLowerCase();
    const compactHaystack = haystack.replace(/[\s\\/_\-.:@#%+~]+/g, '');
    if (compactQuery.length >= 2 && compactHaystack.includes(compactQuery)) return true;
    if (lexicalQuery.expanded) {
      return lexicalQuery.termGroups.every((alternatives) => alternatives.some((term) => {
        const compactTerm = term.replace(/[\s\\/_\-.:@#%+~]+/g, '');
        return compactTerm.length >= 2 && compactHaystack.includes(compactTerm);
      }));
    }
    return queryTerms.length > 0 && queryTerms.every((term) => haystack.includes(term));
  });
  return relevant.map((row, index) => ({
    ...row,
    channel: 'ngram',
    rank: index + 1,
    raw_score: Number(row._score || 0)
  }));
}

async function searchWikiAnnChunks(dataRoot, vector, options: any = {}) {
  if (!options.tableName) return [];
  const table = await openWikiSearchTable(dataRoot, options.tableName);
  if (!table) return [];
  const rows = await searchDiverseChunkRows((filter) => {
    let query = table.search(vector);
    if (typeof query.distanceType === 'function') query = query.distanceType('cosine');
    if (typeof query.nprobes === 'function') query = query.nprobes(Math.max(1, Number(options.nprobes || 16)));
    if (typeof query.refineFactor === 'function') query = query.refineFactor(normalizeAnnRefineFactor(options.refineFactor));
    return selectIfSupported(applyWhere(query, filter), [...WIKI_SEARCH_RESULT_COLUMNS, '_distance']);
  }, options, 60, '_distance');
  const threshold = Number(options.scoreThreshold);
  return rows.map((row, index) => {
    const distance = Number(row._distance || 0);
    return {
      ...row,
      channel: 'ann',
      rank: index + 1,
      distance,
      relevance: Math.max(0, Math.min(1, 1 - distance / 2)),
      raw_score: distance
    };
  }).filter((row) => !Number.isFinite(threshold) || threshold <= 0 || row.relevance >= threshold);
}

async function readWikiSearchHeads(dataRoot, docIds, options: any = {}) {
  const ids = [...new Set((Array.isArray(docIds) ? docIds : [docIds]).map(String).filter(Boolean))];
  if (!ids.length) return [];
  const table = await openWikiSearchTable(dataRoot, options.tableName);
  if (!table) throw new Error('wiki_search_heads_table_missing');
  return table.query().where(inPredicate('doc_id', ids)).limit(Math.max(1, ids.length * 2)).toArray();
}

async function fetchWikiSearchChunks(dataRoot, chunkIds, docIds, options: any = {}) {
  const chunks = [...new Set((Array.isArray(chunkIds) ? chunkIds : [chunkIds]).map(String).filter(Boolean))];
  const docs = [...new Set((Array.isArray(docIds) ? docIds : [docIds]).map(String).filter(Boolean))];
  if (!chunks.length && !docs.length) return [];
  const table = await openWikiSearchTable(dataRoot, options.tableName);
  if (!table) throw new Error('wiki_search_chunks_table_missing');
  const predicates = [];
  if (chunks.length) predicates.push(inPredicate('chunk_id', chunks));
  if (docs.length) predicates.push(inPredicate('doc_id', docs));
  const limit = Math.max(1, Math.min(50000, Number(options.limit || Math.max(chunks.length, docs.length * 6, 20))));
  return table.query().where(predicates.map((value) => `(${value})`).join(' OR ')).limit(limit).toArray();
}

async function fetchWikiSearchHitChunks(dataRoot, candidates, headById, options: any = {}) {
  const maxChunks = Math.max(1, Math.min(10, Math.floor(Number(options.maxChunksPerDoc || 3))));
  const requests = (Array.isArray(candidates) ? candidates : []).map((candidate) => {
    const head = headById.get(String(candidate.doc_id || ''));
    if (!head) return null;
    const revision = Number(head.current_revision || 0);
    const chunkLimit = candidate.search_tier === 'graph_expand' ? 1 : maxChunks;
    const chunkIds = [...new Set<string>((candidate.matched_chunks || [])
      .filter((chunk) => Number(chunk.revision || revision) === revision)
      .map((chunk) => String(chunk.chunk_id || '').trim()).filter(Boolean))].slice(0, chunkLimit);
    return { candidate, head, chunkIds, chunkLimit };
  }).filter(Boolean);
  if (!requests.length) return { rows: [], warnings: [] };
  const table = await openWikiSearchTable(dataRoot, options.tableName);
  if (!table) throw new Error('wiki_search_chunks_table_missing');
  const readBodies = async (chunkIds) => {
    const ids = [...new Set(chunkIds)];
    const rows = [];
    for (let offset = 0; offset < ids.length; offset += 256) {
      const batch = ids.slice(offset, offset + 256);
      rows.push(...await table.query().where(inPredicate('chunk_id', batch))
        .select(WIKI_SEARCH_CHUNK_BODY_COLUMNS).limit(batch.length).toArray());
    }
    return rows.filter((row) => String(row.chunk_text || '').trim());
  };

  // Fetch evidence by ID first; document-wide rows must not consume its limit.
  const primaryRows = await readBodies(requests.flatMap((request) => request.chunkIds));
  const warnings = [];
  const pending = [];
  for (const request of requests) {
    const matched = matchedChunkRows(request.candidate, primaryRows, request.head, request.chunkLimit);
    const foundIds = new Set(matched.map((chunk) => chunk.chunk_id));
    const missingIds = request.chunkIds.filter((id) => !foundIds.has(id));
    if (missingIds.length) warnings.push({
      channel: 'fetch', code: 'matched_chunks_missing',
      doc_id: request.head.doc_id, revision: Number(request.head.current_revision || 0), chunk_ids: missingIds
    });
    // Graph evidence must match this query. Never fill it with the document intro.
    if (matched.length < request.chunkLimit && request.candidate.search_tier !== 'graph_expand') {
      pending.push({ ...request, foundIds, remaining: request.chunkLimit - matched.length });
    }
  }

  const fallbackIds = [];
  // This client has no query orderBy. Read lightweight metadata without a shared
  // row limit, then apply each document's quota before fetching fallback bodies.
  for (let offset = 0; offset < pending.length; offset += 32) {
    const batch = pending.slice(offset, offset + 32);
    const predicate = docRevisionPredicate(batch.map((request) => ({
      doc_id: request.head.doc_id, revision: request.head.current_revision
    })));
    const metadata = await table.query()
      .where(`(${predicate}) AND chunk_text IS NOT NULL AND btrim(chunk_text, ' \t\r\n') != ''`)
      .select(['doc_id', 'revision', 'chunk_id', 'chunk_index']).toArray();
    for (const request of batch) {
      const available = metadata.filter((row) => String(row.doc_id || '') === String(request.head.doc_id || '') &&
        Number(row.revision || 0) === Number(request.head.current_revision || 0));
      available.sort((a, b) => Number(a.chunk_index || 0) - Number(b.chunk_index || 0) ||
        (String(a.chunk_id) < String(b.chunk_id) ? -1 : String(a.chunk_id) > String(b.chunk_id) ? 1 : 0));
      fallbackIds.push(...[...new Set(available.map((row) => String(row.chunk_id || '')))]
        .filter((id) => id && !request.foundIds.has(id)).slice(0, request.remaining));
    }
  }
  const rows = [...primaryRows, ...await readBodies(fallbackIds)];
  for (const request of requests) {
    if (!matchedChunkRows(request.candidate, rows, request.head, maxChunks).length) warnings.push({
      channel: 'fetch', code: 'document_body_missing',
      doc_id: request.head.doc_id, revision: Number(request.head.current_revision || 0)
    });
  }
  return { rows, warnings };
}

async function readWikiSearchDocument(dataRoot, idOrPath, options: any = {}) {
  const manifest = options.manifest || await readActiveWikiSearchManifest(dataRoot, options.config || {});
  if (!manifest) return null;
  const value = String(idOrPath || '').trim();
  if (!value) return null;
  const heads = await openWikiSearchTable(dataRoot, manifest.heads_table);
  const escaped = escapeLanceStringLiteral(value);
  const rows = await heads.query().where(`doc_id = '${escaped}' OR path = '${escaped}'`).limit(2).toArray();
  const head = rows.find((row) => !row.deleted);
  if (!head) return null;
  const chunks = await fetchWikiSearchChunks(dataRoot, [], [head.doc_id], {
    tableName: manifest.chunks_table,
    limit: 1000
  });
  const current = chunks
    .filter((row) => Number(row.revision || 0) === Number(head.current_revision || 0))
    .sort((a, b) => Number(a.chunk_index || 0) - Number(b.chunk_index || 0));
  return {
    ...head,
    id: String(head.doc_id || ''),
    doc_id: String(head.doc_id || ''),
    revision: Number(head.current_revision || 0),
    type: String(head.doc_type || ''),
    chunks: current,
    retrieval_text: current.map((row) => String(row.chunk_text || '')).filter(Boolean).join('\n\n')
  };
}

function normalizeStringArray(value): string[] {
  const values: any[] = Array.isArray(value)
    ? value
    : value && typeof value.toArray === 'function'
      ? value.toArray()
      : value && typeof value !== 'string' && typeof value[Symbol.iterator] === 'function'
        ? Array.from(value) as any[]
        : value == null ? [] : [value];
  return [...new Set(values
    .map((item) => String(item || '').trim())
    .filter(Boolean))];
}

function compileWikiSearchFilter(input: any = {}, config: any = {}) {
  const cfg = wikiConfig(config);
  const rawOnly = input.rawOnly === true || String(input.layer || '').trim() === 'raw';
  const includeRaw = input.includeRaw === true || rawOnly;
  const includeSystem = input.includeSystem === true;
  const layers = rawOnly
    ? ['raw']
    : normalizeStringArray(input.layers || input.layer).length
      ? normalizeStringArray(input.layers || input.layer)
      : ['wiki', ...(includeRaw ? ['raw'] : []), ...(includeSystem ? ['system', 'schema'] : [])];
  const allowedLayers = new Set(['wiki', 'raw', 'system', 'schema']);
  if (layers.some((value) => !allowedLayers.has(value))) throw new Error('wiki_search_filter_invalid:layer');
  const clauses = ["status = 'active'", `(${layers.map((layer) => `layer = '${layer}'`).join(' OR ')})`];
  if (!rawOnly) {
    const includeNeedsRefresh = input.includeNeedsRefreshInRag === true || cfg.includeNeedsRefreshInRag === true;
    clauses.push(includeNeedsRefresh ? "freshness_status != 'conflict'" : "freshness_status = 'current'");
  }
  const types = normalizeStringArray(input.types || input.type);
  if (types.length) clauses.push(inPredicate('doc_type', types));
  const tagsAny = normalizeStringArray(input.tagsAny || input.tags_any);
  const tagsAll = normalizeStringArray(input.tagsAll || input.tags_all);
  if (tagsAny.length) clauses.push(`array_has_any(tags, [${tagsAny.map((tag) => `'${escapeLanceStringLiteral(tag)}'`).join(', ')}])`);
  for (const tag of tagsAll) clauses.push(`array_contains(tags, '${escapeLanceStringLiteral(tag)}')`);
  return { predicate: clauses.join(' AND '), rawOnly, includeRaw, includeSystem, layers };
}

function exactSearchTerms(query) {
  return [...new Set((String(query || '').toLowerCase().match(/[a-z0-9가-힣_.:/@#%+~-]{2,}/g) || []))].slice(0, 16);
}

function exactRowsFromNgram(rows, query, limit) {
  const terms = exactSearchTerms(query);
  if (!terms.length) return [];
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const text = [row.title, row.path, row.summary, row.tags_text].filter(Boolean).join(' ').toLowerCase();
    return terms.every((term) => text.includes(term));
  }).slice(0, Math.max(1, Number(limit || 20))).map((row, index) => ({
    ...row,
    channel: 'exact',
    rank: index + 1,
    raw_score: terms.length
  }));
}

async function searchWikiGraphCandidates(dataRoot, seeds, options: any = {}) {
  const seedRows = (Array.isArray(seeds) ? seeds : []).slice(0, Math.max(1, Number(options.seedLimit || 8)));
  const seedIds = seedRows.map((row) => String(row.doc_id || row.id || '')).filter(Boolean);
  if (!seedIds.length) return [];
  const table = await openWikiSearchTable(dataRoot, options.tableName);
  if (!table) throw new Error('wiki_search_edges_table_missing');
  const checkCancelled = () => { if (options.signal?.aborted) throw options.signal.reason; };
  checkCancelled();
  const readDirect = ids => table.query()
    .where(`((${inPredicate('from_doc_id', ids)}) OR (${inPredicate('to_doc_id', ids)}))${options.directOnly ? " AND relation_type != 'shared_evidence_source'" : ''}`)
    .limit(Math.max(64, Number(options.totalLimit || 60) * 4)).toArray();
  // A high-degree first seed must not consume every other seed's scan allowance.
  const directRaw = options.directOnly
    ? [...new Map((await Promise.all(seedIds.map(id => readDirect([id])))).flat().map(edge => [edge.edge_id, edge])).values()]
    : await readDirect(seedIds);
  checkCancelled();
  const relationKeys = [...new Set(directRaw
    .filter((row) => String(row.relation_type || '') === 'shared_evidence_source')
    .map((row) => String(row.relation_key || ''))
    .filter(Boolean))].slice(0, 20);
  const sharedRaw = !options.directOnly && relationKeys.length
    ? await table.query().where(inPredicate('relation_key', relationKeys)).limit(Math.max(10, Number(options.totalLimit || 60) * 3)).toArray()
    : [];
  const edgeDocIds = [...new Set([...directRaw, ...sharedRaw].flatMap((row) => [
    String(row.owner_doc_id || row.from_doc_id || ''),
    String(row.from_doc_id || ''),
    String(row.to_doc_id || '')
  ]).filter(Boolean))];
  const edgeHeads = options.headsTable && edgeDocIds.length
    ? await readWikiSearchHeads(dataRoot, edgeDocIds, { tableName: options.headsTable })
    : [];
  checkCancelled();
  const edgeHeadById = new Map(edgeHeads.map((row) => [String(row.doc_id || ''), row]));
  const edgeIsCurrent = (edge) => {
    const ownerId = String(edge.owner_doc_id || edge.from_doc_id || '');
    const ownerHead: any = edgeHeadById.get(ownerId);
    if (!ownerHead || ownerHead.deleted || Number(ownerHead.current_revision || 0) !== Number(edge.from_revision || 0)) return false;
    const toId = String(edge.to_doc_id || '');
    const toRevision = Number(edge.to_revision || 0);
    if (!toId || toRevision <= 0) return true;
    const toHead: any = edgeHeadById.get(toId);
    return Boolean(toHead && !toHead.deleted && Number(toHead.current_revision || 0) === toRevision);
  };
  const direct = directRaw.filter(edgeIsCurrent);
  const shared = sharedRaw.filter(edgeIsCurrent);
  if (options.directOnly) {
    const excluded = new Set([...seedIds, ...(options.excludeDocIds || []).map(String)]);
    const selected = new Map();
    const perSeedLimit = Math.max(1, Number(options.perSeedLimit || 2));
    for (const [seedIndex, seed] of seedIds.entries()) {
      const neighbors = new Map();
      for (const edge of direct) {
        const from = String(edge.from_doc_id || '');
        const to = String(edge.to_doc_id || '');
        const id = from === seed ? to : to === seed ? from : '';
        const head: any = edgeHeadById.get(id);
        if (!id || excluded.has(id) || !head || head.deleted || head.status !== 'active') continue;
        if (typeof options.allowHead === 'function' && !options.allowHead(head)) continue;
        const score = Number(edge.edge_score || 0);
        if (score <= 0 || score <= Number(neighbors.get(id)?.raw_score || 0)) continue;
        neighbors.set(id, { doc_id: id, revision: Number(head.current_revision), raw_score: score,
          graph_seed_id: seed, graph_relation: String(edge.relation_type || 'link'), graph_hops: 1 });
      }
      const ordered = [...neighbors.values()].sort((a, b) => b.raw_score - a.raw_score ||
        String(a.doc_id).localeCompare(String(b.doc_id))).slice(0, perSeedLimit);
      for (const row of ordered) if (!selected.has(row.doc_id)) {
        selected.set(row.doc_id, { ...row, raw_score: row.raw_score / (seedIndex + 1) });
      }
    }
    return [...selected.values()].slice(0, Math.max(1, Number(options.totalLimit || 10)))
      .map((row, index) => ({ ...row, channel: 'graph', rank: index + 1 }));
  }
  const seedRank = new Map(seedRows.map((row, index) => [String(row.doc_id || row.id || ''), index + 1]));
  const relationSeed = new Map();
  for (const edge of direct) {
    const key = String(edge.relation_key || '');
    const from = String(edge.from_doc_id || '');
    const to = String(edge.to_doc_id || '');
    const owner = String(edge.owner_doc_id || from);
    const seed = seedIds.includes(from) ? from : seedIds.includes(to) ? to : seedIds.includes(owner) ? owner : '';
    if (key && seed && !relationSeed.has(key)) relationSeed.set(key, seed);
  }
  const scores = new Map();
  const perSeedCounts = new Map();
  const perSeedLimit = Math.max(1, Number(options.perSeedLimit || 12));
  for (const edge of [...direct, ...shared]) {
    const from = String(edge.from_doc_id || '');
    const to = String(edge.to_doc_id || '');
    const owner = String(edge.owner_doc_id || from);
    const seed = seedIds.includes(from)
      ? from
      : seedIds.includes(to)
        ? to
        : seedIds.includes(owner)
          ? owner
          : String(relationSeed.get(String(edge.relation_key || '')) || '');
    const candidate = seed === from ? to : seed === to ? from : owner;
    if (!candidate || seedIds.includes(candidate)) continue;
    // Apply the request's layer/freshness filters before spending a seed's
    // quota. System index/log backlinks must not crowd out eligible Wiki links.
    if (typeof options.allowHead === 'function' && !options.allowHead(edgeHeadById.get(candidate))) continue;
    const perSeedKey = `${seed}\n${candidate}`;
    if (!scores.has(candidate) && !perSeedCounts.has(perSeedKey)) {
      const seedCount = Number(perSeedCounts.get(seed) || 0);
      if (seedCount >= perSeedLimit) continue;
      perSeedCounts.set(seed, seedCount + 1);
      perSeedCounts.set(perSeedKey, 1);
    }
    const contribution = Number(edge.edge_score || 0) / (60 + Number(seedRank.get(seed) || 1));
    const existing = scores.get(candidate) || { doc_id: candidate, raw_score: 0, reasons: [] };
    existing.raw_score += contribution;
    existing.reasons.push(String(edge.relation_type || 'link'));
    scores.set(candidate, existing);
  }
  const seedTags = [...new Set(seedRows.flatMap((row) => normalizeStringArray(row?.tags)))]
    .filter(Boolean)
    .slice(0, 8);
  if (seedTags.length && options.headsTable) {
    const heads = await openWikiSearchTable(dataRoot, options.headsTable);
    if (heads) {
      const tagPredicate = `array_has_any(tags, [${seedTags.map((tag) => `'${escapeLanceStringLiteral(tag)}'`).join(', ')}])`;
      const tagged = await heads.query().where(`${tagPredicate} AND deleted = false AND status = 'active'`)
        .limit(Math.max(10, Number(options.totalLimit || 60) * 2)).toArray();
      for (const head of tagged) {
        const candidate = String(head.doc_id || '');
        if (!candidate || seedIds.includes(candidate)) continue;
        if (typeof options.allowHead === 'function' && !options.allowHead(head)) continue;
        const existing = scores.get(candidate) || { doc_id: candidate, raw_score: 0, reasons: [] };
        existing.raw_score += 0.55 / 61;
        existing.reasons.push('shared_tag');
        scores.set(candidate, existing);
      }
    }
  }
  return Array.from(scores.values())
    .sort((a, b) => Number(b.raw_score || 0) - Number(a.raw_score || 0) || String(a.doc_id).localeCompare(String(b.doc_id)))
    .slice(0, Math.max(1, Number(options.totalLimit || 60)))
    .map((row, index) => ({ ...row, channel: 'graph', rank: index + 1 }));
}

// Reuse the query embedding to select one relevant chunk in each one-hop
// neighbor. Metadata-only links must not inject arbitrary leading paragraphs.
async function searchWikiGraphEvidence(dataRoot, candidates, queryText, queryVector, options: any = {}) {
  if (!candidates.length) return [];
  const filter = `(${options.filter}) AND (${docRevisionPredicate(candidates)})`;
  const common = { filter, limit: candidates.length, maxChunksPerDoc: 1,
    signal: options.signal, deadlineMs: options.deadlineMs };
  let chunks = [];
  if (queryVector) {
    chunks = await searchWikiAnnChunks(dataRoot, queryVector, { ...common,
      tableName: options.vectorsTable, refineFactor: options.refineFactor, scoreThreshold: options.scoreThreshold });
  } else {
    chunks = await searchWikiBm25Chunks(dataRoot, queryText, { ...common, tableName: options.chunksTable });
  }
  const byDoc = new Map();
  for (const chunk of chunks) if (!byDoc.has(String(chunk.doc_id))) byDoc.set(String(chunk.doc_id), chunk);
  return candidates.filter(row => byDoc.has(row.doc_id)).map(row => ({
    ...byDoc.get(row.doc_id), ...row, channel: 'graph'
  }));
}

async function timedCall(fn) {
  const startedAt = performance.now();
  try {
    return { value: await fn(), ms: performance.now() - startedAt, error: null };
  } catch (error) {
    return { value: [], ms: performance.now() - startedAt, error };
  }
}

function normalizeAnnRefineFactor(value) {
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : 10;
}

function normalizeSearchConfig(config: any = {}) {
  const cfg = wikiConfig(config);
  return {
    ...cfg,
    searchRankingMode: cfg.searchRankingMode === 'weighted_rrf' ? 'weighted_rrf' : 'vector_first',
    annEnabled: cfg.annEnabled !== false && cfg.semanticSearchEnabled !== false,
    annLimit: Math.max(1, Math.min(1000, Number(cfg.annLimit || cfg.semanticLimit || 60))),
    annRefineFactor: normalizeAnnRefineFactor(cfg.annRefineFactor),
    bm25Limit: Math.max(1, Math.min(1000, Number(cfg.bm25Limit || 40))),
    ngramLimit: Math.max(1, Math.min(1000, Number(cfg.ngramLimit || 40))),
    exactLimit: Math.max(1, Math.min(1000, Number(cfg.exactLimit || 20))),
    graphEnabled: cfg.graphEnabled !== false,
    graphAppendTopN: Math.max(0, Math.min(1000, Math.floor(Number(cfg.graphAppendTopN ?? 3)))),
    graphSeedLimit: Math.max(1, Math.min(100, Number(cfg.graphSeedLimit || 5))),
    graphPerSeedLimit: Math.max(1, Math.min(100, Number(cfg.graphPerSeedLimit || 2))),
    graphTotalLimit: Math.max(1, Math.min(1000, Number(cfg.graphTotalLimit || 10))),
    rrfK: Math.max(1, Number(cfg.rrfK || 60)),
    annWeight: Math.max(0, Number(cfg.annWeight ?? 1)),
    bm25Weight: Math.max(0, Number(cfg.bm25Weight ?? 0.85)),
    ngramWeight: Math.max(0, Number(cfg.ngramWeight ?? 0.7)),
    exactWeight: Math.max(0, Number(cfg.exactWeight ?? 1.2)),
    graphWeight: Math.max(0, Number(cfg.graphWeight ?? 0.2)),
    maxChunksPerDoc: Math.max(1, Math.min(10, Number(cfg.maxChunksPerDoc || 3)))
  };
}

function candidateConfig(cfg) {
  return {
    searchRankingMode: cfg.searchRankingMode,
    rrfK: cfg.rrfK,
    annWeight: cfg.annWeight,
    bm25Weight: cfg.bm25Weight,
    ngramWeight: cfg.ngramWeight,
    exactWeight: cfg.exactWeight,
    graphWeight: cfg.graphWeight,
    maxChunksPerDoc: cfg.maxChunksPerDoc
  };
}

function headAllowed(head, filterState, input: any = {}, config: any = {}) {
  if (!head || head.deleted === true || String(head.status || '') !== 'active') return false;
  if (!filterState.layers.includes(String(head.layer || ''))) return false;
  const cfg = wikiConfig(config);
  const freshness = String(head.freshness_status || 'current');
  if (!filterState.rawOnly && freshness === 'conflict') return false;
  if (
    !filterState.rawOnly &&
    input.includeNeedsRefreshInRag !== true &&
    cfg.includeNeedsRefreshInRag !== true &&
    freshness !== 'current'
  ) return false;
  const types = normalizeStringArray(input.types || input.type);
  if (types.length && !types.includes(String(head.doc_type || ''))) return false;
  const headTags = new Set(normalizeStringArray(head.tags));
  const tagsAny = normalizeStringArray(input.tagsAny || input.tags_any);
  const tagsAll = normalizeStringArray(input.tagsAll || input.tags_all);
  if (tagsAny.length && !tagsAny.some((tag) => headTags.has(tag))) return false;
  if (tagsAll.length && !tagsAll.every((tag) => headTags.has(tag))) return false;
  return true;
}

function matchedChunkRows(candidate, fetchedRows, head, maxChunks) {
  const currentRevision = Number(head.current_revision || 0);
  const byId = new Map((Array.isArray(fetchedRows) ? fetchedRows : [])
    .filter((row) => String(row.doc_id || '') === String(head.doc_id || ''))
    .filter((row) => Number(row.revision || 0) === currentRevision)
    .map((row) => [String(row.chunk_id || ''), row]));
  const requested = (Array.isArray(candidate?.matched_chunks) ? candidate.matched_chunks : [])
    .filter((chunk) => Number(chunk.revision || currentRevision) === currentRevision);
  const orderedIds = requested.map((chunk) => String(chunk.chunk_id || '')).filter(Boolean);
  const fallbackRows = Array.from(byId.values()).sort((a, b) => Number(a.chunk_index || 0) - Number(b.chunk_index || 0));
  const selected = [];
  for (const chunkId of orderedIds) {
    const row = byId.get(chunkId);
    if (row && !selected.includes(row)) selected.push(row);
  }
  for (const row of fallbackRows) {
    if (selected.length >= maxChunks) break;
    if (!selected.includes(row)) selected.push(row);
  }
  const sourceByChunk = new Map(requested.map((chunk) => [String(chunk.chunk_id || ''), chunk]));
  return selected.slice(0, maxChunks).map((row) => {
    const evidence: any = sourceByChunk.get(String(row.chunk_id || '')) || {};
    return {
      chunk_id: String(row.chunk_id || ''),
      chunk_index: Number(row.chunk_index || 0),
      heading: String(row.heading || ''),
      text: String(row.chunk_text || ''),
      char_start: Number(row.char_start || 0),
      char_end: Number(row.char_end || 0),
      start_line: Number(row.start_line || 1),
      end_line: Number(row.end_line || 1),
      score: Number(candidate.search_score || 0),
      sources: Array.isArray(evidence.sources) && evidence.sources.length
        ? evidence.sources
        : Array.isArray(candidate.search_sources) ? candidate.search_sources : []
    };
  });
}

async function searchWikiLanceHybrid(dataRoot, input: any = {}, config: any = {}) {
  const totalStartedAt = performance.now();
  const { searchDeadline, withinSearchBudget, ANN_RESERVE_MS } = require('./searchBudget');
  const deadlineMs = searchDeadline(input.deadlineMs);
  const bounded = (fn, reserve = 0) => withinSearchBudget(fn, deadlineMs - reserve, input.signal);
  const queryText = String(input.query || '').trim().slice(0, 4000);
  const maxDocuments = input.paginatedRetrieval === true ? MAX_PAGINATED_RAG_DOCS : 100;
  const limit = Math.max(1, Math.min(maxDocuments, Number(input.limit || 25)));
  const cfg = normalizeSearchConfig(config);
  const vectorFirst = cfg.searchRankingMode === 'vector_first';
  const selectionConfig = { ...cfg, limit, includeGraph: cfg.graphEnabled && input.graph !== false };
  let selectionTrace: any = null;
  const warnings = [];
  const timings: any = {
    total_ms: 0, manifest_ms: 0, query_prepare_ms: 0, embedding_ms: 0, ann_ms: 0,
    bm25_ms: 0, ngram_ms: 0, seed_rrf_ms: 0, graph_ms: 0,
    final_rrf_ms: 0, selection_ms: 0, head_validate_ms: 0, fetch_ms: 0
  };
  if (!queryText) return input.debug === true ? { hits: [], debug: { backend: 'lance_hybrid', candidateCounts: {}, timings } } : [];

  const manifestStartedAt = performance.now();
  const manifestResult = await timedCall(() => bounded(() => readActiveWikiSearchManifest(dataRoot, config)));
  const manifest = manifestResult.error ? null : manifestResult.value;
  timings.manifest_ms = performance.now() - manifestStartedAt;
  if (!manifest) {
    timings.total_ms = performance.now() - totalStartedAt;
    const debug = {
      backend: 'lance_hybrid', schemaVersion: WIKI_SEARCH_SCHEMA_VERSION, generation: 0,
      candidateCounts: { ann: 0, bm25: 0, ngram: 0, exact: 0, graph: 0, merged: 0, headValidated: 0, returned: 0 },
      timings,
      sourceWarnings: [{ channel: 'index', code: manifestResult.error ? 'wiki_search_budget_exhausted' : 'wiki_search_index_not_ready' }]
    };
    return input.debug === true ? { hits: [], debug } : [];
  }

  const prepareStartedAt = performance.now();
  const filterState = compileWikiSearchFilter(input, config);
  const candidateLimit = Math.max(limit, Math.min(1000, Number(input.candidateLimit || input.retrievalLimit || Math.max(60, limit * 5))));
  const bm25Limit = Math.max(limit, Math.min(candidateLimit, Number(input.bm25Limit || cfg.bm25Limit)));
  const ngramLimit = Math.max(limit, Math.min(candidateLimit, Number(input.ngramLimit || cfg.ngramLimit)));
  const annLimit = Math.max(limit, Math.min(candidateLimit * 3, Number(input.annLimit || input.semanticLimit || cfg.annLimit)));
  timings.query_prepare_ms = performance.now() - prepareStartedAt;

  // Keep validated evidence for this request while optional channels are still
  // running. A slow embedding/graph query must not consume the time needed to
  // read bodies for documents the lexical search has already found.
  const headById = new Map<any, any>();
  const fetchedById = new Map<any, any>();
  const hydratedKeys = new Set();
  const hydrationKey = (candidate) => JSON.stringify([
    candidate.doc_id,
    candidate.search_tier,
    headById.get(String(candidate.doc_id || ''))?.current_revision,
    (candidate.matched_chunks || []).map((chunk) => chunk.chunk_id)
  ]);
  const hydrateCandidates = async (candidates, refreshHeads = false, applySelection = false) => {
    const headStartedAt = performance.now();
    const missingIds = candidates.map((row) => String(row.doc_id || '')).filter((id) => refreshHeads || !headById.has(id));
    if (missingIds.length) {
      const result = await timedCall(() => bounded(() => readWikiSearchHeads(dataRoot, missingIds, { tableName: manifest.heads_table })));
      // Recheck current revisions after optional searches; prefetched bodies
      // must not restore a document that was deleted or superseded meanwhile.
      if (refreshHeads) for (const id of missingIds) headById.delete(id);
      for (const head of result.value || []) headById.set(String(head.doc_id || ''), head);
      if (result.error) warnings.push({ channel: 'head', code: 'head_validation_unavailable', error: result.error.message });
    }
    let validated = candidates.filter((candidate) => {
      const head = headById.get(String(candidate.doc_id || ''));
      if (!headAllowed(head, filterState, input, config)) return false;
      const revisions = (candidate.matched_chunks || []).map((chunk) => Number(chunk.revision || 0)).filter((value) => value > 0);
      return !revisions.length || revisions.some((value) => value === Number(head.current_revision || 0));
    });
    const headValidatedCount = validated.length;
    timings.head_validate_ms += performance.now() - headStartedAt;
    if (applySelection && vectorFirst) {
      const selectionStartedAt = performance.now();
      const selection = selectWikiCandidatesVectorFirst(validated, selectionConfig);
      validated = selection.hits;
      selectionTrace = { ...selection.trace, headValidatedCount, headRejected: candidates.length - headValidatedCount };
      timings.selection_ms += performance.now() - selectionStartedAt;
    } else validated = validated.slice(0, limit);

    const pending = validated.filter((candidate) => !hydratedKeys.has(hydrationKey(candidate)));
    if (pending.length) {
      const fetchStartedAt = performance.now();
      const result = await timedCall(() => bounded(() => fetchWikiSearchHitChunks(dataRoot, pending, headById, {
        tableName: manifest.chunks_table, maxChunksPerDoc: cfg.maxChunksPerDoc
      })));
      if (result.error) {
        warnings.push({ channel: 'fetch', code: 'chunk_fetch_unavailable', error: result.error.message });
      } else {
        for (const row of result.value.rows) fetchedById.set(String(row.chunk_id || ''), row);
        warnings.push(...result.value.warnings);
        for (const candidate of pending) hydratedKeys.add(hydrationKey(candidate));
      }
      timings.fetch_ms += performance.now() - fetchStartedAt;
    }
    return validated;
  };

  const bm25Promise = timedCall(() => bounded((signal) => searchWikiBm25Chunks(dataRoot, queryText, {
    tableName: manifest.chunks_table, filter: filterState.predicate, limit: bm25Limit,
    signal, deadlineMs: deadlineMs - ANN_RESERVE_MS, maxChunksPerDoc: cfg.maxChunksPerDoc
  }), ANN_RESERVE_MS));
  const ngramPromise = timedCall(() => bounded((signal) => searchWikiNgramChunks(dataRoot, queryText, {
    tableName: manifest.chunks_table, filter: filterState.predicate, limit: ngramLimit,
    signal, deadlineMs: deadlineMs - ANN_RESERVE_MS, maxChunksPerDoc: cfg.maxChunksPerDoc
  }), ANN_RESERVE_MS));
  const vectorsTable = wikiSearchEmbeddingMatches(manifest, cfg) ? manifest.vectors_table : '';
  let queryVector = null;
  const annPromise = cfg.annEnabled && input.ann !== false && input.semantic !== false && !filterState.rawOnly && vectorsTable && isWikiEmbeddingEnabled(cfg)
    ? timedCall(() => bounded(async (signal) => {
        const embeddingStartedAt = performance.now();
        let vector;
        try {
          const embedded = await queryEmbeddingCache.get(dataRoot, queryText, cfg, { signal, generation: manifest.generation });
          vector = embedded.vector;
          timings.embedding_cache_hit = Number(embedded.cacheHit);
          queryVector = vector;
        } finally {
          timings.embedding_ms = performance.now() - embeddingStartedAt;
        }
        if (signal.aborted) throw signal.reason;
        const annStartedAt = performance.now();
        const rows = await searchWikiAnnChunks(dataRoot, vector, {
          tableName: vectorsTable,
          filter: filterState.predicate,
          limit: annLimit,
          signal, deadlineMs: deadlineMs - ANN_RESERVE_MS, maxChunksPerDoc: cfg.maxChunksPerDoc,
          refineFactor: cfg.annRefineFactor,
          scoreThreshold: Number(input.semanticScoreThreshold ?? cfg.semanticScoreThreshold ?? 0.7)
        });
        timings.ann_ms = performance.now() - annStartedAt;
        return rows;
      }, ANN_RESERVE_MS))
    : Promise.resolve({ value: [], ms: 0, error: null });
  const [bm25Result, ngramResult] = await Promise.all([bm25Promise, ngramPromise]);
  timings.bm25_ms = bm25Result.ms;
  timings.ngram_ms = ngramResult.ms;
  if (bm25Result.error) warnings.push({ channel: 'bm25', code: 'bm25_unavailable', error: bm25Result.error.message });
  if (ngramResult.error) warnings.push({ channel: 'ngram', code: 'ngram_unavailable', error: ngramResult.error.message });

  const bm25Rows = bm25Result.value || [];
  const ngramRows = ngramResult.value || [];
  const exactRows = exactRowsFromNgram(ngramRows, queryText, cfg.exactLimit);
  const groups: any = {
    bm25: groupWikiChunkCandidatesByDoc(bm25Rows, 'bm25', candidateLimit),
    ngram: groupWikiChunkCandidatesByDoc(ngramRows, 'ngram', candidateLimit),
    exact: groupWikiChunkCandidatesByDoc(exactRows, 'exact', candidateLimit)
  };
  const fusionConfig = candidateConfig(cfg);
  const lexicalMerged = mergeWikiDocumentCandidates(groups, fusionConfig);
  const lexicalRanked = vectorFirst ? selectWikiCandidatesVectorFirst(lexicalMerged, selectionConfig).hits
    : rankWikiCandidatesByWeightedRrf(lexicalMerged, fusionConfig);
  const [annResult] = await Promise.all([
    annPromise,
    hydrateCandidates(lexicalRanked.slice(0, Math.max(50, limit * 3)))
  ]);
  if (annResult.error) warnings.push({ channel: 'ann', code: 'ann_unavailable', error: annResult.error.message });
  groups.ann = groupWikiChunkCandidatesByDoc(annResult.value || [], 'ann', candidateLimit);
  const seedRrfStartedAt = performance.now();
  let merged = mergeWikiDocumentCandidates(groups, candidateConfig(cfg));
  let ranked = vectorFirst ? selectWikiCandidatesVectorFirst(merged, selectionConfig).hits
    : rankWikiCandidatesByWeightedRrf(merged, fusionConfig);
  timings.seed_rrf_ms = performance.now() - seedRrfStartedAt;

  let graphRows = [];
  if (selectionConfig.includeGraph && (!vectorFirst || cfg.graphAppendTopN > 0) && !filterState.rawOnly && ranked.length) {
    // Validate seeds and retain their bodies before optional graph I/O. A graph
    // timeout must never discard already retrieved dense/lexical evidence.
    const baseHits = vectorFirst ? await hydrateCandidates(merged, true, true) : ranked;
    const seeds = vectorFirst ? baseHits.filter(row => row.search_tier === 'dense') : ranked;
    const graphResult = await timedCall(() => bounded(async (signal) => {
      const neighbors = await searchWikiGraphCandidates(dataRoot, seeds, {
        tableName: manifest.edges_table, headsTable: manifest.heads_table,
        seedLimit: cfg.graphSeedLimit, perSeedLimit: cfg.graphPerSeedLimit, totalLimit: cfg.graphTotalLimit,
        directOnly: vectorFirst, excludeDocIds: baseHits.map(row => row.doc_id),
        signal,
        allowHead: head => headAllowed(head, filterState, input, config)
      });
      if (!vectorFirst || !neighbors.length) return neighbors;
      if (signal.aborted) throw signal.reason;
      return searchWikiGraphEvidence(dataRoot, neighbors, queryText, queryVector, {
        filter: filterState.predicate, vectorsTable, chunksTable: manifest.chunks_table,
        signal, deadlineMs: deadlineMs - ANN_RESERVE_MS, refineFactor: cfg.annRefineFactor,
        scoreThreshold: Number(input.semanticScoreThreshold ?? cfg.semanticScoreThreshold ?? 0.7)
      });
    }, ANN_RESERVE_MS));
    timings.graph_ms = graphResult.ms;
    graphRows = graphResult.value || [];
    if (graphResult.error) warnings.push({ channel: 'graph', code: 'graph_unavailable', error: graphResult.error.message });
  }
  const finalRrfStartedAt = performance.now();
  groups.graph = groupWikiChunkCandidatesByDoc(graphRows, 'graph', candidateLimit);
  merged = mergeWikiDocumentCandidates(groups, candidateConfig(cfg));
  ranked = vectorFirst ? merged : rankWikiCandidatesByWeightedRrf(merged, fusionConfig).slice(0, Math.max(50, limit * 3));
  timings.final_rrf_ms = performance.now() - finalRrfStartedAt;

  const validated = await hydrateCandidates(ranked, true, true);
  const fetchedRows = Array.from(fetchedById.values());
  const hits = validated.map((candidate) => {
    const head = headById.get(String(candidate.doc_id || ''));
    const graphIds = new Set((candidate.matched_chunks || []).map(chunk => chunk.chunk_id));
    const matchedChunks = matchedChunkRows(candidate, candidate.search_tier === 'graph_expand'
      ? fetchedRows.filter(row => graphIds.has(row.chunk_id)) : fetchedRows,
    head, candidate.search_tier === 'graph_expand' ? 1 : cfg.maxChunksPerDoc);
    const retrievalText = matchedChunks.map((chunk) => {
      const heading = String(chunk.heading || '').trim();
      return heading ? `## ${heading}\n\n${chunk.text}` : chunk.text;
    }).filter(Boolean).join('\n\n');
    return {
      ...candidate,
      ...head,
      id: String(head.doc_id || ''),
      doc_id: String(head.doc_id || ''),
      revision: Number(head.current_revision || 0),
      type: String(head.doc_type || ''),
      tags: normalizeStringArray(head.tags),
      matched_chunks: matchedChunks,
      retrieval_text: retrievalText || String(head.summary || '')
    };
  }).filter(hit => hit.search_tier !== 'graph_expand' || hit.matched_chunks.length > 0);
  timings.total_ms = performance.now() - totalStartedAt;
  timings.semantic_ms = timings.embedding_ms + timings.ann_ms;
  timings.trigram_ms = timings.ngram_ms;
  timings.ranking_ms = timings.final_rrf_ms + timings.selection_ms;
  timings.hydrate_ms = 0;
  const candidateCounts = {
    ann: groups.ann.length,
    bm25: groups.bm25.length,
    ngram: groups.ngram.length,
    exact: groups.exact.length,
    graph: groups.graph.length,
    merged: merged.length,
    headValidated: validated.length,
    returned: hits.length,
    semantic: groups.ann.length,
    trigram: groups.ngram.length
  };
  if (input.debug !== true) return hits;
  return {
    hits,
    debug: {
      backend: 'lance_hybrid',
      schemaVersion: WIKI_SEARCH_SCHEMA_VERSION,
      generation: manifest.generation,
      candidateLimit,
      candidateCounts,
      selection: selectionTrace || { mode: 'weighted_rrf', limit },
      timings,
      sourceWarnings: warnings,
      mergedHits: hits.map((row, index) => ({
        rank: index + 1, id: row.id, path: row.path, title: row.title,
        sources: row.search_sources, ranks: row.search_rank_details, score: row.search_score,
        order: row.search_order, tier: row.search_tier, scoreKind: row.search_score_kind
      }))
    }
  };
}

async function finalizeWikiSearchGeneration(dataRoot, generation, config: any = {}, options: any = {}) {
  const names = wikiSearchTableNames(generation, config);
  const tables = await Promise.all([
    openWikiSearchTable(dataRoot, names.chunks),
    openWikiSearchTable(dataRoot, names.vectors),
    openWikiSearchTable(dataRoot, names.edges),
    openWikiSearchTable(dataRoot, names.heads)
  ]);
  if (options.optimize === true) {
    options.onPhase?.('optimizing');
    for (const [index, table] of tables.entries()) {
      if (index === 1 && options.optimizeVectors === false) continue;
      if (table && typeof table.optimize === 'function') await table.optimize();
    }
  }
  options.onPhase?.('indexing');
  return ensureWikiSearchGenerationIndexes(dataRoot, generation, config);
}

async function verifyWikiSearchGeneration(dataRoot, generation, expectedDocuments: any[] = [], config: any = {}) {
  const names = wikiSearchTableNames(generation, config);
  const [chunks, vectors, edges, heads] = await Promise.all([
    openWikiSearchTable(dataRoot, names.chunks),
    openWikiSearchTable(dataRoot, names.vectors),
    openWikiSearchTable(dataRoot, names.edges),
    openWikiSearchTable(dataRoot, names.heads)
  ]);
  if (!chunks || !edges || !heads) throw new Error('wiki_search_generation_missing');
  const expected = (Array.isArray(expectedDocuments) ? expectedDocuments : [])
    .filter((doc) => doc?.id && String(doc.status || 'active') === 'active');
  const rowLimit = Math.max(10, expected.length * 32);
  const [headRows, chunkRows, vectorRows, indices] = await Promise.all([
    heads.query().limit(Math.max(10, expected.length + 10)).toArray(),
    chunks.query().limit(rowLimit).toArray(),
    vectors ? vectors.query().limit(rowLimit).toArray() : Promise.resolve([]),
    Promise.all([listIndices(chunks), vectors ? listIndices(vectors) : [], listIndices(edges), listIndices(heads)])
  ]);
  const errors = [];
  const headById = new Map(headRows.filter((row) => !row.deleted).map((row) => [String(row.doc_id || ''), row]));
  const chunkCountByDoc = new Map();
  for (const row of chunkRows) {
    const id = String(row.doc_id || '');
    chunkCountByDoc.set(id, Number(chunkCountByDoc.get(id) || 0) + 1);
    if (!headById.has(id)) errors.push(`orphan_chunk:${id}`);
  }
  for (const doc of expected) {
    const head: any = headById.get(String(doc.id || ''));
    if (!head) {
      errors.push(`head_missing:${doc.id}`);
      continue;
    }
    if (Number(head.current_revision || 0) !== Number(doc.revision || 0)) errors.push(`head_revision:${doc.id}`);
    if (String(head.content_hash || '') !== String(doc.content_hash || '')) errors.push(`head_hash:${doc.id}`);
    if (Number(chunkCountByDoc.get(String(doc.id || '')) || 0) <= 0) errors.push(`chunk_missing:${doc.id}`);
  }
  if (headById.size !== expected.length) errors.push(`head_count:${headById.size}:${expected.length}`);
  const [chunkIndices, vectorIndices, edgeIndices, headIndices] = indices;
  const required = {
    bm25: hasColumnIndex(chunkIndices, 'search_text'),
    ngram: hasColumnIndex(chunkIndices, 'identifier_text'),
    tags: hasColumnIndex(chunkIndices, 'tags'),
    chunkId: hasColumnIndex(chunkIndices, 'chunk_id'),
    graphFrom: hasColumnIndex(edgeIndices, 'from_doc_id'),
    graphTo: hasColumnIndex(edgeIndices, 'to_doc_id'),
    headDocId: hasColumnIndex(headIndices, 'doc_id'),
    ann: !vectors || vectorRows.length < WIKI_SEARCH_VECTOR_INDEX_MIN_ROWS || hasColumnIndex(vectorIndices, 'vector')
  };
  for (const [key, ready] of Object.entries(required)) if (!ready) errors.push(`index_missing:${key}`);
  return {
    ok: errors.length === 0,
    generation: Number(generation || 0),
    expectedDocuments: expected.length,
    rows: { chunks: chunkRows.length, vectors: vectorRows.length, heads: headById.size },
    required,
    errors: [...new Set(errors)].slice(0, 100)
  };
}

async function getWikiSearchDiagnostics(dataRoot, config: any = {}) {
  const support = searchIndexSupport();
  const manifest = support.ok ? await readActiveWikiSearchManifest(dataRoot, config).catch(() => null) : null;
  if (!support.ok || !manifest) {
    return {
      ...support,
      ready: false,
      generation: 0,
      manifest: null,
      tables: {},
      reason: support.ok ? 'wiki_search_index_not_ready' : support.reason
    };
  }
  const rows: any = {};
  const indices: any = {};
  const embeddingChanged = Boolean(manifest.vectors_table) && !wikiSearchEmbeddingMatches(manifest, config);
  for (const [key, tableName] of Object.entries({
    chunks: manifest.chunks_table,
    vectors: embeddingChanged ? '' : manifest.vectors_table,
    edges: manifest.edges_table,
    heads: manifest.heads_table
  })) {
    if (!tableName) {
      rows[key] = 0;
      indices[key] = [];
      continue;
    }
    const table = await openWikiSearchTable(dataRoot, tableName).catch(() => null);
    rows[key] = table ? Number(await table.countRows().catch(() => 0)) : 0;
    indices[key] = table ? await listIndices(table) : [];
  }
  const required = {
    bm25: hasColumnIndex(indices.chunks, 'search_text'),
    ngram: hasColumnIndex(indices.chunks, 'identifier_text'),
    tags: hasColumnIndex(indices.chunks, 'tags'),
    chunkId: hasColumnIndex(indices.chunks, 'chunk_id'),
    graphFrom: hasColumnIndex(indices.edges, 'from_doc_id'),
    graphTo: hasColumnIndex(indices.edges, 'to_doc_id'),
    headDocId: hasColumnIndex(indices.heads, 'doc_id'),
    ann: hasColumnIndex(indices.vectors, 'vector') || rows.vectors < WIKI_SEARCH_VECTOR_INDEX_MIN_ROWS
  };
  const ready = Object.values(required).every(Boolean);
  return {
    ...support,
    ready,
    generation: manifest.generation,
    manifest,
    tables: rows,
    indices,
    required,
    reason: ready ? (embeddingChanged ? 'wiki_search_embedding_model_changed' : '') : 'wiki_search_required_index_missing'
  };
}

async function dropWikiSearchGeneration(dataRoot, generation, config: any = {}) {
  const manifest = await readActiveWikiSearchManifest(dataRoot, config, { fresh: true }).catch(() => null);
  if (manifest && Number(manifest.generation) === Number(generation)) {
    throw new Error('wiki_search_active_generation_delete_blocked');
  }
  const names = wikiSearchTableNames(generation, config);
  const db = await openWikiSearchDb(dataRoot, { create: false });
  if (!db) return { ok: true, dropped: [] };
  const existing = await db.tableNames();
  const dropped = [];
  for (const name of [names.chunks, names.vectors, names.edges, names.heads]) {
    if (!existing.includes(name)) continue;
    await db.dropTable(name);
    tableCache.delete(tableCacheKey(dataRoot, name));
    dropped.push(name);
  }
  return { ok: true, dropped };
}

async function cleanupWikiSearchGenerations(dataRoot, config: any = {}, options: any = {}) {
  const db = await openWikiSearchDb(dataRoot, { create: false });
  if (!db) return { ok: true, kept: [], dropped: [] };
  const manifest = await readActiveWikiSearchManifest(dataRoot, config, { fresh: true }).catch(() => null);
  const tableNames: string[] = await db.tableNames();
  const parsedGenerations: number[] = tableNames.map((name) => {
    const match = String(name || '').match(/^wiki_search_(?:chunks|vectors|edges|heads)_v2_g(\d{6})/);
    return match ? Number(match[1]) : 0;
  }).filter((value) => value > 0);
  const generations: number[] = Array.from(new Set<number>(parsedGenerations)).sort((a, b) => b - a);
  const retention = Math.max(2, Math.min(10, Number(options.retention || wikiConfig(config).searchGenerationRetention || 2)));
  const kept: number[] = generations.slice(0, retention);
  if (manifest && !kept.includes(Number(manifest.generation))) kept.push(Number(manifest.generation));
  const dropped = [];
  for (const generation of generations) {
    if (kept.includes(generation)) continue;
    const result = await dropWikiSearchGeneration(dataRoot, generation, config);
    dropped.push(...result.dropped);
  }
  return { ok: true, kept: kept.sort((a, b) => b - a), dropped };
}

async function optimizeWikiSearchIndex(dataRoot, config: any = {}, options: any = {}) {
  const manifest = await readActiveWikiSearchManifest(dataRoot, config, { fresh: true });
  if (!manifest) throw new Error('wiki_search_index_not_ready');
  await finalizeWikiSearchGeneration(dataRoot, manifest.generation, config, { optimize: true });
  const cleanup = options.cleanup === false
    ? { ok: true, kept: [manifest.generation], dropped: [] }
    : await cleanupWikiSearchGenerations(dataRoot, config, options);
  const diagnostics = await getWikiSearchDiagnostics(dataRoot, config);
  return { ok: diagnostics.ready === true, generation: manifest.generation, cleanup, diagnostics };
}

async function closeWikiSearchDbs(dataRoot = null) {
  queryEmbeddingCache.clear(dataRoot);
  const rootKey = dataRoot ? wikiSearchDirKey(dataRoot) : '';
  let closedTables = 0;
  let closedDbs = 0;
  const errors = [];
  for (const [key, promise] of Array.from(tableCache.entries())) {
    if (rootKey && !String(key).startsWith(`${rootKey}\n`)) continue;
    tableCache.delete(key);
    try {
      const table = await promise;
      if (table && typeof table.close === 'function') await table.close();
      closedTables += 1;
    } catch (err) {
      errors.push(err?.message || String(err || 'table_close_failed'));
    }
  }
  for (const [key, promise] of Array.from(connectionCache.entries())) {
    if (rootKey && key !== rootKey) continue;
    connectionCache.delete(key);
    try {
      const db = await promise;
      if (db && typeof db.close === 'function') await db.close();
      closedDbs += 1;
    } catch (err) {
      errors.push(err?.message || String(err || 'db_close_failed'));
    }
  }
  clearWikiSearchManifestCache(dataRoot);
  return { ok: errors.length === 0, closedTables, closedDbs, errors };
}

module.exports = {
  WIKI_SEARCH_SCHEMA_VERSION,
  WIKI_SEARCH_META_TABLE,
  searchIndexSupport,
  wikiSearchTableNames,
  wikiSearchEmbeddingMatches,
  openWikiSearchDb,
  createWikiSearchGeneration,
  ensureWikiSearchGenerationIndexes,
  finalizeWikiSearchGeneration,
  verifyWikiSearchGeneration,
  readActiveWikiSearchManifest,
  writeActiveWikiSearchManifest,
  clearWikiSearchManifestCache,
  getWikiSearchDiagnostics,
  upsertWikiSearchChunks,
  upsertWikiSearchVectors,
  readWikiEmbeddingCache,
  writeWikiEmbeddingCache,
  embeddingCacheKeyForText,
  replaceWikiSearchEdges,
  commitWikiSearchHeads,
  markWikiSearchHeadsDeleted,
  deleteWikiSearchDocuments,
  cleanupWikiSearchRevisions,
  searchWikiAnnChunks,
  searchWikiBm25Chunks,
  searchWikiNgramChunks,
  searchWikiGraphCandidates,
  readWikiSearchHeads,
  fetchWikiSearchChunks,
  fetchWikiSearchHitChunks,
  readWikiSearchDocument,
  searchWikiLanceHybrid,
  optimizeWikiSearchIndex,
  cleanupWikiSearchGenerations,
  dropWikiSearchGeneration,
  closeWikiSearchDbs
};
