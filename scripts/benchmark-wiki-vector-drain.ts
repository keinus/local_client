/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const Database = require('better-sqlite3');
const lance = require('@lancedb/lancedb');
const {
  DEFAULT_WIKI_CONFIG,
  createWikiDoc,
  initWiki,
  vectorSyncBatchSizeFor,
  wikiDbPath,
  wikiStats
} = require('../src/wikiStore');
const {
  closeLocalEmbeddingRuntimes,
  closeWikiVectorDbs,
  embedTexts,
  getWikiVectorSupportStatus,
  wikiVectorHash
} = require('../src/wikiVectorStore');

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const match = process.argv.find((item) => String(item || '').startsWith(prefix));
  return match ? String(match).slice(prefix.length) : fallback;
}

function positiveInt(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

function nowMs() {
  return performance.now();
}

async function timed(stage, fn, timings) {
  const start = nowMs();
  try {
    return await fn();
  } finally {
    const elapsed = nowMs() - start;
    const row = timings[stage] || { ms: 0, count: 0 };
    row.ms += elapsed;
    row.count += 1;
    timings[stage] = row;
  }
}

function makeDataRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-vector-drain-bench-'));
}

function makeBody(index, targetChars) {
  const header = `# Vector Drain Benchmark ${index}\n\n`;
  const paragraph = [
    `Document ${index} describes local vector synchronization timing.`,
    'It contains repeated but varied markdown content so tokenization, embedding, and LanceDB writes have realistic input size.',
    'The benchmark uses active wiki documents queued for manual vector drain.',
    `Unique marker ${index.toString().padStart(3, '0')} keeps each vector row distinct.`
  ].join(' ');
  let body = header;
  let section = 0;
  while (body.length < targetChars) {
    section += 1;
    body += `\n## Section ${section}\n\n${paragraph}\n\n- queue lookup\n- document hashing\n- embedding generation\n- vector table write\n`;
  }
  return body.slice(0, targetChars);
}

function buildWikiVectorText(doc) {
  return [
    doc?.title,
    doc?.summary,
    doc?.tags_text,
    String(doc?.body_text || doc?.body_markdown || '').slice(0, 12000)
  ].map((value) => String(value || '').trim()).filter(Boolean).join('\n\n');
}

function isoNow() {
  return new Date().toISOString();
}

function escapeSqlString(value) {
  return String(value || '').replace(/'/g, "''");
}

function docIdDeleteFilter(docIds) {
  const ids = (Array.isArray(docIds) ? docIds : [docIds]).map((id) => String(id || '').trim()).filter(Boolean);
  if (!ids.length) return '';
  return ids.map((id) => `doc_id = '${escapeSqlString(id)}'`).join(' OR ');
}

function vectorDir(dataRoot) {
  return path.join(dataRoot, 'lancedb', 'wiki_vectors');
}

async function writeVectorRows(dataRoot, tableName, rows, timings) {
  await timed('lancedb_open', async () => {
    fs.mkdirSync(vectorDir(dataRoot), { recursive: true });
  }, timings);
  const db = await timed('lancedb_connect', () => lance.connect(vectorDir(dataRoot)), timings);
  const names = await timed('lancedb_table_names', () => db.tableNames(), timings);
  if (!names.includes(tableName)) {
    await timed('lancedb_create_table', () => db.createTable(tableName, rows), timings);
    return;
  }
  const table = await timed('lancedb_open_table', () => db.openTable(tableName), timings);
  await timed('lancedb_delete_existing', () => table.delete(docIdDeleteFilter(rows.map((row) => row.doc_id))), timings);
  await timed('lancedb_add_rows', () => table.add(rows), timings);
}

function queueRemaining(db) {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM vector_sync_queue').get().n || 0);
}

function markProcessed(db, item) {
  const now = isoNow();
  db.prepare("UPDATE wiki_docs SET vector_status = 'synced', vector_updated_at = ?, vector_hash = ? WHERE id = ?")
    .run(now, item.vectorHash, item.doc.id);
  db.prepare('DELETE FROM vector_sync_queue WHERE id = ?').run(item.row.id);
}

async function instrumentedDrain(dataRoot, config, options) {
  const timings: any = {};
  const batches = [];
  const db = new Database(wikiDbPath(dataRoot, config));
  const support = getWikiVectorSupportStatus(config);
  if (!support.ok) throw new Error(`vector support unavailable: ${support.reason || JSON.stringify(support.errors || [])}`);
  const tableName = support.tableName;
  const batchSize = vectorSyncBatchSizeFor({ batchSize: options.batchSize }, config);
  let processed = 0;
  const totalLimit = options.docs;

  try {
    while (processed < totalLimit) {
      const remainingLimit = totalLimit - processed;
      const batchLimit = Math.min(batchSize, remainingLimit);
      const batch: any = { index: batches.length + 1, limit: batchLimit, docs: 0 };
      const batchStart = nowMs();
      const rows = await timed('queue_select', () => Promise.resolve(
        db.prepare('SELECT * FROM vector_sync_queue ORDER BY created_at ASC LIMIT ?').all(batchLimit)
      ), timings);
      if (!rows.length) break;
      const upsertItems = await timed('doc_load_hash_filter', () => Promise.resolve(rows.map((row) => {
        const doc = db.prepare('SELECT * FROM wiki_docs WHERE id = ? OR path = ?').get(row.doc_id, row.doc_id);
        if (!doc || row.op === 'delete' || doc.status !== 'active' || doc.layer !== 'wiki') return null;
        const vectorHash = wikiVectorHash(doc, config);
        if (doc.vector_hash && doc.vector_hash === vectorHash && doc.vector_status === 'synced') {
          db.prepare('DELETE FROM vector_sync_queue WHERE id = ?').run(row.id);
          return null;
        }
        return { row, doc, vectorHash };
      }).filter(Boolean)), timings);
      batch.docs = upsertItems.length;
      if (!upsertItems.length) continue;

      const texts = await timed('build_vector_texts', () => Promise.resolve(upsertItems.map((item) => buildWikiVectorText(item.doc))), timings);
      const vectors = await timed('embedding', () => embedTexts(texts, config, { inputType: 'document' }), timings);
      const vectorRows = await timed('assemble_vector_rows', () => Promise.resolve(upsertItems.map((item, index) => ({
        doc_id: String(item.doc.id || ''),
        path: String(item.doc.path || ''),
        layer: String(item.doc.layer || ''),
        type: String(item.doc.type || ''),
        output_format: String(item.doc.output_format || 'markdown'),
        title: String(item.doc.title || ''),
        summary: String(item.doc.summary || ''),
        text_preview: texts[index].slice(0, 512),
        content_hash: String(item.doc.content_hash || ''),
        vector_hash: item.vectorHash,
        embedding_provider: support.embeddingProvider,
        embedding_model: support.embeddingModel,
        embedding_dimensions: support.embeddingDimensions,
        updated_at: String(item.doc.updated_at || ''),
        vector: vectors[index]
      }))), timings);
      await writeVectorRows(dataRoot, tableName, vectorRows, timings);
      await timed('sqlite_mark_synced', () => Promise.resolve(upsertItems.forEach((item) => markProcessed(db, item))), timings);

      processed += upsertItems.length;
      batch.ms = nowMs() - batchStart;
      batch.remaining = queueRemaining(db);
      batches.push(batch);
      console.log(JSON.stringify({
        type: 'batch',
        batch: batch.index,
        docs: batch.docs,
        ms: Math.round(batch.ms),
        processed,
        remaining: batch.remaining
      }));
    }
  } finally {
    db.close();
  }

  return {
    ok: true,
    processed,
    remaining: wikiStats(dataRoot, config).vectorPending,
    batchSize,
    tableName,
    timings,
    batches
  };
}

function createDocs(dataRoot, config, docs, chars) {
  initWiki(dataRoot, config);
  for (let index = 0; index < docs; index += 1) {
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: `wiki/bench/vector-drain-${String(index + 1).padStart(3, '0')}.md`,
      title: `Vector Drain Benchmark ${index + 1}`,
      summary: 'Synthetic local vector drain benchmark document.',
      tags: ['benchmark', 'vector-drain'],
      bodyMarkdown: makeBody(index + 1, chars)
    }, config);
  }
}

function summarizeTimings(timings) {
  return Object.entries(timings)
    .map(([stage, value]: any) => ({
      stage,
      ms: Math.round(value.ms),
      count: value.count,
      avgMs: Math.round(value.ms / Math.max(1, value.count))
    }))
    .sort((a, b) => b.ms - a.ms);
}

async function main() {
  const docs = positiveInt(argValue('docs', '100'), 100);
  const chars = positiveInt(argValue('chars', '8192'), 8192);
  const batchSizeArg = argValue('batch-size', '');
  const batchSize = batchSizeArg ? positiveInt(batchSizeArg, 0) : 0;
  const dataRoot = argValue('data-root', '') || makeDataRoot();
  const config = {
    ...DEFAULT_WIKI_CONFIG,
    databaseMode: 'file',
    vectorSyncMode: 'manual'
  };
  const support = getWikiVectorSupportStatus(config);
  console.log(JSON.stringify({
    type: 'setup',
    dataRoot,
    docs,
    chars,
    support,
    configuredBatchSize: vectorSyncBatchSizeFor(batchSize ? { batchSize } : {}, config)
  }, null, 2));

  const createStart = nowMs();
  createDocs(dataRoot, config, docs, chars);
  const createMs = nowMs() - createStart;
  const before = wikiStats(dataRoot, config);
  const drainStart = nowMs();
  const drain = await instrumentedDrain(dataRoot, config, { docs, batchSize });
  const drainMs = nowMs() - drainStart;
  const after = wikiStats(dataRoot, config);
  const result = {
    ok: drain.ok,
    dataRoot,
    docs,
    chars,
    createMs: Math.round(createMs),
    drainMs: Math.round(drainMs),
    msPerDoc: Math.round(drainMs / Math.max(1, docs)),
    batchSize: drain.batchSize,
    batches: drain.batches.length,
    before: {
      vectorPending: before.vectorPending,
      vectorSupport: before.vectorSupport
    },
    after: {
      vectorPending: after.vectorPending,
      vectorFailed: after.vectorFailed,
      vectorReindex: after.vectorReindex
    },
    stageTimings: summarizeTimings(drain.timings),
    batchTimings: drain.batches.map((batch) => ({
      batch: batch.index,
      docs: batch.docs,
      ms: Math.round(batch.ms),
      remaining: batch.remaining
    }))
  };
  console.log(JSON.stringify({ type: 'result', result }, null, 2));
  await closeWikiVectorDbs(dataRoot);
  if (argValue('dispose-local', '') === '1') {
    await closeLocalEmbeddingRuntimes();
  }
  process.exit(0);
}

main().catch(async (err) => {
  try {
    await closeWikiVectorDbs();
  } catch {
    // ignore cleanup failure
  }
  console.error(`SMOKE FAIL: ${err && err.stack ? err.stack : String(err)}`);
  process.exit(1);
});
