/* eslint-disable no-console */
const Module = require('node:module');
const { assert, tempDataRoot } = require('./wiki-smoke-utils');

const originalLoad = Module._load;
let resetCalls = 0;
let upsertCalls = 0;
let upsertedDocIds: string[] = [];

function resetStats() {
  resetCalls = 0;
  upsertCalls = 0;
  upsertedDocIds = [];
}

function hashForDoc(doc, config: any = {}) {
  const wiki = config?.wiki || config || {};
  return `hash:${wiki.embeddingModel || 'fake-embedding'}:${doc.id}:${doc.content_hash || ''}`;
}

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === './wikiVectorStore' || String(request || '').endsWith('/wikiVectorStore')) {
    return {
      wikiVectorHash: hashForDoc,
      upsertWikiVectorDocs: async (_dataRoot, docs, config) => {
        const batch = Array.isArray(docs) ? docs : [];
        upsertCalls += 1;
        upsertedDocIds.push(...batch.map((doc) => String(doc.id || '')));
        return {
          ok: true,
          count: batch.length,
          doc_ids: batch.map((doc) => doc.id),
          indexed_revisions: Object.fromEntries(batch.map((doc) => [doc.id, Number(doc.revision || 0)])),
          vector_hashes: Object.fromEntries(batch.map((doc) => [doc.id, hashForDoc(doc, config)]))
        };
      },
      finalizeWikiVectorWrites: async () => ({ ok: true, finalized: true }),
      deleteWikiVectorDocs: async (_dataRoot, docIds) => ({
        ok: true,
        count: Array.isArray(docIds) ? docIds.length : 1,
        skipped: false
      }),
      resetWikiVectorIndex: async () => {
        resetCalls += 1;
        return { ok: true, dropped: true };
      },
      wikiVectorTableExists: async (_dataRoot, config) => {
        const wiki = config?.wiki || config || {};
        return String(wiki.embeddingModel || '') === 'fake-embedding';
      },
      getWikiVectorSupportStatus: (config) => {
        const wiki = config?.wiki || config || {};
        return {
          ok: true,
          reason: '',
          errors: [],
          tableName: `wiki_docs_${wiki.embeddingModel || 'fake-embedding'}`,
          embeddingProvider: wiki.embeddingProvider || 'openai_compatible',
          embeddingModel: wiki.embeddingModel || 'fake-embedding',
          embeddingDimensions: wiki.embeddingDimensions || 8
        };
      },
      isWikiEmbeddingEnabled: () => true,
      searchWikiVectorDocs: async () => []
    };
  }
  return originalLoad.apply(this, [request, parent, isMain]);
};

const {
  initWiki,
  createWikiDoc,
  updateWikiDoc,
  rebuildVectorIndex,
  wikiStats
} = require('../src/wikiStore');

function configForModel(model) {
  return {
    wiki: {
      databaseMode: 'file',
      semanticSearchEnabled: true,
      embeddingProvider: 'openai_compatible',
      embeddingModel: model,
      embeddingDimensions: 8,
      embeddingBaseUrl: 'http://127.0.0.1:1',
      embeddingTokenEnv: '',
      vectorSyncMode: 'manual',
      vectorSyncBatchSize: 64
    }
  };
}

async function main() {
  const dataRoot = tempDataRoot('local-rag-wiki-vector-repair');
  const config = configForModel('fake-embedding');
  initWiki(dataRoot, config);
  const first = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/repair-first.md',
    title: 'Repair First',
    bodyMarkdown: '# Repair First\n\nInitial vector content.'
  }, config);
  const second = createWikiDoc(dataRoot, {
    layer: 'wiki',
    type: 'concept',
    path: 'wiki/concepts/repair-second.md',
    title: 'Repair Second',
    bodyMarkdown: '# Repair Second\n\nInitial vector content.'
  }, config);

  const full = await rebuildVectorIndex(dataRoot, { forceFullRebuild: true, batchSize: 64 }, config);
  assert(full.ok, `initial forced rebuild should succeed: ${JSON.stringify(full.errors || [])}`);
  assert(resetCalls === 1, `forced rebuild should reset the vector table once, got ${resetCalls}`);
  assert(upsertedDocIds.length === 2, `forced rebuild should upsert two docs, got ${upsertedDocIds.length}`);

  resetStats();
  const noChange = await rebuildVectorIndex(dataRoot, { batchSize: 64 }, config);
  assert(noChange.ok, `repair resync with no changes should succeed: ${JSON.stringify(noChange.errors || [])}`);
  assert(resetCalls === 0, `repair resync must not reset the vector table, got ${resetCalls}`);
  assert(upsertCalls === 0, `repair resync must skip already synced docs, got ${upsertCalls} upsert calls`);
  assert(Number(noChange.processed || 0) === 0, `repair resync should process zero docs, got ${noChange.processed}`);

  updateWikiDoc(dataRoot, first.path, {
    bodyMarkdown: '# Repair First\n\nChanged vector content.'
  }, config);
  resetStats();
  const oneChange = await rebuildVectorIndex(dataRoot, { batchSize: 64 }, config);
  assert(oneChange.ok, `repair resync after one edit should succeed: ${JSON.stringify(oneChange.errors || [])}`);
  assert(resetCalls === 0, `repair resync after edit must not reset, got ${resetCalls}`);
  assert(upsertedDocIds.length === 1 && upsertedDocIds[0] === first.id, `repair should upsert only the changed doc, got ${JSON.stringify(upsertedDocIds)}`);
  const afterOne = wikiStats(dataRoot, config);
  assert(Number(afterOne.vectorPending || 0) === 0, `repair should drain queued updates, got ${afterOne.vectorPending}`);

  resetStats();
  const changedModel = await rebuildVectorIndex(dataRoot, { batchSize: 64 }, configForModel('other-embedding'));
  assert(changedModel.fullRebuildRequired === true, 'model/table mismatch should require an explicit full rebuild');
  assert(resetCalls === 0, `model mismatch must not reset automatically, got ${resetCalls}`);
  assert(upsertCalls === 0, `model mismatch must not auto upsert every doc, got ${upsertCalls}`);
  assert(
    Array.isArray(changedModel.reasons) && changedModel.reasons.includes('vector_table_identity_changed'),
    `model mismatch should explain the reason, got ${JSON.stringify(changedModel.reasons || [])}`
  );

  console.log(JSON.stringify({ ok: true, fullProcessed: full.processed, changedDoc: first.id, untouchedDoc: second.id }));
}

main().catch((err) => {
  Module._load = originalLoad;
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
