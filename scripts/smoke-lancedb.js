/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ingestText } = require('../src/docIngest');
const { getDocHits } = require('../src/ragRetrievers');
const { hasLanceSupport } = require('../src/docKbStore');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  const ragConfig = offlineRagConfig();
  assert(hasLanceSupport(), 'lancedb support missing');
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-lancedb-'));
  const kbId = 'default';
  const ingest = await ingestText({
    dataRoot,
    kbId,
    title: 'lancedb-smoke',
    text: 'provider key and token are stored in data secrets path',
    docStoreMode: 'lancedb_required',
    ragConfig
  });
  assert(ingest.doc_store === 'lancedb', `expected lancedb store, got ${ingest.doc_store}`);

  const lanceDir = path.join(dataRoot, 'doc_kb', kbId, 'lancedb');
  assert(fs.existsSync(lanceDir), 'lancedb directory missing');
  assert(fs.readdirSync(lanceDir).length > 0, 'lancedb directory is empty');

  const hits = await getDocHits(dataRoot, kbId, 'provider token path', 3, { mode: 'lancedb_required', ragConfig });
  assert(Array.isArray(hits) && hits.length > 0, 'lancedb retrieval returned no hits');
  console.log(JSON.stringify({ ok: true, doc_store: ingest.doc_store, hits: hits.length, lanceDir }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
