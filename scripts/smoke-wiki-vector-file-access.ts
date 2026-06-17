/* eslint-disable no-console */
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { assert, tempDataRoot, wikiVectorDir, startSmokeEmbeddingServer } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let connectCalls = 0;
let tableNamesCalls = 0;
let openTableCalls = 0;
let createTableCalls = 0;
let tableCloseCalls = 0;
let dbCloseCalls = 0;
let transformerTokenizerCalls = 0;
let transformerExtractorCalls = 0;
let selectedColumns: any[] = [];
let createdIndices: string[] = [];
let tableExists = false;
let rows = [];

function resetFakeLanceState() {
  connectCalls = 0;
  tableNamesCalls = 0;
  openTableCalls = 0;
  createTableCalls = 0;
  tableCloseCalls = 0;
  dbCloseCalls = 0;
  transformerTokenizerCalls = 0;
  transformerExtractorCalls = 0;
  selectedColumns = [];
  createdIndices = [];
  tableExists = false;
  rows = [];
}

const fakeTable = {
  async add(batch) {
    rows.push(...batch);
  },
  async delete(filter) {
    const ids = Array.from(String(filter || '').matchAll(/doc_id\s*=\s*'([^']+)'/g)).map((match) => match[1]);
    rows = ids.length ? rows.filter((row) => !ids.includes(row.doc_id)) : [];
  },
  search() {
    return {
      distanceType() {
        return this;
      },
      nprobes() {
        return this;
      },
      refineFactor() {
        return this;
      },
      select(columns) {
        selectedColumns.push(columns);
        return this;
      },
      limit(count) {
        return {
          async toArray() {
            return rows.slice(0, count).map((row, index) => ({ ...row, _distance: index / 10 }));
          }
        };
      }
    };
  },
  async countRows() {
    return Math.max(rows.length, 5000);
  },
  async listIndices() {
    return createdIndices.map((column) => ({ name: `${column}_idx`, indexType: column === 'vector' ? 'IVF_PQ' : 'BTREE', columns: [column] }));
  },
  async createIndex(column) {
    if (!createdIndices.includes(column)) createdIndices.push(column);
  },
  async close() {
    tableCloseCalls += 1;
  }
};

const fakeDb = {
  async tableNames() {
    tableNamesCalls += 1;
    return tableExists ? ['wiki_docs_fake'] : [];
  },
  async openTable() {
    openTableCalls += 1;
    return fakeTable;
  },
  async createTable(_name, createRows) {
    createTableCalls += 1;
    tableExists = true;
    rows.push(...createRows);
    return fakeTable;
  },
  async close() {
    dbCloseCalls += 1;
  }
};

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '@lancedb/lancedb' || request === 'vectordb') {
    return {
      connect: async () => {
        connectCalls += 1;
        return fakeDb;
      }
    };
  }
  if (request === '@huggingface/transformers') {
    return {
      env: {},
      pipeline: async (task, model, options) => {
        transformerTokenizerCalls += 1;
        assert(task === 'feature-extraction', `expected feature-extraction pipeline, got ${task}`);
        assert(model === 'intfloat/multilingual-e5-small', `expected E5 model, got ${model}`);
        if (options?.device === 'webgpu') {
          assert(options?.device === 'webgpu', 'local embedding should try WebGPU first for auto device');
          assert(options?.dtype === 'fp32', 'WebGPU E5 should request fp32 dtype');
        }
        return async (texts) => {
          transformerExtractorCalls += 1;
          const input = Array.isArray(texts) ? texts : [texts];
          const dimensions = 384;
          const data = [];
          for (let i = 0; i < input.length; i += 1) {
            for (let j = 0; j < dimensions; j += 1) {
              data.push(j === (i % dimensions) ? 2 : 0);
            }
          }
          return { data: Float32Array.from(data), dims: [input.length, dimensions] };
        };
      }
    };
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

const {
  upsertWikiVectorDocs,
  deleteWikiVectorDoc,
  searchWikiVectorDocs,
  closeWikiVectorDbs,
  getWikiVectorSupportStatus,
  embedTexts
} = require('../src/wikiVectorStore');

function vectorConfig(embedding) {
  return {
    wiki: {
      semanticSearchEnabled: true,
      embeddingProvider: 'openai_compatible',
      embeddingModel: 'smoke-embedding-model',
      embeddingDimensions: 8,
      embeddingBaseUrl: embedding.config.wiki.embeddingBaseUrl,
      embeddingTokenEnv: '',
      embeddingTimeoutMs: 10000
    }
  };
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

function sampleDoc(id, pathValue) {
  return {
    id,
    path: pathValue,
    layer: 'wiki',
    type: 'concept',
    output_format: 'markdown',
    title: `Doc ${id}`,
    summary: `Summary ${id}`,
    tags_text: 'smoke',
    body_text: `Body ${id}`,
    body_markdown: `# Doc ${id}`,
    content_hash: id,
    updated_at: new Date(0).toISOString()
  };
}

async function main() {
  assert(typeof closeWikiVectorDbs === 'function', 'wiki vector store should export closeWikiVectorDbs');
  assert(typeof upsertWikiVectorDocs === 'function', 'wiki vector store should support batch upsert');
  assert(typeof embedTexts === 'function', 'wiki vector store should export embedTexts for embedding smoke coverage');

  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = tempDataRoot('local-rag-empty-transformers-models');
  const missingLocalSupport = getWikiVectorSupportStatus(localVectorConfig());
  assert(missingLocalSupport.reason === 'local_transformers_model_missing', `missing local model should report local_transformers_model_missing, got ${missingLocalSupport.reason}`);

  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = createFakeLocalModelRoot();
  const localConfig = localVectorConfig();
  const localSupport = getWikiVectorSupportStatus(localConfig);
  assert(localSupport.embeddingEnabled === true, 'local E5 embedding should be enabled when bundled model files exist');
  assert(localSupport.embeddingProvider === 'local_transformers', 'local support should report local_transformers provider');
  assert(localSupport.embeddingModel === 'intfloat/multilingual-e5-small', 'local support should expose E5 as the configured model');
  assert(localSupport.embeddingDimensions === 384, 'local support should report 384 dimensions');
  const localVectors = await embedTexts(['alpha', 'beta'], localConfig);
  assert(localVectors.length === 2, `local embedding should return two vectors, got ${localVectors.length}`);
  assert(localVectors.every((vector) => vector.length === 384), 'local embedding should return 384-dimensional vectors');
  const norm = Math.sqrt(localVectors[0].reduce((sum, value) => sum + value * value, 0));
  assert(Math.abs(norm - 1) < 0.0001, `local embedding vector should be normalized, got norm ${norm}`);
  assert(transformerTokenizerCalls === 1, `local embedding tokenizer should be cached, got ${transformerTokenizerCalls}`);
  assert(transformerTokenizerCalls === 1, `local embedding pipeline should be cached, got ${transformerTokenizerCalls}`);

  const disabledRoot = tempDataRoot('local-rag-vector-disabled');
  const disabledConfig = { wiki: { semanticSearchEnabled: false, embeddingProvider: 'disabled' } };
  await deleteWikiVectorDoc(disabledRoot, 'missing-doc', disabledConfig);
  const disabledSearch = await searchWikiVectorDocs(disabledRoot, 'anything', { embeddingConfig: disabledConfig });
  assert(disabledSearch.length === 0, 'disabled embedding vector search should return empty');
  assert(!fs.existsSync(path.join(disabledRoot, 'lancedb')), 'disabled vector operations should not create lancedb directory');

  resetFakeLanceState();
  const embedding = await startSmokeEmbeddingServer({ dimensions: 8 });
  try {
    const config = vectorConfig(embedding);
    const missingRoot = tempDataRoot('local-rag-vector-missing');
    const missingRows = await searchWikiVectorDocs(missingRoot, 'missing table', { embeddingConfig: config });
    assert(missingRows.length === 0, 'missing vector directory should return no rows');
    assert(connectCalls === 0, `missing vector directory should not connect, got ${connectCalls}`);
    assert(embedding.requestCount === 0, 'missing vector table should not request query embeddings');
    assert(!fs.existsSync(path.join(missingRoot, 'lancedb')), 'search without a vector directory should not create lancedb');

    const existingRoot = tempDataRoot('local-rag-vector-existing');
    fs.mkdirSync(wikiVectorDir(existingRoot), { recursive: true });
    await searchWikiVectorDocs(existingRoot, 'table absent one', { embeddingConfig: config });
    await searchWikiVectorDocs(existingRoot, 'table absent two', { embeddingConfig: config });
    assert(connectCalls === 1, `table absence cache should reuse one connection, got ${connectCalls}`);
    assert(tableNamesCalls === 1, `table absence cache should avoid repeated tableNames calls, got ${tableNamesCalls}`);
    assert(embedding.requestCount === 0, 'table absence cache should avoid query embeddings');

    await upsertWikiVectorDocs(existingRoot, [sampleDoc('doc-a', 'wiki/a.md'), sampleDoc('doc-b', 'wiki/b.md')], config);
    assert(createTableCalls === 1, `first batch upsert should create the table once, got ${createTableCalls}`);
    assert(rows.length === 2, `batch upsert should add both rows, got ${rows.length}`);
    assert(createdIndices.includes('doc_id'), 'upsert should create a doc_id scalar index');
    assert(createdIndices.includes('vector'), 'upsert should create a vector ANN index when row count is high enough');
    await searchWikiVectorDocs(existingRoot, 'Doc A', { embeddingConfig: config });
    assert(selectedColumns.some((columns) => Array.isArray(columns) && columns.includes('doc_id') && !columns.includes('vector')), 'vector search should select metadata columns only');
    assert(connectCalls === 1, `cached connection should avoid repeated connect calls, got ${connectCalls}`);
    assert(openTableCalls + createTableCalls === 1, 'cached table handle should be reused after create');

    await closeWikiVectorDbs();
    assert(tableCloseCalls === 1, `closeWikiVectorDbs should close table once, got ${tableCloseCalls}`);
    assert(dbCloseCalls === 1, `closeWikiVectorDbs should close db once, got ${dbCloseCalls}`);
  } finally {
    await embedding.close();
    if (previousModelPath == null) {
      delete process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
    } else {
      process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = previousModelPath;
    }
    Module._load = originalLoad;
  }

  console.log(JSON.stringify({ ok: true, connectCalls, tableNamesCalls, createTableCalls, tableCloseCalls, dbCloseCalls, transformerExtractorCalls }));
}

main().catch((err) => {
  Module._load = originalLoad;
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
