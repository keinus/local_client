const fs = require('node:fs');
const path = require('node:path');

function resolveDataRoot() {
  const exeDir = path.dirname(process.execPath);
  return path.join(exeDir, 'data');
}

function assertInstallDirWritable(dataRoot) {
  const probe = path.join(dataRoot, '.write-probe');
  fs.mkdirSync(dataRoot, { recursive: true });
  fs.writeFileSync(probe, 'ok', 'utf8');
  fs.unlinkSync(probe);
}

function ensureDataLayout(dataRoot) {
  const dirs = [
    dataRoot,
    path.join(dataRoot, 'logs'),
    path.join(dataRoot, 'secrets'),
    path.join(dataRoot, 'doc_kb'),
    path.join(dataRoot, 'code_kb'),
    path.join(dataRoot, 'models')
  ];

  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

module.exports = {
  resolveDataRoot,
  assertInstallDirWritable,
  ensureDataLayout
};
