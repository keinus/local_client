/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ingestFile } = require('../src/docIngest');
const { ensureKbSeed } = require('../src/ragRetrievers');
const { listDocSources } = require('../src/knowledgeManager');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readDocRows(dataRoot, kbId) {
  const file = path.join(dataRoot, 'doc_kb', kbId, 'chunks.json');
  if (!fs.existsSync(file)) return [];
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(rows) ? rows : [];
}

function readParentRows(dataRoot, kbId) {
  const file = path.join(dataRoot, 'doc_kb', kbId, 'parents.json');
  if (!fs.existsSync(file)) return [];
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(rows) ? rows : [];
}

async function main() {
  const ragConfig = offlineRagConfig();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-doc-reindex-'));
  const kbId = 'default';
  ensureKbSeed(dataRoot, kbId, 'default');

  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rag-doc-repo-')), 'a.md');
  fs.writeFileSync(file, 'line1\nline2\nline3\n', 'utf8');

  const first = await ingestFile({ dataRoot, kbId, filePath: file, title: 't1', ragConfig });
  const rows1 = readDocRows(dataRoot, kbId);
  const parents1 = readParentRows(dataRoot, kbId);
  assert(rows1.length === first.chunks, `rows1 expected ${first.chunks} got ${rows1.length}`);
  assert(parents1.length === first.parent_chunks, `parents1 expected ${first.parent_chunks} got ${parents1.length}`);

  fs.writeFileSync(file, 'changed1\nchanged2\nchanged3\nchanged4\n', 'utf8');
  const second = await ingestFile({ dataRoot, kbId, filePath: file, title: 't2', ragConfig });
  const rows2 = readDocRows(dataRoot, kbId);
  const parents2 = readParentRows(dataRoot, kbId);
  assert(rows2.length === second.chunks, `rows2 expected ${second.chunks} got ${rows2.length}`);
  assert(parents2.length === second.parent_chunks, `parents2 expected ${second.parent_chunks} got ${parents2.length}`);
  assert(rows2.every((r) => r.source_uri === file), 'all rows should keep same source_uri');
  assert(!rows2.some((r) => String(r.text || '').includes('line1')), 'old content should be replaced');
  assert(!parents2.some((r) => String(r.body_text || '').includes('line1')), 'old parent content should be replaced');

  const freshList = listDocSources(dataRoot, kbId, { ragConfig });
  assert(freshList[0].reindex_required === false, 'matching rag config should not require reindex');
  const staleList = listDocSources(dataRoot, kbId, {
    ragConfig: {
      ...ragConfig,
      embeddingProvider: 'openai_compatible',
      embeddingModel: 'text-embedding-3-small',
      embeddingVersion: '1'
    }
  });
  assert(staleList[0].reindex_required === true, 'changed embedding config should require doc reindex');

  console.log(
    JSON.stringify({
      ok: true,
      first: first.chunks,
      second: second.chunks,
      first_parent_chunks: first.parent_chunks,
      second_parent_chunks: second.parent_chunks,
      doc_reindex_required_after_change: staleList[0].reindex_required
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
