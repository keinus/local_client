/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { indexRepo } = require('../src/codeIndexer');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

async function run() {
  const ragConfig = offlineRagConfig();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-data-'));
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-repo-'));

  writeFile(path.join(repoRoot, 'a.js'), 'const x = 1;\nfunction a(){ return x; }\n');

  const r1 = await indexRepo({ dataRoot, codeKbId: 'default', repoRoot, ragConfig });
  assert(r1.files === 1, `r1 files expected 1 got ${r1.files}`);
  assert(r1.indexed_new === 1, `r1 indexed_new expected 1 got ${r1.indexed_new}`);
  assert(r1.indexed_changed === 0, `r1 indexed_changed expected 0 got ${r1.indexed_changed}`);
  assert(r1.deleted === 0, `r1 deleted expected 0 got ${r1.deleted}`);
  assert(r1.unchanged === 0, `r1 unchanged expected 0 got ${r1.unchanged}`);

  const r2 = await indexRepo({ dataRoot, codeKbId: 'default', repoRoot, ragConfig });
  assert(r2.files === 1, `r2 files expected 1 got ${r2.files}`);
  assert(r2.indexed_new === 0, `r2 indexed_new expected 0 got ${r2.indexed_new}`);
  assert(r2.indexed_changed === 0, `r2 indexed_changed expected 0 got ${r2.indexed_changed}`);
  assert(r2.deleted === 0, `r2 deleted expected 0 got ${r2.deleted}`);
  assert(r2.unchanged === 1, `r2 unchanged expected 1 got ${r2.unchanged}`);

  writeFile(path.join(repoRoot, 'a.js'), 'const x = 2;\nfunction a(){ return x; }\n');
  const r3 = await indexRepo({ dataRoot, codeKbId: 'default', repoRoot, ragConfig });
  assert(r3.indexed_new === 0, `r3 indexed_new expected 0 got ${r3.indexed_new}`);
  assert(r3.indexed_changed === 1, `r3 indexed_changed expected 1 got ${r3.indexed_changed}`);
  assert(r3.deleted === 0, `r3 deleted expected 0 got ${r3.deleted}`);
  assert(r3.unchanged === 0, `r3 unchanged expected 0 got ${r3.unchanged}`);

  writeFile(path.join(repoRoot, 'b.py'), 'def b():\n  return 1\n');
  const r4 = await indexRepo({ dataRoot, codeKbId: 'default', repoRoot, ragConfig });
  assert(r4.files === 2, `r4 files expected 2 got ${r4.files}`);
  assert(r4.indexed_new === 1, `r4 indexed_new expected 1 got ${r4.indexed_new}`);
  assert(r4.indexed_changed === 0, `r4 indexed_changed expected 0 got ${r4.indexed_changed}`);
  assert(r4.deleted === 0, `r4 deleted expected 0 got ${r4.deleted}`);
  assert(r4.unchanged === 1, `r4 unchanged expected 1 got ${r4.unchanged}`);

  fs.unlinkSync(path.join(repoRoot, 'a.js'));
  const r5 = await indexRepo({ dataRoot, codeKbId: 'default', repoRoot, ragConfig });
  assert(r5.files === 1, `r5 files expected 1 got ${r5.files}`);
  assert(r5.indexed_new === 0, `r5 indexed_new expected 0 got ${r5.indexed_new}`);
  assert(r5.indexed_changed === 0, `r5 indexed_changed expected 0 got ${r5.indexed_changed}`);
  assert(r5.deleted === 1, `r5 deleted expected 1 got ${r5.deleted}`);
  assert(r5.unchanged === 1, `r5 unchanged expected 1 got ${r5.unchanged}`);

  const r6 = await indexRepo({ dataRoot, codeKbId: 'default', repoRoot, fullReindex: true, ragConfig });
  assert(r6.files === 1, `r6 files expected 1 got ${r6.files}`);
  assert(r6.indexed_new === 1, `r6 indexed_new expected 1 got ${r6.indexed_new}`);
  assert(r6.indexed_changed === 0, `r6 indexed_changed expected 0 got ${r6.indexed_changed}`);
  assert(r6.deleted === 0, `r6 deleted expected 0 got ${r6.deleted}`);
  assert(r6.unchanged === 0, `r6 unchanged expected 0 got ${r6.unchanged}`);

  const chunksPath = path.join(dataRoot, 'code_kb', 'default', 'chunks.json');
  const chunks = JSON.parse(fs.readFileSync(chunksPath, 'utf8'));
  assert(Array.isArray(chunks) && chunks.length > 0, 'chunks.json should have rows');
  assert(chunks.every((row) => row.retrieval_text && row.vector), 'chunk retrieval metadata missing');

  console.log(
    JSON.stringify({
      ok: true,
      sqlite_index: Boolean(r1.sqlite_index),
      final_files: r6.files,
      final_chunks: r6.chunks
    })
  );
}

run().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
