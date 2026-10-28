/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { VectorQuery } = require('@lancedb/lancedb');
const vectors = require('../src/wikiVectorStore');
const originalEmbed = vectors.embedTexts;
const vector = [1, ...new Array(383).fill(0)];
let embeddingCalls = 0;
// Exercise the real LanceDB query path without downloading an embedding model.
vectors.embedTexts = async () => { embeddingCalls += 1; return [vector]; };
const search = require('../src/wikiSearchStore');
const { defaultConfig } = require('../src/config');
const { DEFAULT_WIKI_CONFIG, searchWikiDocs } = require('../src/wikiStore');
const { buildWikiSearchChunkRows, buildWikiSearchVectorRows, buildWikiSearchHeadRow } = require('../src/wikiSearchProjection');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

async function main() {
  const dataRoot = tempDataRoot('local-rag-ann-refine');
  const originalRefine = VectorQuery.prototype.refineFactor;
  const observed = [];
  VectorQuery.prototype.refineFactor = function (factor) {
    observed.push(factor);
    return originalRefine.call(this, factor);
  };
  try {
    const config = defaultConfig();
    assert(DEFAULT_WIKI_CONFIG.annRefineFactor === 10, 'Wiki store fallback default must match runtime config');
    config.wiki.graphEnabled = false;
    const generation = await search.createWikiSearchGeneration(dataRoot, 1, config, { deferIndexes: true });
    const doc = {
      id: 'ann-refine-guide', title: 'refinementneedle', path: 'wiki/ann-refine-guide.md',
      revision: 1, summary: '', layer: 'wiki', type: 'guide', status: 'active',
      freshness_status: 'current', tags: [], content_hash: 'ann-refine-fixture'
    };
    const chunks = [{
      chunk_id: `${doc.id}:1:0`, chunk_index: 0, chunk_text: 'refinementneedle evidence',
      char_start: 0, char_end: 25, start_line: 1, end_line: 1
    }];
    await search.upsertWikiSearchChunks(dataRoot, buildWikiSearchChunkRows(doc, chunks, 1, config), { tableName: generation.names.chunks });
    await search.upsertWikiSearchVectors(dataRoot, buildWikiSearchVectorRows(doc, chunks, [vector], 1, config), { tableName: generation.names.vectors });
    await search.commitWikiSearchHeads(dataRoot, [buildWikiSearchHeadRow(doc, 1)], { tableName: generation.names.heads });
    await search.finalizeWikiSearchGeneration(dataRoot, 1, config);
    await search.writeActiveWikiSearchManifest(dataRoot, 1, config, { vectorsEnabled: true });

    for (const [value, expected] of [[undefined, 10], [2, 2], [10, 10], [100, 100]]) {
      if (value === undefined) delete config.wiki.annRefineFactor;
      else config.wiki.annRefineFactor = value;
      observed.length = 0;
      const result = await searchWikiDocs(dataRoot, { query: doc.title, limit: 1, debug: true }, config);
      assert(observed.length === 1 && observed[0] === expected, `hybrid did not forward refineFactor ${expected}`);
      assert(result.hits.length === 1 && result.hits[0].doc_id === doc.id, 'ANN fixture hit missing');
      assert(result.debug.candidateCounts.ann === 1, 'ANN path was not exercised');
      assert(!result.debug.sourceWarnings.length, `search warning: ${JSON.stringify(result.debug.sourceWarnings)}`);
    }
    assert(embeddingCalls === 1, `the same query should reuse its embedding while each ANN query applies its own refineFactor; got ${embeddingCalls} embedding calls`);
    for (const [value, expected] of [[undefined, 10], [2, 2], [0, 10], [1.5, 10], [NaN, 10], [Infinity, 10], [101, 10]]) {
      observed.length = 0;
      const hits = await search.searchWikiAnnChunks(dataRoot, vector, {
        tableName: generation.names.vectors, refineFactor: value, limit: 1, scoreThreshold: 0
      });
      assert(observed[0] === expected && hits.length === 1, `direct ANN invalid/default handling changed: ${value}`);
    }
    observed.length = 0;
    const disabled = await search.searchWikiLanceHybrid(dataRoot, { query: doc.title, limit: 1, ann: false, debug: true }, config);
    assert(!observed.length && disabled.debug.candidateCounts.ann === 0 && disabled.hits.length === 1,
      'ANN disabled path must preserve lexical retrieval');
    console.log(JSON.stringify({ ok: true, defaultRefineFactor: 10, hybridChecks: 4, directChecks: 7, lexicalFallback: true }));
  } finally {
    VectorQuery.prototype.refineFactor = originalRefine;
    vectors.embedTexts = originalEmbed;
    await search.closeWikiSearchDbs(dataRoot);
    const resolved = path.resolve(dataRoot);
    const relative = path.relative(path.resolve(os.tmpdir()), resolved);
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative) &&
      path.basename(resolved).startsWith('local-rag-ann-refine-'), 'unsafe smoke cleanup target');
    try {
      fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      console.warn(`SMOKE cleanup deferred: ${resolved}`);
    }
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
