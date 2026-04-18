/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ingestText } = require('../src/docIngest');
const { ensureKbSeed } = require('../src/ragRetrievers');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readDocChunks(dataRoot, kbId) {
  const file = path.join(dataRoot, 'doc_kb', kbId, 'chunks.json');
  if (!fs.existsSync(file)) return [];
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(rows) ? rows : [];
}

function readDocParents(dataRoot, kbId) {
  const file = path.join(dataRoot, 'doc_kb', kbId, 'parents.json');
  if (!fs.existsSync(file)) return [];
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(rows) ? rows : [];
}

async function main() {
  const ragConfig = offlineRagConfig();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-doc-'));
  const kbId = 'default';
  ensureKbSeed(dataRoot, kbId, 'default');

  const longText = 'x'.repeat(6000);
  let checks = 0;
  let canceled = false;
  try {
    await ingestText({
      dataRoot,
      kbId,
      title: 'atomic-cancel',
      text: longText,
      ragConfig,
      shouldCancel: () => {
        checks += 1;
        return checks > 2;
      }
    });
  } catch (err) {
    if (err && err.message === 'job_canceled') canceled = true;
  }
  assert(canceled, 'expected job_canceled');
  const afterCancel = readDocChunks(dataRoot, kbId);
  const afterCancelParents = readDocParents(dataRoot, kbId);
  assert(afterCancel.length === 0, `expected 0 chunks after cancel got ${afterCancel.length}`);
  assert(afterCancelParents.length === 0, `expected 0 parents after cancel got ${afterCancelParents.length}`);

  const ok = await ingestText({
    dataRoot,
    kbId,
    title: 'atomic-success',
    text: longText,
    ragConfig
  });
  const afterSuccess = readDocChunks(dataRoot, kbId);
  const afterSuccessParents = readDocParents(dataRoot, kbId);
  assert(ok.chunks > 0, 'expected chunks > 0');
  assert(ok.parent_chunks > 0, 'expected parent_chunks > 0');
  assert(afterSuccess.length === ok.chunks, `expected ${ok.chunks} chunks got ${afterSuccess.length}`);
  assert(
    afterSuccessParents.length === ok.parent_chunks,
    `expected ${ok.parent_chunks} parents got ${afterSuccessParents.length}`
  );

  console.log(JSON.stringify({ ok: true, chunks: ok.chunks, parent_chunks: ok.parent_chunks }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
