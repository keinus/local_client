/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return Array.isArray(parsed) ? parsed : [];
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

async function runCanceledWorker(scriptFile, workerData) {
  const cancelState = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(scriptFile, {
    workerData: {
      ...(workerData || {}),
      cancelBuffer: cancelState.buffer
    }
  });
  const exitPromise = new Promise((resolve) => worker.once('exit', resolve));
  const message = await new Promise((resolve, reject) => {
    let cancelSent = false;
    const sendCancel = () => {
      if (cancelSent) return;
      cancelSent = true;
      Atomics.store(cancelState, 0, 1);
      worker.postMessage({ type: 'cancel' });
    };
    const fallbackTimer = setTimeout(sendCancel, 20);
    worker.on('message', (msg) => {
      if (msg && typeof msg === 'object' && msg.type === 'status') {
        sendCancel();
        return;
      }
      if (msg && typeof msg === 'object' && (msg.type === 'error' || msg.type === 'result')) {
        clearTimeout(fallbackTimer);
        resolve(msg);
      }
    });
    worker.on('error', (err) => {
      clearTimeout(fallbackTimer);
      reject(err);
    });
  });
  await exitPromise;
  return message;
}

async function testCodeWorkerCancel() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-worker-code-'));
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-worker-repo-'));
  for (let i = 0; i < 200; i += 1) {
    writeFile(
      path.join(repoRoot, `file-${i}.js`),
      `const value${i} = ${i};\nfunction readToken${i}() { return value${i}; }\n`
    );
  }

  const message = await runCanceledWorker(path.join(__dirname, '..', 'src', 'workers', 'codeIndexWorker.js'), {
    dataRoot,
    codeKbId: 'default',
    repoRoot,
    fullReindex: false,
    ragConfig: offlineRagConfig()
  });

  assert(message.type === 'error', 'expected code worker to stop with error');
  assert(message.error?.code === 'job_canceled', `unexpected code worker error code: ${message.error?.code}`);

  const chunks = readJsonArray(path.join(dataRoot, 'code_kb', 'default', 'chunks.json'));
  assert(chunks.length === 0, `expected no persisted code chunks after cancel, got ${chunks.length}`);
}

async function main() {
  await testCodeWorkerCancel();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
