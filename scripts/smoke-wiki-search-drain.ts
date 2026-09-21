/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { initWiki, createWikiDoc, updateWikiDoc, rebuildWikiSearchIndex, retrySearchIndexQueue } = require('../src/wikiStore');
const { runWikiSearchSyncTask } = require('../src/wikiSearchSyncTask');
const { getAppDb, closeAllAppDbs } = require('../src/sqliteDb');
const { closeWikiSearchDbs } = require('../src/wikiSearchStore');

function assert(condition, message) {
  if (!condition) throw new Error(`SMOKE FAIL: Search drain: ${message}`);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-search-drain-'));
  const config = { wiki: { databaseFile: 'wiki.sqlite', searchSyncMode: 'manual',
    semanticSearchEnabled: false, annEnabled: false, embeddingProvider: 'disabled' } };
  try {
    initWiki(dataRoot, config);
    const docs = Array.from({ length: 5 }, (_, index) => createWikiDoc(dataRoot, {
      path: `wiki/drain-${index}.md`, title: `Drain ${index}`,
      body_markdown: `# Drain ${index}\n\nQueue progress fixture ${index}`
    }, config));
    await rebuildWikiSearchIndex(dataRoot, {}, config);
    const db = getAppDb(dataRoot, config);
    const pending = () => Number(db.prepare('SELECT COUNT(*) AS n FROM search_index_sync_queue').get().n);
    const updateDocs = () => docs.forEach((doc) => updateWikiDoc(dataRoot, doc.id, { summary: `Updated ${Date.now()}` }, config));
    updateDocs();
    const initial = pending();
    const statuses = [];
    const drained = await runWikiSearchSyncTask({ mode: 'drain', dataRoot, wikiConfig: config.wiki,
      limit: initial, progressTotal: initial, batchSize: 1, progressIntervalMs: 1 }, {
      onStatus: (status) => statuses.push(status)
    });
    assert(drained.ok && drained.remaining === 0 && pending() === 0,
      `manual drain must finish primary and vector phases: ${JSON.stringify(drained)}`);
    assert(statuses.some((status) => status.stats?.remaining > 0 && status.stats.remaining < initial),
      'running status must expose committed partial progress');
    assert(statuses.every((status) => Number(status.progress?.current || 0) <= Number(status.progress?.total || 0)),
      'document progress must not exceed the total across phases');

    updateDocs();
    await retrySearchIndexQueue(dataRoot, { limit: pending(), batchSize: 1 }, config);
    const vectorPending = pending();
    assert(vectorPending === docs.length, 'fixture must leave vector-only work');
    let cancelRequested = false;
    let canceled = false;
    try {
      await retrySearchIndexQueue(dataRoot, { limit: vectorPending, batchSize: 1,
        shouldCancel: () => cancelRequested,
        onProgress: () => { if (pending() > 0 && pending() < vectorPending) cancelRequested = true; }
      }, config);
    } catch (error) {
      canceled = String(error?.message || error).includes('job_canceled');
    }
    assert(canceled, 'cancel must be observed after the first committed batch, before the entire group finishes');
    assert(pending() > 0 && pending() < vectorPending, 'cancellation must retain completed batches and leave unfinished work queued');
    assert(db.prepare('SELECT COUNT(*) AS n FROM search_index_sync_queue WHERE attempts > 0 OR last_error != ?').get('').n === 0,
      'cancellation must not mark unfinished documents as failed');
    const resumed = await runWikiSearchSyncTask({ mode: 'drain', dataRoot, wikiConfig: config.wiki,
      limit: pending(), batchSize: 1 });
    assert(resumed.ok && pending() === 0, 'a subsequent manual drain must finish the canceled queue');
    updateDocs();
    db.prepare('UPDATE search_index_sync_queue SET required_mask = 0').run();
    const stalled = await runWikiSearchSyncTask({ mode: 'drain', dataRoot, wikiConfig: config.wiki,
      limit: pending(), batchSize: 1 });
    assert(!stalled.ok && stalled.remaining > 0 && stalled.errors.some((row) => row.error === 'wiki_search_drain_no_progress'),
      'a drain that makes no progress must stop with an error instead of looping or claiming success');
    console.log(JSON.stringify({ ok: true, suite: 'wiki-search-drain', initial, partialProgress: true, resumed: true, stalled: true }));
  } finally {
    await closeWikiSearchDbs(dataRoot).catch(() => {});
    closeAllAppDbs();
    assert(path.resolve(dataRoot).startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(dataRoot).startsWith('wiki-search-drain-'), 'cleanup path');
    try {
      fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // Windows native handles may outlive the database close briefly.
    }
  }
}

main().catch((error) => { console.error(error?.stack || error); process.exitCode = 1; });
