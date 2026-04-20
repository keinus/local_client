/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { indexRepo } = require('../src/codeIndexer');
const { getCodeHits } = require('../src/ragRetrievers');
const { hasSqliteSupport } = require('../src/codeKbStore');
const { offlineRagConfig } = require('./testRagConfig');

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

async function main() {
  rerunUnderElectronIfNeeded();
  const ragConfig = offlineRagConfig();
  assert(hasSqliteSupport(), 'code sqlite sparse backend missing in Electron runtime');

  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-code-hybrid-'));
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-code-hybrid-repo-'));

  fs.writeFileSync(
    path.join(repoRoot, 'auth.js'),
    [
      'export function loadToken() {',
      '  return process.env.PROVIDER_TOKEN || "";',
      '}',
      '',
      'export function loadCredentialVault() {',
      '  return readSecretStore();',
      '}'
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(repoRoot, 'auth-cache.js'),
    [
      'export function cacheProviderToken() {',
      '  return "/tmp/provider-cache";',
      '}'
    ].join('\n'),
    'utf8'
  );

  const indexed = await indexRepo({ dataRoot, codeKbId: 'default', repoRoot, ragConfig });
  assert(indexed.files >= 2, `expected indexed files >= 2 got ${indexed.files}`);
  assert(indexed.sqlite_index === true, 'expected sqlite index to be enabled');

  const symbolHits = await getCodeHits(dataRoot, 'default', 'loadToken function', 3, { requireHybrid: true, ragConfig });
  assert(Array.isArray(symbolHits) && symbolHits.length > 0, 'code hybrid retrieval returned no hits');
  assert(path.basename(symbolHits[0].path) === 'auth.js', `expected auth.js top hit got ${symbolHits[0].path}`);
  assert(symbolHits[0].sparse_backend === 'sqlite', `expected sparse_backend=sqlite got ${symbolHits[0].sparse_backend}`);
  assert(symbolHits[0].degraded_mode === false, 'code hybrid retrieval should not be degraded');
  assert(symbolHits[0].dense_rank != null, 'expected fused dense rank on top symbol hit');
  assert(symbolHits[0].sparse_rank != null, 'expected fused sparse rank on top symbol hit');
  assert(
    new Set(symbolHits.map((hit) => `${hit.path}:${hit.start_line}-${hit.end_line}`)).size === symbolHits.length,
    'code hybrid retrieval should not duplicate identical chunks'
  );

  const pathHits = await getCodeHits(dataRoot, 'default', 'auth-cache.js', 3, { requireHybrid: true, ragConfig });
  assert(Array.isArray(pathHits) && pathHits.length > 0, 'code path retrieval returned no hits');
  assert(path.basename(pathHits[0].path) === 'auth-cache.js', `expected auth-cache.js top hit got ${pathHits[0].path}`);
  assert(Array.isArray(pathHits[0].matched_path_tokens), 'expected matched_path_tokens metadata');
  assert(pathHits[0].dense_rank != null, 'expected fused dense rank on top path hit');
  assert(pathHits[0].sparse_rank != null, 'expected fused sparse rank on top path hit');
  assert(
    new Set(pathHits.map((hit) => `${hit.path}:${hit.start_line}-${hit.end_line}`)).size === pathHits.length,
    'code path retrieval should not duplicate identical chunks'
  );

  console.log(
    JSON.stringify({
      ok: true,
      files: indexed.files,
      symbol_top: path.basename(symbolHits[0].path),
      path_top: path.basename(pathHits[0].path)
    })
  );
}

main().catch((err) => {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
});
