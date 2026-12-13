/* eslint-disable no-console */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { resolveDataRoot, ensureDataLayout, assertInstallDirWritable, resolveTransformersModelRoot } = require('../src/paths');

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function main() {
  const expected = path.join(path.dirname(process.execPath), 'data');
  const actual = resolveDataRoot();
  assert(actual === expected, `resolveDataRoot mismatch: ${actual} !== ${expected}`);

  const portableDir = path.join(os.tmpdir(), 'portable-app-dir');
  const portableActual = resolveDataRoot({
    env: {
      ...process.env,
      PORTABLE_EXECUTABLE_DIR: portableDir
    },
    execPath: path.join(os.tmpdir(), 'ignored', 'PersonalArchive.exe')
  });
  const portableExpected = path.join(portableDir, 'data');
  assert(
    portableActual === portableExpected,
    `portable resolveDataRoot mismatch: ${portableActual} !== ${portableExpected}`
  );

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-paths-'));
  ensureDataLayout(tempRoot);
  const required = [
    'logs',
    'secrets',
    path.join('attachments', 'chat'),
    'doc_kb',
    'wiki_assets'
  ];
  for (const d of required) {
    assert(fs.existsSync(path.join(tempRoot, d)), `missing dir: ${d}`);
  }
  assert(!fs.existsSync(path.join(tempRoot, 'lancedb')), 'LanceDB directory should be lazy-created only when vectors are written');
  assertInstallDirWritable(path.join(tempRoot, 'writable-check'));

  const modelRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-transformers-root-'));
  const resolvedModelRoot = resolveTransformersModelRoot({
    env: {
      ...process.env,
      LOCAL_RAG_TRANSFORMERS_MODEL_PATH: modelRoot
    },
    resourcesPath: path.join(os.tmpdir(), 'missing-resources'),
    execPath: path.join(os.tmpdir(), 'missing-exec', 'PersonalArchive.exe'),
    cwd: path.join(os.tmpdir(), 'missing-cwd')
  });
  assert(resolvedModelRoot === modelRoot, `transformers model root mismatch: ${resolvedModelRoot} !== ${modelRoot}`);

  const bundledRoot = path.join(tempRoot, 'resources', 'models', 'transformers');
  fs.mkdirSync(bundledRoot, { recursive: true });
  assert(resolveTransformersModelRoot({
    env: {}, resourcesPath: '', execPath: path.join(tempRoot, 'PrivateArchive.exe'), cwd: os.tmpdir()
  }) === bundledRoot, 'worker must resolve packaged models without resourcesPath or project cwd');

  console.log(JSON.stringify({ ok: true, dataRoot: actual, portableDataRoot: portableActual }));
}

try {
  main();
} catch (err) {
  console.error(`SMOKE FAIL: ${err.message}`);
  process.exit(1);
}
