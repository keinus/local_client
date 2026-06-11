/* eslint-disable no-console */
const { assert, tempDataRoot } = require('./wiki-smoke-utils');
const {
  getWikiVectorSupportStatus,
  upsertWikiVectorDocs,
  searchWikiVectorDocs
} = require('../src/wikiVectorStore');

function embeddingGemmaConfig() {
  return {
    wiki: {
      semanticSearchEnabled: true,
      embeddingProvider: 'local_transformers',
      embeddingModel: 'onnx-community/embeddinggemma-300m-ONNX',
      embeddingDimensions: 512,
      embeddingDevice: 'auto',
      embeddingDtype: 'q8',
      vectorSyncMode: 'manual'
    }
  };
}

async function main() {
  const dataRoot = tempDataRoot('local-rag-embeddinggemma-real');
  const config = embeddingGemmaConfig();
  const support = getWikiVectorSupportStatus(config);
  assert(support.ok, `EmbeddingGemma support should be available: ${JSON.stringify(support.errors || [])}`);
  assert(support.embeddingModel === 'onnx-community/embeddinggemma-300m-ONNX', `unexpected model ${support.embeddingModel}`);
  assert(Number(support.embeddingDimensions) === 512, `unexpected dimensions ${support.embeddingDimensions}`);

  const doc = {
    id: 'doc_embeddinggemma_real',
    layer: 'wiki',
    type: 'concept',
    output_format: 'markdown',
    path: 'wiki/concepts/embeddinggemma-real.md',
    title: 'EmbeddingGemma 실제 런타임',
    summary: '한국어와 English text를 함께 검색하는 semantic vector smoke document.',
    body_text: 'EmbeddingGemma should embed Korean and English text locally for Wiki vector search.',
    body_markdown: '# EmbeddingGemma 실제 런타임\n\n한국어 검색과 English query를 모두 지원해야 합니다.',
    tags_text: 'embedding,한국어,english',
    content_hash: 'embeddinggemma-real-hash',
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
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err && err.stack ? err.stack : err.message}`);
  process.exit(1);
});
