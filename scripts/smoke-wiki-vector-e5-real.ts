/* eslint-disable no-console */
const { assert, tempDataRoot } = require('./wiki-smoke-utils');
const {
  getWikiVectorSupportStatus,
  upsertWikiVectorDocs,
  searchWikiVectorDocs,
  closeWikiVectorDbs,
  closeLocalEmbeddingRuntimes
} = require('../src/wikiVectorStore');

function e5Config() {
  const device = String(process.env.LOCAL_RAG_SMOKE_E5_DEVICE || 'cpu').trim() || 'cpu';
  return {
    wiki: {
      semanticSearchEnabled: true,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'intfloat/multilingual-e5-small',
      embeddingDimensions: 384,
      embeddingDevice: device,
      embeddingDtype: 'q8',
      vectorSyncMode: 'manual'
    }
  };
}

async function main() {
  const dataRoot = tempDataRoot('local-rag-e5-real');
  const config = e5Config();
  const support = getWikiVectorSupportStatus(config);
  assert(support.ok, `E5 support should be available: ${JSON.stringify(support.errors || [])}`);
  assert(support.embeddingModel === 'intfloat/multilingual-e5-small', `unexpected model ${support.embeddingModel}`);
  assert(Number(support.embeddingDimensions) === 384, `unexpected dimensions ${support.embeddingDimensions}`);

  const doc = {
    id: 'doc_e5_real',
    layer: 'wiki',
    type: 'concept',
    output_format: 'markdown',
    path: 'wiki/concepts/e5-real.md',
    title: 'E5 multilingual runtime',
    summary: '한국어와 English text를 함께 검색하는 semantic vector smoke document.',
    body_text: 'E5 should embed Korean and English text locally for Wiki vector search.',
    body_markdown: '# E5 multilingual runtime\n\n한국어 검색과 English query를 모두 지원해야 합니다.',
    tags_text: 'embedding,한국어,english',
    content_hash: 'e5-real-hash',
    updated_at: new Date(0).toISOString()
  };

  const upserted = await upsertWikiVectorDocs(dataRoot, [doc], config);
  assert(upserted.ok && upserted.count === 1, `expected one upsert, got ${JSON.stringify(upserted)}`);
  const hits = await searchWikiVectorDocs(dataRoot, '한국어 English semantic vector', { config, limit: 3 });
  assert(Array.isArray(hits) && hits.some((hit) => hit.doc_id === doc.id), `expected query to find the inserted doc, got ${JSON.stringify(hits)}`);
  const after = getWikiVectorSupportStatus(config);

  console.log(JSON.stringify({
    ok: true,
    runtimeDevice: after.embeddingRuntimeDevice || '',
    fallback: after.embeddingDeviceFallbackReason || '',
    hits: hits.length
  }));
  await closeWikiVectorDbs(dataRoot);
  await closeLocalEmbeddingRuntimes();
  process.exit(0);
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err && err.stack ? err.stack : err.message}`);
  process.exit(1);
});
