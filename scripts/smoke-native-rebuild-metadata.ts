/* eslint-disable no-console */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { invalidateBetterSqliteElectronRebuildMetadata } = require('./native-rebuild-metadata');

function main() {
  const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'native-rebuild-metadata-'));
  const releaseDir = path.join(testRoot, 'node_modules', 'better-sqlite3', 'build', 'Release');
  const metadataPath = path.join(releaseDir, '.forge-meta');
  const nativeModulePath = path.join(releaseDir, 'better_sqlite3.node');

  try {
    fs.mkdirSync(releaseDir, { recursive: true });
    fs.writeFileSync(metadataPath, 'x64--145');
    fs.writeFileSync(nativeModulePath, 'native-module');

    invalidateBetterSqliteElectronRebuildMetadata(testRoot);

    assert.equal(fs.existsSync(metadataPath), false, 'stale Electron rebuild metadata must be removed');
    assert.equal(fs.readFileSync(nativeModulePath, 'utf8'), 'native-module', 'native module must be preserved');

    invalidateBetterSqliteElectronRebuildMetadata(testRoot);

    console.log(JSON.stringify({ ok: true, metadata_removed: true, native_module_preserved: true }));
  } finally {
    fs.rmSync(testRoot, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(`SMOKE FAIL: ${error && error.message ? error.message : error}`);
  process.exit(1);
}
