/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  initWiki,
  createWikiFolder,
  createWikiDoc,
  getWikiDoc,
  moveWikiFolder,
  updateWikiDoc,
  deleteWikiDoc,
  rebuildWikiSearchIndex,
  retrySearchIndexQueue,
  searchWikiDocs,
  wikiStats
} = require('../src/wikiStore');
const { getWikiSearchDiagnostics, closeWikiSearchDbs } = require('../src/wikiSearchStore');
const { closeAllAppDbs } = require('../src/sqliteDb');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: Wiki search projection: ${message}`);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-search-projection-'));
  const config = {
    wiki: {
      databaseFile: 'wiki.sqlite',
      searchSyncMode: 'manual',
      semanticSearchEnabled: false,
      annEnabled: false,
      embeddingProvider: 'disabled'
    }
  };
  try {
    initWiki(dataRoot, config);
    const first = createWikiDoc(dataRoot, {
      path: 'wiki/hybrid.md',
      title: 'Hybrid Retrieval Guide',
      summary: 'LanceDB 검색 가이드',
      body_markdown: '# Hybrid Retrieval\n\nalpha-bravo projection needle\n\n## Details\n\nrevision one',
      tags: ['search', 'lancedb']
    }, config);
    createWikiDoc(dataRoot, {
      path: 'wiki/other.md',
      title: 'Other Document',
      summary: 'filter fixture',
      body_markdown: '# Other\n\nprojection needle',
      tags: ['other']
    }, config);
    createWikiFolder(dataRoot, { layer: 'wiki', path: 'wiki/archive', name: 'archive' }, config);
    const movable = createWikiDoc(dataRoot, {
      path: 'wiki/movable/path-only.md',
      title: 'Path-only Move',
      summary: 'folder move projection fixture',
      body_markdown: '# Path-only Move\n\nfolder-path-only-needle',
      tags: ['move']
    }, config);
    const rebuilt = await rebuildWikiSearchIndex(dataRoot, { batchSize: 8 }, config);
    assert(rebuilt.ok && rebuilt.verification?.ok, 'verified shadow rebuild failed');
    assert(rebuilt.chunks > 0 && rebuilt.generation === 1, 'generation rows were not projected');

    const initial = await searchWikiDocs(dataRoot, {
      query: 'alpha-bravo projection',
      semantic: false,
      tagsAll: ['search', 'lancedb'],
      debug: true
    }, config);
    assert(initial.debug?.backend === 'lance_hybrid', 'search did not use LanceDB backend');
    assert(initial.hits[0]?.path === 'wiki/hybrid.md', `BM25/filter result missing: ${JSON.stringify(initial.debug)}`);
    assert(initial.hits[0]?.matched_chunks?.length > 0, 'matched chunks missing');
    assert(String(initial.hits[0]?.retrieval_text || '').includes('alpha-bravo'), 'retrieval text missing');
    assert(Number(initial.debug?.timings?.hydrate_ms || 0) === 0, 'SQLite hydration must be zero');

    moveWikiFolder(dataRoot, {
      layer: 'wiki',
      path: 'wiki/movable',
      targetParentPath: 'wiki/archive'
    }, config);
    const moved = getWikiDoc(dataRoot, movable.id, config);
    assert(moved.path === 'wiki/archive/movable/path-only.md', 'folder move did not update SQLite path');
    assert(Number(moved.revision) === Number(movable.revision), 'folder move changed document revision');
    const moveDrain = await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
    assert(moveDrain.ok && moveDrain.remaining === 0, 'folder move projection drain failed');
    const movedRows = await searchWikiDocs(dataRoot, { query: 'folder-path-only-needle', semantic: false }, config);
    assert(movedRows.some((row) => row.id === movable.id && row.path === moved.path), 'LanceDB did not expose the moved path');
    assert(!movedRows.some((row) => row.id === movable.id && row.path === movable.path), 'LanceDB retained the old moved path');

    updateWikiDoc(dataRoot, first.id, {
      body_markdown: '# Hybrid Retrieval\n\ncharlie-delta replacement needle',
      summary: 'revision two'
    }, config);
    assert(wikiStats(dataRoot, config).searchPending > 0, 'update was not queued');
    const drained = await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
    assert(drained.ok && drained.remaining === 0, 'incremental projection drain failed');
    const oldRows = await searchWikiDocs(dataRoot, { query: 'alpha-bravo', semantic: false }, config);
    const newRows = await searchWikiDocs(dataRoot, { query: 'charlie-delta', semantic: false }, config);
    assert(!oldRows.some((row) => row.id === first.id), `old revision remained searchable: ${JSON.stringify(oldRows)}`);
    assert(newRows.some((row) => row.id === first.id && row.revision === 2), 'new revision missing');

    deleteWikiDoc(dataRoot, first.id, config);
    await retrySearchIndexQueue(dataRoot, { limit: 100 }, config);
    const deletedRows = await searchWikiDocs(dataRoot, { query: 'charlie-delta', semantic: false }, config);
    assert(!deletedRows.some((row) => row.id === first.id), 'deleted head remained visible');
    const diagnostics = await getWikiSearchDiagnostics(dataRoot, config);
    assert(diagnostics.ready, `diagnostics not ready: ${diagnostics.reason}`);
    console.log(JSON.stringify({ ok: true, generation: diagnostics.generation, tables: diagnostics.tables }));
  } finally {
    await closeWikiSearchDbs(dataRoot).catch(() => {});
    closeAllAppDbs();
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
