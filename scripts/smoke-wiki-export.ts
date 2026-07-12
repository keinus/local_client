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
  assert(out.fileCount >= 4, 'export should include active wiki files');
  const exportedIndexPath = path.join(targetDir, 'index.md');
  assert(fs.existsSync(exportedIndexPath), 'deterministic index markdown export missing');
  assert(fs.readFileSync(exportedIndexPath, 'utf8').includes('[[wiki/sources/export-source.md|Export Source]]'), 'exported index should contain the active Wiki page');
  assert(fs.existsSync(path.join(targetDir, 'raw/export-source.md')), 'raw markdown export missing');
  const dbAfter = new Database(wikiDbPath(dataRoot));
  const eventCountAfter = dbAfter.prepare('SELECT COUNT(*) AS n FROM wiki_events').get().n;
  dbAfter.close();
  assert(eventCountAfter === eventCountBefore, 'export should not mutate wiki_events');

  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = tempDataRoot('local-rag-empty-transformers-models');
  let vector;
  try {
    vector = await rebuildVectorIndex(dataRoot);
    assert(!vector.ok, 'default vector rebuild should fail loudly when bundled local embedding model files are missing');
    assert(vector.support?.reason === 'local_transformers_model_missing', `default vector rebuild should report missing local model, got ${vector.support?.reason}`);
    assert((vector.support?.errors || []).some((error) => String(error).includes('intfloat/multilingual-e5-small')), 'missing local model error should name multilingual E5');
  } finally {
    if (previousModelPath == null) {
      delete process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
    } else {
      process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = previousModelPath;
    }
  }
  const stats = wikiStats(dataRoot);
  assert(Number(stats.vectorPending || 0) > 0, 'missing local model should keep vector queue retryable');
  console.log(JSON.stringify({ ok: true, fileCount: out.fileCount }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
