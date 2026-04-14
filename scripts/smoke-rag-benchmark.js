/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ingestText } = require('../src/docIngest');
const { indexRepo } = require('../src/codeIndexer');
const { getDocHits, getCodeHits } = require('../src/ragRetrievers');
const { runRetrievalBenchmark } = require('../src/benchmarkHarness');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-bench-'));
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-bench-repo-'));

  await ingestText({
    dataRoot,
    kbId: 'default',
    sourceUri: 'doc://api',
    title: 'API Guide',
    text: '# Auth\n\nProvider token is stored in the data secrets directory.\n\n## Retry\n\nUse exponential backoff for retries.',
    docStoreMode: 'json_only'
  });
  await ingestText({
    dataRoot,
    kbId: 'default',
    sourceUri: 'doc://arch',
    title: 'Architecture',
    text: '# Overview\n\nThe repository has document ingestion, code indexing, and a provider gateway.',
    docStoreMode: 'json_only'
  });

  fs.writeFileSync(
    path.join(repoRoot, 'auth.js'),
    "export function loadToken(){ return process.env.PROVIDER_TOKEN || ''; }\n",
    'utf8'
  );
  fs.writeFileSync(
    path.join(repoRoot, 'retry.py'),
    'def retry_with_backoff():\n    return "backoff"\n',
    'utf8'
  );
  await indexRepo({ dataRoot, codeKbId: 'default', repoRoot });

  const docCases = [
    {
      id: 'doc-factual',
      bucket: 'doc factual lookup',
      scope: 'local',
      query: 'where is provider token stored',
      expected_ids: ['doc://api'],
      key_field: 'source_uri',
      kind: 'doc'
    },
    {
      id: 'doc-global',
      bucket: 'global/theme',
      scope: 'global',
      query: 'overall architecture of the repository',
      expected_ids: ['doc://arch'],
      key_field: 'source_uri',
      kind: 'doc'
    }
  ];

  const codeCases = [
    {
      id: 'code-symbol',
      bucket: 'code symbol lookup',
      scope: 'local',
      query: 'loadToken function',
      expected_ids: ['auth.js:1'],
      key_field: 'key',
      kind: 'code'
    },
    {
      id: 'code-structure',
      bucket: 'code change/structure',
      scope: 'local',
      query: 'retry backoff helper',
      expected_ids: ['retry.py:1'],
      key_field: 'key',
      kind: 'code'
    }
  ];

  const docBenchmark = await runRetrievalBenchmark(docCases, async (benchmarkCase) => {
    return getDocHits(dataRoot, 'default', benchmarkCase.query, 5, { mode: 'json_only' });
  });

  const codeBenchmark = await runRetrievalBenchmark(codeCases, async (benchmarkCase) => {
    const hits = await getCodeHits(dataRoot, 'default', benchmarkCase.query, 5);
    return hits.map((hit) => ({ ...hit, key: `${path.basename(hit.path)}:${hit.start_line}` }));
  });

  assert(docBenchmark.overall.recall_at_20 >= 1, 'doc benchmark recall should be 1.0');
  assert(codeBenchmark.overall.pass_at_10 >= 1, 'code benchmark pass should be 1.0');

  console.log(
    JSON.stringify({
      ok: true,
      doc_overall: docBenchmark.overall,
      code_overall: codeBenchmark.overall,
      doc_scope: docBenchmark.by_scope,
      code_scope: codeBenchmark.by_scope
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
