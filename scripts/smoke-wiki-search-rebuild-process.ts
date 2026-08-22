/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createWikiDoc,
  initWiki,
  rebuildWikiSearchIndex
} = require('../src/wikiStore');
const {
  closeWikiSearchDbs,
  getWikiSearchDiagnostics,
  openWikiSearchDb,
  wikiSearchTableNames
} = require('../src/wikiSearchStore');
const { closeAllAppDbs, getAppDb } = require('../src/sqliteDb');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: Wiki search rebuild process: ${message}`);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-search-rebuild-process-'));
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
    for (let index = 0; index < 6; index += 1) {
      createWikiDoc(dataRoot, {
        path: `wiki/rebuild-${index}.md`,
        title: `Rebuild ${index}`,
        body_markdown: `# Rebuild ${index}\n\ncheckpoint and append-only fixture ${index}`
      }, config);
    }

    let cancelRequested = false;
    let canceled = false;
    try {
      await rebuildWikiSearchIndex(dataRoot, {
        batchSize: 2,
        executionMode: 'balanced',
        shouldCancel: () => cancelRequested,
        onProgress: (progress) => {
          if (progress.phase === 'search_projection_rebuild' && Number(progress.current || 0) >= 2) {
            cancelRequested = true;
          }
        }
      }, config);
    } catch (err) {
      canceled = String(err?.message || err || '').includes('job_canceled');
    }
    assert(canceled, 'first rebuild should stop cooperatively');

    const sqlite = getAppDb(dataRoot, config);
    const checkpoint = sqlite.prepare(
      'SELECT * FROM wiki_search_rebuild_checkpoint WHERE id = 1'
    ).get();
    assert(checkpoint?.status === 'paused', `checkpoint should be paused: ${JSON.stringify(checkpoint)}`);
    assert(Number(checkpoint?.processed_docs || 0) === 2,
      `checkpoint should advance only after a completed batch: ${JSON.stringify(checkpoint)}`);

    const generation = Number(checkpoint.generation || 0);
    const lanceDb = await openWikiSearchDb(dataRoot, { create: false });
    const names = wikiSearchTableNames(generation, config);
    const chunksBeforeResume = await lanceDb.openTable(names.chunks);
    const indicesBeforeResume = await chunksBeforeResume.listIndices();
    assert(indicesBeforeResume.length === 0,
      `bulk shadow generation should defer indexes: ${JSON.stringify(indicesBeforeResume)}`);

    const resumed = await rebuildWikiSearchIndex(dataRoot, {
      batchSize: 2,
      executionMode: 'balanced'
    }, config);
    assert(resumed.ok && resumed.resumed === true,
      `second rebuild should resume the checkpoint: ${JSON.stringify(resumed)}`);
    assert(Number(resumed.generation || 0) === generation,
      `resume should keep the shadow generation: ${JSON.stringify(resumed)}`);
    assert(Number(resumed.processed || 0) === Number(checkpoint.total_docs || 0),
      `resume should finish every document: ${JSON.stringify(resumed)}`);
    assert(!sqlite.prepare('SELECT id FROM wiki_search_rebuild_checkpoint WHERE id = 1').get(),
      'successful cutover should remove the checkpoint');

    const diagnostics = await getWikiSearchDiagnostics(dataRoot, config);
    assert(diagnostics.ready === true,
      `resumed generation should be searchable: ${JSON.stringify(diagnostics)}`);
    assert(Number(diagnostics.tables?.heads || 0) === Number(checkpoint.total_docs || 0),
      `append-only rebuild should not duplicate heads: ${JSON.stringify(diagnostics.tables)}`);
    const chunksAfterResume = await lanceDb.openTable(names.chunks);
    const indicesAfterResume = await chunksAfterResume.listIndices();
    assert(indicesAfterResume.length > 0,
      'finalization should create deferred FTS and scalar indexes');

    const forced = await rebuildWikiSearchIndex(dataRoot, {
      batchSize: 6,
      executionMode: 'throughput',
      forceFullRebuild: true
    }, config);
    assert(forced.ok && forced.resumed === false && forced.executionMode === 'throughput',
      `forced throughput rebuild should start fresh: ${JSON.stringify(forced)}`);
    assert(Number(forced.generation || 0) > generation,
      `forced rebuild should reserve a new generation: ${JSON.stringify(forced)}`);

    console.log(JSON.stringify({
      ok: true,
      pausedAt: Number(checkpoint.processed_docs || 0),
      resumedGeneration: generation,
      forcedGeneration: forced.generation,
      executionMode: forced.executionMode
    }));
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
