/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
const { productDocs, productDocsArchive } = require('./bundle-product-docs');
const { readZipArchive } = require('../src/wiki/kbZipCodec');

const rootDir = path.resolve(__dirname, '..', '..');

function main() {
  const archive = process.argv[2] || path.join(rootDir, 'dist', 'win-unpacked', 'resources', 'app.asar');
  const zipName = path.basename(productDocsArchive);
  const zipPath = path.join(path.dirname(archive), zipName);
  const entries = readZipArchive(zipPath);
  const wikiPaths = productDocs.map((file) => `wiki/private-archive/${file}`);
  assert.deepEqual([...entries.keys()].sort(), ['kb-export.json', ...wikiPaths].sort());
  const manifest = JSON.parse(entries.get('kb-export.json').toString('utf8'));
  assert.equal(manifest.schemaVersion, 2);
  assert.deepEqual(manifest.docs.map((doc) => doc.path).sort(), [...wikiPaths].sort());
  assert.ok(manifest.docs.every((doc) => doc.layer === 'wiki'), 'bundled documents should restore as Wiki pages');

  const asarFiles = new Set(asar.listPackage(archive).map((entry) => path.basename(entry)));
  assert.ok(!asarFiles.has(zipName) && !asarFiles.has('private-archive-docs.zip'), 'the document ZIP should be a separate resource');

  let sourceBytes = 0;
  for (const [index, file] of productDocs.entries()) {
    const original = fs.readFileSync(path.join(rootDir, file));
    assert.ok(entries.get(wikiPaths[index]).equals(original), `bundled document differs from source: ${file}`);
    sourceBytes += original.length;
  }
  const zipBytes = fs.statSync(zipPath).size;
  assert.ok(zipBytes < sourceBytes, 'the document ZIP should be smaller than the source files');
  console.log(JSON.stringify({ ok: true, documents: productDocs.length, sourceBytes, zipBytes }));
}

try {
  main();
} catch (error) {
  console.error(`SMOKE FAIL: ${error.message}`);
  process.exitCode = 1;
}
