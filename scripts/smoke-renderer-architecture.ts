/* eslint-disable no-console */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { unresolvedRendererIdentifiers } = require('./renderer-architecture');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function main() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'renderer-architecture-'));
  try {
    const rendererDir = path.join(fixtureRoot, 'renderer');
    fs.mkdirSync(rendererDir, { recursive: true });
    fs.writeFileSync(path.join(rendererDir, 'app.ts'), [
      "const row = { label: 'ready' };",
      'function run() {',
      '  console.log(window.location.href, row.label);',
      '  missingRendererName();',
      '}',
      'run();',
      ''
    ].join('\n'), 'utf8');

    const issues = unresolvedRendererIdentifiers(fixtureRoot);
    assert(issues.length === 1, `expected 1 unresolved identifier, got ${JSON.stringify(issues)}`);
    assert(issues[0].relativePath === 'renderer/app.ts', 'unresolved identifier path mismatch');
    assert(issues[0].line === 4, `unresolved identifier line mismatch: ${issues[0].line}`);
    assert(issues[0].column === 3, `unresolved identifier column mismatch: ${issues[0].column}`);
    assert(issues[0].name === 'missingRendererName', `unresolved identifier name mismatch: ${issues[0].name}`);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }

  const repoRoot = path.resolve(__dirname, '..', '..');
  const realIssues = unresolvedRendererIdentifiers(repoRoot);
  assert(
    realIssues.length === 0,
    `unresolved renderer identifiers:\n${JSON.stringify(realIssues, null, 2)}`
  );
  console.log(JSON.stringify({ ok: true }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err?.message || err}`);
  process.exit(1);
}
