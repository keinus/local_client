/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureKbSeed, appendDocChunk, resetDocChunks, resetCodeChunks, listKbStats } = require('../src/ragRetrievers');
const { indexRepo } = require('../src/codeIndexer');
const { openDb, initCodeKbDb, clearAllCodeData } = require('../src/codeKbStore');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readChunksCount(dataRoot, codeKbId) {
  const file = path.join(dataRoot, 'code_kb', codeKbId, 'chunks.json');
  if (!fs.existsSync(file)) return 0;
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(rows) ? rows.length : 0;
}

async function main() {
  const ragConfig = offlineRagConfig();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-kb-'));
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-kb-repo-'));
  const kbId = 'default';
  const codeKbId = 'default';

  ensureKbSeed(dataRoot, kbId, codeKbId);

  appendDocChunk(dataRoot, kbId, { source_uri: 'paste://1', title: 'a', text: 'doc one' });
  appendDocChunk(dataRoot, kbId, { source_uri: 'paste://2', title: 'b', text: 'doc two' });
  let stats = listKbStats(dataRoot);
  const docBefore = stats.doc.find((r) => r.kb_id === kbId)?.chunks || 0;
  assert(docBefore === 2, `doc before reset expected 2 got ${docBefore}`);

  resetDocChunks(dataRoot, kbId);
  stats = listKbStats(dataRoot);
  const docAfter = stats.doc.find((r) => r.kb_id === kbId)?.chunks || 0;
  assert(docAfter === 0, `doc after reset expected 0 got ${docAfter}`);

  fs.writeFileSync(path.join(repoRoot, 'a.js'), 'const a = 1;\nfunction x(){return a;}\n', 'utf8');
  fs.writeFileSync(path.join(repoRoot, 'b.py'), 'def b():\n  return 1\n', 'utf8');

  const first = await indexRepo({ dataRoot, codeKbId, repoRoot, fullReindex: true, ragConfig });
  const codeBefore = readChunksCount(dataRoot, codeKbId);
  assert(codeBefore > 0, 'code before reset should be > 0');

  resetCodeChunks(dataRoot, codeKbId);
  const db = openDb(dataRoot, codeKbId);
  if (db) {
    try {
      initCodeKbDb(db);
      clearAllCodeData(db);
    } finally {
      db.close();
    }
  }
  const codeAfterReset = readChunksCount(dataRoot, codeKbId);
  assert(codeAfterReset === 0, `code after reset expected 0 got ${codeAfterReset}`);

  const second = await indexRepo({ dataRoot, codeKbId, repoRoot, ragConfig });
  const codeAfterReindex = readChunksCount(dataRoot, codeKbId);
  assert(codeAfterReindex === codeBefore, `code after reindex expected ${codeBefore} got ${codeAfterReindex}`);

  console.log(
    JSON.stringify({
      ok: true,
      sqlite_index: Boolean(first.sqlite_index),
      doc_before: docBefore,
      doc_after_reset: docAfter,
      code_before: codeBefore,
      code_after_reset: codeAfterReset,
      code_after_reindex: codeAfterReindex,
      first_index_stats: first,
      second_index_stats: second
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
