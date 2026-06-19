/* eslint-disable no-console */
const path = require('node:path');
const fs = require('node:fs');
const { Worker } = require('node:worker_threads');
const {
  initWiki,
  createWikiDoc,
  getWikiDoc,
  wikiStats
} = require('../src/wikiStore');
const { assert, tempDataRoot, smokeEmbeddingVector } = require('./wiki-smoke-utils');

function createFakeE5Root() {
  const root = tempDataRoot('local-rag-embedding-host-rpc-models');
  const modelDir = path.join(root, 'intfloat', 'multilingual-e5-small');
  fs.mkdirSync(path.join(modelDir, 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(modelDir, 'config.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'tokenizer.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'tokenizer_config.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'special_tokens_map.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'onnx', 'model.onnx'), 'fake', 'utf8');
  fs.writeFileSync(path.join(modelDir, 'onnx', 'model_quantized.onnx'), 'fake', 'utf8');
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
  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = createFakeE5Root();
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
