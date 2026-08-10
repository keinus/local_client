/* eslint-disable no-console */
const { rankWikiSearchCandidatesSemanticFirst } = require('../src/wikiSearchFusion');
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
assert(rows[2].search_fusion_details.lexical === 0.5 / 61, 'better lexical rank was not used once');
assert(rows[0].search_score > rows[1].search_score, 'semantic ranks are not monotonic');
assert(rows[1].search_score > rows[2].search_score, 'lexical-only candidate entered the semantic tier');
assert(rows[2].search_score > rows[3].search_score, 'graph-only candidate entered the lexical tier');

const tied = rankWikiSearchCandidatesSemanticFirst([
  { id: 'b', path: 'wiki/b.md', search_rank_details: { semantic: 1 } },
  { id: 'a', path: 'wiki/a.md', search_rank_details: { semantic: 1 } }
]);
assert(tied.map((row) => row.path).join(',') === 'wiki/a.md,wiki/b.md', 'path tie-break is not deterministic');

console.log(JSON.stringify({ ok: true }));
