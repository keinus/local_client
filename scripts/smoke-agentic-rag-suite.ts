/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const suites = [
  'agentic-rag-evidence', 'agentic-rag-report', 'agentic-rag', 'agentic-rag-parity', 'agentic-rag-pagination',
  'agentic-long-form', 'agentic-long-form-stream-idle', 'agentic-work-ledger', 'agentic-tool-registry',
  'agentic-context-budget', 'agentic-context-compression', 'mcp-rag', 'wiki-rag-worker', 'embedding-host-rpc',
  'search-benchmark', 'search-deadline', 'rag-retrieval-quality', 'rag-context-window',
  'wiki-search-hydration', 'rag-eval-metrics', 'rag-quality-gates', 'rag-ranking-fixture',
  'knowledge-document-parser', 'knowledge-fidelity', 'knowledge-review-verification',
  'agentic-tool-validation', 'agentic-private-parity', 'agentic-docs'
];
const output = path.resolve('output/agentic-rag-review/regression');
fs.mkdirSync(output, { recursive: true });
const results = [];
for (const name of suites) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [path.join(__dirname, 'run-electron-node.js'), path.join(__dirname, `smoke-${name}.js`)],
    { encoding: 'utf8', windowsHide: true, timeout: 240000, maxBuffer: 8 * 1024 * 1024 });
  fs.writeFileSync(path.join(output, `${name}.log`), `${result.stdout || ''}\n${result.stderr || ''}`);
  const record = { name, passed: result.status === 0, exitCode: result.status, elapsedMs: Date.now() - started, error: result.error?.message || '' };
  results.push(record);
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(record));
}
if (results.some(result => !result.passed)) { console.error('SMOKE FAIL: agentic RAG regression suite'); process.exitCode = 1; }
