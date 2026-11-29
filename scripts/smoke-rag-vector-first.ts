/* eslint-disable no-console */
const assert = require('node:assert/strict');
const { selectWikiCandidatesVectorFirst, groupWikiChunkCandidatesByDoc, mergeWikiDocumentCandidates } = require('../src/wikiSearchFusion');
const { buildRagResult } = require('../src/workers/ragWorker');

const candidate = (id, ranks) => ({ id, doc_id: id, path: `wiki/${id}.md`, title: id,
  search_rank_details: ranks, search_sources: Object.keys(ranks), retrieval_text: `EVIDENCE_${id}. ` + 'Useful evidence. '.repeat(20) });
const dense = Array.from({ length: 60 }, (_, i) => candidate(`v${i + 1}`, { ann: i + 1 }));
const lexical = Array.from({ length: 8 }, (_, i) => candidate(`b${i + 1}`, { bm25: i + 2 }));
const rows = dense.map(row => row.id === 'v40' ? { ...row, search_rank_details: { ann: 40, bm25: 1 } } : row).concat(lexical);

async function main() {
  const near = [
    { ...candidate('semantic', { ann: 1 }), semantic_distance: 0.15 },
    { ...candidate('supported', { ann: 2, bm25: 1 }), semantic_distance: 0.154 },
    { ...candidate('distant', { ann: 3, bm25: 2 }), semantic_distance: 0.20 }
  ];
  const tied = selectWikiCandidatesVectorFirst(near, { limit: 3 });
  assert.deepEqual(tied.hits.map(row => row.id), ['supported', 'semantic', 'distant'], 'close semantic candidates should use independent lexical support');
  assert.deepEqual(selectWikiCandidatesVectorFirst(near, { limit: 1 }).hits.map(row => row.id), ['supported'], 'ranking must be consistent across result limits');
  assert.deepEqual(selectWikiCandidatesVectorFirst(near, { limit: 3, denseLexicalWeight: 0 }).hits.map(row => row.id), near.map(row => row.id), 'zero weight restores original vector order');
  for (const invalid of [undefined, null, NaN, Infinity, -1, 3]) {
    const unknownDistance = near.map((row, index) => index === 0 ? { ...row, semantic_distance: invalid } : row);
    assert.equal(selectWikiCandidatesVectorFirst(unknownDistance, { limit: 3 }).hits[0].id, 'semantic', 'missing or invalid distances must preserve ANN ranks');
  }
  const largeGap = near.map(row => row.id === 'supported' ? { ...row, semantic_distance: .17 } : row);
  assert.equal(selectWikiCandidatesVectorFirst(largeGap, { limit: 3 }).hits[0].id, 'semantic', 'lexical support cannot cross the maximum distance allowance');
  const rawScore = near.map(row => ({ ...row, search_raw_scores: { bm25: row.id === 'distant' ? 1e9 : 0 } }));
  assert.deepEqual(selectWikiCandidatesVectorFirst(rawScore, { limit: 3 }).hits.map(row => row.id), tied.hits.map(row => row.id), 'raw lexical scores must not dominate semantic scores');
  const corroborated = [
    { ...near[0], search_rank_details: { ann: 1, bm25: 1 } },
    { ...near[1], search_rank_details: { ann: 2, bm25: 2 } },
    { ...near[2], search_rank_details: { ann: 3, bm25: 3 } }
  ];
  assert.deepEqual(selectWikiCandidatesVectorFirst(corroborated, { limit: 3 }).hits.map(row => row.id), near.map(row => row.id), 'a winner supported by both channels retains the vector order');
  const weakSupport = [{ ...near[0], search_rank_details: { ann: 1, bm25: 8 } }, ...near.slice(1)];
  assert.deepEqual(selectWikiCandidatesVectorFirst(weakSupport, { limit: 3 }).hits.map(row => row.id),
    ['supported', 'semantic', 'distant'], 'a weak BM25 match must not block the lexical leader within the distance bound');
  const middle = [
    { ...candidate('clear-winner', { ann: 1, bm25: 2 }), semantic_distance: 0.12 },
    { ...candidate('weak-match', { ann: 2, bm25: 5 }), semantic_distance: 0.18 },
    { ...candidate('lexical-winner', { ann: 3, bm25: 1 }), semantic_distance: 0.186 },
    { ...candidate('tail', { ann: 4 }), semantic_distance: 0.24 }
  ];
  assert.deepEqual(selectWikiCandidatesVectorFirst(middle, { limit: 2 }).hits.map(row => row.id),
    ['clear-winner', 'lexical-winner'], 'a near-tied lexical leader should advance even when it cannot pass the semantic winner');
  assert.deepEqual(selectWikiCandidatesVectorFirst(middle, { limit: 2, hasLiteralTerm: true }).hits.map(row => row.id),
    ['clear-winner', 'weak-match'], 'literal queries should keep the existing distance tie-break');
  const regular = selectWikiCandidatesVectorFirst(rows, { limit: 25, bm25AppendTopN: 5, graphAppendTopN: 0 });
  assert.deepEqual(regular.hits.slice(0, 20).map(row => row.id), dense.slice(0, 20).map(row => row.id));
  assert.deepEqual(regular.hits.slice(20).map(row => row.id), ['v40', 'b1', 'b2', 'b3', 'b4'],
    'dedup must compare selected dense20, not every ANN candidate');
  assert.equal(new Set(regular.hits.map(row => row.id)).size, 25);
  assert.equal(regular.trace.bm25Added, 5);
  const tight = selectWikiCandidatesVectorFirst(rows, { limit: 20 });
  assert.deepEqual(tight.hits.map(row => row.id), dense.slice(0, 20).map(row => row.id));
  const forced = selectWikiCandidatesVectorFirst(rows, { limit: 20, bm25MinAppend: 2 });
  assert.equal(forced.trace.denseSelected, 18);
  assert.equal(forced.trace.bm25Added, 2);
  assert.deepEqual(forced.hits.slice(-2).map(row => row.id), ['v40', 'b1']);
  assert.deepEqual(selectWikiCandidatesVectorFirst(rows, { limit: 25, bm25AppendTopN: 5, graphAppendTopN: 0, bm25MinAppend: 2 }).hits, regular.hits);
  const sparse = selectWikiCandidatesVectorFirst(dense, { limit: 20, bm25MinAppend: 2 });
  assert.equal(sparse.hits.length, 20, 'missing BM25 candidates must not sacrifice dense evidence');
  assert.equal(sparse.trace.bm25MinimumShortfall, 2);
  const one = selectWikiCandidatesVectorFirst(dense.concat([lexical[0]]), { limit: 20, bm25MinAppend: 2 });
  assert.equal(one.trace.denseSelected, 19);
  assert.equal(one.trace.bm25Added, 1);
  assert.equal(one.trace.bm25MinimumShortfall, 1);
  const duplicatesOnly = dense.map(row => ({ ...row,
    search_rank_details: { ann: row.search_rank_details.ann, ...(row.id === 'v20' ? { bm25: 1 } : {}) } }));
  for (const limit of [20, 25]) {
    const onlyOverlap = selectWikiCandidatesVectorFirst(duplicatesOnly, { limit, bm25MinAppend: 2 });
    assert.equal(onlyOverlap.trace.denseSelected, 20, 'minimum must not remove dense results to manufacture lexical novelty');
    assert.equal(onlyOverlap.trace.bm25Added, 0);
  }
  const reserveOverlap = selectWikiCandidatesVectorFirst(duplicatesOnly.concat([lexical[0]]), { limit: 20, bm25MinAppend: 2 });
  assert.equal(reserveOverlap.trace.denseSelected, 18);
  assert.equal(reserveOverlap.trace.bm25Added, 2, 'reservation must recheck dedup after a dense slot is released');
  const small = selectWikiCandidatesVectorFirst(rows, { limit: 1, bm25MinAppend: 2 });
  assert.equal(small.hits.length, 1, 'minimum must respect total cap');
  assert.equal(small.trace.bm25MinimumShortfall, 1);
  const fallback = selectWikiCandidatesVectorFirst(lexical, { limit: 20 });
  assert.equal(fallback.hits.length, 8, 'ANN failure must use all available lexical evidence beyond append5');
  assert(fallback.hits.every(row => row.search_tier === 'bm25_fallback'));
  assert.equal(selectWikiCandidatesVectorFirst([], { bm25MinAppend: 2 }).hits.length, 0);
  const bulk = selectWikiCandidatesVectorFirst(Array.from({ length: 1000 }, (_, i) => candidate(`p${i}`, { ann: i + 1 })).concat(lexical), { limit: 1000, bm25AppendTopN: 5, graphAppendTopN: 0 });
  assert.equal(bulk.hits.length, 1000);
  assert.equal(bulk.trace.denseSelected, 995, 'bulk requests must not be silently capped at 25');

  const chunk = (id, rank) => ({ doc_id: 'same', chunk_id: id, revision: 1, rank });
  const merged = mergeWikiDocumentCandidates({
    bm25: groupWikiChunkCandidatesByDoc([chunk('lexical', 1), chunk('semantic-second', 2)], 'bm25'),
    ann: groupWikiChunkCandidatesByDoc([chunk('semantic-first', 20), chunk('semantic-second', 21)], 'ann')
  }, { searchRankingMode: 'vector_first', maxChunksPerDoc: 3 });
  assert.deepEqual(merged[0].matched_chunks.map(row => row.chunk_id), ['semantic-first', 'semantic-second', 'lexical'],
    'lexical rank1 must not replace semantic primary evidence');
  assert.deepEqual(merged[0].matched_chunks[1].sources, ['bm25', 'ann']);
  const duplicate = selectWikiCandidatesVectorFirst(merged, { limit: 25 });
  assert.equal(duplicate.trace.bm25DuplicatesMerged, 1);
  assert.equal(duplicate.trace.bm25Added, 0);
  const distances = mergeWikiDocumentCandidates({
    bm25: groupWikiChunkCandidatesByDoc([chunk('lexical', 1)], 'bm25'),
    ann: groupWikiChunkCandidatesByDoc([{ ...chunk('vector', 1), distance: .14, relevance: .93 }], 'ann')
  });
  assert.equal(distances[0].semantic_distance, .14, 'ANN distance survives lexical-first candidate merging');
  assert.equal(distances[0].semantic_relevance, .93, 'ANN relevance must not be reported as zero');
  const other = mergeWikiDocumentCandidates({
    bm25: groupWikiChunkCandidatesByDoc([chunk('lexical-evidence', 1)], 'bm25'),
    ann: groupWikiChunkCandidatesByDoc([chunk('dense-a', 8), chunk('dense-b', 9), chunk('dense-c', 10)], 'ann')
  }, { searchRankingMode: 'vector_first', maxChunksPerDoc: 3 })[0];
  other.search_rank_details.ann = 2;
  const appendedEvidence = selectWikiCandidatesVectorFirst([candidate('primary', { ann: 1 }), other],
    { limit: 2, denseTopK: 1, bm25AppendTopN: 1 });
  assert.equal(appendedEvidence.hits[1].search_tier, 'bm25_append');
  assert.equal(appendedEvidence.hits[1].matched_chunks[0].chunk_id, 'lexical-evidence', 'BM25 additions must deliver their own matching evidence');
  assert.equal(appendedEvidence.hits[1].matched_chunks.length, 3);

  const payload = { dataRoot: '', queryForRetrieval: 'evidence',
    messages: [{ role: 'user', content: 'evidence' }],
    ragConfig: { mcpSearchEnabled: false, reversePacking: false },
    modelProfile: { limit: { context: 32768, output: 4096 } } };
  const deps = { searchWikiDocs: async () => ({ hits: regular.hits, debug: { selection: regular.trace, sourceWarnings: [] } }) };
  const full = await buildRagResult(payload, deps);
  assert.equal(full.docHits.length, 25, 'default final context must retain all dense20 + BM25 additions');
  assert.deepEqual(full.docHits.map(row => row.source_uri), regular.hits.map(row => `wiki:${row.path}`));
  assert.equal(full.ragTrace.search_selection.bm25Added, 5);
  assert.equal(full.ragTrace.included_hits.filter(row => row.retrieval_tier === 'bm25_append').length, 5);
  const constrained = await buildRagResult({ ...payload, modelProfile: { limit: { context: 4096, output: 2048 } } }, deps);
  assert(constrained.docHits.length > 0 && constrained.docHits.length < 25);
  assert.deepEqual(constrained.docHits.map(row => row.source_uri), full.docHits.slice(0, constrained.docHits.length).map(row => row.source_uri),
    'token fitting must keep vector prefix instead of promoting small lexical evidence');
  assert(constrained.ragTrace.omitted_hits.some(row => row.retrieval_tier === 'bm25_append' && row.reason), 'trace must show BM25 budget omissions');
  const mixed = await buildRagResult({ ...payload, retrievalOnly: true, externalDocHits: [
    { source_uri: 'mcp://test/1', text: 'External evidence', score: 99999 }
  ] }, deps);
  assert.equal(mixed.docHits.length, 25);
  assert.equal(mixed.docHits[0].source_uri, full.docHits[0].source_uri);
  assert.equal(mixed.docHits[1].source_uri, 'mcp://test/1');
  assert.equal(mixed.ragTrace.search_selection.omittedByMcpQuota.length, 1);
  console.log(JSON.stringify({ ok: true, checks: ['ordered union', 'selected-set dedup', 'minimum2 and shortfall', 'fallback', '1000-document cap', 'semantic evidence', '25-document context', 'budget trace', 'MCP quota'] }));
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
