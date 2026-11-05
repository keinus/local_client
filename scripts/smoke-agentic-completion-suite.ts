/* Run the complete deterministic completion, evidence and continuation gates. */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const destination = path.resolve(process.env.COMPLETION_SMOKE_OUT || path.join(root, 'output/completion-smoke'));
const suites = ['completion-evidence', 'completion-review', 'completion-display', 'review-progress', 'completion-integrity', 'completion-context', 'completion-scope',
  'verification-plan', 'execution-evidence', 'review-paging', 'document-baseline', 'document-review', 'document-continuation',
  'document-organization', 'document-generality', 'task-context', 'artifact-completion', 'runtime-loop', 'tool-validation', 'cancel'];
fs.mkdirSync(destination, { recursive: true });
const results = [];
for (const name of suites) {
  const started = Date.now();
  const output = spawnSync(process.execPath, [path.join(__dirname, 'run-electron-node.js'), path.join(__dirname, `smoke-agentic-${name}.js`)],
    { cwd: root, env: process.env, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  fs.writeFileSync(path.join(destination, `${name}.log`), (output.stdout || '') + (output.stderr || ''));
  const result = { name, passed: output.status === 0, exitCode: output.status, elapsedMs: Date.now() - started, error: output.error?.message || '' };
  results.push(result);
  fs.writeFileSync(path.join(destination, 'summary.json'), JSON.stringify({ passed: results.every(row => row.passed), planned: suites.length, results }, null, 2));
  console.log(`${result.passed ? 'PASS' : 'SMOKE FAIL'}: ${name} (${result.elapsedMs}ms)`);
  if (!result.passed) console.error((output.stderr || output.stdout || result.error).slice(-6000));
}
if (results.some(row => !row.passed)) process.exitCode = 1;
