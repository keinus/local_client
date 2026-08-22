/* eslint-disable no-console */
const {
  groupSemanticChunkRowsByDoc,
  groupWikiChunkCandidatesByDoc,
  mergeWikiDocumentCandidates,
  rankWikiCandidatesByWeightedRrf,
  rankWikiSearchCandidatesSemanticFirst
} = require('../src/wikiSearchFusion');
const { buildContextMessage } = require('../src/contextAssembler');
const { assert } = require('./wiki-smoke-utils');

const rows = rankWikiSearchCandidatesSemanticFirst([
  { id: 'semantic-2-lexical-1', path: 'wiki/b.md', search_rank_details: { semantic: 2, bm25: 1, trigram: 1 } },
  { id: 'semantic-1', path: 'wiki/a.md', search_rank_details: { semantic: 1 } },
  { id: 'lexical-only', path: 'wiki/c.md', search_rank_details: { bm25: 1, trigram: 7 } },
  { id: 'graph-only', path: 'wiki/d.md', search_rank_details: { graph: 1 } }
]);

assert(
  rows.map((row) => row.id).join(',') === 'semantic-1,semantic-2-lexical-1,lexical-only,graph-only',
  `semantic-first tier order changed: ${rows.map((row) => row.id)}`
);
assert(rows[1].search_fusion_details.tier === 'semantic', 'lexical evidence changed a semantic candidate tier');
assert(rows[2].search_fusion_details.lexical === 0.01, 'better lexical rank was not used once');
assert(rows[0].search_score > rows[1].search_score, 'semantic ranks are not monotonic');
assert(rows[1].search_score > rows[2].search_score, 'lexical-only candidate entered the semantic tier');
assert(rows[2].search_score > rows[3].search_score, 'graph-only candidate entered the lexical tier');

const fallbackContext = buildContextMessage({
  docHits: [
    { source_uri: 'wiki:lexical-only', title: 'Lexical fallback', text: 'lexical fallback evidence', score: rows[2].search_score },
    { source_uri: 'wiki:graph-only', title: 'Graph fallback', text: 'graph fallback evidence', score: rows[3].search_score }
  ],
  budgets: { contextMaxCharsTotal: 8000, contextDocsMaxChars: 6000 }
});
assert(fallbackContext?.content.includes('source=wiki:lexical-only'), 'lexical-only fallback was filtered before context');
assert(fallbackContext?.content.includes('source=wiki:graph-only'), 'graph-only fallback was filtered before context');

const tied = rankWikiSearchCandidatesSemanticFirst([
  { id: 'b', path: 'wiki/b.md', search_rank_details: { semantic: 1 } },
  { id: 'a', path: 'wiki/a.md', search_rank_details: { semantic: 1 } }
]);
assert(tied.map((row) => row.path).join(',') === 'wiki/a.md,wiki/b.md', 'path tie-break is not deterministic');

const exactIdentifierLexical = rankWikiSearchCandidatesSemanticFirst([
  { id: 'generic', path: 'wiki/generic.md', search_rank_details: { bm25: 1 }, search_exact_term_matches: 0 },
  { id: 'identifier', path: 'wiki/identifier.md', search_rank_details: { bm25: 2 }, search_exact_term_matches: 1 }
]);
assert(
  exactIdentifierLexical[0].id === 'identifier',
  'exact identifier metadata match did not beat an adjacent generic lexical result'
);

const grouped = groupSemanticChunkRowsByDoc([
  { doc_id: 'repeated', semantic_relevance: 0.81, semantic_rank: 2, chunk_index: 0 },
  { doc_id: 'repeated', semantic_relevance: 0.80, semantic_rank: 3, chunk_index: 1 },
  { doc_id: 'single', semantic_relevance: 0.82, semantic_rank: 1, chunk_index: 0 },
  { doc_id: 'tie-b', semantic_relevance: 0.70, semantic_rank: 4, chunk_index: 0 },
  { doc_id: 'tie-a', semantic_relevance: 0.70, semantic_rank: 4, chunk_index: 0 },
  { semantic_relevance: 1, semantic_rank: 0 }
], 4);

assert(
  grouped.map((row) => row.doc_id).join(',') === 'single,repeated,tie-a,tie-b',
  `best-chunk document order changed: ${grouped.map((row) => row.doc_id)}`
);
assert(grouped[1].semantic_relevance === 0.81, 'weaker repeated chunks inflated document relevance');
assert(grouped[1].semantic_best_chunk_relevance === 0.81, 'best chunk relevance was not preserved');
assert(grouped[1].semantic_chunk_count === 2, 'semantic chunk diagnostics changed');
assert(grouped[1].semantic_multi_hit_boost === 0, 'multi-hit boost was not disabled');
assert(groupSemanticChunkRowsByDoc(grouped, 2).length === 2, 'semantic document limit changed');
assert(groupSemanticChunkRowsByDoc(null, 10).length === 0, 'invalid semantic rows should be empty');

const bm25Groups = groupWikiChunkCandidatesByDoc([
  { doc_id: 'multi', chunk_id: 'multi-1', revision: 1, rank: 1, raw_score: 100, path: 'wiki/multi.md' },
  { doc_id: 'multi', chunk_id: 'multi-2', revision: 1, rank: 2, raw_score: 99, path: 'wiki/multi.md' },
  { doc_id: 'single', chunk_id: 'single-1', revision: 1, rank: 3, raw_score: 1, path: 'wiki/single.md' }
], 'bm25', 10);
const exactGroups = groupWikiChunkCandidatesByDoc([
  { doc_id: 'single', chunk_id: 'single-1', revision: 1, rank: 1, raw_score: 0, path: 'wiki/single.md' }
], 'exact', 10);
assert(bm25Groups.length === 2, 'multiple chunks inflated document candidate count');
assert(bm25Groups.find((row) => row.doc_id === 'multi')?.channel_rank === 1, 'best chunk did not define document rank');
const weighted = rankWikiCandidatesByWeightedRrf(
  mergeWikiDocumentCandidates({ bm25: bm25Groups, exact: exactGroups }, { maxChunksPerDoc: 2 }),
  { rrfK: 60, bm25Weight: 0.85, exactWeight: 1.2, annWeight: 0, ngramWeight: 0, graphWeight: 0 }
);
assert(weighted[0].doc_id === 'single', 'exact channel weight did not affect weighted RRF');
assert(weighted.find((row) => row.doc_id === 'multi')?.matched_chunks.length === 2, 'matched chunk cap changed');
const rawScoreIndependent = rankWikiCandidatesByWeightedRrf([
  { doc_id: 'b', path: 'wiki/b.md', search_rank_details: { bm25: 1 }, search_raw_scores: { bm25: 9999 } },
  { doc_id: 'a', path: 'wiki/a.md', search_rank_details: { bm25: 1 }, search_raw_scores: { bm25: -9999 } }
], { rrfK: 60, bm25Weight: 1 });
assert(rawScoreIndependent.map((row) => row.doc_id).join(',') === 'a,b', 'raw score affected RRF or tie-break determinism');

console.log(JSON.stringify({ ok: true }));
