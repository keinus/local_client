/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { defaultConfig } = require('../src/config');
const search = require('../src/wikiSearchStore');
const projection = require('../src/wikiSearchProjection');
const { setLocalEmbeddingRunner, clearLocalEmbeddingRunner } = require('../src/wikiVectorStore');
const { selectWikiCandidatesVectorFirst } = require('../src/wikiSearchFusion');
const { buildRagResult } = require('../src/workers/ragWorker');
const { buildContextPackage } = require('../src/contextAssembler');

const vector = (cosine = 1) => [cosine, Math.sqrt(1 - cosine * cosine), ...Array(382).fill(0)];
const doc = id => ({ id, path: `wiki/graph/${id}.md`, title: id, revision: 1,
  layer: 'wiki', type: 'guide', status: 'active', freshness_status: 'current', tags: ['shared-tag'] });

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-graph-smoke-'));
  const config = defaultConfig();
  config.wiki.embeddingCacheEnabled = false;
  setLocalEmbeddingRunner(async texts => texts.map(() => vector()));
  try {
    const generation = await search.createWikiSearchGeneration(root, 1, config, { deferIndexes: true });
    const seeds = Array.from({ length: 20 }, (_, i) => doc(`v${String(i).padStart(2, '0')}`));
    const lexical = [doc('b1'), doc('b2'), doc('b3')];
    const neighbors = ['g1', 'g2', 'g3', 'g4', 'two-hop', 'tag-only', 'shared-source', 'deleted', 'stale', 'irrelevant'].map(doc);
    neighbors.find(row => row.id === 'deleted').status = 'deleted';
    const docs = [...seeds, ...lexical, ...neighbors];
    const chunks = [];
    const vectors = [];
    for (const document of docs) {
      const denseIndex = seeds.indexOf(document);
      const isLexical = lexical.includes(document);
      const entries = denseIndex >= 0 ? [['Seed procedure evidence.', .99 - denseIndex * .001]]
        : isLexical ? [['graphprobe identifier exact match.', -.5]]
          : [['UNRELATED_INTRO must not be the graph evidence.', 0],
            [`RELATED_${document.id} supporting policy evidence.`, document.id === 'irrelevant' ? 0 : .6]];
      const raw = entries.map(([text, cosine], index) => ({ chunk_id: `${document.id}:1:${index}`,
        chunk_index: index, chunk_text: text, start_line: index + 1, end_line: index + 1,
        char_start: index * 100, char_end: index * 100 + String(text).length }));
      chunks.push(...projection.buildWikiSearchChunkRows(document, raw, 1, config));
      vectors.push(...projection.buildWikiSearchVectorRows(document, raw, entries.map(entry => vector(Number(entry[1]))), 1, config));
    }
    await search.upsertWikiSearchChunks(root, chunks, { tableName: generation.names.chunks });
    await search.upsertWikiSearchVectors(root, vectors, { tableName: generation.names.vectors });
    await search.commitWikiSearchHeads(root, docs.map(row => projection.buildWikiSearchHeadRow(row, 1, row.status === 'deleted')),
      { tableName: generation.names.heads });
    const edges = [];
    for (const [from, targets] of [['v00', ['g1', 'g2', 'v01', 'b1']], ['v01', ['g3', 'g4']],
      ['v02', ['deleted', 'stale', 'irrelevant']], ['g1', ['two-hop']]]) {
      const source = docs.find(row => row.id === from);
      for (const target of targets) {
        edges.push(...projection.buildWikiSearchEdgeRows({ doc: source, links: [{
          to_doc_id: target, target_path: docs.find(row => row.id === target).path,
          to_revision: target === 'stale' ? 99 : 1, confidence: String(target).startsWith('b') ? .1 : 1
        }] }, 1));
      }
    }
    edges.push(...projection.buildWikiSearchEdgeRows({ doc: seeds[0], sourceLinks: [
      { raw_doc_id: 'shared-source', raw_path: 'wiki/graph/shared-source.md', raw_revision: 1 }
    ] }, 1));
    await search.replaceWikiSearchEdges(root, [], edges, { tableName: generation.names.edges });
    await search.finalizeWikiSearchGeneration(root, 1, config);
    await search.writeActiveWikiSearchManifest(root, 1, config, { vectorsEnabled: true });
    const input = { query: 'graphprobe', limit: 25, debug: true };
    const found = await search.searchWikiSqliteHybrid(root, input, config);
    assert.deepEqual(found.debug.sourceWarnings, []);
    assert.deepEqual(found.hits.map(row => row.search_tier), [...Array(20).fill('dense'), ...Array(2).fill('bm25_append'), ...Array(3).fill('graph_expand')]);
    assert.equal(new Set(found.hits.map(row => row.id)).size, 25);
    assert.deepEqual(found.hits.slice(-3).map(row => row.id), ['g1', 'g2', 'g3']);
    for (const hit of found.hits.slice(-3)) {
      assert.equal(hit.matched_chunks.length, 1);
      assert.equal(hit.matched_chunks[0].chunk_index, 1);
      assert(!hit.retrieval_text.includes('UNRELATED_INTRO'));
    }
    const withoutGraph = await search.searchWikiSqliteHybrid(root, { ...input, graph: false }, config);
    assert.equal(withoutGraph.hits.length, 22, 'unused graph slots must not become vector23');
    assert.deepEqual(found.hits.slice(0, 22).map(row => row.id), withoutGraph.hits.map(row => row.id));
    const unavailable = selectWikiCandidatesVectorFirst(found.hits.slice(0, 20), { limit: 25, includeGraph: true });
    assert.equal(unavailable.hits.length, 20, 'never fill missing supplements by duplicating dense results');
    const oversized = selectWikiCandidatesVectorFirst(found.hits.concat(found.hits.slice(-3)), { limit: 25, includeGraph: true });
    assert.equal(oversized.hits.length, 25);
    assert.equal(oversized.trace.graphAdded, 3);
    const rag = await buildRagResult({ dataRoot: root, queryForRetrieval: input.query,
      wikiConfig: config.wiki, ragConfig: { ...config.rag, reversePacking: false, mcpSearchEnabled: false },
      messages: [{ role: 'user', content: input.query }], modelProfile: { limit: { context: 32768, output: 4096 } }
    }, { searchWikiDocs: async () => found });
    assert.equal(rag.docHits.filter(row => row.retrieval_tier === 'graph_expand').length, 3);
    assert(rag.ragTrace.graph_context_estimated_tokens > 0 && rag.ragTrace.graph_context_estimated_tokens <= 1200);
    const longHits = rag.docHits.map(hit => hit.retrieval_tier === 'graph_expand'
      ? { ...hit, text: '긴 그래프 근거입니다. '.repeat(1000), matched_child_text: '', matched_child_excerpt: '', parent_summary: 'DO_NOT_ADD_SUMMARY' } : hit);
    for (const reversePacking of [false, true]) for (const cap of [0, 200, 1200]) {
      const packed = buildContextPackage({ docHits: longHits, ragConfig: { reversePacking, graphContextMaxTokens: cap }, fitsContext: () => true });
      assert(packed.trace.graph_context_estimated_tokens <= cap, 'graph citation metadata exceeded token cap');
      assert.equal(packed.packedHits.filter(row => row.retrieval_tier !== 'graph_expand').length, 22);
      assert(!packed.content.includes('DO_NOT_ADD_SUMMARY'));
      assert(packed.omittedHits.some(row => row.omission_reason === 'graph_token_budget_exhausted'));
    }
    await search.closeWikiSearchDbs(root);
    const reopened = await search.openWikiSearchDb(root);
    await reopened.dropTable(generation.names.edges);
    await search.closeWikiSearchDbs(root);
    const degraded = await search.searchWikiSqliteHybrid(root, input, config);
    assert.deepEqual(degraded.hits.map(row => row.id), withoutGraph.hits.map(row => row.id));
    assert(degraded.debug.sourceWarnings.some(row => row.channel === 'graph'));
    console.log(JSON.stringify({ ok: true, selection: found.debug.selection,
      graphTokens: rag.ragTrace.graph_context_estimated_tokens, checks: ['20/2/3', 'direct-only', 'dedup', 'one relevant chunk', 'stale/deleted exclusion', 'graph cap', 'graph failure preserves prefix'] }));
  } finally {
    clearLocalEmbeddingRunner();
    await search.closeWikiSearchDbs(root);
    const relative = path.relative(os.tmpdir(), root);
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'unsafe cleanup');
    try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
    catch (error) { if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) throw error; }
  }
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
