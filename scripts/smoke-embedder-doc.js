/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EMBED_DIM, MAX_TOKENS, QUERY_PREFIX, embedDocuments, embedQuery, tokenize, truncateTokens } = require('../src/embedder');
const { ensureKbSeed, replaceDocChunksBySource, getDocHits } = require('../src/ragRetrievers');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  const embedded = await embedDocuments(['hello world']);
  const v1 = embedded.vectors[0];
  const v2 = (await embedQuery('hello world')).vector;
  assert(Array.isArray(v1) && v1.length === EMBED_DIM, `doc embed dim mismatch: ${v1.length}`);
  assert(Array.isArray(v2) && v2.length === EMBED_DIM, `query embed dim mismatch: ${v2.length}`);
  assert(QUERY_PREFIX.length > 0, 'query prefix missing');

  const many = Array.from({ length: MAX_TOKENS + 123 }, (_, i) => `t${i}`).join(' ');
  const tokens = tokenize(many);
  const clipped = truncateTokens(tokens);
  assert(tokens.length > MAX_TOKENS, 'token fixture invalid');
  assert(clipped.length === MAX_TOKENS, `truncate should cap to ${MAX_TOKENS}`);

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-embed-'));
  ensureKbSeed(dataRoot, 'default', 'default');
  const vectors = await embedDocuments(['provider token path is data secrets', 'unrelated weather message']);
  replaceDocChunksBySource(dataRoot, 'default', 'doc://a', [
    {
      source_uri: 'doc://a',
      title: 'A',
      text: 'provider token path is data secrets',
      retrieval_text: 'provider token path is data secrets',
      raw_body_text: 'provider token path is data secrets',
      vector: vectors.vectors[0],
      embedding_model_id: vectors.provider.modelId
    }
  ]);
  replaceDocChunksBySource(dataRoot, 'default', 'doc://b', [
    {
      source_uri: 'doc://b',
      title: 'B',
      text: 'unrelated weather message',
      retrieval_text: 'unrelated weather message',
      raw_body_text: 'unrelated weather message',
      vector: vectors.vectors[1],
      embedding_model_id: vectors.provider.modelId
    }
  ]);
  const hits = await getDocHits(dataRoot, 'default', 'provider token path', 2);
  assert(hits.length > 0, 'doc hits missing');
  assert(hits[0].source_uri === 'doc://a', 'best hit should be doc://a');

  console.log(JSON.stringify({ ok: true, hits: hits.length }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
