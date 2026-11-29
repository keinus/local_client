/* eslint-disable no-console */
const fs = require('node:fs');
const { packagedAppArchive, listPackagedAppFiles } = require('./packaged-app-smoke-utils');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const archive = packagedAppArchive();
  assert(fs.existsSync(archive), `app.asar missing: ${archive}`);
  const files = new Set(listPackagedAppFiles(archive));
  assert(files.has('/node_modules/@lancedb/lancedb/dist/arrow.js'), 'packaged app is missing @lancedb/lancedb arrow bridge');
  assert(files.has('/node_modules/apache-arrow/Arrow.node.js'), 'packaged app is missing apache-arrow runtime dependency');
  assert(files.has('/node_modules/flatbuffers/js/flatbuffers.js'), 'packaged app is missing apache-arrow flatbuffers dependency');
  console.log(JSON.stringify({ ok: true, archive }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
