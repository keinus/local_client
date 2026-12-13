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
  for (const name of ['/build/src/workers/ragThread.js', '/build/resources/default-kb/original-wiki.zip',
    '/node_modules/better-sqlite3/lib/index.js', '/build/src/wikiSearchSqlite.js']) {
    assert(files.has(name), 'missing search dependency ' + name);
  }
  assert(![...files].some(name => /^\/node_modules\/(@lancedb|apache-arrow)\//.test(name)), 'old search DB still packaged');
  for (const name of ['models/default-kb-tiny-v1.sqlite', 'models/transformers/exp-models/dragonkue-KoEn-E5-Tiny-ONNX/onnx/model_quantized.onnx',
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
