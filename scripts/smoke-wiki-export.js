/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const {
  initWiki,
  wikiDbPath,
  addRawSource,
  materializeDraftForRaw,
  approveDraft,
  exportMarkdown,
  rebuildVectorIndex,
  wikiStats
} = require('../src/wikiStore');
const { assert, tempDataRoot, tempExportDir, sampleRawMarkdown } = require('./wiki-smoke-utils');

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-export');
  const targetDir = tempExportDir('local-rag-wiki');
  initWiki(dataRoot);
  const raw = addRawSource(dataRoot, {
    title: 'Export Source',
    path: 'raw/export-source.md',
    bodyMarkdown: sampleRawMarkdown('Export Source')
  });
  const draft = materializeDraftForRaw(dataRoot, { rawDocId: raw.path });
  approveDraft(dataRoot, { id: draft.id });

  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(dataRoot));
  const eventCountBefore = db.prepare('SELECT COUNT(*) AS n FROM wiki_events').get().n;
  db.close();

  const out = exportMarkdown(dataRoot, { targetDir });
  assert(out.ok, 'export should succeed');
  assert(out.fileCount >= 5, 'export should include active wiki files');
  assert(fs.existsSync(path.join(targetDir, 'wiki/overview.md')), 'overview markdown export missing');
  assert(fs.existsSync(path.join(targetDir, 'raw/export-source.md')), 'raw markdown export missing');
  const dbAfter = new Database(wikiDbPath(dataRoot));
  const eventCountAfter = dbAfter.prepare('SELECT COUNT(*) AS n FROM wiki_events').get().n;
  dbAfter.close();
  assert(eventCountAfter === eventCountBefore, 'export should not mutate wiki_events');

  const vector = await rebuildVectorIndex(dataRoot);
  assert(vector.processed >= out.fileCount, 'vector rebuild should process active docs');
  const stats = wikiStats(dataRoot);
  assert(Number(stats.vectorPending || 0) === 0, 'vector queue should be empty after rebuild');
  console.log(JSON.stringify({ ok: true, fileCount: out.fileCount }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
