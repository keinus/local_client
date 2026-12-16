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
    path.join(dataRoot, 'mcp', 'playwright'),
    path.join(dataRoot, 'secrets'),
    path.join(dataRoot, 'attachments'),
    path.join(dataRoot, 'attachments', 'chat'),
    path.join(dataRoot, 'doc_kb'),
    path.join(dataRoot, 'wiki_assets')
  ];

  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function existingDirectory(value) {
  const dir = String(value || '').trim();
  if (!dir) return '';
  try {
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? dir : '';
  } catch {
    return '';
  }
}

function resolveTransformersModelRoot(options: any = {}) {
  const env = options.env && typeof options.env === 'object' ? options.env : process.env;
  const resourcesPath = String(
    options.resourcesPath != null
      ? options.resourcesPath
      : ((process as any).resourcesPath || '')
  );
  const execPath = String(options.execPath || process.execPath || '');
  const cwd = String(options.cwd || process.cwd());
  const candidates = [
    env.LOCAL_RAG_TRANSFORMERS_MODEL_PATH,
    resourcesPath ? path.join(resourcesPath, 'models', 'transformers') : '',
    resourcesPath ? path.join(resourcesPath, 'app.asar.unpacked', 'models', 'transformers') : '',
    path.join(path.dirname(execPath), 'resources', 'models', 'transformers'),
    path.join(path.dirname(execPath), 'models', 'transformers'),
    path.join(cwd, 'resources', 'models', 'transformers'),
    path.join(cwd, 'models', 'transformers')
  ];
  return candidates.map(existingDirectory).find(Boolean) || '';
}

module.exports = {
  resolvePortableBaseDir,
  resolveDataRoot,
  assertInstallDirWritable,
  ensureDataLayout,
  resolveTransformersModelRoot
};
