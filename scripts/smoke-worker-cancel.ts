/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { initWiki, addRawSource } = require('../src/wikiStore');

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

async function testAnalysisWorkerCancel() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-worker-analysis-'));
  initWiki(dataRoot);
  for (let i = 0; i < 80; i += 1) {
    addRawSource(dataRoot, {
      title: `Cancel Source ${i}`,
      path: `raw/cancel-source-${i}.md`,
      summary: 'Cancellation smoke source',
      bodyMarkdown: `# Cancel Source ${i}\n\nThis source exists so the analysis worker has cancellable work.`,
      tags: ['cancel']
    });
  }

  const message = await runCanceledWorker(path.join(__dirname, '..', 'src', 'workers', 'analysisWorker.js'), {
    dataRoot,
    kbId: 'default',
    scope: 'all',
    goal: 'cancel smoke',
    ragConfig: {
      agenticAnalysisMaxSteps: 6,
      agenticAnalysisMaxSources: 40,
      agenticAnalysisParallelReads: 4,
      agenticAnalysisMaxFollowups: 2
    },
    upstreamConfig: {}
  });

  assert(message.type === 'error', 'expected analysis worker to stop with error');
  assert(message.error?.code === 'job_canceled', `unexpected analysis worker error code: ${message.error?.code}`);
}

async function main() {
  await testAnalysisWorkerCancel();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
