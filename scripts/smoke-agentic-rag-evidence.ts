/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { initWiki, createWikiDoc, updateWikiDoc, getWikiDoc, knowledgeStoreInternals } = require('../src/wikiStore');
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { mergeReadRanges } = require('../src/agentic/tools/wikiEvidenceTools');
const { shouldPersistToolResult } = require('../src/agentic/toolOutput');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');

async function main() {
  assert.deepEqual(mergeReadRanges([[0, 10], [20, 30]], 8, 25), [[0, 30]]);
  assert.deepEqual(mergeReadRanges([[0, 10]], 20, 30), [[0, 10], [20, 30]]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-rag-evidence-'));
  const config = { wiki: { maxWikiPageChars: 200000, searchSyncMode: 'manual', semanticSearchEnabled: false, annEnabled: false, embeddingProvider: 'disabled' } };
  initWiki(root, config);
  const docPath = 'wiki/reports/annual.md';
  const body = '# 원문\r\n\r\n| 분기 | 금액 |\r\n|---|---:|\r\n| Q1 | 173 |\r\n'
    + '공백  두 개\t표와 줄바꿈 보존 😀\r\n'.repeat(2800)
    + '\r\n## 최종 정정\r\nQ4 확정 금액은 829이며 앞의 예상값 900을 대체한다.\r\n';
  createWikiDoc(root, { path: docPath, title: '연간 보고서', bodyMarkdown: body, layer: 'wiki', type: 'concept' }, config);
  const original = getWikiDoc(root, docPath, config).body_markdown;
  assert.equal(original, body, 'fixture must preserve source text before tool reading');
  const registry = createAgenticToolRegistry({ dataRoot: root, wikiConfig: config.wiki, toolsets: 'rag' });
  const read = args => registry.execute('wiki_get_doc', { path: docPath, ...args });
  const check = args => registry.execute('rag_check_evidence', args);
  const first = await read({ limit: 1023 });
  assert.equal(first.bodyMarkdown, body.slice(0, first.pagination.endOffset));
  assert.equal(first.coverage.complete, false);
  const tail = await read({ offset: body.length - 30, contentHash: first.contentHash, limit: 30 });
  assert.equal(tail.pagination.hasMore, false);
  assert.equal(tail.coverage.complete, false, 'tail-only read must not claim full coverage');
  await read({ limit: 1023 });
  assert.equal((await check({ paths: [docPath] })).documents[0].readChars, first.pagination.endOffset + 30, 'overlap is not double-counted');
  let page = first;
  let reconstructed = first.bodyMarkdown;
  let pages = 1;
  while (page.pagination.hasMore) {
    page = await read({ offset: page.pagination.nextOffset, contentHash: page.contentHash, limit: 1023 });
    assert.ok(++pages < 200);
    reconstructed += page.bodyMarkdown;
  }
  assert.equal(reconstructed, body, 'every UTF-16 character including CRLF/tabs/emoji must match source');
  assert.equal(page.coverage.complete, true);
  assert.equal(page.coverage.readChars, body.length);
  const quote = 'Q4 확정 금액은 829이며 앞의 예상값 900을 대체한다.';
  const valid = await check({ paths: [docPath], citations: [{ path: docPath, contentHash: first.contentHash, quote }] });
  assert.equal(valid.allQuotesVerified, true);
  assert.equal(valid.allDocumentsRead, true);
  assert.equal(valid.citations[0].startOffset, body.indexOf(quote));
  assert.equal((await check({ citations: [{ path: docPath, contentHash: first.contentHash, quote: 'Q4 확정 금액은 900' }] })).allQuotesVerified, false);
  const ambiguous = (await check({ citations: [{ path: docPath, contentHash: first.contentHash, quote: '공백' }] })).citations[0];
  assert.match(ambiguous.error, /ambiguous_quote/);
  assert.equal(ambiguous.occurrenceCount, 2800);
  assert.equal(ambiguous.matchingOffsets[0], body.indexOf('공백'));
  assert.equal(ambiguous.matchingOffsets.length, 5);
  assert.equal(ambiguous.matchingOffsetsTruncated, true);
  const repeated = await check({ citations: [{ path: docPath, contentHash: first.contentHash, quote: '공백', startOffset: body.indexOf('공백') }] });
  assert.equal(repeated.allQuotesVerified, true);
  const fresh = createAgenticToolRegistry({ dataRoot: root, wikiConfig: config.wiki, toolsets: 'rag' });
  assert.equal((await fresh.execute('rag_check_evidence', { paths: [docPath] })).allDocumentsRead, false, 'coverage must be registry-local');
  assert.match((await fresh.execute('rag_check_evidence', { citations: [{ path: docPath, contentHash: first.contentHash, quote }] })).citations[0].error, /quote_not_read/);
  for (const args of [{ offset: 1 }, { offset: -1 }, { limit: 0 }, { limit: 12001 }, { offset: 1.2 }, { offset: body.length + 1 }]) await assert.rejects(read(args));
  await assert.rejects(read({ offset: body.indexOf('😀') + 1, contentHash: first.contentHash }), /surrogate_offset/);
  const emoji = await read({ offset: body.indexOf('😀'), contentHash: first.contentHash, limit: 1 });
  assert.equal(emoji.bodyMarkdown, '😀');
  assert.equal(shouldPersistToolResult('wiki_get_doc', { bodyMarkdown: body }, { persistOverBytes: 1000 }), false, 'page coverage must represent the delivered body, not a persisted preview');
  const runtime = new PrivateAgentRuntime({});
  runtime.recordToolResultForLedger({ name: 'wiki_get_doc', arguments: { path: docPath } }, first, { persist: false });
  assert.ok(runtime.workLedger.evidence.some(row => row.source.includes(first.contentHash) && row.source.includes('chars-0-')));
  updateWikiDoc(root, docPath, { bodyMarkdown: body + '\n새 개정' }, config);
  await assert.rejects(read({ offset: first.pagination.nextOffset, contentHash: first.contentHash }), /wiki_doc_changed/);
  assert.equal((await check({ paths: [docPath] })).documents[0].stale, true);
  assert.equal((await check({ citations: [{ path: docPath, contentHash: first.contentHash, quote }] })).allQuotesVerified, false);
  assert.equal((await read({ limit: 100 })).coverage.readChars, 100, 'revision change resets coverage');
  createWikiDoc(root, { path: 'wiki/reports/empty.md', title: 'Empty', bodyMarkdown: '', layer: 'wiki' }, config);
  assert.equal((await registry.execute('wiki_get_doc', { path: 'wiki/reports/empty.md' })).coverage.complete, true);
  createWikiDoc(root, { path: 'wiki/reports/stale.md', title: 'Stale', bodyMarkdown: 'unapproved', layer: 'wiki', freshness_status: 'needs_refresh' }, config);
  createWikiDoc(root, { path: 'raw/private.md', title: 'Raw', bodyMarkdown: 'private', layer: 'raw' }, config);
  await assert.rejects(registry.execute('wiki_get_doc', { path: 'wiki/reports/stale.md' }), /not_approved/);
  for (const unsafe of ['wiki/../raw/private.md', 'raw/private.md', 'wiki//annual.md', 'C:/annual.md']) await assert.rejects(registry.execute('wiki_get_doc', { path: unsafe }), /invalid_wiki_path/);
  const controller = new AbortController(); controller.abort();
  for (const name of ['wiki_get_doc', 'wiki_list_docs', 'rag_check_evidence']) await assert.rejects(registry.execute(name, name === 'wiki_get_doc' ? { path: docPath } : {}, { signal: controller.signal }), { name: 'AbortError' });

  // Insert real metadata in one transaction to test enumeration beyond ranked top-K.
  const db = knowledgeStoreInternals.openWikiDb(root, config);
  createWikiDoc(root, { path: 'wiki/reports/linked.md', title: 'Linked', bodyMarkdown: 'Linked evidence', layer: 'wiki',
    sourceLinks: [{ raw_path: 'raw/private.md' }] }, config);
  db.prepare("UPDATE wiki_docs SET source_revision = source_revision + 1, content_hash = 'changed' WHERE path = ?").run('raw/private.md');
  await assert.rejects(registry.execute('wiki_get_doc', { path: 'wiki/reports/linked.md' }), /not_approved/);
  db.transaction(() => {
    for (let i = 0; i < 1007; i++) knowledgeStoreInternals.insertDocRow(db, { path: `wiki/bulk/${String(i).padStart(4, '0')}.md`, title: `Doc ${i}`, layer: 'wiki', bodyMarkdown: `Fact ${i}` });
  })();
  const seen = new Set(); let afterPath; let listingPages = 0;
  do {
    const listing = await registry.execute('wiki_list_docs', { pathPrefix: 'wiki/bulk/', limit: 50, ...(afterPath ? { afterPath } : {}) });
    for (const row of listing.documents) { assert.ok(!seen.has(row.path)); seen.add(row.path); }
    afterPath = listing.pagination.nextAfterPath;
    assert.ok(++listingPages < 25);
  } while (afterPath);
  assert.equal(seen.size, 1007);
  const reports = await registry.execute('wiki_list_docs', { pathPrefix: 'wiki/reports/' });
  assert.deepEqual(reports.documents.map(row => row.path), [docPath, 'wiki/reports/empty.md']);
  const artifact = { ok: true, sourceChars: body.length, reconstructedChars: reconstructed.length, pages,
    exactSourceMatch: reconstructed === body, listingDocuments: seen.size, listingPages, quote: valid.citations[0] };
  fs.mkdirSync('output/agentic-rag-review', { recursive: true });
  fs.writeFileSync('output/agentic-rag-review/source-comparison.json', JSON.stringify(artifact, null, 2));
  console.log(JSON.stringify(artifact));
}
main().catch(error => { console.error(`SMOKE FAIL: ${error.stack || error.message}`); process.exitCode = 1; });
