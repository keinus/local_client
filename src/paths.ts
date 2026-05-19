const fs = require('node:fs');
const path = require('node:path');

function resolvePortableBaseDir(options: any = {}) {
  const env = options.env && typeof options.env === 'object' ? options.env : process.env;
  const portableExeDir = String(env.PORTABLE_EXECUTABLE_DIR || '').trim();
  if (portableExeDir) {
    return portableExeDir;
  }
  const execPath = String(options.execPath || process.execPath || '');
  return path.dirname(execPath);
}

function resolveDataRoot(options: any = {}) {
  return path.join(resolvePortableBaseDir(options), 'data');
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
    path.join(dataRoot, 'attachments'),
    path.join(dataRoot, 'attachments', 'chat'),
    path.join(dataRoot, 'doc_kb'),
    path.join(dataRoot, 'wiki_assets'),
    path.join(dataRoot, 'wiki_vectors'),
    path.join(dataRoot, 'lancedb'),
    path.join(dataRoot, 'lancedb', 'wiki_vectors')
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
