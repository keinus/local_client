/* eslint-disable no-console */
const { fuseWikiSearchCandidates } = require('../src/wikiSearchFusion');
const { assert } = require('./wiki-smoke-utils');

const config = { rrfK: 60, semanticWeight: 1, lexicalWeight: 0.85, graphWeight: 0.2 };
const rows = fuseWikiSearchCandidates([
  { id: 'semantic', path: 'wiki/z.md', search_rank_details: { semantic: 1 } },
  { id: 'lexical', path: 'wiki/y.md', search_rank_details: { bm25: 1, trigram: 1 } },
  { id: 'consensus', path: 'wiki/x.md', search_rank_details: { semantic: 2, bm25: 2, trigram: 8 } }
], config);

const lexical = rows.find((row) => row.id === 'lexical');
assert(rows[0].id === 'consensus', `consensus candidate did not win: ${rows.map((row) => row.id)}`);
assert(Math.abs(lexical.search_fusion_details.lexical - 0.85 / 61) < 1e-12, 'BM25 and trigram were double-counted');
assert(lexical.search_fusion_details.semantic === 0, 'missing semantic channel contributed a score');

const tied = fuseWikiSearchCandidates([
  { id: 'b', path: 'wiki/b.md', search_rank_details: { semantic: 1 } },
  { id: 'a', path: 'wiki/a.md', search_rank_details: { semantic: 1 } }
], config);
assert(tied.map((row) => row.path).join(',') === 'wiki/a.md,wiki/b.md', 'path tie-break is not deterministic');
console.log(JSON.stringify({ ok: true }));
