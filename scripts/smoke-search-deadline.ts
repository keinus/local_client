/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const embedding = require('../src/wikiVectorStore');
const originalEmbedTexts = embedding.embedTexts;
const originalEmbeddingEnabled = embedding.isWikiEmbeddingEnabled;
let delayEmbedding = false;
embedding.embedTexts = (...args) => delayEmbedding
  ? new Promise((_resolve, reject) => args[2].signal.addEventListener('abort', () => reject(args[2].signal.reason), { once: true }))
  : originalEmbedTexts(...args);
embedding.isWikiEmbeddingEnabled = (config) => delayEmbedding || originalEmbeddingEnabled(config);
const { withinSearchBudget, searchDeadline } = require('../src/searchBudget');
const { mergeExternalDocHits, buildRagResult } = require('../src/workers/ragWorker');
const { prepareRag } = require('../src/ragPreparationService');
const { searchWikiDocs } = require('../src/wikiStore');
const search = require('../src/wikiSearchStore');
const { buildWikiSearchChunkRows, buildWikiSearchHeadRow } = require('../src/wikiSearchProjection');
embedding.embedTexts = originalEmbedTexts;
embedding.isWikiEmbeddingEnabled = originalEmbeddingEnabled;

async function checkSlowSemanticSearch() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-deadline-'));
  const config = { wiki: { embeddingProvider: 'disabled', annEnabled: true, semanticSearchEnabled: true } };
  let tablePrototype;
  let originalQuery;
  let afterBodyRead = null;
  const pendingReads = [];
  try {
    const generation = await search.createWikiSearchGeneration(dataRoot, 1, config, { deferIndexes: true });
    const docs = Array.from({ length: 20 }, (_, index) => ({
      id: `deadline-${index}`, revision: 1, path: `wiki/deadline-${index}.md`, title: `Deadline document ${index}`,
      summary: '', layer: 'wiki', type: 'guide', status: 'active', freshness_status: 'current', tags: []
    }));
    const rows = docs.flatMap((doc) => buildWikiSearchChunkRows(doc, [{
      chunk_id: `${doc.id}:1:0`, chunk_index: 0, chunk_text: `deadlineneedle BODY_EVIDENCE_${doc.id}`,
      char_start: 0, char_end: 60, start_line: 1, end_line: 1
    }], 1, config));
    await search.upsertWikiSearchChunks(dataRoot, rows, { tableName: generation.names.chunks });
    await search.commitWikiSearchHeads(dataRoot, docs.map((doc) => buildWikiSearchHeadRow(doc, 1)), { tableName: generation.names.heads });
    await search.finalizeWikiSearchGeneration(dataRoot, 1, config);
    await search.writeActiveWikiSearchManifest(dataRoot, 1, config);

    const db = await search.openWikiSearchDb(dataRoot);
    const table = await db.openTable(generation.names.chunks);
    tablePrototype = Object.getPrototypeOf(table);
    originalQuery = tablePrototype.query;
    tablePrototype.query = function () {
      const query = originalQuery.call(this);
      const tableName = this.name;
      const originalSelect = query.select;
      const originalToArray = query.toArray;
      let readsBody = false;
      query.select = function (columns) {
        readsBody = Array.isArray(columns) && columns.includes('chunk_text');
        return originalSelect.call(this, columns);
      };
      query.toArray = function () {
        const delay = readsBody ? 180 : tableName === generation.names.edges ? 250 : 0;
        const operation = (async () => {
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
          const rows = await originalToArray.call(this);
          if (readsBody && afterBodyRead) {
            const callback = afterBodyRead;
            afterBodyRead = null;
            await callback();
          }
          return rows;
        })();
        pendingReads.push(operation);
        return operation;
      };
      return query;
    };
    delayEmbedding = true;
    const startedAt = Date.now();
    const result = await prepareRag({
      dataRoot, queryForRetrieval: 'deadlineneedle', safeDocTopK: 20, wikiConfig: config.wiki,
      ragConfig: { mcpSearchEnabled: false }, messages: [{ role: 'user', content: 'deadlineneedle' }]
    });
    assert.equal(result.ragTrace.search_candidate_counts.bm25, 20);
    assert.equal(result.ragTrace.retrieved_count, 20, `slow ANN/graph must not discard already found document bodies: ${JSON.stringify({
      warnings: result.ragTrace.search_source_warnings, timings: result.ragTrace.timings
    })}`);
    for (const doc of docs) assert(result.retrievedDocHits.some((hit) => hit.text.includes(`BODY_EVIDENCE_${doc.id}`)), 'retrieved body was lost');
    assert(result.ragTrace.included_count > 0, 'retrieved evidence must reach the LLM after context selection');
    assert(JSON.stringify(result.messages).includes('BODY_EVIDENCE_'));
    assert.equal(result.ragTrace.retrieval_partial, true);
    assert(result.ragTrace.search_source_warnings.some((row) => row.channel === 'ann'));
    assert(Date.now() - startedAt < 2300, 'preserving evidence must not reset the search deadline');

    delayEmbedding = false;
    afterBodyRead = () => search.commitWikiSearchHeads(dataRoot, [
      buildWikiSearchHeadRow(docs[0], 1, true),
      buildWikiSearchHeadRow({ ...docs[1], revision: 2 }, 1)
    ], { tableName: generation.names.heads });
    const deleted = await search.searchWikiSqliteHybrid(dataRoot, {
      query: 'deadlineneedle', limit: 20, ann: false, graph: false, debug: true
    }, config);
    assert.equal(afterBodyRead, null, 'deletion must happen after bodies are read');
    assert.equal(deleted.hits.length, 18, JSON.stringify({
      hits: deleted.hits.map((hit) => ({ id: hit.doc_id, revision: hit.revision })),
      warnings: deleted.debug.sourceWarnings
    }));
    assert(!deleted.hits.some((hit) => [docs[0].id, docs[1].id].includes(hit.doc_id)), 'prefetch must not bypass final document state/revision validation');
  } finally {
    delayEmbedding = false;
    if (originalQuery) tablePrototype.query = originalQuery;
    await Promise.allSettled(pendingReads);
    await search.closeWikiSearchDbs(dataRoot);
    const relative = path.relative(os.tmpdir(), dataRoot);
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'unsafe smoke cleanup target');
    try {
      fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Windows can retain native table handles until process exit.
    }
  }
}

async function main() {
  let signalSeen;
  await assert.rejects(withinSearchBudget((signal) => {
    signalSeen = signal;
    return new Promise(() => {});
  }, Date.now() + 25), /search_budget_exhausted/);
  assert.equal(signalSeen.aborted, true);
  let started = false;
  await assert.rejects(withinSearchBudget(() => { started = true; }, Date.now() - 1), /budget/);
  assert.equal(started, false, 'expired requests must not start native work');
  const expiredWiki = await searchWikiDocs('unused-expired-search-root', {
    query: 'ordinary identifier', deadlineMs: 0, debug: true
  }, { wiki: { embeddingProvider: 'disabled' } });
  assert.deepEqual(expiredWiki.hits, []);
  assert.equal(expiredWiki.debug.sourceWarnings[0].code, 'wiki_search_budget_exhausted',
    'expired object-valued stages must return a partial result instead of spreading an array as an object');
  const abort = new AbortController();
  const pending = withinSearchBudget(() => new Promise(() => {}), Date.now() + 5000, abort.signal);
  abort.abort('caller_canceled');
  await assert.rejects(pending, /caller_canceled/);
  const earlier = Date.now() + 20;
  assert.equal(searchDeadline(earlier), earlier, 'nested stages must not reset the deadline');

  const wiki = Array.from({ length: 8 }, (_, i) => ({ source_uri: `wiki:${i}`, text: `local ${i}`, score: 10000 - i }));
  const external = Array.from({ length: 8 }, (_, i) => ({ source_uri: `mcp:${i}`, text: `external ${i}`, score: 0.00001 }));
  const merged = mergeExternalDocHits(wiki, external, 9);
  assert.equal(merged.length, 9);
  assert.equal(merged.filter((hit) => hit.source_uri.startsWith('mcp:')).length, 3, 'existing external quota remains bounded');
  assert.deepEqual(merged.slice(0, 4).map((hit) => hit.source_uri), ['wiki:0', 'mcp:0', 'wiki:1', 'mcp:1']);
  assert(merged.every((hit, i) => !i || hit.score < merged[i - 1].score), 'context packing must retain mixed source ordering');
  const withApi = [{ ...external[0], text: 'ArtifactHandle.reset releases the handle.' }, ...external.slice(1)];
  const apiMerged = mergeExternalDocHits(wiki, withApi, 9, {}, 'ArtifactHandle.reset usage');
  assert.equal(apiMerged[0].source_uri, 'mcp:0', 'delivered identifier evidence may take the first source slot');
  assert.equal(apiMerged.filter((hit) => hit.source_uri.startsWith('mcp:')).length, 3);
  const localApi = [{ ...wiki[0], text: 'ArtifactHandle.reset releases the handle.' }, ...wiki.slice(1)];
  assert.equal(mergeExternalDocHits(localApi, external, 9, {}, 'ArtifactHandle.reset usage')[0].source_uri, 'wiki:0');
  assert.equal(mergeExternalDocHits(wiki, external, 9, {}, 'ordinary project question')[0].source_uri, 'wiki:0');
  for (const [query, text] of [
    ['C strncmp bounded comparison', 'strncmp performs a bounded comparison.'],
    ['MISRA Rule 4.12 constraints', 'MISRA Rule 4.12 describes these constraints.'],
    ['팀 일정 변경', '팀 일정 변경 안내']
  ]) {
    const matching = { ...external[0], text };
    assert.equal(mergeExternalDocHits(wiki, [matching], 9, {}, query)[0].source_uri, 'mcp:0', 'query coverage should support lowercase APIs, rules and Korean');
    assert.equal(mergeExternalDocHits([{ ...wiki[0], text }], external, 9, {}, query)[0].source_uri, 'wiki:0', 'coverage is symmetric between sources');
  }
  assert.equal(mergeExternalDocHits(wiki, [{ ...external[0], text: 'strncmp_extra is not strncmps.', title: 'strncmp', section_path: 'strncmp' }], 9, {}, 'strncmp')[0].source_uri, 'wiki:0', 'identifier substrings and metadata do not count as delivered evidence');
  const normalized = [
    { ...external[0], text: 'A handle ownership contract.', retrieval_query_terms: ['handle', 'ownership'] },
    { ...external[1], text: 'Handle ownership requires cleanup.', retrieval_query_terms: ['handle', 'ownership'] }
  ];
  const normalizedMerged = mergeExternalDocHits(wiki, normalized, 9, {}, '핸들 소유권');
  assert.deepEqual(normalizedMerged.slice(0, 2).map(hit => hit.source_uri), ['mcp:0', 'mcp:1'],
    'API and supporting evidence can both precede unrelated hits without changing source order');
  const localNormalized = [{ ...wiki[0], text: 'Handle ownership cleanup.' }, ...wiki.slice(1)];
  assert.equal(mergeExternalDocHits(localNormalized, normalized, 9, {}, '핸들 소유권')[0].source_uri, 'wiki:0',
    'the same normalized terms score Wiki and MCP bodies; ties favor the original interleave');
  assert.equal(mergeExternalDocHits(wiki, [{ ...external[0], retrieval_query_terms: ['ownership', {}, 'x'.repeat(100), '.*'] }], 9, {}, '핸들 소유권')[0].source_uri, 'wiki:0',
    'normalization metadata without matching body text is not evidence');

  let searchInput;
  const payload = { queryForRetrieval: 'ordinary project question', messages: [{ role: 'user', content: 'question' }],
    ragConfig: { mcpSearchEnabled: false }, modelProfile: { limit: { context: 32768, output: 4096 } } };
  const result = await prepareRag(payload, {
    deadlineMs: earlier,
    searchWikiDocs: async (_root, input) => {
      searchInput = input;
      return { hits: [], debug: { sourceWarnings: [{ channel: 'ann', code: 'ann_unavailable' }] } };
    }
  });
  assert.equal(searchInput.deadlineMs, earlier);
  assert.equal(result.ragTrace.retrieval_partial, true, 'lexical fallback must not be reported as complete retrieval');
  assert.equal(result.ragTrace.search_source_warnings[0].channel, 'ann');
  const ready = await buildRagResult(payload, { searchWikiDocs: async () => ({ hits: [], debug: {} }) });
  assert.equal(ready.ragTrace.retrieval_partial, false);
  await checkSlowSemanticSearch();
  console.log('SMOKE PASS: search deadlines, cancellation, source fusion, and partial trace');
}

main().catch((err) => { console.error(`SMOKE FAIL: ${err.stack || err.message}`); process.exitCode = 1; });
