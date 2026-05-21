/* eslint-disable no-console */
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { assert, tempDataRoot, startSmokeEmbeddingServer } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let connectCalls = 0;
let tableNamesCalls = 0;
let openTableCalls = 0;
let createTableCalls = 0;
let tableCloseCalls = 0;
let dbCloseCalls = 0;
let tableExists = false;
let rows = [];

function resetFakeLanceState() {
  connectCalls = 0;
  tableNamesCalls = 0;
  openTableCalls = 0;
  createTableCalls = 0;
  tableCloseCalls = 0;
  dbCloseCalls = 0;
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
      limit(count) {
        return {
          async toArray() {
            return rows.slice(0, count).map((row, index) => ({ ...row, _distance: index / 10 }));
          }
        };
      }
    };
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
  return originalLoad.apply(this, [request, parent, isMain]);
};

const {
  wikiVectorDir,
  upsertWikiVectorDocs,
  deleteWikiVectorDoc,
  searchWikiVectorDocs,
  closeWikiVectorDbs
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
    await searchWikiVectorDocs(existingRoot, 'Doc A', { embeddingConfig: config });
    assert(connectCalls === 1, `cached connection should avoid repeated connect calls, got ${connectCalls}`);
    assert(openTableCalls + createTableCalls === 1, 'cached table handle should be reused after create');

    await closeWikiVectorDbs();
    assert(tableCloseCalls === 1, `closeWikiVectorDbs should close table once, got ${tableCloseCalls}`);
    assert(dbCloseCalls === 1, `closeWikiVectorDbs should close db once, got ${dbCloseCalls}`);
  } finally {
    await embedding.close();
    Module._load = originalLoad;
  }

  console.log(JSON.stringify({ ok: true, connectCalls, tableNamesCalls, createTableCalls, tableCloseCalls, dbCloseCalls }));
}

main().catch((err) => {
  Module._load = originalLoad;
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
