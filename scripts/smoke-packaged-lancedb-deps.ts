/* eslint-disable no-console */
const fs = require('node:fs');
const { packagedAppArchive, listPackagedAppFiles } = require('./packaged-app-smoke-utils');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const archive = packagedAppArchive();
  assert(fs.existsSync(archive), `app.asar missing: ${archive}`);
  const files = new Set<string>(listPackagedAppFiles(archive));
  const path = require('node:path');
  const resources = path.dirname(archive);
  assert(!files.has('/build/resources/default-kb/original-wiki.zip'), 'raw Wiki archive must not ship');
  for (const name of ['/build/src/workers/ragThread.js', '/build/src/wikiSeed.js',
    '/node_modules/better-sqlite3/lib/index.js', '/build/src/wikiSearchSqlite.js',
    '/build/renderer/renderer.payload', '/build/open-source-licenses.txt', '/build/renderer-licenses.txt',
    '/node_modules/pdfjs-dist/legacy/build/pdf.mjs', '/node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
    '/node_modules/@huggingface/transformers/dist/transformers.node.cjs', '/node_modules/onnxruntime-node/package.json']) {
    assert(files.has(name), 'missing search dependency ' + name);
  }
  assert(![...files].some(name => /^\/node_modules\/(@lancedb|apache-arrow)\//.test(name)), 'old search DB still packaged');
  for (const prefix of ['/build/scripts/', '/node_modules/onnxruntime-web/', '/node_modules/mermaid/',
    '/node_modules/react-dom/', '/node_modules/codemirror/', '/node_modules/pdfjs-dist/build/',
    '/node_modules/pdfjs-dist/web/', '/node_modules/pdfjs-dist/legacy/web/']) {
    assert(![...files].some(name => name.startsWith(prefix)), 'unexpected packaged content ' + prefix);
  }
  assert(![...files].some(name => name.startsWith('/node_modules/') && name.endsWith('.map')), 'packaged dependency source map');
  const sqliteBuild = path.join(resources, 'app.asar.unpacked/node_modules/better-sqlite3/build/Release');
  assert(fs.readdirSync(sqliteBuild).join() === 'better_sqlite3.node', 'unexpected SQLite build artifacts');
  for (const name of ['default-kb/wiki-seed.sqlite.br', 'default-kb/wiki-seed.json',
    'models/default-kb-tiny-v1.sqlite', 'models/transformers/exp-models/dragonkue-KoEn-E5-Tiny-ONNX/onnx/model_quantized.onnx',
    'app.asar.unpacked/node_modules/better-sqlite3/build/Release/better_sqlite3.node']) {
    assert(fs.existsSync(path.join(resources, name)), 'missing search resource ' + name);
  }
  assert(!fs.existsSync(path.join(resources, 'models/transformers/dragonkue')), 'old E5 still packaged');
  console.log(JSON.stringify({ ok: true, archive }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
