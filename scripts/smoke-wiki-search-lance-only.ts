/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sqliteDb = require('../src/sqliteDb');
const initialWikiStore = require('../src/wikiStore');
const { closeWikiSearchDbs } = require('../src/wikiSearchStore');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: Lance-only search: ${message}`);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-search-lance-only-'));
  const config = {
    wiki: {
      databaseFile: 'wiki.sqlite',
      searchSyncMode: 'manual',
      semanticSearchEnabled: false,
      annEnabled: false,
      embeddingProvider: 'disabled'
    }
  };
  const originalGetAppDb = sqliteDb.getAppDb;
  try {
    initialWikiStore.initWiki(dataRoot, config);
    const source = initialWikiStore.createWikiDoc(dataRoot, {
      path: 'wiki/source.md',
      title: 'Lance-only Source',
      summary: 'zero SQLite search fixture',
      body_markdown: '# Source\n\nlanceonlyneedle shared topic',
      tags: ['lance-only']
    }, config);
    initialWikiStore.createWikiDoc(dataRoot, {
      path: 'wiki/related.md',
      title: 'Lance-only Related',
      summary: 'shared topic relation',
      body_markdown: '# Related\n\nlanceonlyneedle shared topic details',
      tags: ['lance-only']
    }, config);
    initialWikiStore.createWikiDoc(dataRoot, {
      layer: 'raw',
      path: 'raw/source.md',
      title: 'Raw Lance Fixture',
      summary: 'raw search fixture',
      body_markdown: '# Raw\n\nrawonlyneedle evidence'
    }, config);
    await initialWikiStore.rebuildWikiSearchIndex(dataRoot, {}, config);
    sqliteDb.closeAllAppDbs();

    sqliteDb.getAppDb = () => {
      throw new Error('sqlite_access_during_lance_search');
    };
    const wikiStorePath = require.resolve('../src/wikiStore');
    delete require.cache[wikiStorePath];
    const lanceWikiStore = require('../src/wikiStore');

    const searchRows = await lanceWikiStore.searchWikiDocs(dataRoot, {
      query: 'lanceonlyneedle',
      semantic: false
    }, config);
    assert(searchRows.some((row) => row.id === source.id), 'standard search failed');

    const relatedRows = await lanceWikiStore.relatedWikiDocs(dataRoot, {
      id: source.id,
      limit: 5,
      semantic: false
    }, config);
    assert(relatedRows.some((row) => row.path === 'wiki/related.md'), 'related search failed');

    const rawRows = await lanceWikiStore.searchWikiDocs(dataRoot, {
      query: 'rawonlyneedle',
      rawOnly: true,
      includeRaw: true,
      semantic: false,
      graph: false
    }, config);
    assert(rawRows.some((row) => row.path === 'raw/source.md'), 'raw LanceDB search failed');

    const toolRegistryPath = require.resolve('../src/agentic/toolRegistry');
    delete require.cache[toolRegistryPath];
    const { createAgenticToolRegistry } = require('../src/agentic/toolRegistry');
    const registry = createAgenticToolRegistry({ dataRoot, wikiConfig: config.wiki });
    const chunkResult = await registry.execute('wiki_search_chunks', {
      query: 'lanceonlyneedle',
      limit: 4
    });
    assert(chunkResult.results?.length > 0, 'agentic chunk search failed');
    assert(chunkResult.results.some((row) => String(row.chunk_id || '').trim()), 'projected chunk id missing');
    console.log(JSON.stringify({ ok: true, search: searchRows.length, related: relatedRows.length, raw: rawRows.length }));
  } finally {
    sqliteDb.getAppDb = originalGetAppDb;
    await closeWikiSearchDbs(dataRoot).catch(() => {});
    sqliteDb.closeAllAppDbs();
    try {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    } catch {
      // Native handles can release just after process shutdown on Windows.
    }
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
