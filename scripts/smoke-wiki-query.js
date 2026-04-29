/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const {
  initWiki,
  addRawSource,
  materializeDraftForRaw,
  approveDraft,
  rebuildVectorIndex,
  searchWikiDocs,
  queryWiki,
  getWikiDoc
} = require('../src/wikiStore');
const { assert, tempDataRoot, sampleRawMarkdown } = require('./wiki-smoke-utils');

function readFixture(name) {
  const filePath = path.join(__dirname, 'fixtures', 'wiki', name);
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-query');
  initWiki(dataRoot);
  const materializeFixture = readFixture('materialize-transformer-response.json');
  const queryFixture = readFixture('query-transformer-response.json');
  const raw = addRawSource(dataRoot, {
    title: 'Materialize Source',
    path: 'raw/materialize-source.md',
    bodyMarkdown: sampleRawMarkdown('Materialize Source')
  });
  const draft = materializeDraftForRaw(dataRoot, { rawDocId: raw.id, fixtureResponse: materializeFixture });
  approveDraft(dataRoot, { id: draft.id });
  const rebuild = await rebuildVectorIndex(dataRoot);
  assert(rebuild.ok, 'vector rebuild should prepare semantic query merge');

  const merged = await searchWikiDocs(dataRoot, { query: 'immutable raw sources', limit: 8 });
  assert(merged.some((row) => Array.isArray(row.search_sources) && row.search_sources.includes('bm25')), 'search should include BM25 hits');
  assert(merged.some((row) => Array.isArray(row.search_sources) && row.search_sources.includes('semantic')), 'search should include semantic hits');

  const answer = await queryWiki(dataRoot, {
    question: 'What does this wiki say about immutable raw sources?',
    fixtureResponse: queryFixture
  });
  assert(answer.indexRead === true, 'query should read index first');
  assert(Array.isArray(answer.contextTrace) && answer.contextTrace[0] === 'index.md', 'query context trace should start with index.md');
  assert(answer.provider === 'fixture', 'query should use fixture provider in smoke');
  assert(Array.isArray(answer.citations) && answer.citations.length > 0, 'query should return citations');
  assert(answer.answer.includes('stable evidence layer'), 'answer should come from fixture provider response');
  assert(answer.citations.some((row) => row.path === 'wiki/concepts/immutable-raw-sources.md'), 'answer should cite concept page');

  const saved = await queryWiki(dataRoot, {
    question: 'Save a query answer as a draft',
    saveMode: 'draft',
    fixtureResponse: queryFixture
  });
  assert(saved.draft && saved.draft.status === 'draft', 'query saveMode=draft should create draft');
  assert(saved.provider === 'fixture', 'saved query should use fixture provider');
  assert(saved.draft.changes.some((change) => change.target_path.startsWith('wiki/queries/')), 'query draft target mismatch');
  const approvedQuery = approveDraft(dataRoot, { id: saved.draft.id });
  const queryPath = approvedQuery.committed.find((item) => item.startsWith('wiki/queries/'));
  assert(queryPath, 'approved query draft should commit query page');
  assert(getWikiDoc(dataRoot, queryPath), 'approved query page should be readable');

  console.log(JSON.stringify({ ok: true, citations: answer.citations.length, draft: saved.draft.id }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
