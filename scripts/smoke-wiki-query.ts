/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const {
  initWiki,
  addRawSource,
  createWikiDoc,
  rebuildWikiSearchIndex,
  retrySearchIndexQueue,
  searchWikiDocs,
  queryWiki,
} = require('../src/wikiStore');
const { assert, tempDataRoot, sampleRawMarkdown, startSmokeEmbeddingServer } = require('./wiki-smoke-utils');

function readFixture(name) {
  const filePath = path.join(__dirname, 'fixtures', 'wiki', name);
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

async function main() {
  const embedding = await startSmokeEmbeddingServer({ dimensions: 8 });
  const config = embedding.config;
  const dataRoot = tempDataRoot('local-rag-wiki-query');
  try {
    initWiki(dataRoot, config);
    const queryFixture = readFixture('query-transformer-response.json');
    addRawSource(dataRoot, {
      title: 'Materialize Source',
      path: 'raw/materialize-source.md',
      bodyMarkdown: sampleRawMarkdown('Materialize Source')
    }, config);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'source_summary',
      path: 'wiki/sources/materialize-source.md',
      title: 'Materialize Source',
      summary: 'The source says raw sources should remain immutable.',
      bodyMarkdown: '# Materialize Source\n\nRaw sources remain immutable while derived wiki pages accumulate synthesis and citations.',
      tags: ['source-summary']
    }, config);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/immutable-raw-sources.md',
      title: 'Immutable Raw Sources',
      summary: 'Raw sources are the stable evidence layer for the wiki.',
      bodyMarkdown: '# Immutable Raw Sources\n\nImmutable raw sources are the stable evidence layer for the wiki.',
      tags: ['concept']
    }, config);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/abuse-elevation-control-mechanism.md',
      title: 'Abuse Elevation Control Mechanism',
      summary: 'MITRE ATT&CK technique T1548.',
      bodyMarkdown: [
        '---',
        'stix_id: "attack-pattern--67720091-eee3-4d2d-ae16-8264567f6f5b"',
        'attack_id: "T1548"',
        '---',
        '',
        '# Abuse Elevation Control Mechanism',
        '',
        '- STIX ID: `attack-pattern--67720091-eee3-4d2d-ae16-8264567f6f5b`',
        '- Technique ID: `T1548`'
      ].join('\n'),
      tags: ['mitre', 'attack-pattern']
    }, config);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/graph-seed-search.md',
      title: 'Graph Seed Search',
      summary: 'Alpha bridge beacon links to a neighbor.',
      bodyMarkdown: '# Graph Seed Search\n\nAlpha bridge beacon links to [[wiki/concepts/linked-reference-source.md|Linked Reference Source]].',
      tags: ['seed-smoke']
    }, config);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/linked-reference-source.md',
      title: 'Linked Reference Source',
      summary: 'A page discovered through Wiki graph expansion.',
      bodyMarkdown: '# Linked Reference Source\n\nThe linked neighbor contains GRAPH-EXPAND-77 for graph expansion testing.',
      tags: ['linked-smoke']
    }, config);
    addRawSource(dataRoot, {
      title: 'Layer Filter Target Raw',
      path: 'raw/layer-filter-target.md',
      bodyMarkdown: '# Layer Filter Target Raw\n\nlayer filter target target target target target'
    }, config);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/layer-filter-target-a.md',
      title: 'Layer Filter Target A',
      summary: 'Layer filter target wiki page A.',
      bodyMarkdown: '# Layer Filter Target A\n\nlayer filter target',
      tags: ['layer-filter']
    }, config);
    createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/layer-filter-target-b.md',
      title: 'Layer Filter Target B',
      summary: 'Layer filter target wiki page B.',
      bodyMarkdown: '# Layer Filter Target B\n\nlayer filter target',
      tags: ['layer-filter']
    }, config);
    const rebuild = await rebuildWikiSearchIndex(dataRoot, {}, config);
    assert(rebuild.ok, 'search index rebuild should prepare LanceDB hybrid retrieval');
    const vectorDrain = await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
    assert(vectorDrain.ok && vectorDrain.remaining === 0,
      `search vector drain should complete the lexical-first rebuild: ${JSON.stringify(vectorDrain)}`);

    const layerHits = await searchWikiDocs(dataRoot, {
      query: 'layer filter target',
      limit: 2,
      semantic: false,
      debug: true
    }, config);
    assert(layerHits.hits.length === 2, 'wiki search should apply limit after filtering to wiki docs');
    assert(layerHits.hits.every((row) => row.layer === 'wiki'), 'wiki search should not return raw hits by default');
    assert(
      layerHits.hits.some((row) => row.path === 'wiki/concepts/layer-filter-target-a.md') &&
        layerHits.hits.some((row) => row.path === 'wiki/concepts/layer-filter-target-b.md'),
      'wiki search should return both wiki matches even when raw sources score highly'
    );
    const widerLayerHits = await searchWikiDocs(dataRoot, {
      query: 'layer filter target',
      limit: 5,
      semantic: false
    }, config);
    const topWideHit = widerLayerHits.find((row) => row.path === layerHits.hits[0].path);
    assert(
      Math.abs(Number(layerHits.hits[0].search_score || 0) - Number(topWideHit?.search_score || 0)) < 0.000001,
      'BM25 search_score should not depend on requested limit'
    );

    const merged = await searchWikiDocs(dataRoot, { query: 'immutable raw sources', limit: 8 }, config);
    assert(merged.some((row) => Array.isArray(row.search_sources) && row.search_sources.includes('bm25')), 'search should include BM25 hits');
    assert(merged.some((row) => Array.isArray(row.search_sources) && row.search_sources.includes('ann')), 'search should include ANN hits');
    const semanticCutoffDebug = await searchWikiDocs(dataRoot, {
      query: 'immutable raw sources',
      limit: 8,
      semanticScoreThreshold: 1.1,
      debug: true
    }, config);
    assert(semanticCutoffDebug.debug?.candidateCounts?.ann === 0, 'ANN cutoff should allow fewer than top-k vector hits');
    const stixHits = await searchWikiDocs(dataRoot, {
      query: 'attack-pattern--67720091-eee3-4d2d-ae16-8264567f6f5b',
      limit: 5,
      semantic: false
    }, config);
    assert(stixHits[0]?.path === 'wiki/concepts/abuse-elevation-control-mechanism.md', 'BM25 search should rank STIX ID keyword match first');
    assert(stixHits[0]?.search_sources?.includes('bm25'), 'STIX ID keyword match should be visible as BM25 search source');
    const stixDebug = await searchWikiDocs(dataRoot, {
      query: 'attack-pattern--67720091-eee3-4d2d-ae16-8264567f6f5b',
      limit: 5,
      semantic: false,
      debug: true
    }, config);
    assert(Array.isArray(stixDebug.hits) && stixDebug.hits[0]?.path === 'wiki/concepts/abuse-elevation-control-mechanism.md', 'debug search should return STIX hit');
    assert(stixDebug.debug?.backend === 'lance_hybrid', 'debug search should identify the LanceDB backend');
    assert(Number(stixDebug.debug?.timings?.bm25_ms || 0) >= 0, 'debug search should expose BM25 timing');
    const lexicalDebug = await searchWikiDocs(dataRoot, {
      query: 'alpha bridge beacon',
      limit: 5,
      semantic: false,
      debug: true
    }, config);
    assert(lexicalDebug.hits.some(row => row.path === 'wiki/concepts/graph-seed-search.md'),
      'vector-first lexical fallback should retain its BM25 seed');
    assert(lexicalDebug.debug?.candidateCounts?.graph === 0,
      'vector-first fallback must not expand graphs without validated ANN seeds');
    const graphDebug = await searchWikiDocs(dataRoot, {
      query: 'alpha bridge beacon',
      limit: 5,
      semantic: false,
      debug: true
    }, { ...config, wiki: { ...config.wiki, searchRankingMode: 'weighted_rrf' } });
    assert(
      Number(graphDebug.debug?.candidateCounts?.graph || 0) === 1,
      'graph quota must retain the eligible Wiki link after excluding index/log backlinks'
    );
    assert(
      graphDebug.hits.some((row) => row.path === 'wiki/concepts/linked-reference-source.md' && row.search_sources?.includes('graph')),
      `merged search should include graph-expanded neighbor with graph source: ${JSON.stringify(graphDebug.debug)}`
    );

    const answer = await queryWiki(dataRoot, {
      question: 'What does this wiki say about immutable raw sources?',
      fixtureResponse: queryFixture
    }, config);
    assert(answer.indexRead !== true, 'query should not depend on index catalog');
    assert(Array.isArray(answer.contextTrace) && !answer.contextTrace.includes('index.md'), 'query context trace should not include index.md');
    assert(answer.provider === 'fixture', 'query should use fixture provider in smoke');
    assert(Array.isArray(answer.citations) && answer.citations.length > 0, 'query should return citations');
    assert(answer.answer.includes('stable evidence layer'), 'answer should come from fixture provider response');
    assert(answer.citations.some((row) => row.path === 'wiki/concepts/immutable-raw-sources.md'), 'answer should cite concept page');
    assert(answer.citationAudit?.enabled === true, 'query should return citation audit');
    assert(answer.citationAudit?.missingCitationCount >= 1, 'citation audit should flag uncited factual answer text');

    const prepared = await queryWiki(dataRoot, {
      question: 'Prepare a query answer page',
      fixtureResponse: queryFixture
    }, config);
    assert(prepared.provider === 'fixture', 'prepared query should use fixture provider');
    assert(prepared.queryPage && prepared.queryPage.path.startsWith('wiki/queries/'), 'query page payload target mismatch');
    assert(prepared.queryPage.bodyMarkdown.includes('stable evidence layer'), 'query page payload should contain answer markdown');

    const koreanPrepared = await queryWiki(dataRoot, {
      question: '한글 질문 경로',
      fixtureResponse: queryFixture
    }, config);
    assert(koreanPrepared.queryPage.path === 'wiki/queries/한글-질문-경로.md', 'query page path should preserve Hangul question');

    console.log(JSON.stringify({ ok: true, citations: answer.citations.length, queryPage: koreanPrepared.queryPage.path }));
  } finally {
    await embedding.close();
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
