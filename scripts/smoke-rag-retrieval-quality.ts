/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const search = require('../src/wikiSearchStore');
const { searchWikiDocs } = require('../src/wikiStore');
const projection = require('../src/wikiSearchProjection');
const { buildRagResult } = require('../src/workers/ragWorker');
const { rankWikiCandidatesByWeightedRrf } = require('../src/wikiSearchFusion');
const { evaluateRagSearchCase } = require('../src/ragEval');

async function checkDocumentDiversity(dataRoot) {
  const config = { wiki: { embeddingProvider: 'disabled', annEnabled: false, graphEnabled: false } };
  const docs = [
    { id: 'large', title: 'renewal handbook', chunks: Array.from({ length: 80 }, (_, i) => `General renewal background ${i}.`) },
    { id: 'answer', title: 'Cancellation policy', chunks: ['A renewal must be canceled 31 days before expiration. DEADLINE-EVIDENCE-42. ' + 'Additional policy details. '.repeat(20)] },
    { id: 'archived', title: 'renewal handbook', status: 'archived', chunks: ['renewal renewal renewal outdated policy'] }
  ].map(doc => ({ ...doc, revision: 1, path: `wiki/${doc.id}.md`, summary: '', layer: 'wiki', type: 'guide',
    status: doc.status || 'active', freshness_status: 'current', tags: [doc.id] }));
  const generation = await search.createWikiSearchGeneration(dataRoot, 1, config, { deferIndexes: true });
  const rows = docs.flatMap(doc => projection.buildWikiSearchChunkRows(doc, doc.chunks.map((text, index) => ({
    chunk_id: `${doc.id}:1:${index}`, chunk_index: index, chunk_text: text, heading: doc.title,
    char_start: index * 100, char_end: index * 100 + text.length, start_line: index + 1, end_line: index + 1
  })), 1, config));
  await search.upsertWikiSearchChunks(dataRoot, rows, { tableName: generation.names.chunks });
  const queryVector = Array.from({ length: 384 }, (_, index) => index === 0 ? 1 : 0);
  const vectorRows = docs.flatMap(doc => {
    const chunks = rows.filter(row => row.doc_id === doc.id);
    const vector = queryVector.map((value, index) => index === 1 && doc.id === 'answer' ? .2 : value);
    return projection.buildWikiSearchVectorRows(doc, chunks, chunks.map(() => vector), 1, config);
  });
  await search.upsertWikiSearchVectors(dataRoot, vectorRows, { tableName: generation.names.vectors });
  await search.commitWikiSearchHeads(dataRoot, docs.map(doc => projection.buildWikiSearchHeadRow(doc, 1)), { tableName: generation.names.heads });
  await search.finalizeWikiSearchGeneration(dataRoot, 1, config);
  await search.writeActiveWikiSearchManifest(dataRoot, 1, config);
  const semantic = await search.searchWikiAnnChunks(dataRoot, queryVector, {
    tableName: generation.names.vectors, limit: 60, filter: "status = 'active'", scoreThreshold: .7
  });
  assert.deepEqual(new Set(semantic.map(row => row.doc_id)), new Set(['large', 'answer']), 'ANN refills must find other documents past repeated nearest chunks');
  assert(semantic.length <= 6, 'ANN must bound chunks per document');
  const found = await searchWikiDocs(dataRoot, { query: 'renewal', limit: 20, debug: true }, config);
  assert.deepEqual(new Set(found.hits.map(hit => hit.id)), new Set(['large', 'answer']), 'long documents must not hide other matching documents');
  assert(found.hits.every(hit => hit.matched_chunks.length <= 3), 'evidence chunks per document must remain bounded');
  assert.deepEqual(found.debug.sourceWarnings, [], 'bounded refills should complete without partial search');
  const scoped = await searchWikiDocs(dataRoot, { query: 'renewal', limit: 20, tagsAll: ['answer'], debug: true }, config);
  assert.deepEqual(scoped.hits.map(hit => hit.id), ['answer'], 'refills must retain access/status/tag filters');
  const missing = await searchWikiDocs(dataRoot, { query: 'ABSENT-DOCUMENT-928', limit: 20 }, config);
  assert.equal(missing.length, 0, 'diversity must not invent a match');
  const evaluated = await evaluateRagSearchCase(dataRoot, { query: 'DEADLINE-EVIDENCE-42',
    expectedPaths: ['wiki/answer.md'], requiredIdentifiers: ['DEADLINE-EVIDENCE-42'] }, config, { topK: 5 });
  assert.equal(evaluated.requiredIdentifierRecall, 1, 'evaluator must read delivered retrieval_text');
  assert(evaluated.contextChars > 0 && evaluated.hitAtK, 'delivered evidence length and source must be measured');
}

async function checkSemanticContext() {
  const ranked = rankWikiCandidatesByWeightedRrf([
    { id: 'lexical', path: 'wiki/lexical.md', title: 'Keyword glossary', search_rank_details: { bm25: 1, ngram: 1, exact: 1 } },
    { id: 'answer', path: 'wiki/answer.md', title: 'Leave policy', search_rank_details: { ann: 1 } }
  ]).map(row => ({ ...row, retrieval_text: row.id === 'answer'
    ? 'LEAVE_ANSWER employees receive 20 paid days each year.' : 'Keyword examples only; this page contains no leave policy.' }));
  const payload = { dataRoot: '', queryForRetrieval: 'paid time off policy', safeDocTopK: 20,
    messages: [{ role: 'user', content: 'paid time off policy' }], ragConfig: { mcpSearchEnabled: false },
    modelProfile: { limit: { context: 32768, output: 4096 } } };
  const deps = { searchWikiDocs: async () => ({ hits: ranked, debug: { sourceWarnings: [] } }) };
  const plain = await buildRagResult(payload, deps);
  const withMcp = await buildRagResult({ ...payload, externalDocHits: [
    { source_uri: 'mcp://fixture/other', text: 'Other background information.', score: .1 }
  ] }, deps);
  for (const result of [plain, withMcp]) {
    assert(JSON.stringify(result.messages).includes('LEAVE_ANSWER'), 'ANN-only evidence must reach final chat context');
    assert.equal(result.ragTrace.omitted_count, 0, 'fully retained evidence must not be marked omitted');
  }
  assert.equal(plain.docHits.length, 2, 'multi-channel lexical matches must not suppress strong semantic evidence');
  const zero = rankWikiCandidatesByWeightedRrf([{ id: 'none', path: 'wiki/none.md', retrieval_text: 'NO_MATCH', search_rank_details: {} }]);
  const empty = await buildRagResult(payload, { searchWikiDocs: async () => zero });
  assert(!JSON.stringify(empty.messages).includes('NO_MATCH'), 'zero-contribution candidates are not evidence');
  assert.equal(empty.ragTrace.omitted_count, 1, 'filtered zero-score evidence must appear in omission diagnostics');
}

function checkQuerySurfaceInvariance() {
  // A relevant body can have a descriptive title without the query's name.
  // Capitalization and punctuation must not add another metadata-only vote
  // that overrules stronger evidence from the actual retrieval channels.
  const scenarios = [
    ['How can I recover a file from a backup', 'Backup hardware catalog'],
    ['How does Mirabel Notes combine offline edits', 'Presenter notes'],
    ['When does the reading-list endpoint stop paging', 'Reading-list display labels']
  ];
  for (const [query, distractingTitle] of scenarios) {
    const candidates = [
      { id: 'answer', title: 'Troubleshooting guide', search_rank_details: { bm25: 1, ann: 1 } },
      { id: 'other', title: distractingTitle, search_rank_details: { bm25: 3, ann: 4 } }
    ];
    for (const queryText of [query, `${query}.`, query.toLowerCase(), query.toUpperCase(), query.replace(/\b[a-z]/g, (char) => char.toUpperCase())]) {
      const ranked = rankWikiCandidatesByWeightedRrf(candidates, { queryText });
      assert.equal(ranked[0].id, 'answer', `query surface overruled retrieval evidence: ${queryText}`);
      assert.equal(ranked.length, 2, 'query wording must not exclude candidates');
    }
  }
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-retrieval-quality-'));
  try {
    checkQuerySurfaceInvariance();
    await checkDocumentDiversity(dataRoot);
    await checkSemanticContext();
    console.log(JSON.stringify({ ok: true, checks: ['lexical and ANN document diversity', 'filters', 'absent evidence', 'evaluation body', 'semantic context', 'MCP parity', 'query surface invariance'] }));
  } finally {
    await search.closeWikiSearchDbs(dataRoot);
    const relative = path.relative(os.tmpdir(), dataRoot);
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'unsafe smoke cleanup target');
    try { fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 3 }); }
    catch (error) { if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) throw error; }
  }
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
