/* eslint-disable no-console */
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { assert } = require('./wiki-smoke-utils');

function packageJsonForResolvedEntry(entryPath) {
  let dir = path.dirname(entryPath);
  while (dir && dir !== path.dirname(dir)) {
    const candidate = path.join(dir, 'package.json');
    if (fs.existsSync(candidate)) return JSON.parse(fs.readFileSync(candidate, 'utf8'));
    dir = path.dirname(dir);
  }
  return {};
}

function main() {
  const transformersEntry = require.resolve('@huggingface/transformers');
  const transformersPkg = packageJsonForResolvedEntry(transformersEntry);
  const transformersRequire = Module.createRequire(transformersEntry);
  const ortEntry = transformersRequire.resolve('onnxruntime-node');
  const ort = transformersRequire('onnxruntime-node');
  const ortPkg = transformersRequire('onnxruntime-node/package.json');
  const backends = typeof ort.listSupportedBackends === 'function' ? ort.listSupportedBackends() : [];
  const backendNames = new Set(backends.map((backend) => String(backend?.name || '')));

  assert(String(transformersPkg.version || '').startsWith('4.'), `Transformers.js should be v4+, got ${transformersPkg.version}`);
  assert(backendNames.has('webgpu'), `onnxruntime-node should expose webgpu backend, got ${JSON.stringify(backends)}`);
  assert(backendNames.has('cpu'), `onnxruntime-node should expose cpu backend, got ${JSON.stringify(backends)}`);
  assert(ortEntry.includes(`${path.sep}@huggingface${path.sep}transformers${path.sep}node_modules${path.sep}onnxruntime-node${path.sep}`), `Transformers.js should resolve its bundled onnxruntime-node, got ${ortEntry}`);

  console.log(JSON.stringify({
    ok: true,
    transformersVersion: transformersPkg.version,
    onnxruntimeNodeVersion: ortPkg.version,
    backends
  }));
}

main();
