/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
const { productDocs, productDocsArchive } = require('./bundle-product-docs');
const { readZipEntries } = require('./zip-archive');

const rootDir = path.resolve(__dirname, '..', '..');

function main() {
  const archive = process.argv[2] || path.join(rootDir, 'dist', 'win-unpacked', 'resources', 'app.asar');
  const zip = asar.extractFile(archive, path.normalize(productDocsArchive));
  const entries = readZipEntries(zip);
  assert.deepEqual(entries.map((entry) => entry.name).sort(), [...productDocs].sort());

  let sourceBytes = 0;
  for (const entry of entries) {
    const original = fs.readFileSync(path.join(rootDir, entry.name));
    assert.ok(entry.data.equals(original), `bundled document differs from source: ${entry.name}`);
    sourceBytes += original.length;
  }
  assert.ok(zip.length < sourceBytes, 'the document ZIP should be smaller than the source files');
  console.log(JSON.stringify({ ok: true, documents: entries.length, sourceBytes, zipBytes: zip.length }));
}

try {
  main();
} catch (error) {
  console.error(`SMOKE FAIL: ${error.message}`);
  process.exitCode = 1;
}
