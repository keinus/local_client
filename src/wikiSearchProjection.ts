const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const {
  buildWikiVectorChunks,
  embedDocumentTextsBatched,
  normalizeWikiEmbeddingConfig,
  isWikiEmbeddingEnabled
} = require('./wikiVectorStore');
const {
  upsertWikiSearchChunks,
  upsertWikiSearchVectors,
  readWikiEmbeddingCache,
  writeWikiEmbeddingCache,
  embeddingCacheKeyForText,
  replaceWikiSearchEdges,
  commitWikiSearchHeads,
  cleanupWikiSearchRevisions,
  markWikiSearchHeadsDeleted,
  deleteWikiSearchDocuments,
  fetchWikiSearchChunks
} = require('./wikiSearchStore');
const {
  WIKI_SEARCH_CHANNEL_MASK,
  WIKI_SEARCH_ALL_MASK
} = require('./wikiSearchTypes');

// Match a bundled document by content and model, never by title or path alone.
// Edited documents fall through to normal chunk-level embedding.
function bundledVectors(items, config) {
  const map = new Map();
  const cfg = normalizeWikiEmbeddingConfig(config);
  if (cfg.provider !== 'local_transformers' || !items.length) return map;
  const root = require('./paths').resolveTransformersModelRoot();
  if (!root) return map;
  const file = require('node:path').join(root, '..', 'default-kb-tiny-v1.sqlite');
  if (!require('node:fs').existsSync(file)) return map;
  const db = new (require('better-sqlite3'))(file, { readonly: true, fileMustExist: true });
  try {
    const lookup = db.prepare('SELECT vector FROM embeddings WHERE key=?').pluck();
    for (const { doc } of items) {
      const key = crypto.createHash('sha256')
        .update(JSON.stringify([cfg.model, doc.title, doc.summary, doc.body_markdown])).digest('hex');
      const bytes = lookup.get(key);
      if (bytes?.length === cfg.dimensions * 4) {
        map.set(String(doc.id), new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
      }
    }
  } finally {
    db.close();
  }
  return map;
}

function asObject(value): any {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function wikiConfig(config: any = {}) {
  return asObject(config.wiki || config);
}

function uniqueStrings(values, limit = 100) {
  return [...new Set((Array.isArray(values) ? values : String(values || '').split(/[\s,]+/))
    .map((value) => String(value || '').trim())
    .filter(Boolean))].slice(0, limit);
}

function tagsForDoc(doc) {
  if (Array.isArray(doc?.tags)) return uniqueStrings(doc.tags, 64);
  try {
    const parsed = JSON.parse(String(doc?.tags_json || '[]'));
    if (Array.isArray(parsed)) return uniqueStrings(parsed, 64);
  } catch {
    // Fall through to the denormalized field.
  }
  return uniqueStrings(doc?.tags_text || '', 64);
}

function normalizeSearchText(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function identifierVariants(value) {
  const original = normalizeSearchText(value);
  const separated = original
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[\\/_\-.:@#%+~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const compact = separated.replace(/\s+/g, '');
  return uniqueStrings([original, separated, compact], 12).join(' ');
}

function buildLineMetadataLookup(body) {
  const text = String(body || '');
  const starts = [0];
  const headings = [''];
  let heading = '';
  let lineStart = 0;
  for (let index = 0; index <= text.length; index += 1) {
    if (index < text.length && text[index] !== '\n') continue;
    const line = text.slice(lineStart, index).replace(/\r$/, '');
    const match = line.match(/^#{1,6}\s+(.+)$/);
    if (match) heading = String(match[1] || '').trim();
    if (index < text.length) {
      starts.push(index + 1);
      headings.push(heading);
    }
    lineStart = index + 1;
  }
  return (offset) => {
    const target = Math.max(0, Math.min(text.length, Number(offset || 0)));
    let low = 0;
    let high = starts.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (starts[middle] <= target) low = middle + 1;
      else high = middle - 1;
    }
    const lineIndex = Math.max(0, high);
    return { line: lineIndex + 1, heading: headings[lineIndex] || '' };
  };
}

async function buildWikiSearchChunks(doc, config: any = {}, options: any = {}) {
  const body = String(doc?.body_markdown || doc?.body_text || '');
  const vectorChunks = await buildWikiVectorChunks(doc, config, {
    lexicalOnly: options.lexicalOnly === true || String(doc?.layer || '') !== 'wiki',
    boundaries: options.boundaries,
    onChunk: options.onChunk,
    onMetrics: options.onMetrics
  });
  const lineMetadata = buildLineMetadataLookup(body);
  return vectorChunks.map((chunk) => {
    const charStart = Math.max(0, Number(chunk.start_offset || 0));
    const charEnd = Math.max(charStart, Number(chunk.end_offset || 0));
    const rawText = charEnd > charStart ? body.slice(charStart, charEnd) : '';
    const chunkText = String(rawText || doc?.summary || doc?.title || doc?.path || '').trim();
    const start = lineMetadata(charStart);
    const end = lineMetadata(charEnd);
    return {
      chunk_id: String(chunk.chunk_id || ''),
      chunk_index: Number(chunk.chunk_index || 0),
      char_start: charStart,
      char_end: charEnd,
      start_line: start.line,
      end_line: Math.max(start.line, end.line),
      heading: start.heading || String(doc?.title || ''),
      chunk_text: chunkText,
      embedding_text: String(chunk.text || chunkText)
    };
  }).filter((chunk) => chunk.chunk_id && chunk.chunk_text);
}

function reusableWikiChunkBoundaries(doc, rows) {
  const body = String(doc?.body_markdown || doc?.body_text || '');
  const revision = Number(doc?.revision || 0);
  const contentHash = String(doc?.content_hash || '');
  const ordered = (Array.isArray(rows) ? rows : [])
    .filter((row) => String(row?.doc_id || '') === String(doc?.id || '') && Number(row?.revision || 0) === revision)
    .sort((a, b) => Number(a.chunk_index || 0) - Number(b.chunk_index || 0));
  if (!ordered.length) return null;
  let previous: any = null;
  for (let index = 0; index < ordered.length; index += 1) {
    const row = ordered[index];
    const start = Number(row.char_start || 0);
    const end = Number(row.char_end || 0);
    if (
      Number(row.chunk_index || 0) !== index ||
      !String(row.chunk_id || '') ||
      (contentHash && String(row.content_hash || '') && String(row.content_hash || '') !== contentHash) ||
      !Number.isInteger(start) || !Number.isInteger(end) ||
      start < 0 || end < start || end > body.length
    ) return null;
    if (body.trim()) {
      if (end <= start || String(body.slice(start, end)).trim() !== String(row.chunk_text || '').trim()) return null;
      if (index === 0 && start !== 0) return null;
      if (previous && (start <= Number(previous.char_start || 0) || end <= Number(previous.char_end || 0) || start > Number(previous.char_end || 0))) {
        return null;
      }
    } else if (ordered.length !== 1 || start !== 0 || end !== 0) {
      return null;
    }
    previous = row;
  }
  if (body.trim() && Number(ordered[ordered.length - 1].char_end || 0) !== body.length) return null;
  return ordered.map((row) => ({
    start: Number(row.char_start || 0),
    end: Number(row.char_end || 0)
  }));
}

function buildWikiSearchChunkRows(doc, chunks, generation, config: any = {}) {
  const tags = tagsForDoc(doc);
  const tagsText = tags.join(' ');
  const layer = String(doc?.layer || 'wiki');
  return (Array.isArray(chunks) ? chunks : []).map((chunk) => ({
    generation: Number(generation || 0),
    chunk_id: String(chunk.chunk_id || ''),
    doc_id: String(doc?.id || ''),
    revision: Number(doc?.revision || 0),
    chunk_index: Number(chunk.chunk_index || 0),
    heading: String(chunk.heading || ''),
    char_start: Number(chunk.char_start || 0),
    char_end: Number(chunk.char_end || 0),
    start_line: Number(chunk.start_line || 1),
    end_line: Number(chunk.end_line || 1),
    title: String(doc?.title || ''),
    path: String(doc?.path || ''),
    summary: String(doc?.summary || ''),
    chunk_text: String(chunk.chunk_text || ''),
    search_text: normalizeSearchText([
      doc?.title, doc?.summary, doc?.path, tagsText, chunk.heading, chunk.chunk_text
    ].filter(Boolean).join('\n')),
    identifier_text: identifierVariants([
      doc?.title, doc?.path, chunk.heading, tagsText
    ].filter(Boolean).join(' ')),
    tags,
    tags_text: tagsText,
    layer,
    doc_type: String(doc?.type || ''),
    status: String(doc?.status || 'active'),
    freshness_status: String(doc?.freshness_status || 'current'),
    source_kind: layer === 'raw' ? 'raw' : layer === 'wiki' ? 'materialized' : 'system',
    content_hash: String(doc?.content_hash || ''),
    updated_at: String(doc?.updated_at || new Date().toISOString())
  }));
}

function buildWikiSearchVectorRows(doc, chunks, vectors, generation, config: any = {}) {
  const embedding = normalizeWikiEmbeddingConfig(config);
  const layer = String(doc?.layer || 'wiki');
  return (Array.isArray(chunks) ? chunks : []).map((chunk, index) => ({
    generation: Number(generation || 0),
    chunk_id: String(chunk.chunk_id || ''),
    doc_id: String(doc?.id || ''),
    revision: Number(doc?.revision || 0),
    chunk_index: Number(chunk.chunk_index || 0),
    heading: String(chunk.heading || ''),
    char_start: Number(chunk.char_start || 0),
    char_end: Number(chunk.char_end || 0),
    start_line: Number(chunk.start_line || 1),
    end_line: Number(chunk.end_line || 1),
    title: String(doc?.title || ''),
    path: String(doc?.path || ''),
    summary: String(doc?.summary || ''),
    tags: tagsForDoc(doc),
    tags_text: tagsForDoc(doc).join(' '),
    layer,
    doc_type: String(doc?.type || ''),
    status: String(doc?.status || 'active'),
    freshness_status: String(doc?.freshness_status || 'current'),
    source_kind: layer === 'raw' ? 'raw' : layer === 'wiki' ? 'materialized' : 'system',
    content_hash: String(doc?.content_hash || ''),
    embedding_provider: embedding.provider,
    embedding_model: embedding.model,
    embedding_dimensions: embedding.dimensions || 384,
    vector: vectors[index]
  }));
}

function edgeId(parts) {
  return `wse_${crypto.createHash('sha256').update(parts.map((value) => String(value || '')).join('\n')).digest('hex').slice(0, 24)}`;
}

function buildWikiSearchEdgeRows(snapshot, generation) {
  const doc = snapshot?.doc || {};
  const rows = [];
  for (const link of Array.isArray(snapshot?.links) ? snapshot.links : []) {
    const fromDocId = String(link.from_doc_id || doc.id || '');
    const toDocId = String(link.to_doc_id || '');
    const fromPath = String(doc.path || link.from_path || '');
    const toPath = String(link.target_path || link.to_path || '');
    const score = Number(link.confidence || 1);
    const base = {
      generation: Number(generation || 0),
      owner_doc_id: fromDocId,
      from_doc_id: fromDocId,
      to_doc_id: toDocId,
      from_revision: Number(doc.revision || 0),
      to_revision: Number(link.to_revision || 0),
      from_path: fromPath,
      to_path: toPath,
      relation_type: String(link.link_type || 'link'),
      relation_key: toDocId || toPath,
      edge_score: score,
      content_hash: String(doc.content_hash || ''),
      updated_at: String(doc.updated_at || new Date().toISOString())
    };
    rows.push({ ...base, edge_id: edgeId([fromDocId, toDocId, toPath, 'outgoing']), direction: 'outgoing' });
  }
  for (const link of Array.isArray(snapshot?.sourceLinks) ? snapshot.sourceLinks : []) {
    const rawPath = String(link.raw_path || '');
    if (!rawPath) continue;
    rows.push({
      generation: Number(generation || 0),
      edge_id: edgeId([doc.id, rawPath, 'shared_evidence_source']),
      owner_doc_id: String(doc.id || ''),
      from_doc_id: String(doc.id || ''),
      to_doc_id: String(link.raw_doc_id || ''),
      from_revision: Number(doc.revision || 0),
      to_revision: Number(link.raw_revision || 0),
      from_path: String(doc.path || ''),
      to_path: rawPath,
      relation_type: 'shared_evidence_source',
      relation_key: rawPath,
      direction: 'outgoing',
      edge_score: 0.85,
      content_hash: String(doc.content_hash || ''),
      updated_at: String(doc.updated_at || new Date().toISOString())
    });
  }
  return rows;
}

function buildWikiSearchHeadRow(doc, generation, deleted = false) {
  const tags = tagsForDoc(doc);
  return {
    generation: Number(generation || 0),
    doc_id: String(doc?.id || doc?.doc_id || ''),
    current_revision: Number(doc?.revision || 0),
    path: String(doc?.path || ''),
    title: String(doc?.title || ''),
    summary: String(doc?.summary || ''),
    tags,
    tags_text: tags.join(' '),
    layer: String(doc?.layer || ''),
    doc_type: String(doc?.type || ''),
    status: deleted ? 'deleted' : String(doc?.status || 'active'),
    freshness_status: String(doc?.freshness_status || 'current'),
    deleted: deleted === true,
    content_hash: String(doc?.content_hash || ''),
    committed_at: new Date().toISOString()
  };
}

function projectionChannelsMask(options: any = {}) {
  const value = Number(options.channelsMask ?? options.channels_mask ?? WIKI_SEARCH_ALL_MASK);
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : WIKI_SEARCH_ALL_MASK;
}

function projectionChannelEnabled(mask, channel) {
  return (Number(mask || 0) & Number(channel || 0)) !== 0;
}

function throwIfProjectionCanceled(options: any = {}) {
  if (typeof options.shouldCancel === 'function' && options.shouldCancel()) {
    const error: any = new Error('job_canceled');
    error.code = 'job_canceled';
    throw error;
  }
}

async function runProjectionWriteStage(phase, total, unit, emitStage, operation) {
  const startedAt = Date.now();
  let current = 0;
  let completedBatches = 0;
  let totalBatches = total > 0 ? 1 : 0;
  const report = (progress: any = {}) => {
    if (Number.isFinite(Number(progress.current))) current = Math.max(0, Number(progress.current));
    if (Number.isFinite(Number(progress.completedBatches))) completedBatches = Math.max(0, Number(progress.completedBatches));
    if (Number.isFinite(Number(progress.totalBatches))) totalBatches = Math.max(0, Number(progress.totalBatches));
    emitStage(phase, {
      rows: total,
      stageCurrent: Math.min(total, current),
      stageTotal: total,
      stageUnit: unit,
      stageElapsedMs: Math.max(0, Date.now() - startedAt),
      stageCompletedBatches: completedBatches,
      stageTotalBatches: totalBatches
    });
  };
  report();
  const heartbeat = setInterval(() => report(), 500);
  heartbeat.unref?.();
  try {
    const result = await operation(report);
    current = total;
    completedBatches = Math.max(completedBatches, total > 0 ? 1 : 0);
    report();
    return result;
  } finally {
    clearInterval(heartbeat);
  }
}

async function prepareWikiSearchDocuments(snapshots, config: any = {}, options: any = {}) {
  const items = (Array.isArray(snapshots) ? snapshots : []).filter((item) => item?.doc?.id);
  const channelsMask = projectionChannelsMask(options);
  const generation = Number(options.generation || 0);
  if (!items.length) return { items, channelsMask, generation, chunksByDoc: new Map(), chunkRows: [], flattened: [], edgeRows: [], headRows: [] };
  const lexicalEnabled = projectionChannelEnabled(channelsMask, WIKI_SEARCH_CHANNEL_MASK.lexical);
  const vectorEnabled = projectionChannelEnabled(channelsMask, WIKI_SEARCH_CHANNEL_MASK.vector);
  const graphEnabled = projectionChannelEnabled(channelsMask, WIKI_SEARCH_CHANNEL_MASK.graph);
  const headEnabled = projectionChannelEnabled(channelsMask, WIKI_SEARCH_CHANNEL_MASK.head);
  const vectorItems = items.filter((item) =>
    String(item.doc.layer || '') === 'wiki' &&
    String(item.doc.status || 'active') === 'active'
  );
  const emitStage = (phase, meta: any = {}) => {
    if (typeof options.onStage === 'function') options.onStage(phase, meta);
  };
  const chunkRows = [];
  const chunksByDoc = new Map();
  const chunkItems = lexicalEnabled ? items : vectorEnabled ? vectorItems : [];
  const bundled = bundledVectors(vectorItems, config);
  const reusableRowsByDoc = new Map();
  if (!lexicalEnabled && vectorEnabled && options.dataRoot && options.chunksTable && vectorItems.length > bundled.size) {
    const estimatedLimit = vectorItems.reduce((sum, item) => {
      const bodyLength = String(item.doc?.body_markdown || item.doc?.body_text || '').length;
      return sum + Math.max(1, Math.ceil(bodyLength / 200));
    }, 0);
    const existingRows = await fetchWikiSearchChunks(
      options.dataRoot,
      [],
      vectorItems.map((item) => item.doc.id),
      { tableName: options.chunksTable, limit: Math.max(vectorItems.length * 4, estimatedLimit) }
    ).catch(() => []);
    for (const row of existingRows) {
      const docId = String(row?.doc_id || '');
      if (!docId) continue;
      if (!reusableRowsByDoc.has(docId)) reusableRowsByDoc.set(docId, []);
      reusableRowsByDoc.get(docId).push(row);
    }
  }
  if (chunkItems.length) {
    const sharedProgress = options.chunkProgress && typeof options.chunkProgress === 'object'
      ? options.chunkProgress
      : { current: 0, total: chunkItems.length, startedAt: performance.now(), started: false };
    if (!sharedProgress.started) {
      sharedProgress.started = true;
      sharedProgress.startedAt = performance.now();
      emitStage('chunking', {
        documents: sharedProgress.total,
        channelsMask,
        stageCurrent: Number(sharedProgress.current || 0),
        stageTotal: Number(sharedProgress.total || chunkItems.length),
        stageUnit: 'documents',
        stageElapsedMs: 0
      });
    }
    for (const item of chunkItems) {
      throwIfProjectionCanceled(options);
      const docStartedAt = performance.now();
      const docId = String(item.doc.id);
      const documentChars = String(item.doc?.body_markdown || item.doc?.body_text || '').length;
      const reusableBoundaries = reusableWikiChunkBoundaries(item.doc, reusableRowsByDoc.get(docId));
      const preset = bundled.get(docId);
      const chunkSource = reusableBoundaries ? 'sqlite' : !preset && isWikiEmbeddingEnabled(config) ? 'tokenizer' : 'markdown';
      let chunkMetrics: any = {};
      const emitDocumentProgress = (meta: any = {}) => emitStage('chunking', {
        documents: Number(sharedProgress.total || chunkItems.length),
        channelsMask,
        stageCurrent: Number(sharedProgress.current || 0),
        stageTotal: Number(sharedProgress.total || chunkItems.length),
        stageUnit: 'documents',
        stageElapsedMs: performance.now() - Number(sharedProgress.startedAt || docStartedAt),
        documentCurrent: Math.min(Number(sharedProgress.total || chunkItems.length), Number(sharedProgress.current || 0) + 1),
        documentTotal: Number(sharedProgress.total || chunkItems.length),
        documentId: docId,
        documentPath: String(item.doc?.path || ''),
        documentChars,
        chunkSource,
        reusedChunks: Boolean(reusableBoundaries),
        ...meta
      });
      emitDocumentProgress({ chunkCurrent: 0, charCurrent: 0, charTotal: documentChars });
      const chunks = await buildWikiSearchChunks(item.doc, config, {
        lexicalOnly: Boolean(preset) || !isWikiEmbeddingEnabled(config),
        boundaries: reusableBoundaries || undefined,
        onChunk: (progress) => emitDocumentProgress(progress),
        onMetrics: (metrics) => { chunkMetrics = metrics || {}; }
      });
      // FTS covers the full body. Only the representative vector is document-wide.
      if (preset && chunks.length) chunks[0].presetVector = preset;
      chunksByDoc.set(docId, preset ? chunks.slice(0, 1) : chunks);
      if (lexicalEnabled) chunkRows.push(...buildWikiSearchChunkRows(item.doc, chunks, generation, config));
      sharedProgress.current = Number(sharedProgress.current || 0) + 1;
      emitStage('chunking', {
        documents: Number(sharedProgress.total || chunkItems.length),
        channelsMask,
        stageCurrent: Number(sharedProgress.current || 0),
        stageTotal: Number(sharedProgress.total || chunkItems.length),
        stageUnit: 'documents',
        stageElapsedMs: performance.now() - Number(sharedProgress.startedAt || docStartedAt),
        documentCurrent: Number(sharedProgress.current || 0),
        documentTotal: Number(sharedProgress.total || chunkItems.length),
        documentId: docId,
        documentPath: String(item.doc?.path || ''),
        documentChars,
        documentElapsedMs: performance.now() - docStartedAt,
        chunkSource,
        reusedChunks: Boolean(reusableBoundaries),
        chunkCount: chunks.length,
        ...chunkMetrics
      });
    }
  }
  const flattened = vectorEnabled
    ? vectorItems.flatMap((item) =>
      (chunksByDoc.get(String(item.doc.id)) || []).map((chunk) => ({ doc: item.doc, chunk })))
    : [];
  return {
    items,
    channelsMask,
    generation,
    vectorItems,
    chunksByDoc,
    chunkRows,
    flattened,
    edgeRows: graphEnabled ? items.flatMap((item) => buildWikiSearchEdgeRows(item, generation)) : [],
    headRows: headEnabled ? items.map((item) => buildWikiSearchHeadRow(item.doc, generation, false)) : []
  };
}

async function embedPreparedWikiSearchDocuments(dataRoot, prepared, config: any = {}, options: any = {}) {
  const cfg = wikiConfig(config);
  const warnings = [];
  const flattened = Array.isArray(prepared?.flattened) ? prepared.flattened : [];
  if (!flattened.length || !isWikiEmbeddingEnabled(config) || options.embedMissingVectors === false) {
    return { ...prepared, vectorRows: [], embeddedVectorCount: 0, cacheHitCount: 0, cacheEntries: [], vectorSkipped: true, warnings };
  }
  const emitStage = (phase, meta: any = {}) => options.onStage?.(phase, meta);
  try {
    throwIfProjectionCanceled(options);
    const texts = flattened.filter(item => !item.chunk.presetVector).map((item) => item.chunk.embedding_text);
    emitStage('reading_embedding_cache', { rows: texts.length });
    const cached = await readWikiEmbeddingCache(dataRoot, texts, cfg);
    const vectorByCacheKey = new Map(cached);
    const missingByKey = new Map();
    for (const text of texts) {
      const key = embeddingCacheKeyForText(text, cfg).cacheKey;
      if (!vectorByCacheKey.has(key) && !missingByKey.has(key)) missingByKey.set(key, text);
    }
    const missing = Array.from(missingByKey.entries());
    emitStage('embedding', { rows: texts.length, cached: texts.length - missing.length, missing: missing.length });
    const embedded = missing.length
      ? await embedDocumentTextsBatched(missing.map((entry) => entry[1]), cfg, {
        maxBatchSize: options.embeddingBatchSize || options.embedding_batch_size,
        onBatch: (batch) => emitStage('embedding_batch', batch)
      })
      : [];
    const cacheEntries = [];
    missing.forEach(([key, text], index) => {
      if (!embedded[index]) return;
      vectorByCacheKey.set(key, embedded[index]);
      cacheEntries.push({ text, vector: embedded[index] });
    });
    const vectorByChunk = new Map();
    flattened.forEach((item) => {
      const key = embeddingCacheKeyForText(item.chunk.embedding_text, cfg).cacheKey;
      const vector = item.chunk.presetVector || vectorByCacheKey.get(key);
      if (vector) vectorByChunk.set(String(item.chunk.chunk_id || ''), vector);
    });
    const vectorRows = [];
    for (const item of prepared.vectorItems || []) {
      const chunks = (prepared.chunksByDoc.get(String(item.doc.id)) || [])
        .filter((chunk) => vectorByChunk.has(String(chunk.chunk_id || '')));
      const vectors = chunks.map((chunk) => vectorByChunk.get(String(chunk.chunk_id || '')));
      vectorRows.push(...buildWikiSearchVectorRows(item.doc, chunks, vectors, prepared.generation, config));
    }
    return {
      ...prepared,
      vectorRows,
      embeddedVectorCount: embedded.length,
      cacheHitCount: Math.max(0, texts.length - missing.length),
      cacheEntries,
      vectorSkipped: false,
      warnings
    };
  } catch (err) {
    warnings.push({ channel: 'vector', code: 'projection_vector_failed', error: err?.message || String(err || '') });
    return { ...prepared, vectorRows: [], embeddedVectorCount: 0, cacheHitCount: 0, cacheEntries: [], vectorSkipped: false, warnings };
  }
}

async function commitPreparedWikiSearchDocuments(dataRoot, prepared, config: any = {}, options: any = {}) {
  const items = prepared.items || [];
  if (!items.length) return { ok: true, count: 0, indexedRevisions: {}, vectorSkipped: true, warnings: [] };
  const channelsMask = prepared.channelsMask;
  const lexicalEnabled = projectionChannelEnabled(channelsMask, WIKI_SEARCH_CHANNEL_MASK.lexical);
  const vectorEnabled = projectionChannelEnabled(channelsMask, WIKI_SEARCH_CHANNEL_MASK.vector);
  const graphEnabled = projectionChannelEnabled(channelsMask, WIKI_SEARCH_CHANNEL_MASK.graph);
  const headEnabled = projectionChannelEnabled(channelsMask, WIKI_SEARCH_CHANNEL_MASK.head);
  const emitStage = (phase, meta: any = {}) => options.onStage?.(phase, meta);
  const writeOptions = {
    appendOnly: options.appendOnly === true,
    writeBatchSize: options.writeBatchSize || options.write_batch_size
  };
  throwIfProjectionCanceled(options);
  if (lexicalEnabled && prepared.chunkRows.length) {
    await runProjectionWriteStage('writing_chunks', prepared.chunkRows.length, 'chunks', emitStage, (onProgress) =>
      upsertWikiSearchChunks(dataRoot, prepared.chunkRows, {
        tableName: options.chunksTable,
        ...writeOptions,
        onProgress
      }));
  }
  if (vectorEnabled && prepared.vectorRows?.length) {
    if (prepared.cacheEntries?.length) {
      await writeWikiEmbeddingCache(dataRoot, prepared.cacheEntries, config).catch((error) => {
        prepared.warnings.push({ channel: 'vector_cache', code: 'embedding_cache_write_failed', error: error?.message || String(error || '') });
      });
    }
    await runProjectionWriteStage('writing_vectors', prepared.vectorRows.length, 'vectors', emitStage, (onProgress) =>
      upsertWikiSearchVectors(dataRoot, prepared.vectorRows, {
        tableName: options.vectorsTable,
        ...writeOptions,
        onProgress
      }));
  }
  if (graphEnabled) {
    const graphTotal = prepared.edgeRows.length || items.length;
    const graphUnit = prepared.edgeRows.length ? 'edges' : 'docs';
    await runProjectionWriteStage('writing_graph', graphTotal, graphUnit, emitStage, (onProgress) =>
      replaceWikiSearchEdges(dataRoot, items.map((item) => item.doc.id), prepared.edgeRows, {
        tableName: options.edgesTable,
        ...writeOptions,
        ...(prepared.edgeRows.length ? { onProgress } : {})
      }));
  }
  let committedIds = new Set(items.map((item) => String(item.doc.id || '')));
  if (headEnabled) {
    const committed = await runProjectionWriteStage('writing_heads', prepared.headRows.length, 'heads', emitStage, () =>
      commitWikiSearchHeads(dataRoot, prepared.headRows, {
        tableName: options.headsTable,
        ...writeOptions
      }));
    committedIds = new Set(Array.isArray(committed.committedDocIds) ? committed.committedDocIds : []);
  }
  if (options.appendOnly !== true) {
    await cleanupWikiSearchRevisions(dataRoot, items.filter((item) => committedIds.has(String(item.doc.id || ''))).map((item) => ({
      doc_id: item.doc.id,
      revision: item.doc.revision
    })), {
      chunksTable: lexicalEnabled ? options.chunksTable : null,
      vectorsTable: vectorEnabled ? options.vectorsTable : null
    });
  }
  const expectedVectorCount = (prepared.vectorItems || []).reduce(
    (sum, item) => sum + Number((prepared.chunksByDoc.get(String(item.doc.id)) || []).length || 0),
    0
  );
  return {
    ok: true,
    count: items.length,
    channelsMask,
    chunkCount: prepared.chunkRows.length,
    vectorCount: Number(prepared.vectorRows?.length || 0),
    embeddedVectorCount: Number(prepared.embeddedVectorCount || 0),
    cacheHitCount: Number(prepared.cacheHitCount || 0),
    missingVectorCount: vectorEnabled ? Math.max(0, expectedVectorCount - Number(prepared.vectorRows?.length || 0)) : 0,
    edgeCount: prepared.edgeRows.length,
    vectorSkipped: prepared.vectorSkipped !== false,
    warnings: prepared.warnings || [],
    indexedRevisions: Object.fromEntries(items.map((item) => [item.doc.id, Number(item.doc.revision || 0)]))
  };
}

async function projectWikiSearchDocumentBatches(dataRoot, snapshotBatches, config: any = {}, options: any = {}) {
  const batches = (Array.isArray(snapshotBatches) ? snapshotBatches : []).filter((batch) => Array.isArray(batch) && batch.length);
  if (!batches.length) return [];
  const depth = Math.max(1, Math.min(4, Number(options.pipelineDepth || options.pipeline_depth || wikiConfig(config).searchProjectionPipelineDepth || 2)));
  const channelsMask = projectionChannelsMask(options);
  const lexicalEnabled = projectionChannelEnabled(channelsMask, WIKI_SEARCH_CHANNEL_MASK.lexical);
  const vectorEnabled = projectionChannelEnabled(channelsMask, WIKI_SEARCH_CHANNEL_MASK.vector);
  const chunkProgress = {
    current: 0,
    total: batches.reduce((sum, batch) => sum + batch.filter((item) =>
      lexicalEnabled || (vectorEnabled && String(item?.doc?.layer || '') === 'wiki' && String(item?.doc?.status || 'active') === 'active')
    ).length, 0),
    startedAt: performance.now(),
    started: false
  };
  const preparations = new Map();
  const schedulePreparation = (index) => {
    if (index >= batches.length || preparations.has(index)) return;
    const preparation = prepareWikiSearchDocuments(batches[index], config, {
      ...options,
      dataRoot,
      chunkProgress
    });
    preparation.catch(() => {});
    preparations.set(index, preparation);
  };
  for (let index = 0; index < Math.min(depth, batches.length); index += 1) schedulePreparation(index);
  const results = new Array(batches.length);
  let pendingCommit: any = null;
  try {
    for (let index = 0; index < batches.length; index += 1) {
      throwIfProjectionCanceled(options);
      await new Promise<void>(resolve => setImmediate(resolve));
      const prepared = await preparations.get(index);
      preparations.delete(index);
      schedulePreparation(index + depth);
      const embedded = await embedPreparedWikiSearchDocuments(dataRoot, prepared, config, options);
      if (pendingCommit) {
        await pendingCommit;
        pendingCommit = null;
      }
      pendingCommit = commitPreparedWikiSearchDocuments(dataRoot, embedded, config, options).then(async (result) => {
        results[index] = result;
        await options.onBatchCommitted?.(result, index);
        return result;
      });
      // The next embedding can finish after this write rejects.
      pendingCommit.catch(() => {});
    }
    if (pendingCommit) await pendingCommit;
    return results;
  } finally {
    // Settle in-flight writes before the caller records failures or releases its lock.
    if (pendingCommit) await pendingCommit.catch(() => {});
    await Promise.allSettled(preparations.values());
  }
}

async function projectWikiSearchDocuments(dataRoot, snapshots, config: any = {}, options: any = {}) {
  const [result] = await projectWikiSearchDocumentBatches(dataRoot, [snapshots], config, options);
  return result || { ok: true, count: 0, indexedRevisions: {}, vectorSkipped: true, warnings: [] };
}

async function projectWikiSearchDeletes(dataRoot, queueRows, config: any = {}, options: any = {}) {
  const rows = Array.isArray(queueRows) ? queueRows : [];
  const ids = rows.map((row) => String(row.doc_id || '')).filter(Boolean);
  if (!ids.length) return { ok: true, count: 0 };
  const committed = await markWikiSearchHeadsDeleted(dataRoot, ids, {
    tableName: options.headsTable,
    generation: options.generation,
    revisionById: Object.fromEntries(rows.map((row) => [row.doc_id, Number(row.target_revision || 0)])),
    pathById: Object.fromEntries(rows.map((row) => [row.doc_id, String(row.target_path || '')])),
    layerById: Object.fromEntries(rows.map((row) => [row.doc_id, String(row.target_layer || '')]))
  });
  const committedIds = Array.isArray(committed.committedDocIds) ? committed.committedDocIds : [];
  await deleteWikiSearchDocuments(dataRoot, committedIds, {
    chunksTable: options.chunksTable,
    vectorsTable: options.vectorsTable,
    edgesTable: options.edgesTable
  });
  return { ok: true, count: committedIds.length, skipped: ids.length - committedIds.length };
}

module.exports = {
  normalizeSearchText,
  identifierVariants,
  buildWikiSearchChunks,
  buildWikiSearchChunkRows,
  buildWikiSearchVectorRows,
  buildWikiSearchEdgeRows,
  buildWikiSearchHeadRow,
  prepareWikiSearchDocuments,
  embedPreparedWikiSearchDocuments,
  commitPreparedWikiSearchDocuments,
  projectWikiSearchDocumentBatches,
  projectWikiSearchDocuments,
  projectWikiSearchDeletes
};
