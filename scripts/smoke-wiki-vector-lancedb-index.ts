/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const {
  upsertWikiVectorDocs,
  searchWikiVectorDocs,
  getWikiVectorDiagnostics,
  closeWikiVectorDbs,
  setLocalEmbeddingRunner,
  clearLocalEmbeddingRunner
} = require('../src/wikiVectorStore');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

function bundledE5Root() {
  const root = path.resolve(process.cwd(), 'resources', 'models', 'transformers');
  const tokenizerPath = path.join(root, 'intfloat', 'multilingual-e5-small', 'tokenizer.json');
  assert(fs.existsSync(tokenizerPath), `bundled E5 tokenizer is required: ${tokenizerPath}`);
  return root;
}

function hashSeed(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function denseVector(text, dimensions = 384) {
  let seed = hashSeed(String(text || '')) || 1;
  const values = [];
  for (let index = 0; index < dimensions; index += 1) {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822519) >>> 0;
    const value = ((seed % 200001) / 100000) - 1;
    values.push(value);
  }
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0)) || 1;
  return values.map((value) => value / norm);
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

function makeDocs(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `doc_index_${index}`,
    layer: 'wiki',
    type: 'concept',
    output_format: 'markdown',
    path: `wiki/index/doc-${index}.md`,
    title: `Index smoke document ${index}`,
    summary: `Synthetic LanceDB index smoke page ${index}.`,
    body_text: `needle-${index} synthetic vector search corpus row for LanceDB index verification.`,
    body_markdown: `# Index smoke document ${index}\n\nneedle-${index} synthetic vector search corpus row for LanceDB index verification.`,
    tags_text: 'index,vector,smoke',
    content_hash: `hash-${index}`,
    revision: 1,
    updated_at: new Date(0).toISOString()
  }));
}

async function waitForIndexes(dataRoot, config, timeoutMs = 120000) {
  const started = Date.now();
  let latest: any = null;
  while (Date.now() - started < timeoutMs) {
    latest = await getWikiVectorDiagnostics(dataRoot, config);
    if (latest.vectorIndexReady && latest.docIdIndexReady) return latest;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return latest;
}

async function main() {
  const previousModelPath = process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
  process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = bundledE5Root();
  setLocalEmbeddingRunner(async (texts) => texts.map((text) => denseVector(text, 384)));
  const config = e5Config();
  const dataRoot = tempDataRoot('local-rag-vector-index');
  try {
    const docs = makeDocs(5000);
    const upserted = await upsertWikiVectorDocs(dataRoot, docs, config);
    assert(upserted.ok, `upsert failed: ${JSON.stringify(upserted.errors || [])}`);
    assert(upserted.count === docs.length, `expected ${docs.length} rows, got ${upserted.count}`);

    const diagnostics = await waitForIndexes(dataRoot, config);
    assert(Number(diagnostics?.rowCount || 0) >= docs.length, `row count should be >= ${docs.length}, got ${diagnostics?.rowCount}`);
    assert(diagnostics?.vectorIndexReady, `vector index should be ready: ${JSON.stringify(diagnostics?.indices || [])}`);
    assert(diagnostics?.docIdIndexReady, `doc_id index should be ready: ${JSON.stringify(diagnostics?.indices || [])}`);

    const rows = await searchWikiVectorDocs(dataRoot, 'needle-4242 vector index query', { config, limit: 5 });
    assert(Array.isArray(rows) && rows.length > 0, 'indexed vector query should return rows');
    assert(rows.every((row) => !('vector' in row)), 'search rows should not include vector payload');
    assert(rows.every((row) => row.doc_id && row.chunk_id), 'search rows should include metadata identifiers');

    console.log(JSON.stringify({
      ok: true,
      rowCount: diagnostics.rowCount,
      vectorIndexReady: diagnostics.vectorIndexReady,
      docIdIndexReady: diagnostics.docIdIndexReady,
      hits: rows.length
    }));
  } finally {
    clearLocalEmbeddingRunner();
    await closeWikiVectorDbs(dataRoot);
    if (previousModelPath == null) {
      delete process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH;
    } else {
      process.env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH = previousModelPath;
    }
  }
}

main().catch((err) => {
  clearLocalEmbeddingRunner();
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
