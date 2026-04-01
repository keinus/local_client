/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EMBED_DIM, MAX_TOKENS, QUERY_PREFIX, embedDocument, embedQuery, tokenize, truncateTokens } = require('../src/embedder');
const { ensureKbSeed, replaceDocChunksBySource, getDocHits } = require('../src/ragRetrievers');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  const v1 = embedDocument('hello world');
  const v2 = embedQuery('hello world');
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
  replaceDocChunksBySource(dataRoot, 'default', 'doc://a', [
    { source_uri: 'doc://a', title: 'A', text: 'provider token path is data secrets', vector: embedDocument('provider token path is data secrets') }
  ]);
  replaceDocChunksBySource(dataRoot, 'default', 'doc://b', [
    { source_uri: 'doc://b', title: 'B', text: 'unrelated weather message', vector: embedDocument('unrelated weather message') }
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
