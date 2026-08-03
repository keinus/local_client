/* eslint-disable no-console */
const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { Worker } = require('node:worker_threads');
const {
  initWiki,
  createWikiDoc,
  getWikiDoc,
  wikiStats
} = require('../src/wikiStore');
const { assert, tempDataRoot, smokeEmbeddingVector } = require('./wiki-smoke-utils');

function bundledE5Root() {
  const root = path.join(process.cwd(), 'resources', 'models', 'transformers');
  const tokenizerPath = path.join(root, 'intfloat', 'multilingual-e5-small', 'tokenizer.json');
  assert(fs.existsSync(tokenizerPath), `bundled E5 tokenizer missing: ${tokenizerPath}`);
  return root;
}

function localEmbeddingConfig() {
  return {
    semanticSearchEnabled: true,
    embeddingProvider: 'local_transformers',
    embeddingModel: 'intfloat/multilingual-e5-small',
    embeddingDimensions: 384,
    embeddingDevice: 'webgpu',
    embeddingDtype: 'q8',
    embeddingBaseUrl: '',
    embeddingTokenEnv: '',
    embeddingTimeoutMs: 10000,
    databaseMode: 'file',
    vectorSyncMode: 'manual',
    vectorSyncBatchSize: 1
  };
}

function makeLongMarkdown() {
  const sections = [];
  for (let index = 0; index < 60; index += 1) {
    sections.push([
      `## Long embedding RPC section ${index + 1}`,
      'This section forces the wiki vector indexer to split one document into many embedding chunks.',
      'The worker must request those chunks from the parent embedding host in bounded sub-batches.'
    ].join('\n\n'));
  }
  return `# Long Embedding Host RPC\n\n${sections.join('\n\n')}`;
}

async function smokeTransportNeutralEmbeddingRpc() {
  const { createWikiVectorEmbeddingRpcClient } = require('../src/wikiVectorEmbeddingRpc');
  const listeners = new Set<any>();
  const sent: any[] = [];
  const transport = {
    postMessage: (message) => sent.push(message),
    onMessage: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
  const rpc = createWikiVectorEmbeddingRpcClient(transport);
  const config = localEmbeddingConfig();
  const pending = rpc.embed(['passage'], config, {
    inputType: 'document'
  });
  assert(sent.length === 1 && sent[0]?.type === 'embedding_request',
    `RPC client should emit one embedding request: ${JSON.stringify(sent)}`);
  assert(sent[0].priority === 'index',
    `document RPC should use index priority, got ${sent[0].priority}`);
  for (const listener of listeners) {
    listener({
      type: 'embedding_response',
      requestId: sent[0].requestId,
      vectors: [[1, 2, 3]],
      runtimeStatus: {
        runtimeDevice: 'cpu',
        fallbackReason: ''
      }
    });
  }
  assert(JSON.stringify(await pending) === JSON.stringify([[1, 2, 3]]),
    'RPC response should resolve the literal vector payload');
  assert(rpc.runtimeStatus(config)?.runtimeDevice === 'cpu',
    'RPC response should retain the parent embedding runtime status');

  const pendingAtClose = rpc.embed(['close-me'], config, {
    inputType: 'query'
  });
  let closeError = '';
  const closeSettled = pendingAtClose.catch((err) => {
    closeError = String(err?.message || err || '');
  });
  rpc.close(new Error('rpc_test_closed'));
  await closeSettled;
  assert(closeError === 'rpc_test_closed',
    `closing the RPC client should reject pending requests, got ${closeError}`);
  assert(listeners.size === 0, 'closing the RPC client should unsubscribe its message listener');
}

async function smokeEmbeddingHostTelemetry() {
  const originalLoad = Module._load;
  let installedRunner: any = null;
  let installedStatusProvider: any = null;

  class FakeEmbeddingProcess extends EventEmitter {
    static instances: any[] = [];
    messages: any[] = [];
    warmed = false;

    constructor() {
      super();
      FakeEmbeddingProcess.instances.push(this);
      setImmediate(() => this.emit('message', { type: 'ready' }));
    }

    postMessage(message) {
      if (message?.type === 'shutdown') {
        setImmediate(() => this.emit('exit', 0));
        return;
      }
      if (message?.type !== 'embed') return;
      this.messages.push(message);
      const texts = Array.isArray(message.texts) ? message.texts.map((text) => String(text || '')) : [];
      const coldStart = !this.warmed;
      this.warmed = true;
      const runtimeMs = coldStart ? 20 : 4;
      const delayMs = texts[0] === 'active-index' ? 40 : 2;
      const omitTimings = texts[0] === 'no-worker-timing';
      if (texts[0] === 'timeout-request') return;
      setTimeout(() => {
        this.emit('message', {
          type: 'embedded',
          requestId: message.requestId,
          vectors: texts.map((text, index) => [text.length, index]),
          statusKey: 'test-embedding-runtime',
          ...(omitTimings ? {} : {
            timings: {
              runtimeMs,
              workerTotalMs: runtimeMs + 1,
              coldStart,
              modelLoadMs: coldStart ? null : 0,
              inferenceMs: coldStart ? null : runtimeMs,
              coldStartRuntimeMs: coldStart ? runtimeMs : null
            }
          }),
          runtimeStatus: {
            runtimeDevice: 'cpu',
            fallbackReason: ''
          }
        });
      }, delayMs);
    }

    kill() {
      setImmediate(() => this.emit('exit', 0));
      return true;
    }
  }

  Module._load = function patchedLoad(request, parent, isMain) {
    const parentFile = String(parent?.filename || '');
    const fromEmbeddingHost = /embeddingHost\.js$/i.test(parentFile);
    if (fromEmbeddingHost && request === './embeddingProcessLauncher') {
      return { startEmbeddingProcess: () => new FakeEmbeddingProcess() };
    }
    if (fromEmbeddingHost && request === './wikiVectorStore') {
      return {
        localEmbeddingRuntimeStatusKey: () => 'test-embedding-runtime',
        setLocalEmbeddingRunner: (runner) => { installedRunner = runner; },
        setLocalEmbeddingRuntimeStatusProvider: (provider) => { installedStatusProvider = provider; }
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  let embeddingHost;
  try {
    embeddingHost = require('../src/embeddingHost');
  } finally {
    Module._load = originalLoad;
  }

  const config = {
    semanticSearchEnabled: true,
    embeddingProvider: 'local_transformers',
    embeddingModel: 'intfloat/multilingual-e5-small',
    embeddingDimensions: 384,
    embeddingDevice: 'cpu',
    embeddingDtype: 'q8'
  };

  assert(FakeEmbeddingProcess.instances.length === 0, 'embedding host import must not allocate a process or GPU runtime');
  embeddingHost.installEmbeddingHost();
  assert(FakeEmbeddingProcess.instances.length === 0, 'installing the embedding host must not allocate a process or GPU runtime');
  assert(typeof installedRunner === 'function', 'installing the embedding host should register the shared embedding runner');
  assert(typeof installedStatusProvider === 'function', 'installing the embedding host should register the runtime status provider');
  const prewarmed = await embeddingHost.prewarmEmbeddingHost(config);
  assert(prewarmed.ok && prewarmed.warmed && !prewarmed.alreadyWarm, `explicit prewarm should run once: ${JSON.stringify(prewarmed)}`);
  assert(FakeEmbeddingProcess.instances.length === 1, `explicit prewarm should allocate one process, got ${FakeEmbeddingProcess.instances.length}`);
  assert(typeof installedRunner === 'function', 'explicit prewarm should install the shared embedding runner');
  assert(typeof installedStatusProvider === 'function', 'explicit prewarm should install the runtime status provider');
  const fakeWorker = FakeEmbeddingProcess.instances[0];
  assert(fakeWorker.messages.length === 1, `explicit prewarm should send one request, got ${fakeWorker.messages.length}`);
  assert(fakeWorker.messages[0].priority === 'probe', `prewarm should retain probe priority, got ${fakeWorker.messages[0].priority}`);
  assert(fakeWorker.messages[0].options?.inputType === 'query', `prewarm should use query input type, got ${JSON.stringify(fakeWorker.messages[0].options)}`);
  assert(prewarmed.telemetry?.coldStart === true, `prewarm telemetry should identify the cold start: ${JSON.stringify(prewarmed.telemetry)}`);
  assert(prewarmed.telemetry?.coldStartRuntimeMs === 20, `prewarm should report combined cold runtime, got ${prewarmed.telemetry?.coldStartRuntimeMs}`);
  assert(prewarmed.telemetry?.modelLoadMs == null && prewarmed.telemetry?.inferenceMs == null, 'cold runtime must not claim an exact model-load/inference split');

  const alreadyWarm = await embeddingHost.prewarmEmbeddingHost(config);
  assert(alreadyWarm.ok && alreadyWarm.alreadyWarm && !alreadyWarm.warmed, `second prewarm should skip the warm runtime: ${JSON.stringify(alreadyWarm)}`);
  assert(fakeWorker.messages.length === 1, 'second prewarm should not enqueue another embedding');

  const active = embeddingHost.embedTextsWithHost(['active-index'], config, { inputType: 'document', priority: 'index' });
  await new Promise((resolve) => setImmediate(resolve));
  const queuedIndex = embeddingHost.embedTextsWithHost(['queued-index'], config, { inputType: 'document', priority: 'index' });
  const queuedQuery = embeddingHost.embedTextsWithHost(['queued-query'], config, { inputType: 'query', priority: 'query' });
  const [activeVectors, queuedIndexVectors, queuedQueryVectors] = await Promise.all([active, queuedIndex, queuedQuery]);
  assert(activeVectors[0][0] === 'active-index'.length, 'telemetry must not alter active embedding vectors');
  assert(queuedIndexVectors[0][0] === 'queued-index'.length, 'telemetry must not alter queued index vectors');
  assert(queuedQueryVectors[0][0] === 'queued-query'.length, 'telemetry must not alter queued query vectors');
  assert(
    JSON.stringify(fakeWorker.messages.slice(1).map((message) => message.texts[0])) === JSON.stringify(['active-index', 'queued-query', 'queued-index']),
    `host priority order should remain active, query, index: ${JSON.stringify(fakeWorker.messages.map((message) => message.texts[0]))}`
  );

  const telemetry = embeddingHost.getEmbeddingHostTelemetry(config);
  assert(telemetry?.summary?.completedCount === 4, `telemetry should record four completed requests, got ${JSON.stringify(telemetry?.summary)}`);
  const recent = telemetry.recent.slice(-3);
  assert(JSON.stringify(recent.map((entry) => entry.priority)) === JSON.stringify(['index', 'query', 'index']), `telemetry priority history mismatch: ${JSON.stringify(recent)}`);
  assert(Number(recent[1].queueWaitMs) >= 20, `queued query should report host wait, got ${recent[1].queueWaitMs}`);
  assert(Number(recent[2].queueWaitMs) >= Number(recent[1].queueWaitMs), `queued index should wait at least as long as the prioritized query: ${JSON.stringify(recent)}`);
  assert(recent.every((entry) => entry.coldStart === false && entry.modelLoadMs === 0 && entry.inferenceMs === 4), `warm inference timing mismatch: ${JSON.stringify(recent)}`);
  assert(embeddingHost.getEmbeddingHostRuntimeStatus(config)?.runtimeDevice === 'cpu', 'runtime status should remain available after telemetry recording');

  class FakeVectorDrainProcess extends EventEmitter {
    pid = 9300;

    constructor() {
      super();
      setImmediate(() => this.emit('message', { type: 'ready', pid: this.pid }));
    }

    postMessage(message) {
      if (message?.type === 'drain') {
        setImmediate(() => this.emit('message', {
          type: 'embedding_request',
          commandId: message.commandId,
          requestId: `warm_${message.commandId}`,
          texts: ['warm-vector-index'],
          config: message.payload?.wikiConfig || {},
          options: { inputType: 'document' },
          priority: 'index'
        }));
        return;
      }
      if (message?.type === 'embedding_response') {
        setImmediate(() => this.emit('message', {
          type: 'result',
          commandId: message.commandId,
          result: { ok: true, processed: 1, remaining: 0 },
          pid: this.pid
        }));
        return;
      }
      if (message?.type === 'shutdown') {
        setImmediate(() => {
          this.emit('message', { type: 'shutdown-complete', pid: this.pid });
          this.emit('exit', 0, null);
        });
      }
    }

    kill() {
      setImmediate(() => this.emit('exit', 0, null));
      return true;
    }
  }

  const { createWikiVectorDrainHost } = require('../src/wikiVectorDrainHost');
  const vectorHost = createWikiVectorDrainHost({
    startProcess: () => new FakeVectorDrainProcess(),
    readyTimeoutMs: 100,
    requestTimeoutMs: 100,
    shutdownTimeoutMs: 100
  });
  const warmVectorResult = await vectorHost.run('C:\\warm-vector-data', {
    limit: 1
  }, config);
  assert(warmVectorResult?.ok, `warm vector host request should complete: ${JSON.stringify(warmVectorResult)}`);
  assert(FakeEmbeddingProcess.instances.length === 1,
    `vector host should reuse the prewarmed embedding process, got ${FakeEmbeddingProcess.instances.length}`);
  const warmVectorTelemetry = embeddingHost.getEmbeddingHostTelemetry(config)?.last;
  assert(warmVectorTelemetry?.coldStart === false && warmVectorTelemetry?.priority === 'index',
    `vector host should record warm index telemetry: ${JSON.stringify(warmVectorTelemetry)}`);
  await vectorHost.close();

  await embeddingHost.embedTextsWithHost(['no-worker-timing'], config, { inputType: 'query', priority: 'query' });
  const unmeasured = embeddingHost.getEmbeddingHostTelemetry(config)?.last;
  assert(unmeasured?.outcome === 'completed' && unmeasured?.coldStart == null, `completed requests without worker timing must keep coldStart unknown: ${JSON.stringify(unmeasured)}`);

  let timeoutError = '';
  const timeoutKeepAlive = setInterval(() => {}, 1000);
  try {
    await embeddingHost.embedTextsWithHost(['timeout-request'], config, {
      inputType: 'document',
      priority: 'index',
      timeoutMs: 1000
    }).catch((err) => { timeoutError = String(err?.message || err || ''); });
  } finally {
    clearInterval(timeoutKeepAlive);
  }
  const timedOut = embeddingHost.getEmbeddingHostTelemetry(config)?.last;
  assert(timeoutError.includes('embedding_host_timeout'), `timeout request should preserve timeout error, got ${timeoutError}`);
  assert(timedOut?.outcome === 'host_failed' && timedOut?.coldStart == null, `timed out requests without worker timing must keep coldStart unknown: ${JSON.stringify(timedOut)}`);

  const closingRequest = embeddingHost.embedTextsWithHost(['active-index'], config, { inputType: 'document', priority: 'index' });
  await new Promise((resolve) => setImmediate(resolve));
  const queuedDuringClose = embeddingHost.embedTextsWithHost(['queued-index'], config, { inputType: 'document', priority: 'index' });
  let queuedCloseError = '';
  const queuedCloseSettled = queuedDuringClose.catch((err) => {
    queuedCloseError = String(err?.message || err || '');
    return null;
  });
  const shutdownProgress: any[] = [];
  const closing = embeddingHost.closeEmbeddingHost({ onProgress: (row) => shutdownProgress.push(row) });
  const closingVectors = await closingRequest;
  await queuedCloseSettled;
  const closeResult = await closing;
  assert(closingVectors[0][0] === 'active-index'.length, 'shutdown must allow the active GPU request to complete');
  assert(queuedCloseError.includes('embedding_queue_canceled_for_shutdown'), `shutdown must cancel queued GPU requests: ${queuedCloseError}`);
  assert(closeResult.canceledQueued === 1, `shutdown should report one canceled queue item: ${JSON.stringify(closeResult)}`);
  assert(shutdownProgress.some((row) => row.phase === 'waiting_for_gpu'), `shutdown should report active GPU wait: ${JSON.stringify(shutdownProgress)}`);
  const completedDuringClose = embeddingHost.getEmbeddingHostTelemetry(config)?.last;
  assert(completedDuringClose?.outcome === 'completed', `active shutdown request should complete normally: ${JSON.stringify(completedDuringClose)}`);
  assert(embeddingHost.getEmbeddingHostLifecycleState().state === 'stopped', 'embedding host should end in stopped state');
}

function runVectorWorkerWithEmbeddingRpc(workerData): Promise<any> {
  const workerFile = path.join(__dirname, '..', 'src', 'workers', 'wikiVectorSyncWorker.js');
  return new Promise((resolve, reject) => {
    const messages: any[] = [];
    const embeddingRequests: any[] = [];
    let settled = false;
    const settleResolve = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const worker = new Worker(workerFile, { workerData });
    worker.on('message', (message) => {
      messages.push(message);
      if (message?.type === 'embedding_request') {
        embeddingRequests.push(message);
        const texts = Array.isArray(message.texts) ? message.texts : [];
        worker.postMessage({
          type: 'embedding_response',
          requestId: message.requestId,
          vectors: texts.map((text) => smokeEmbeddingVector(text, 384)),
          runtimeStatus: {
            runtimeDevice: 'webgpu',
            fallbackReason: ''
          }
        });
        return;
      }
      if (message?.type === 'result') {
        settleResolve({ result: message.result, messages, embeddingRequests });
      } else if (message?.type === 'error') {
        settleReject(new Error(`${message.error?.code || 'worker_error'}:${message.error?.message || 'unknown'}`));
      }
    });
    worker.on('error', settleReject);
    worker.on('exit', (code) => {
      if (!settled) settleReject(new Error(`worker_exit_${code}_without_result`));
    });
  });
}

async function main() {
  await smokeTransportNeutralEmbeddingRpc();
  await smokeEmbeddingHostTelemetry();
  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = bundledE5Root();
  const dataRoot = tempDataRoot('local-rag-embedding-host-rpc');
  const wikiConfig = localEmbeddingConfig();
  const config = { wiki: wikiConfig };

  try {
    initWiki(dataRoot, config);
    const doc = createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/embedding-host-rpc.md',
      title: 'Embedding Host RPC',
      bodyMarkdown: '# Embedding Host RPC\n\nVector workers should request embeddings from the main embedding host.'
    }, config);

    const before = wikiStats(dataRoot, config);
    assert(Number(before.vectorPending || 0) === 1, `expected one queued vector row, got ${before.vectorPending}`);

    const { result, embeddingRequests } = await runVectorWorkerWithEmbeddingRpc({
      mode: 'retry',
      dataRoot,
      wikiConfig,
      limit: 1,
      batchSize: 1,
      progressTotal: 1,
      progressIntervalMs: 1
    });

    assert(result?.ok, `worker vector retry should succeed: ${JSON.stringify(result?.errors || [])}`);
    assert(embeddingRequests.length === 1, `vector worker should request exactly one embedding batch from parent, got ${embeddingRequests.length}`);
    assert(embeddingRequests[0].priority === 'index', `vector worker embedding priority should be index, got ${embeddingRequests[0].priority}`);
    assert(embeddingRequests[0].options?.inputType === 'document', `vector worker should embed documents, got ${JSON.stringify(embeddingRequests[0].options)}`);

    const after = wikiStats(dataRoot, config);
    assert(Number(after.vectorPending || 0) === 0, `worker should drain vector queue, got ${after.vectorPending}`);
    const synced = getWikiDoc(dataRoot, doc.path, config);
    assert(synced.vector_status === 'synced', `worker should mark doc synced, got ${synced.vector_status}`);
    assert(!synced.vector_hash, 'worker should leave vector hash empty');
    assert(Number(synced.vector_indexed_revision || 0) === Number(synced.revision || 0), 'worker should persist indexed revision');

    const longDataRoot = tempDataRoot('local-rag-embedding-host-rpc-long');
    initWiki(longDataRoot, config);
    createWikiDoc(longDataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/embedding-host-rpc-long.md',
      title: 'Long Embedding Host RPC',
      bodyMarkdown: makeLongMarkdown()
    }, config);

    const { result: longResult, embeddingRequests: longEmbeddingRequests } = await runVectorWorkerWithEmbeddingRpc({
      mode: 'retry',
      dataRoot: longDataRoot,
      wikiConfig,
      limit: 1,
      batchSize: 1,
      progressTotal: 1,
      progressIntervalMs: 1
    });
    const requestSizes = longEmbeddingRequests.map((message) => Array.isArray(message.texts) ? message.texts.length : 0);
    const totalChunkRequests = requestSizes.reduce((sum, count) => sum + count, 0);
    assert(longResult?.ok, `long vector worker retry should succeed: ${JSON.stringify(longResult?.errors || [])}`);
    assert(totalChunkRequests > 8, `long doc should produce more than one local embedding batch, got ${totalChunkRequests} chunks`);
    assert(longEmbeddingRequests.length > 1, `long doc embeddings should be split across requests, got ${longEmbeddingRequests.length}`);
    assert(
      requestSizes.every((count) => count > 0 && count <= 8),
      `local embedding requests should stay capped at 8 chunks, got ${JSON.stringify(requestSizes)}`
    );

    await new Promise<void>((resolve) => {
      process.stdout.write(`${JSON.stringify({
        ok: true,
        embeddingRequests: embeddingRequests.length,
        longEmbeddingRequests: longEmbeddingRequests.length,
        longChunkRequests: totalChunkRequests,
        runtime: result.support?.embeddingRuntimeDevice || ''
      })}\n`, () => resolve());
    });
  } finally {
    if (previousModelPath == null) {
      delete process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
    } else {
      process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = previousModelPath;
    }
  }
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
