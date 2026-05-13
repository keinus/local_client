/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const {
  initWiki,
  wikiDbPath,
  addRawSource,
  createWikiDoc,
  exportMarkdown,
  rebuildVectorIndex,
  wikiStats
} = require('../src/wikiStore');
const { assert, tempDataRoot, tempExportDir, sampleRawMarkdown } = require('./wiki-smoke-utils');

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-export');
  const targetDir = tempExportDir('local-rag-wiki');
  initWiki(dataRoot);
  addRawSource(dataRoot, {
    title: 'Export Source',
    path: 'raw/export-source.md',
    bodyMarkdown: sampleRawMarkdown('Export Source')
  });
  createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'source_summary',
    path: 'wiki/sources/export-source.md',
    title: 'Export Source',
    summary: 'Export source summary',
    bodyMarkdown: '# Export Source\n\nExport source summary.',
    tags: ['source-summary']
  });

  const Database = require('better-sqlite3');
  const db = new Database(wikiDbPath(dataRoot));
  const eventCountBefore = db.prepare('SELECT COUNT(*) AS n FROM wiki_events').get().n;
  db.close();

  const out = exportMarkdown(dataRoot, { targetDir });
  assert(out.ok, 'export should succeed');
  assert(out.fileCount >= 5, 'export should include active wiki files');
  assert(fs.existsSync(path.join(targetDir, 'index.md')), 'index markdown export missing');
  assert(fs.existsSync(path.join(targetDir, 'raw/export-source.md')), 'raw markdown export missing');
  const dbAfter = new Database(wikiDbPath(dataRoot));
  const eventCountAfter = dbAfter.prepare('SELECT COUNT(*) AS n FROM wiki_events').get().n;
  dbAfter.close();
  assert(eventCountAfter === eventCountBefore, 'export should not mutate wiki_events');

  const vector = await rebuildVectorIndex(dataRoot);
  assert(vector.ok, 'vector rebuild should be safe when embedding is disabled');
  assert(vector.reason === 'embedding_disabled', 'default vector rebuild should report embedding disabled');
  assert(vector.skipped >= 1, 'vector rebuild should skip active wiki docs when embedding is disabled');
  const stats = wikiStats(dataRoot);
  assert(Number(stats.vectorPending || 0) === 0, 'vector queue should be empty after rebuild');
  console.log(JSON.stringify({ ok: true, fileCount: out.fileCount }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
