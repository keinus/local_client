/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { indexRepo } = require('../src/codeIndexer');
const { getCodeHits } = require('../src/ragRetrievers');
const { rerankCandidates } = require('../src/reranker');
const { offlineRagConfig } = require('./testRagConfig');
const { buildBenchmarkFixture } = require('./fixtures/rag-benchmark');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function verifyRerankerBehavior() {
  const query = 'provider token file location';
  const candidates = [
    {
      source_uri: 'doc://trap',
      text: 'provider cache checksum location is /tmp/provider-cache-checksum.txt',
      retrieval_text: 'provider cache checksum location is /tmp/provider-cache-checksum.txt',
      score: 0.042,
      dense_rank: 1,
      sparse_rank: 4
    },
    {
      source_uri: 'doc://answer',
      text: 'provider token file is stored in data/secrets/provider-token.json',
      retrieval_text: 'provider token file is stored in data/secrets/provider-token.json',
      score: 0.038,
      dense_rank: 4,
      sparse_rank: 1
    }
  ];

  const disabled = await rerankCandidates({
    query,
    candidates,
    ragConfig: offlineRagConfig({ rerankerEnabled: false })
  });
  const enabled = await rerankCandidates({
    query,
    candidates,
    ragConfig: offlineRagConfig({ rerankerEnabled: true })
  });

  assert(disabled[0].source_uri === 'doc://trap', 'disabled reranker should preserve base ordering');
  assert(enabled[0].source_uri === 'doc://answer', 'enabled reranker should promote the better lexical/semantic match');
}

async function verifyExpansionBehavior() {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-controls-'));
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-controls-repo-'));
  const fixture = buildBenchmarkFixture();
  for (const file of fixture.repo_files) {
    const filePath = path.join(repoRoot, file.path);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, file.content, 'utf8');
  }
  await indexRepo({ dataRoot, codeKbId: 'default', repoRoot, ragConfig: offlineRagConfig() });

  const withoutExpansion = await getCodeHits(dataRoot, 'default', '토큰 읽는 함수', 5, {
    ragConfig: offlineRagConfig({ queryExpansionMode: 'off' })
  });
  const withExpansion = await getCodeHits(dataRoot, 'default', '토큰 읽는 함수', 5, {
    ragConfig: offlineRagConfig({ queryExpansionMode: 'selective' })
  });

  assert(withoutExpansion.length === 0, 'expansion-off should not recover the bilingual code query');
  assert(withExpansion.length > 0, 'selective expansion should recover the bilingual code query');
  assert(path.basename(withExpansion[0].path) === 'auth.js', 'selective expansion should rank auth.js first');
}

async function main() {
  await verifyRerankerBehavior();
  await verifyExpansionBehavior();
  console.log(JSON.stringify({ ok: true }));
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
