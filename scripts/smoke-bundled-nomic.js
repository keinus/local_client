/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { embedDocuments, embedQuery } = require('../src/embedder');
const { ingestText } = require('../src/docIngest');
const { ensureKbSeed, getDocHits } = require('../src/ragRetrievers');
const { defaultRagSettings } = require('../src/ragOptions');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  const ragConfig = {
    ...defaultRagSettings(),
    embeddingProvider: 'builtin_nomic',
    embeddingModel: 'nomic-ai/nomic-embed-text-v1.5',
    embeddingVersion: 'builtin-nomic-v1.5-uint8'
  };

  const docs = await embedDocuments(['hello world', 'error handling in provider server'], { ragConfig });
  const query = await embedQuery('provider error handling', { ragConfig });

  assert(docs.provider.effectiveProviderId === 'builtin_nomic', 'expected builtin_nomic provider');
  assert(docs.provider.modelId === ragConfig.embeddingModel, 'bundled nomic model mismatch');
  assert(Array.isArray(docs.vectors) && docs.vectors.length === 2, 'doc vector count mismatch');
  assert(docs.vectors.every((row) => Array.isArray(row) && row.length === 768), 'doc vector dims mismatch');
  assert(Array.isArray(query.vector) && query.vector.length === 768, 'query vector dims mismatch');

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-bundled-nomic-'));
  ensureKbSeed(dataRoot, 'default', 'default');
  await ingestText({
    dataRoot,
    kbId: 'default',
    sourceUri: 'doc://a',
    title: 'A',
    text: 'The provider server forwards chat requests and handles fallback paths.',
    docStoreMode: 'json_only',
    ragConfig
  });
  await ingestText({
    dataRoot,
    kbId: 'default',
    sourceUri: 'doc://b',
    title: 'B',
    text: 'Weather and travel notes for a different topic.',
    docStoreMode: 'json_only',
    ragConfig
  });

  const hits = await getDocHits(dataRoot, 'default', 'provider fallback path', 2, {
    mode: 'json_only',
    ragConfig
  });
  assert(hits.length > 0, 'bundled nomic doc hits missing');
  assert(hits[0].source_uri === 'doc://a', 'bundled nomic best hit mismatch');

  console.log(JSON.stringify({
    ok: true,
    provider: docs.provider.effectiveProviderId,
    model: docs.provider.modelId,
    hits: hits.length
  }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
