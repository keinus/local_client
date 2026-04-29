/* eslint-disable no-console */
const { spawnSync } = require('node:child_process');

const suites = [
  ['npm', ['run', 'smoke:provider:validate']],
  ['npm', ['run', 'smoke:paths']],
  ['npm', ['run', 'smoke:job-manager']],
  ['npm', ['run', 'smoke:bundled-nomic']],
  ['npm', ['run', 'smoke:embedder-doc']],
  ['npm', ['run', 'smoke:lancedb']],
  ['npm', ['run', 'smoke:ipc-contract']],
  ['npm', ['run', 'smoke:electron-security']],
  ['npm', ['run', 'smoke:history']],
  ['npm', ['run', 'smoke:config']],
  ['npm', ['run', 'smoke:logger']],
  ['npm', ['run', 'smoke:context']],
  ['npm', ['run', 'smoke:upstream-adapters']],
  ['npm', ['run', 'smoke:rag-benchmark']],
  ['npm', ['run', 'smoke:rag-fallbacks']],
  ['npm', ['run', 'smoke:rag-controls']],
  ['npm', ['run', 'smoke:knowledge-manage']],
  ['npm', ['run', 'smoke:knowledge-analysis']],
  ['npm', ['run', 'smoke:wiki-replacement-plan']],
  ['npm', ['run', 'smoke:wiki-store']],
  ['npm', ['run', 'smoke:wiki-assets']],
  ['npm', ['run', 'smoke:wiki-raw-ingest']],
  ['npm', ['run', 'smoke:wiki-materialize']],
  ['npm', ['run', 'smoke:wiki-query']],
  ['npm', ['run', 'smoke:wiki-lint']],
  ['npm', ['run', 'smoke:wiki-vector-sync']],
  ['npm', ['run', 'smoke:wiki-export']],
  ['npm', ['run', 'smoke:knowledge-wiki-ui']],
  ['npm', ['run', 'smoke:indexer']],
  ['npm', ['run', 'smoke:kb-reset']],
  ['npm', ['run', 'smoke:doc-atomic']],
  ['npm', ['run', 'smoke:worker-cancel']],
  ['npm', ['run', 'smoke:doc-reindex']],
  ['npm', ['run', 'smoke:doc-hybrid']],
  ['npm', ['run', 'smoke:bulk-query-use-cases']],
  ['npm', ['run', 'smoke:code-hybrid']],
  ['npm', ['run', 'smoke:doc-url-html']]
];

function runOne(cmd, args) {
  const out = spawnSync(cmd, args, {
    stdio: 'inherit',
    env: process.env
  });
  return out.status === 0;
}

function main() {
  for (const [cmd, args] of suites) {
    const ok = runOne(cmd, args);
    if (!ok) {
      console.error(`SMOKE FAIL: ${cmd} ${args.join(' ')}`);
      process.exit(1);
    }
  }
  console.log(JSON.stringify({ ok: true, suites: suites.length }));
}

main();
