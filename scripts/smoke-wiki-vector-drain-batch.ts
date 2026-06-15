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
  assert(wikiStoreText.includes('LOCAL_TRANSFORMERS_WEBGPU_VECTOR_SYNC_BATCH_MAX = 8'), 'WebGPU local vector sync batch cap should remain 8');

  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
