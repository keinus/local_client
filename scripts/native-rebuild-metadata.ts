const fs = require('node:fs');
const path = require('node:path');

function invalidateBetterSqliteElectronRebuildMetadata(rootDir) {
  const metadataPath = path.join(
    rootDir,
    'node_modules',
    'better-sqlite3',
    'build',
    'Release',
    '.forge-meta'
  );
  fs.rmSync(metadataPath, { force: true });
}

module.exports = {
  invalidateBetterSqliteElectronRebuildMetadata
};
