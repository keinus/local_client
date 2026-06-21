/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { initWiki } = require('../src/wikiStore');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function runCanceledWorker(scriptFile, workerData): Promise<any> {
  const cancelState = new Int32Array(new SharedArrayBuffer(4));
  Atomics.store(cancelState, 0, 1);
  const worker = new Worker(scriptFile, {
    workerData: {
      ...(workerData || {}),
      cancelBuffer: cancelState.buffer
    }
  });
  const exitPromise = new Promise((resolve) => worker.once('exit', resolve));
  const message = await new Promise((resolve, reject) => {
    worker.on('message', (msg) => {
      if (msg && typeof msg === 'object' && (msg.type === 'error' || msg.type === 'result')) {
        resolve(msg);
      }
    });
    worker.on('error', (err) => {
      reject(err);
    });
  });
  await exitPromise;
  return message;
}

async function testWikiImportWorkerCancel() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-worker-import-cancel-'));
  const folderPath = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-worker-import-source-'));
  initWiki(dataRoot);

  const message = await runCanceledWorker(path.join(__dirname, '..', 'src', 'workers', 'wikiImportWorker.js'), {
    dataRoot,
    folderPath,
    targetMode: 'folder_name',
    conflictPolicy: 'skip',
    wikiConfig: {}
  });

  assert(message.type === 'error', 'expected wiki import worker to stop with error');
  assert(message.error?.code === 'job_canceled', `unexpected wiki import worker error code: ${message.error?.code}`);
}

async function main() {
  await testWikiImportWorkerCancel();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
