/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ingestText } = require('../src/docIngest');
const { getDocHits } = require('../src/ragRetrievers');
const { embedQuery } = require('../src/embedder');
const { queryDenseDocHits, querySparseDocHits, hasDocSqliteSupport, hasLanceSupport } = require('../src/docKbStore');
const { offlineRagConfig } = require('./testRagConfig');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function readJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const rows = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return Array.isArray(rows) ? rows : [];
}

function rerunUnderElectronIfNeeded() {
  if (process.versions?.electron) return;
  const electronBin = path.join(__dirname, '..', 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron');
  const out = spawnSync(electronBin, [__filename, '--electron-smoke'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1'
    },
    stdio: 'inherit'
  });
  process.exit(out.status == null ? 1 : out.status);
}

function buildLongSection() {
  const early = 'alphaterm provider secret anchor';
  const late = 'omegaterm retrieval expansion anchor';
  const filler = 'Dense hybrid retrieval keeps semantic context while preserving exact keyword evidence for local operators.';
  const blocks = [];
  for (let i = 0; i < 12; i += 1) {
    blocks.push(`${early} ${filler} block ${i}. ${filler} ${filler}`);
  }
  for (let i = 0; i < 10; i += 1) {
    blocks.push(`${late} ${filler} segment ${i}. ${filler} ${filler}`);
  }
  return blocks.join('\n\n');
}

async function main() {
  rerunUnderElectronIfNeeded();
  const ragConfig = offlineRagConfig();
  assert(hasLanceSupport(), 'lancedb support missing');
  assert(hasDocSqliteSupport(), 'sqlite sparse backend missing in Electron runtime');
  const storeMode = 'lancedb_required';

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-doc-hybrid-'));
  const text = [
    '# Retrieval Notes',
    '## Provider Secrets',
    buildLongSection(),
    '',
    '```js',
    "const mode = 'Dense + SQLite FTS5';",
    '```',
    '',
    '- title weighted sparse retrieval',
    '- parent context expansion',
    '',
    '| key | value |',
    '| --- | --- |',
    '| store | lancedb + sqlite |'
  ].join('\n');

  const kbId = 'default';
  const sourceUri = 'paste://hybrid-smoke';
  const ingest = await ingestText({
    dataRoot,
    kbId,
    sourceUri,
    title: 'Retrieval Notes',
    text,
    docStoreMode: storeMode,
    tags: ['hybrid', 'smoke'],
    ragConfig
  });

  assert(ingest.chunks > 1, `expected multiple child chunks, got ${ingest.chunks}`);
  assert(ingest.parent_chunks >= 1, `expected parent chunks, got ${ingest.parent_chunks}`);
  assert(ingest.dense_store === 'lancedb', `expected dense_store=lancedb got ${ingest.dense_store}`);
  assert(ingest.sparse_store === 'sqlite', `expected sparse_store=sqlite got ${ingest.sparse_store}`);

  const kbDir = path.join(dataRoot, 'doc_kb', kbId);
  const childRows = readJsonArray(path.join(kbDir, 'chunks.json'));
  const parentRows = readJsonArray(path.join(kbDir, 'parents.json'));

  assert(childRows.length === ingest.chunks, `child row count mismatch ${childRows.length}`);
  assert(parentRows.length === ingest.parent_chunks, `parent row count mismatch ${parentRows.length}`);
  assert(childRows.every((row) => row.chunk_id && row.parent_id && row.section_path), 'missing child metadata');
  assert(childRows.every((row) => row.raw_body_text && row.retrieval_text), 'missing raw/retrieval text fields');
  assert(childRows.every((row) => row.embedding_model_id && row.contextualization_model_id), 'missing retrieval metadata');
  assert(
    childRows.some((row) => row.prev_chunk_id || row.next_chunk_id),
    'expected prev/next links for at least one child chunk'
  );
  assert(
    childRows.every((row) => typeof row.start_offset === 'number' && typeof row.end_offset === 'number'),
    'offset metadata missing'
  );
  assert(parentRows.every((row) => row.parent_id && row.section_path && row.contextual_text), 'missing parent metadata');

  const denseQuery = await embedQuery('alphaterm provider secret', { ragConfig });
  const dense = await queryDenseDocHits(dataRoot, kbId, denseQuery.vector, 5, { mode: storeMode });
  assert(Array.isArray(dense) && dense.length > 0, 'dense query returned no rows');

  const sparse = querySparseDocHits(dataRoot, kbId, 'alphaterm', 5, { mode: storeMode });
  assert(Array.isArray(sparse) && sparse.length > 0, 'sparse query returned no rows');
  assert(String(sparse[0].excerpt || '').includes('['), 'fts snippet should highlight match');

  const hits = await getDocHits(dataRoot, kbId, 'alphaterm', 3, { mode: storeMode, requireHybrid: true, ragConfig });
  assert(Array.isArray(hits) && hits.length > 0, 'hybrid retrieval returned no hits');
  assert(String(hits[0].section_path || '').includes('Provider Secrets'), 'section path missing in hit');
  assert(String(hits[0].matched_child_excerpt || '').includes('alphaterm'), 'matched child excerpt should retain the match');
  assert(!String(hits[0].text || '').includes('omegaterm'), 'matched-child packing should not include unrelated late parent text');
  assert(Array.isArray(hits[0].matched_chunk_ids) && hits[0].matched_chunk_ids.length > 0, 'matched chunks missing');
  assert(Array.isArray(hits[0].context_chunk_ids) && hits[0].context_chunk_ids.length > 0, 'context chunk ids missing');
  assert(hits[0].sparse_backend === 'sqlite', `expected sparse_backend=sqlite got ${hits[0].sparse_backend}`);
  assert(hits[0].degraded_mode === false, 'hybrid retrieval should not be degraded');

  const jsonOnlyKbId = 'json-only';
  const jsonOnly = await ingestText({
    dataRoot,
    kbId: jsonOnlyKbId,
    sourceUri: 'paste://json-only-smoke',
    title: 'JSON Only Notes',
    text,
    docStoreMode: 'json_only',
    ragConfig
  });
  assert(jsonOnly.dense_store === 'json', `expected json_only dense_store=json got ${jsonOnly.dense_store}`);
  assert(jsonOnly.sparse_store === 'json', `expected json_only sparse_store=json got ${jsonOnly.sparse_store}`);
  const jsonOnlySparse = querySparseDocHits(dataRoot, jsonOnlyKbId, 'alphaterm', 5, { mode: 'json_only' });
  assert(jsonOnlySparse === null, 'json_only sparse query should bypass sqlite');
  const jsonOnlyHits = await getDocHits(dataRoot, jsonOnlyKbId, 'alphaterm', 2, { mode: 'json_only', ragConfig });
  assert(Array.isArray(jsonOnlyHits) && jsonOnlyHits.length > 0, 'json_only fallback retrieval returned no hits');
  assert(jsonOnlyHits[0].degraded_mode === true, 'json_only retrieval should be marked degraded');

  console.log(
    JSON.stringify({
      ok: true,
      chunks: ingest.chunks,
      parent_chunks: ingest.parent_chunks,
      dense_hits: dense.length,
      sparse_hits: Array.isArray(sparse) ? sparse.length : 0,
      hybrid_hits: hits.length,
      json_only_hits: jsonOnlyHits.length
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
