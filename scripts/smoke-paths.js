/* eslint-disable no-console */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { resolveDataRoot, ensureDataLayout, assertInstallDirWritable } = require('../src/paths');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const expected = path.join(path.dirname(process.execPath), 'data');
  const actual = resolveDataRoot();
  assert(actual === expected, `resolveDataRoot mismatch: ${actual} !== ${expected}`);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-paths-'));
  ensureDataLayout(tempRoot);
  const required = ['logs', 'secrets', 'doc_kb', 'code_kb', 'models'];
  for (const d of required) {
    assert(fs.existsSync(path.join(tempRoot, d)), `missing dir: ${d}`);
  }
  assertInstallDirWritable(path.join(tempRoot, 'writable-check'));

  console.log(JSON.stringify({ ok: true, dataRoot: actual }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
