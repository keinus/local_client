const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const runtimeRoot = process.env.AGENTIC_EVAL_RUNTIME_ROOT;
const { applyPatches } = require(runtimeRoot ? path.resolve(runtimeRoot, 'src/agentic/patchApply.js') : '../src/agentic/patchApply');

const cases = [
  { name: 'exact-context', source: 'first = 1;\nsecond = 1;\n', old: 'second = 1;', next: 'second = 2;', expected: 'first = 1;\nsecond = 2;\n' },
  { name: 'ambiguous-exact', source: 'first = 1;\nsecond = 1;\n', old: '= 1;', next: '= 2;', error: 'patch_ambiguous_match' },
  { name: 'ambiguous-indentation', source: '  return 1;\n    return 1;\n', old: 'return 1;\n', next: 'return 2;', error: 'patch_ambiguous_match' },
  { name: 'unique-indentation', source: '  function f() {\n    return 1;\n  }\n', old: 'function f() {\nreturn 1;\n}', next: 'function f() {\n  return 2;\n}', expected: 'function f() {\n  return 2;\n}\n' },
  { name: 'literal-whitespace', source: 'const label = "a  b";\n', old: 'const label = "a b";', next: 'const label = "c";', error: 'patch_old_string_not_found' },
  { name: 'literal-trailing-space', source: 'const text = `first\n  second\n`;\n', old: 'const text = `first\nsecond\n`;', next: 'const text = `other`;', error: 'patch_old_string_not_found' },
  { name: 'replace-all-growth', source: 'foo foo', old: 'foo', next: 'foobar', all: true, expected: 'foobar foobar' },
  { name: 'replace-all-identity', source: 'foo foo', old: 'foo', next: 'foo', all: true, expected: 'foo foo' },
  { name: 'replace-all-literal-dollar', source: 'foo foo', old: 'foo', next: "$& $$ $'", all: true, expected: "$& $$ $' $& $$ $'" },
  { name: 'replace-all-deletion', source: 'foo foo', old: 'foo', next: '', all: true, expected: ' ' },
  { name: 'replace-all-overlap', source: 'aaa', old: 'aa', next: 'x', all: true, expected: 'xa' },
  { name: 'numbered-context', source: 'const x = 1;\nconst y = 2;\n', old: '1|const x = 1;\n2|const y = 2;', next: 'const sum = 3;', expected: 'const sum = 3;\n' },
  { name: 'crlf-context', source: 'one\r\ntwo\r\nthree\r\n', old: 'one\ntwo', next: 'ONE\nTWO', expected: 'ONE\r\nTWO\r\nthree\r\n' },
  { name: 'exact-before-fuzzy', source: '  const x = 1;\nconst x = 1;\n', old: 'const x = 1;\n', next: 'const x = 2;\n', error: 'patch_ambiguous_match' },
  { name: 'missing-context', source: 'const x = 1;\n', old: 'const y = 1;', next: 'const y = 2;', error: 'patch_old_string_not_found' }
];

function runCase(row) {
  const action = () => applyPatches(row.source, { old_string: row.old, new_string: row.next, replace_all: row.all === true });
  if (row.error) assert.throws(action, new RegExp(row.error));
  else {
    const result = action();
    assert.equal(result.next, row.expected);
    if (row.all && row.name !== 'replace-all-overlap') assert.equal(result.replacements, 2);
  }
}

function main() {
  const selected = process.argv.indexOf('--case');
  if (selected >= 0) { runCase(cases[Number(process.argv[selected + 1])]); return; }
  // Isolate each scenario so a synchronous replacement loop cannot hang the suite.
  const results = cases.map((row, index) => {
    const child = spawnSync(process.execPath, [__filename, '--case', String(index)], { encoding: 'utf8', windowsHide: true, timeout: 2000 });
    return { name: row.name, passed: child.status === 0, ...(child.status !== 0 ? { error: child.error?.code || child.stderr.slice(0, 700) } : {}) };
  });
  const report = { suite: 'agentic-patch-quality', passed: results.filter(row => row.passed).length, total: results.length, results };
  if (process.env.AGENTIC_EVAL_REPORT) {
    const destination = path.resolve(process.env.AGENTIC_EVAL_REPORT);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, JSON.stringify(report, null, 2));
  }
  console.log(JSON.stringify(report));
  assert.equal(report.passed, report.total, 'patch quality regressions');
}
try { main(); } catch (error) { console.error('SMOKE FAIL:', error.message); process.exitCode = 1; }
