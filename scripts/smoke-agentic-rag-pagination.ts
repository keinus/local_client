/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const wikiStore = require('../src/wikiStore');
const originalSearch = wikiStore.searchWikiDocs;
const searches = [];
const realQuery = 'paginationintegrationneedle';
let reverseRanking = false;
wikiStore.searchWikiDocs = async (root, input, config) => {
  searches.push(input);
  if (input.query === realQuery) return originalSearch(root, input, config);
  const count = input.query === 'empty' ? 0 : input.query === 'small' ? 31 : 1005;
  const hits = Array.from({ length: Math.min(count, input.limit) }, (_, index) => {
    const chunks = [0, 1, 2].map((part) => ({
      chunk_id: `${index}-${part}`, chunk_index: part,
      text: `${input.query} evidence ${index} part ${part}: ${'supporting facts '.repeat(60)}`
    }));
    return {
      path: `wiki/pagination/${index}.md`, title: `Document ${index}`,
      layer: 'wiki', status: 'active', freshness_status: 'current', search_score: 1 / (index + 1),
      matched_chunks: chunks, retrieval_text: chunks.map((chunk) => chunk.text).join('\n\n')
    };
  });
  if (reverseRanking) hits.reverse();
  return { hits, debug: { sourceWarnings: input.query === 'partial' ? [{ channel: 'ann', code: 'ann_unavailable' }] : [] } };
};
const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
const { PrivateAgentRuntime } = require('../src/agentic/runtime/privateAgentRuntime');
const { buildRagResult } = require('../src/workers/ragWorker');
const search = require('../src/wikiSearchStore');
const { buildWikiSearchChunkRows, buildWikiSearchHeadRow } = require('../src/wikiSearchProjection');

const wikiConfig = { annEnabled: false, semanticSearchEnabled: false, embeddingProvider: 'disabled', graphEnabled: false };
const baseOptions = { dataRoot: '', wikiConfig, ragConfig: { docTopKDefault: 25, mcpSearchEnabled: false }, toolsets: 'rag' };
const tool = 'rag_retrieve_page';

async function checkPaginationContract() {
  const registry = createAgenticToolRegistry(baseOptions);
  assert.ok(registry.names().includes(tool));
  assert.ok(registry.toolSpecs().some((spec) => spec.function.name === tool));
  assert.ok(!registry.names({ toolsets: ['conversation'] }).includes(tool));
  const first = await registry.execute(tool, { query: 'bulk', pageSize: 37 });
  assert.equal(first.results.length, 37);
  assert.equal(first.pagination.totalResults, 1000);
  assert.equal(first.pagination.topK, 1000);
  assert.equal(first.ragTrace.requested_top_k, 1000);
  assert.equal(searches[0].limit, 1000);
  assert.equal(searches[0].paginatedRetrieval, true);
  assert.equal(searches[0].includeRaw, false);
  assert.equal(searches[0].includeSystem, false);
  assert.equal(first.results[0].matched_chunks.length, 3);
  assert.ok(first.results[0].body.includes('part 2'), 'all matched evidence must survive pagination');

  reverseRanking = true;
  const second = await registry.execute(tool, { query: 'bulk', cursor: first.pagination.nextCursor });
  assert.equal(second.results[0].path, 'wiki/pagination/37.md', 'continuation must use the initial ranking');
  assert.deepEqual(await registry.execute(tool, { query: 'bulk', cursor: first.pagination.nextCursor }), second,
    'replaying a page must be idempotent');
  const resized = await registry.execute(tool, { query: 'bulk', cursor: first.pagination.nextCursor, pageSize: 1 });
  assert.equal(resized.pagination.offset, 37);
  assert.equal(resized.results.length, 1);
  assert.ok(resized.pagination.nextCursor.endsWith(':38'));

  const seen = new Set(first.results.map((hit) => hit.source_uri));
  let page = first;
  let pages = 1;
  while (page.pagination.hasMore) {
    assert.ok(pages < 30, 'pagination did not terminate');
    page = await registry.execute(tool, { query: 'bulk', cursor: page.pagination.nextCursor });
    for (const hit of page.results) {
      assert.ok(!seen.has(hit.source_uri), `duplicate document across pages: ${hit.source_uri}`);
      seen.add(hit.source_uri);
    }
    pages += 1;
  }
  assert.equal(pages, 28);
  assert.equal(seen.size, 1000);
  assert.equal(page.results.length, 1);
  assert.equal(page.pagination.nextCursor, null);
  assert.equal(searches.length, 1, 'all pages and retries must reuse one retrieval');

  await assert.rejects(registry.execute(tool, { query: 'changed', cursor: first.pagination.nextCursor }), /rag_cursor_query_mismatch/);
  await assert.rejects(registry.execute(tool, { query: 'bulk', topK: 50, cursor: first.pagination.nextCursor }), /rag_cursor_query_mismatch/);
  await assert.rejects(registry.execute(tool, { query: 'bulk', cursor: first.pagination.nextCursor.replace(/:\d+$/, ':1000') }), /invalid_rag_cursor_offset/);
  await assert.rejects(registry.execute(tool, { query: 'bulk', cursor: 'invalid' }), /invalid_rag_cursor/);
  await assert.rejects(createAgenticToolRegistry(baseOptions).execute(tool,
    { query: 'bulk', cursor: first.pagination.nextCursor }), /rag_cursor_expired/, 'cursors must be isolated per registry');
  for (const args of [{ topK: 1001 }, { topK: 0 }, { topK: 1.5 }, { pageSize: 51 }, { pageSize: 0 }, { pageSize: null }]) {
    await assert.rejects(registry.execute(tool, { query: 'bulk', ...args }), /invalid_argument/);
  }
  await assert.rejects(registry.execute(tool, { query: '  ' }), /query_required/);
  const controller = new AbortController();
  controller.abort('pagination-cancel');
  await assert.rejects(registry.execute(tool, { query: 'bulk', cursor: first.pagination.nextCursor }, { signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(registry.execute(tool, { query: 'bulk' }, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(searches.length, 1, 'invalid or cancelled calls must not start retrieval');

  reverseRanking = false;
  const small = await registry.execute(tool, { query: 'small' });
  assert.equal(small.results.length, 20, 'default page size');
  assert.equal(small.pagination.totalResults, 31);
  const tail = await registry.execute(tool, { query: 'small', cursor: small.pagination.nextCursor });
  assert.equal(tail.results.length, 11);
  assert.equal(tail.pagination.hasMore, false);
  const empty = await registry.execute(tool, { query: 'empty' });
  assert.equal(empty.pagination.totalResults, 0);
  assert.equal(empty.pagination.hasMore, false);
  assert.equal(empty.pagination.nextCursor, null);
  assert.deepEqual(empty.results, []);
  const partial = await registry.execute(tool, { query: 'partial', topK: 42, pageSize: 50 });
  assert.equal(partial.results.length, 42);
  assert.equal(partial.pagination.totalResults, 42);
  assert.equal(partial.partial, true);
  assert.equal(partial.warnings[0].code, 'ann_unavailable');
  await assert.rejects(registry.execute(tool, { query: 'bulk', cursor: first.pagination.nextCursor }), /rag_cursor_expired/,
    'snapshot cache must evict old searches');

  const originalNow = Date.now;
  try {
    Date.now = () => originalNow() + 16 * 60 * 1000;
    await assert.rejects(registry.execute(tool, { query: 'small', cursor: small.pagination.nextCursor }), /rag_cursor_expired/);
  } finally { Date.now = originalNow; }

  const normal = await registry.execute('rag_retrieve', { query: 'bulk' });
  assert.equal(normal.results.length, 25, 'normal RAG setting must stay unchanged');
  assert.equal(searches.at(-1).paginatedRetrieval, undefined);
  const worker = await buildRagResult({ dataRoot: '', queryForRetrieval: 'bulk', safeDocTopK: 1000,
    paginatedRetrieval: true, externalDocHits: [], wikiConfig });
  assert.equal(searches.at(-1).limit, 100, 'automatic context must not opt into bulk retrieval');
  assert.ok(worker.retrievedDocHits.length <= 100);

  const runtime = new PrivateAgentRuntime({});
  runtime.recordToolResultForLedger({ name: tool, arguments: { query: 'bulk' } },
    { results: first.results.slice(0, 1) }, { persist: false });
  assert.ok(runtime.workLedger.evidence.some((row) => row.source === first.results[0].path),
    'paginated evidence must reach the runtime ledger');
}

async function checkMcpScope() {
  const server = (id, extra = {}) => ({ id, title: `Knowledge ${id}`, enabled: true, autoApproveReadOnly: true, ...extra });
  const servers = [server('allowed'), server('excluded'), server('off', { ragSearchEnabled: false })];
  const discovered = [];
  let calls = 0;
  const registry = createAgenticToolRegistry({ ...baseOptions,
    ragConfig: { mcpSearchEnabled: true },
    agenticConfig: { mcp: { enabled: true, servers } },
    mcpServerScope: { restricted: true, serverIds: ['allowed', 'off'] },
    createMcpClient: () => ({
      async discoverServer(id) {
        discovered.push(id);
        return { available: true, server: servers.find((row) => row.id === id), tools: [{
          name: 'knowledge_search', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
          annotations: { readOnlyHint: true, destructiveHint: false }
        }] };
      },
      async callTool() {
        calls += 1;
        return { ok: true, content: [{ type: 'text', text: JSON.stringify({ results: [
          { id: 'external', title: 'External evidence', content: 'MCP pagination evidence' }
        ] }) }] };
      },
      async close() {}
    })
  });
  const first = await registry.execute(tool, { query: 'bulk' });
  assert.ok(first.results.some((row) => row.source_uri.startsWith('mcp://allowed/')));
  await registry.execute(tool, { query: 'bulk', cursor: first.pagination.nextCursor });
  assert.deepEqual(discovered, ['allowed']);
  assert.equal(calls, 1, 'continuation must not call MCP again');
}

async function checkRealIndex() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-rag-pagination-'));
  const config = { wiki: { ...wikiConfig, maxChunksPerDoc: 1 } };
  try {
    const generation = await search.createWikiSearchGeneration(dataRoot, 1, config, { deferIndexes: true });
    const docs = Array.from({ length: 1005 }, (_, index) => ({
      id: `paged-${index}`, path: `wiki/paged/${index}.md`, title: `Reference ${index}`, revision: 1,
      summary: '', layer: 'wiki', type: 'guide', status: 'active', freshness_status: 'current', tags: []
    }));
    docs.push({ ...docs[0], id: 'raw', path: 'raw/private.md', layer: 'raw' },
      { ...docs[0], id: 'stale', path: 'wiki/paged/stale.md', freshness_status: 'needs_refresh' });
    const rows = docs.flatMap((doc) => buildWikiSearchChunkRows(doc, [{
      chunk_id: `${doc.id}:1:0`, chunk_index: 0, chunk_text: `${realQuery} evidence ${doc.id}`,
      char_start: 0, char_end: 60, start_line: 1, end_line: 1
    }], 1, config));
    await search.upsertWikiSearchChunks(dataRoot, rows, { tableName: generation.names.chunks, writeBatchSize: 1000, appendOnly: true });
    await search.commitWikiSearchHeads(dataRoot, docs.map((doc) => buildWikiSearchHeadRow(doc, 1)), { tableName: generation.names.heads });
    await search.finalizeWikiSearchGeneration(dataRoot, 1, config);
    await search.writeActiveWikiSearchManifest(dataRoot, 1, config, { vectorsEnabled: false });

    const registry = createAgenticToolRegistry({ ...baseOptions, dataRoot, wikiConfig: config.wiki });
    const first = await registry.execute(tool, { query: realQuery, pageSize: 50 });
    assert.equal(first.pagination.totalResults, 1000, JSON.stringify({ partial: first.partial, warnings: first.warnings }));
    const seen = new Set();
    let current = first;
    let pages = 0;
    do {
      pages += 1;
      for (const hit of current.results) {
        assert.ok(!seen.has(hit.source_uri), 'real index returned duplicate documents');
        assert.ok(hit.body.includes(realQuery), 'page lost indexed evidence');
        assert.ok(!hit.path.startsWith('raw/') && !hit.path.endsWith('/stale.md'), 'unapproved evidence leaked');
        seen.add(hit.source_uri);
      }
      if (!current.pagination.hasMore) break;
      current = await registry.execute(tool, { query: realQuery, cursor: current.pagination.nextCursor });
    } while (pages <= 20);
    assert.equal(pages, 20);
    assert.equal(seen.size, 1000);
    assert.equal(current.pagination.nextCursor, null);
    assert.equal(searches.filter((input) => input.query === realQuery).length, 1);
    const ordinary = await originalSearch(dataRoot, { query: realQuery, limit: 1000 }, config);
    assert.equal(ordinary.length, 100, 'ordinary Wiki search must keep its existing cap');
    return { documents: seen.size, pages };
  } finally {
    await search.closeWikiSearchDbs(dataRoot);
    const resolved = path.resolve(dataRoot);
    const relative = path.relative(path.resolve(os.tmpdir()), resolved);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    assert.ok(path.basename(resolved).startsWith('agentic-rag-pagination-'));
    try {
      fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      if (!['EPERM', 'EBUSY'].includes(err.code)) throw err;
      // Windows may retain native table handles until this process exits.
      console.warn(`SMOKE cleanup deferred: ${resolved}`);
    }
  }
}

async function main() {
  await checkPaginationContract();
  await checkMcpScope();
  const realIndex = await checkRealIndex();
  console.log(JSON.stringify({ ok: true, ...realIndex, searches: searches.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.stack || err.message}`);
  process.exitCode = 1;
}).finally(() => { wikiStore.searchWikiDocs = originalSearch; });
