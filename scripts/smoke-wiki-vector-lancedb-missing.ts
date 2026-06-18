/* eslint-disable no-console */
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { assert, tempDataRoot, wikiVectorDir } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let transformerPipelineCalls = 0;
let transformerExtractorCalls = 0;

function createFakeLocalModelRoot() {
  const root = tempDataRoot('local-rag-transformers-models');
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

function localVectorConfig() {
  return {
    wiki: {
      semanticSearchEnabled: true,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'intfloat/multilingual-e5-small',
      embeddingDimensions: 384,
      embeddingBaseUrl: '',
      embeddingTokenEnv: '',
      embeddingTimeoutMs: 10000
    }
  };
}

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '@lancedb/lancedb' || request === 'vectordb') {
    throw new Error('simulated missing LanceDB');
  }
  if (request === '@huggingface/transformers') {
    return {
      env: {},
      pipeline: async () => {
        transformerPipelineCalls += 1;
        return async (texts) => {
          transformerExtractorCalls += 1;
          const input = Array.isArray(texts) ? texts : [texts];
          const dimensions = 1024;
          return {
            data: Float32Array.from(new Array(input.length * dimensions).fill(0).map((_, index) => index % dimensions === 0 ? 1 : 0)),
            dims: [input.length, dimensions]
          };
        };
      }
    };
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

const {
  initWiki,
  createWikiDoc,
  retryVectorSyncQueue,
  rebuildVectorIndex,
  wikiStats,
  getWikiDoc
} = require('../src/wikiStore');
const { getWikiVectorSupportStatus, searchWikiVectorDocs } = require('../src/wikiVectorStore');

async function main() {
  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = createFakeLocalModelRoot();
  try {
    const config = localVectorConfig();
    const support = getWikiVectorSupportStatus(config);
    assert(!support.ok, 'vector support should be unavailable when LanceDB is missing');
    assert(support.reason === 'lancedb_unavailable', `expected lancedb_unavailable, got ${support.reason}`);

    const dataRoot = tempDataRoot('local-rag-vector-lancedb-missing');
    initWiki(dataRoot, config);
    const doc = createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/lancedb-missing.md',
      title: 'LanceDB Missing',
      summary: 'Vector sync should not run without LanceDB.',
      bodyMarkdown: '# LanceDB Missing\n\nVector sync should not run without LanceDB.',
      tags: ['vector']
    }, config);

    const retry = await retryVectorSyncQueue(dataRoot, { limit: 100 }, config);
    assert(!retry.ok, 'vector retry should report unavailable support');
    assert(retry.failed === 0, `vector retry should not mark rows failed when LanceDB is missing, got ${retry.failed}`);
    assert(retry.processed === 0, `vector retry should not process rows when LanceDB is missing, got ${retry.processed}`);
    assert(retry.support?.reason === 'lancedb_unavailable', `retry should report lancedb_unavailable, got ${retry.support?.reason}`);
    assert(transformerPipelineCalls === 0, `missing LanceDB should not load embedding pipeline, got ${transformerPipelineCalls}`);
    assert(transformerExtractorCalls === 0, `missing LanceDB should not run embedding extraction, got ${transformerExtractorCalls}`);

    let stats = wikiStats(dataRoot, config);
    assert(Number(stats.vectorPending || 0) > 0, 'pending vector rows should remain retryable when LanceDB is missing');
    assert(getWikiDoc(dataRoot, doc.path, config).vector_status === 'pending', 'doc vector status should remain pending');

    const rebuild = await rebuildVectorIndex(dataRoot, {}, config);
    assert(!rebuild.ok, 'vector rebuild should report unavailable support');
    assert(rebuild.failed === 0, `vector rebuild should not mark rows failed when LanceDB is missing, got ${rebuild.failed}`);
    assert(rebuild.processed === 0, `vector rebuild should not process rows when LanceDB is missing, got ${rebuild.processed}`);
    assert(rebuild.support?.reason === 'lancedb_unavailable', `rebuild should report lancedb_unavailable, got ${rebuild.support?.reason}`);
    assert(transformerPipelineCalls === 0, `missing LanceDB rebuild should not load embedding pipeline, got ${transformerPipelineCalls}`);
    assert(transformerExtractorCalls === 0, `missing LanceDB rebuild should not run embedding extraction, got ${transformerExtractorCalls}`);

    fs.mkdirSync(wikiVectorDir(dataRoot), { recursive: true });
    const searchRows = await searchWikiVectorDocs(dataRoot, 'LanceDB Missing', { embeddingConfig: config });
    assert(Array.isArray(searchRows) && searchRows.length === 0, 'vector search should return no rows when LanceDB is missing');
    assert(transformerPipelineCalls === 0, `missing LanceDB search should not load embedding pipeline, got ${transformerPipelineCalls}`);
    stats = wikiStats(dataRoot, config);
    assert(Number(stats.vectorPending || 0) > 0, 'vector queue should remain retryable after rebuild/search with missing LanceDB');
    console.log(JSON.stringify({ ok: true, reason: support.reason, pending: stats.vectorPending }));
  } finally {
    if (previousModelPath == null) {
      delete process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
    } else {
      process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = previousModelPath;
    }
    Module._load = originalLoad;
  }
}

main().catch((err) => {
  Module._load = originalLoad;
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
