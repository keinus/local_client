/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const search = require('../src/wikiSearchStore');
const { buildWikiSearchChunkRows, buildWikiSearchHeadRow } = require('../src/wikiSearchProjection');
const { buildRagResult } = require('../src/workers/ragWorker');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const query = 'hydrationneedle';
const evidence = 'HYDRATION_EVIDENCE survives crowded document chunk reads.';
const config = { wiki: {
  semanticSearchEnabled: false,
  annEnabled: false,
  embeddingProvider: 'disabled',
  graphEnabled: false,
  maxChunksPerDoc: 3
} };

function fixtureDoc(id, title = id, revision = 1) {
  return {
    id, title, revision, path: `wiki/hydration/${id}.md`, summary: '',
    layer: 'wiki', type: 'guide', status: 'active', freshness_status: 'current', tags: []
  };
}

function chunkRows(doc, entries) {
  return buildWikiSearchChunkRows(doc, entries.map(([index, text]) => ({
    chunk_id: `${doc.id}:${doc.revision}:${index}`,
    chunk_index: index, chunk_text: text,
    char_start: index * 100, char_end: index * 100 + text.length,
    start_line: index + 1, end_line: index + 1
  })), 1, config);
}

async function checkHydrationEdgeCases(dataRoot, names) {
  const versioned = fixtureDoc("versioned'guide", 'Versioned guide', 2);
  const oldVersion = { ...versioned, revision: 1 };
  const sparse = fixtureDoc('sparse-guide');
  const missing = fixtureDoc('missing-guide');
  const blank = { ...fixtureDoc('blank-guide', 'blankbodyprobe'), summary: 'Summary without indexed body.' };
  const docs = [versioned, sparse, missing, blank];
  await search.upsertWikiSearchChunks(dataRoot, [
    ...chunkRows(oldVersion, [[0, 'STALE_BODY must never be injected.']]),
    ...chunkRows(versioned, [[12, 'Primary evidence.'], [8, 'Later context.'], [0, ' \t\r\n'],
      [4, 'Second context.'], [2, 'First context.']]),
    ...chunkRows(sparse, [[7, 'Only available chunk.']]),
    ...chunkRows(blank, [[0, ' \t\r\n']])
  ], { tableName: names.chunks });
  await search.commitWikiSearchHeads(dataRoot, docs.map((doc) => buildWikiSearchHeadRow(doc, 1)), { tableName: names.heads });
  const heads = new Map(docs.map((doc) => [doc.id, buildWikiSearchHeadRow(doc, 1)]));
  const options = { tableName: names.chunks, maxChunksPerDoc: 3 };
  const candidate = { doc_id: versioned.id, matched_chunks: [
    { chunk_id: `${versioned.id}:2:12`, revision: 2, sources: ['ann'] },
    { chunk_id: `${versioned.id}:2:12`, revision: 2, sources: ['bm25'] },
    { chunk_id: `${versioned.id}:1:0`, revision: 1 }
  ] };
  const hydrated = await search.fetchWikiSearchHitChunks(dataRoot, [candidate], heads, options);
  assert(hydrated.rows.length === 3 && new Set(hydrated.rows.map((row) => row.chunk_id)).size === 3,
    'duplicate evidence consumed the document quota');
  assert(hydrated.rows.every((row) => row.revision === 2 && row.chunk_text.trim()), 'stale or blank fallback body returned');
  assert(hydrated.rows.map((row) => row.chunk_index).sort((a, b) => a - b).join(',') === '2,4,12',
    'fallback selection depends on storage order instead of chunk order');
  assert(!hydrated.warnings.length, 'valid current revision should not emit missing warnings');

  const single = await search.fetchWikiSearchHitChunks(dataRoot, [candidate], heads, { ...options, maxChunksPerDoc: 1 });
  assert(single.rows.length === 1 && single.rows[0].chunk_index === 12, 'custom one-chunk quota changed primary evidence');
  const graph = await search.fetchWikiSearchHitChunks(dataRoot, [
    { doc_id: versioned.id, matched_chunks: [], search_sources: ['graph'] },
    { doc_id: sparse.id, matched_chunks: [], search_sources: ['graph'] }
  ], heads, options);
  assert(graph.rows.filter((row) => row.doc_id === versioned.id).map((row) => row.chunk_index).sort((a, b) => a - b).join(',') === '2,4,8',
    'graph-only fallback missing or unordered');
  assert(graph.rows.filter((row) => row.doc_id === sparse.id).length === 1 && !graph.warnings.length,
    'short documents must not need three chunks to count as complete');

  const unavailable = await search.fetchWikiSearchHitChunks(dataRoot, [
    { doc_id: versioned.id, matched_chunks: [{ chunk_id: 'missing-evidence', revision: 2 }] },
    { doc_id: missing.id, matched_chunks: [] }
  ], heads, options);
  assert(unavailable.warnings.some((warning) => warning.code === 'matched_chunks_missing' &&
    warning.doc_id === versioned.id && warning.chunk_ids.includes('missing-evidence')), 'missing evidence diagnostic absent');
  assert(!unavailable.warnings.some((warning) => warning.code === 'document_body_missing' && warning.doc_id === versioned.id),
    'successful fallback incorrectly reported a missing body');
  assert(unavailable.warnings.some((warning) => warning.code === 'document_body_missing' && warning.doc_id === missing.id),
    'absent current body diagnostic missing');

  const blankResult = await search.searchWikiSqliteHybrid(dataRoot, { query: 'blankbodyprobe', limit: 1, debug: true }, config);
  assert(blankResult.hits[0]?.doc_id === blank.id && blankResult.hits[0].retrieval_text === blank.summary,
    'summary-only fallback compatibility changed');
  assert(blankResult.hits[0].matched_chunks.length === 0 && blankResult.debug.sourceWarnings.some((warning) =>
    warning.code === 'document_body_missing' && warning.doc_id === blank.id), 'summary fallback hid the missing body');

  const manyDocs = Array.from({ length: 40 }, (_, index) => fixtureDoc(`batch-${index}`));
  const manyRows = manyDocs.flatMap((doc) => chunkRows(doc, Array.from({ length: 10 }, (_, index) => [index, `Batch evidence ${index}.`])));
  await search.upsertWikiSearchChunks(dataRoot, manyRows, { tableName: names.chunks });
  const manyHeads = new Map(manyDocs.map((doc) => [doc.id, buildWikiSearchHeadRow(doc, 1)]));
  const manyCandidates = manyDocs.map((doc) => ({ doc_id: doc.id, matched_chunks: manyRows
    .filter((row) => row.doc_id === doc.id).map((row) => ({ chunk_id: row.chunk_id, revision: row.revision })) }));
  const batched = await search.fetchWikiSearchHitChunks(dataRoot, manyCandidates, manyHeads, { ...options, maxChunksPerDoc: 10 });
  assert(batched.rows.length === 400 && !batched.warnings.length, 'evidence IDs lost at the batch boundary');
  const fallbackBatched = await search.fetchWikiSearchHitChunks(dataRoot,
    manyCandidates.map((row) => ({ ...row, matched_chunks: [] })), manyHeads, options);
  assert(fallbackBatched.rows.length === 120 && !fallbackBatched.warnings.length, 'fallback metadata batch lost document quotas');
  assert(manyDocs.every((doc) => fallbackBatched.rows.filter((row) => row.doc_id === doc.id)
    .map((row) => row.chunk_index).sort((a, b) => a - b).join(',') === '0,1,2'), 'fallback batch selected incorrect chunks');
  const empty = await search.fetchWikiSearchHitChunks(dataRoot, [], new Map(), options);
  assert(!empty.rows.length && !empty.warnings.length, 'empty candidate handling changed');
}

async function main() {
  const dataRoot = tempDataRoot('local-rag-search-hydration');
  try {
    const generation = await search.createWikiSearchGeneration(dataRoot, 1, config, { deferIndexes: true });
    const longDoc = fixtureDoc('long-reference');
    const shortDocs = Array.from({ length: 18 }, (_, index) => fixtureDoc(`reference-${index}`));
    const target = fixtureDoc('target', query);
    const docs = [longDoc, ...shortDocs, target];
    const rows = [
      ...chunkRows(longDoc, Array.from({ length: 300 }, (_, index) => [index,
        index === 299 ? `${query} long reference evidence.` : `Unrelated reference section ${index}.`
      ])),
      ...shortDocs.flatMap((doc) => chunkRows(doc, [[0, `${query} supporting reference.`]])),
      ...chunkRows(target, [[0, `${query} ${evidence}`]])
    ];
    await search.upsertWikiSearchChunks(dataRoot, rows, { tableName: generation.names.chunks, writeBatchSize: 1000 });
    await search.commitWikiSearchHeads(dataRoot, docs.map((doc) => buildWikiSearchHeadRow(doc, 1)), {
      tableName: generation.names.heads
    });
    await search.finalizeWikiSearchGeneration(dataRoot, 1, config);
    await search.writeActiveWikiSearchManifest(dataRoot, 1, config, { vectorsEnabled: false });

    const result = await search.searchWikiSqliteHybrid(dataRoot, { query, limit: 20, debug: true }, config);
    assert(result.hits.length === 20, `expected 20 ranked documents, got ${result.hits.length}`);
    assert(result.hits[0].doc_id === target.id, 'target must rank first before body assembly');
    assert(result.hits[0].retrieval_text.includes(evidence), 'top-ranked evidence lost behind the shared chunk limit');
    assert(result.hits.every((hit) => hit.matched_chunks.length && hit.retrieval_text.trim()), 'ranked document body missing');
    const longHit = result.hits.find((hit) => hit.doc_id === longDoc.id);
    assert(longHit.matched_chunks[0].chunk_id === `${longDoc.id}:1:299`, 'matched evidence must precede fallback chunks');
    assert(longHit.matched_chunks.length === 3, 'per-document chunk cap or fallback fill changed');
    assert(longHit.matched_chunks.slice(1).map((chunk) => chunk.chunk_index).join(',') === '0,1', 'fallback must use the earliest chunks');
    assert(!result.debug.sourceWarnings.length, 'complete fixture must not emit missing-body warnings');

    const worker = await buildRagResult({
      dataRoot, queryForRetrieval: query, safeDocTopK: 20,
      messages: [{ role: 'user', content: query }],
      budgets: { contextMaxCharsTotal: 32000, contextDocsMaxChars: 24000 },
      ragConfig: { reversePacking: false }, wikiConfig: config.wiki
    });
    assert(worker.docHits.some((hit) => hit.text.includes(evidence)), 'worker dropped hydrated evidence');
    assert(JSON.stringify(worker.messages).includes(evidence), 'hydrated evidence did not reach the RAG context');
    const document = await search.readWikiSearchDocument(dataRoot, longDoc.id, { config });
    assert(document.retrieval_text.includes('Unrelated reference section 0.') &&
      document.retrieval_text.includes(`${query} long reference evidence.`), 'full document read was truncated by hit quotas');
    await checkHydrationEdgeCases(dataRoot, generation.names);
    console.log(JSON.stringify({ ok: true, documents: docs.length, chunks: rows.length, fetchMs: result.debug.timings.fetch_ms }));
  } finally {
    await search.closeWikiSearchDbs(dataRoot);
    const resolved = path.resolve(dataRoot);
    const relative = path.relative(path.resolve(os.tmpdir()), resolved);
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'unsafe smoke cleanup target');
    assert(path.basename(resolved).startsWith('local-rag-search-hydration-'), 'unexpected smoke cleanup target');
    try {
      fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Windows can retain native table handles until this process exits.
      console.warn(`SMOKE cleanup deferred: ${resolved}`);
    }
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
