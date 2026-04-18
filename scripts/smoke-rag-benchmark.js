/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ingestText } = require('../src/docIngest');
const { indexRepo } = require('../src/codeIndexer');
const { getDocHits, getCodeHits } = require('../src/ragRetrievers');
const { runRetrievalBenchmark } = require('../src/benchmarkHarness');
const { offlineRagConfig } = require('./testRagConfig');
const { buildBenchmarkFixture } = require('./fixtures/rag-benchmark');

const FIXTURE_DIR = path.join(__dirname, 'fixtures', 'rag-benchmark');
const BASELINE_PATH = path.join(FIXTURE_DIR, 'baseline.json');
const LATEST_RESULT_PATH = path.join(FIXTURE_DIR, 'latest-result.json');

function assert(cond, message) {
  if (!cond) throw new Error(message);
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

function loadBenchmarkBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) {
    throw new Error(`benchmark_baseline_missing:${BASELINE_PATH}`);
  }
  const parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('benchmark_baseline_invalid');
  }
  return parsed;
}

function assertBucketThresholds(kind, measured, thresholds) {
  for (const [bucket, metrics] of Object.entries(thresholds || {})) {
    const actual = measured?.[bucket];
    assert(actual, `missing ${kind} benchmark bucket ${bucket}`);
    for (const [metric, minValue] of Object.entries(metrics || {})) {
      assert(Number(actual?.[metric] || 0) >= Number(minValue || 0), `${kind} bucket ${bucket} expected ${metric} >= ${minValue}`);
    }
  }
}

function writeLatestBenchmarkResult(result) {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  fs.writeFileSync(LATEST_RESULT_PATH, JSON.stringify(result, null, 2), 'utf8');
}

async function main() {
  rerunUnderElectronIfNeeded();
  const ragConfig = offlineRagConfig();
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-bench-'));
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-bench-repo-'));
  const fixture = buildBenchmarkFixture();
  const baseline = loadBenchmarkBaseline();
  const docStoreMode = 'lancedb_required';

  for (const doc of fixture.docs) {
    await ingestText({
      dataRoot,
      kbId: 'default',
      sourceUri: doc.source_uri,
      title: doc.title,
      text: doc.text,
      docStoreMode,
      ragConfig
    });
  }

  for (const file of fixture.repo_files) {
    const filePath = path.join(repoRoot, file.path);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, file.content, 'utf8');
  }
  await indexRepo({ dataRoot, codeKbId: 'default', repoRoot, ragConfig });

  const docBenchmark = await runRetrievalBenchmark(fixture.doc_cases, async (benchmarkCase) => {
    return getDocHits(dataRoot, 'default', benchmarkCase.query, 5, {
      mode: docStoreMode,
      requireHybrid: true,
      ragConfig
    });
  });

  const codeBenchmark = await runRetrievalBenchmark(fixture.code_cases, async (benchmarkCase) => {
    const hits = await getCodeHits(dataRoot, 'default', benchmarkCase.query, 5, {
      requireHybrid: true,
      ragConfig
    });
    return hits.map((hit) => ({ ...hit, key: `${path.basename(hit.path)}:${hit.start_line}` }));
  });

  assertBucketThresholds('doc', docBenchmark.by_bucket, baseline.doc?.by_bucket || {});
  assertBucketThresholds('code', codeBenchmark.by_bucket, baseline.code?.by_bucket || {});

  const latestResult = {
    generated_at: new Date().toISOString(),
    runtime: {
      electron: Boolean(process.versions?.electron),
      node: process.version,
      electron_version: process.versions?.electron || ''
    },
    retrieval_mode: 'hybrid_required',
    doc_overall: docBenchmark.overall,
    code_overall: codeBenchmark.overall,
    doc_by_bucket: docBenchmark.by_bucket,
    code_by_bucket: codeBenchmark.by_bucket,
    doc_cases: docBenchmark.cases,
    code_cases: codeBenchmark.cases
  };
  writeLatestBenchmarkResult(latestResult);

  console.log(
    JSON.stringify({
      ok: true,
      doc_overall: docBenchmark.overall,
      code_overall: codeBenchmark.overall,
      doc_by_bucket: docBenchmark.by_bucket,
      code_by_bucket: codeBenchmark.by_bucket,
      doc_cases: docBenchmark.cases.map((row) => ({
        id: row.id,
        top_hit_id: row.top_hit_id,
        first_relevant_rank: row.first_relevant_rank
      })),
      code_cases: codeBenchmark.cases.map((row) => ({
        id: row.id,
        top_hit_id: row.top_hit_id,
        first_relevant_rank: row.first_relevant_rank
      })),
      baseline_path: BASELINE_PATH,
      latest_result_path: LATEST_RESULT_PATH
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
