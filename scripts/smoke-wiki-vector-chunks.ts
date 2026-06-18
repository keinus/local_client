/* eslint-disable no-console */
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const lancedb = require('@lancedb/lancedb');
const {
  initWiki,
  createWikiDoc,
  updateWikiDoc,
  retryVectorSyncQueue,
  searchWikiDocs,
  getWikiDoc
} = require('../src/wikiStore');
const {
  getWikiVectorSupportStatus,
  closeWikiVectorDbs,
  closeLocalEmbeddingRuntimes
} = require('../src/wikiVectorStore');
const { assert, tempDataRoot, wikiVectorDir, smokeEmbeddingVector } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let extractorInputs: string[][] = [];
let extractorOptions: any[] = [];
let tokenizerCalls: string[] = [];

function createFakeE5Root() {
  const root = tempDataRoot('local-rag-e5-chunk-models');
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

function tokenIdsFor(text) {
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
  return Array.from({ length: Math.max(1, tokens.length) }, (_, index) => index + 1);
}

function installTransformersMock() {
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === '@huggingface/transformers') {
      return {
        env: {},
        AutoTokenizer: {
          from_pretrained: async (model) => {
            assert(model === 'intfloat/multilingual-e5-small', `unexpected tokenizer model ${model}`);
            return async (text) => {
              tokenizerCalls.push(String(text || ''));
              return { input_ids: tokenIdsFor(text) };
            };
          }
        },
        pipeline: async (task, model, options) => {
          assert(task === 'feature-extraction', `unexpected pipeline task ${task}`);
          assert(model === 'intfloat/multilingual-e5-small', `unexpected pipeline model ${model}`);
          assert(options?.device === 'cpu', `chunk smoke should load CPU E5, got ${options?.device}`);
          assert(options?.dtype === 'q8', `chunk smoke should load q8 E5, got ${options?.dtype}`);
          return async (inputs, callOptions) => {
            const rows = Array.isArray(inputs) ? inputs : [inputs];
            extractorInputs.push(rows.map((row) => String(row || '')));
            extractorOptions.push(callOptions || {});
            const data: number[] = [];
            for (const row of rows) {
              data.push(...smokeEmbeddingVector(row, 384));
            }
            return { data: Float32Array.from(data), dims: [rows.length, 384] };
          };
        }
      };
    }
    return originalLoad.apply(this, [request, parent, isMain]);
  };
}

function e5Config() {
  return {
    wiki: {
      semanticSearchEnabled: true,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'intfloat/multilingual-e5-small',
      embeddingDimensions: 384,
      embeddingDevice: 'cpu',
      embeddingDtype: 'q8',
      vectorSyncMode: 'manual'
    }
  };
}

async function lanceRows(dataRoot, config) {
  const support = getWikiVectorSupportStatus(config);
  assert(support.ok, `vector support required: ${(support.errors || []).join(' | ')}`);
  const db = await lancedb.connect(wikiVectorDir(dataRoot));
  const table = await db.openTable(support.tableName);
  return table.query().limit(100).toArray();
}

async function main() {
  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = createFakeE5Root();
  installTransformersMock();
  const config = e5Config();
  const dataRoot = tempDataRoot('local-rag-wiki-vector-chunks');
  try {
    initWiki(dataRoot, config);
    const support = getWikiVectorSupportStatus(config);
    assert(support.ok, `E5 vector support required: ${(support.errors || []).join(' | ')}`);
    assert(support.embeddingModel === 'intfloat/multilingual-e5-small', `unexpected embedding model ${support.embeddingModel}`);
    assert(Number(support.embeddingDimensions) === 384, `unexpected E5 dimensions ${support.embeddingDimensions}`);

    const filler = Array.from({ length: 90 }, (_, index) => `General filler paragraph ${index} about unrelated project notes.`).join('\n\n');
    const lateNeedle = 'zeta capacitor retrieval appears only in the final chunk';
    const doc = createWikiDoc(dataRoot, {
      layer: 'wiki',
      type: 'concept',
      path: 'wiki/concepts/chunked-vector.md',
      title: 'Chunked Vector',
      summary: 'Chunked vector smoke page.',
      bodyMarkdown: `# Chunked Vector\n\n${filler}\n\n## Late Section\n\n${lateNeedle}.`
    }, config);
    const retry = await retryVectorSyncQueue(dataRoot, { limit: 100 }, config);
    assert(retry.ok, `vector sync failed: ${JSON.stringify(retry.errors || [])}`);

    let rows = await lanceRows(dataRoot, config);
    assert(rows.length > 1, `expected multiple chunk rows, got ${rows.length}`);
    for (const row of rows) {
      assert(row.doc_id === doc.id, 'chunk row should carry doc_id');
      assert(String(row.chunk_id || '').startsWith('wch_'), 'chunk row should carry chunk_id');
      assert(Number.isFinite(Number(row.start_offset)), 'chunk row should carry start_offset');
      assert(Number.isFinite(Number(row.end_offset)), 'chunk row should carry end_offset');
      assert(Number(row.indexed_revision || 0) === Number(doc.revision || 0), 'chunk row revision should match doc revision');
      assert(row.vector && Number(row.vector.length || 0) === 384, `chunk vector should have 384 dimensions, got ${row.vector?.length}`);
      for (const forbidden of ['text', 'chunk_text', 'text_preview', 'title', 'summary', 'body', 'path']) {
        assert(!(forbidden in row), `chunk row should not store text field ${forbidden}`);
      }
    }

    assert(extractorInputs.flat().every((text) => text.startsWith('passage: ')), 'all indexed chunks should use E5 passage prefix');
    assert(extractorOptions.every((options) => options?.max_length === 512), 'E5 extractor should use max_length 512');
    assert(tokenizerCalls.some((text) => text.startsWith('passage: ')), 'token-aware chunking should reserve passage prefix budget');

    const search = await searchWikiDocs(dataRoot, {
      query: 'zeta capacitor final chunk',
      limit: 5,
      semanticScoreThreshold: 0,
      debug: true
    }, config);
    assert(extractorInputs.flat().some((text) => text.startsWith('query: ')), 'semantic query should use E5 query prefix');
    const hit = search.hits.find((row) => row.id === doc.id);
    assert(hit, 'semantic chunk search should return the source document');
    assert(String(hit.semantic_chunk_id || '').startsWith('wch_'), 'semantic hit should include chunk id');
    assert(Number(hit.semantic_start_offset || 0) > 0, 'semantic hit should include late chunk offset');

    updateWikiDoc(dataRoot, doc.id, {
      bodyMarkdown: `# Chunked Vector\n\n${lateNeedle} after revision.`,
      summary: 'Chunked vector smoke page revised.'
    }, config);
    const retryAfterUpdate = await retryVectorSyncQueue(dataRoot, { limit: 100 }, config);
    assert(retryAfterUpdate.ok, `vector update failed: ${JSON.stringify(retryAfterUpdate.errors || [])}`);
    const updated = getWikiDoc(dataRoot, doc.id, config);
    rows = await lanceRows(dataRoot, config);
    assert(rows.every((row) => Number(row.indexed_revision || 0) === Number(updated.revision || 0)), 'all chunk rows should be replaced with latest revision');

    console.log(JSON.stringify({ ok: true, chunks: rows.length, extractorCalls: extractorInputs.length }));
  } finally {
    await closeWikiVectorDbs(dataRoot);
    await closeLocalEmbeddingRuntimes();
    Module._load = originalLoad;
    if (previousModelPath == null) {
      delete process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
    } else {
      process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = previousModelPath;
    }
  }
}

main().catch((err) => {
  Module._load = originalLoad;
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
