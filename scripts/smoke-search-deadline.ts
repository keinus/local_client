/* eslint-disable no-console */
const assert = require('node:assert/strict');
const { withinSearchBudget, searchDeadline } = require('../src/searchBudget');
const { mergeExternalDocHits, buildRagResult } = require('../src/workers/ragWorker');
const { prepareRag } = require('../src/ragPreparationService');
const { searchWikiDocs } = require('../src/wikiStore');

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
  console.log('SMOKE PASS: search deadlines, cancellation, source fusion, and partial trace');
}

main().catch((err) => { console.error(`SMOKE FAIL: ${err.stack || err.message}`); process.exitCode = 1; });
