/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { assert } = require('./wiki-smoke-utils');

function blockBetween(source, startNeedle, endNeedle) {
  const start = source.indexOf(startNeedle);
  assert(start >= 0, `missing block start: ${startNeedle}`);
  const end = source.indexOf(endNeedle, start);
  assert(end > start, `missing block end after: ${startNeedle}`);
  return source.slice(start, end);
}

function main() {
  const repoRoot = path.join(__dirname, '..', '..');
  const ipcText = fs.readFileSync(path.join(repoRoot, 'src', 'ipc.ts'), 'utf8');
  const drainBlock = blockBetween(
    ipcText,
    "ipcMain.handle('job:start-wiki-vector-drain'",
    "ipcMain.handle('job:start-wiki-vector-rebuild'"
  );

  assert(drainBlock.includes('wikiVectorWorkerBatchSize('), 'vector drain should derive batch size from the active wiki embedding config');
  assert(drainBlock.includes('batchSize'), 'vector drain worker payload should pass a computed batch size');
  assert(!/batchSize:\s*1\b/.test(drainBlock), 'vector drain must not force one-document batches');

  const workerText = fs.readFileSync(path.join(repoRoot, 'src', 'workers', 'wikiVectorSyncWorker.ts'), 'utf8');
  assert(!/limit:\s*positiveInt\(payload\.limit,\s*1,\s*1000\)/.test(workerText), 'vector drain worker must not cap retry jobs at 1000 docs');

  const wikiStoreText = fs.readFileSync(path.join(repoRoot, 'src', 'wikiStore.ts'), 'utf8');
  assert(wikiStoreText.includes('LOCAL_TRANSFORMERS_VECTOR_SYNC_BATCH_MAX = 32'), 'local vector write batch cap should be 32 docs');
  assert(wikiStoreText.includes('LOCAL_TRANSFORMERS_WEBGPU_VECTOR_SYNC_BATCH_MAX = 32'), 'WebGPU vector write batch cap should be 32 docs');
  assert(wikiStoreText.includes('VECTOR_WRITE_BODY_CHARS_MAX = 512 * 1024'), 'vector write batches should be bounded by body chars');
  assert(
    wikiStoreText.includes('idx_vector_sync_queue_created ON vector_sync_queue(created_at, id)'),
    'vector queue should index the created_at drain order'
  );
  assert(wikiStoreText.includes('LEFT JOIN wiki_docs d ON d.id = q.doc_id'), 'vector queue drain should join queued rows to wiki docs');
  assert(wikiStoreText.includes('createVectorSyncStatusWriter'), 'vector queue drain should reuse prepared status statements');
  assert(wikiStoreText.includes('finalizeWikiVectorWrites'), 'vector queue drain should finalize deferred vector writes once');
  assert(wikiStoreText.includes('docsPerSecond'), 'vector queue progress should include throughput metrics');

  const wikiVectorStoreText = fs.readFileSync(path.join(repoRoot, 'src', 'wikiVectorStore.ts'), 'utf8');
  assert(
    wikiVectorStoreText.includes('LOCAL_TRANSFORMERS_CPU_EMBEDDING_TEXT_BATCH_MAX = 4'),
    'CPU embedding RPC text batches should remain capped at 4'
  );
  assert(
    wikiVectorStoreText.includes('LOCAL_TRANSFORMERS_WEBGPU_EMBEDDING_TEXT_BATCH_MAX = 8'),
    'WebGPU embedding RPC text batches should remain capped at 8'
  );

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
